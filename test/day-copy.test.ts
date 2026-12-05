import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../server/db.ts'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncRunner } from '../server/sync/runner.ts'
import { docsToState, emptyState, emptyWeek, emptyDay, normalizeDoc, type State } from '../src/lib/schema.ts'
import { daySuggestions, keepDaySuggestions } from '../src/lib/dayCopy.ts'

const W1 = '2026-11-09'
const W2 = '2026-11-10'
const W3 = '2026-11-11'
const task = (id: string, extra = {}) => ({ id, text: `synthetic ${id}`, estimate: 3, pomos: 2, done: false, ...extra })
function notebook(): State {
  const s = emptyState()
  s.days[W1] = { ...emptyDay(), tasks: [task('a'), task('b', { weekTaskId: 'w' }), task('done', { done: true }), task('blank', { text: ' ' })] }
  s.weeks['2026-11-09'] = { ...emptyWeek(), tasks: [{ id: 'w', text: 'synthetic b', q: 'A', done: false }] }
  return s
}
const offer = (s: State) => daySuggestions(s, W2, W1, W2)
const keep = (s: State) => keepDaySuggestions(s, W2, W1, W2, new Set(['a', 'b']), emptyDay)

test('only the immediate calendar day, today onward; reading and empty keeps change nothing', () => {
  const s = notebook()
  const before = JSON.stringify(s)
  assert.deepEqual(offer(s).map((t) => t.key), ['a', 'b'])
  assert.deepEqual(daySuggestions(s, W3, W2, W2), [])
  assert.deepEqual(daySuggestions(s, W2, W1, W3), [])
  assert.deepEqual(keepDaySuggestions(s, W2, W1, W2, new Set(['absent']), emptyDay), [])
  assert.equal(JSON.stringify(s), before)
})

test('keep preserves estimates and week links, resets time, leaves source and unrelated content intact', () => {
  const s = notebook()
  const source = structuredClone(s.days[W1])
  s.days[W2] = { ...emptyDay(), notes: 'synthetic written notes' }
  assert.deepEqual(keep(s), ['a', 'b'])
  assert.equal(s.days[W2].notes, 'synthetic written notes')
  assert.deepEqual(s.days[W1], source)
  for (const t of s.days[W2].tasks) { assert.equal(t.estimate, 3); assert.equal(t.pomos, 0); assert.equal(t.done, false); assert.match(t.id, /~[a-f0-9]{12}$/) }
  assert.equal(s.days[W2].tasks[1].weekTaskId, 'w')
  s.days[W2].tasks[0].text = 'renamed'
  assert.deepEqual(keep(s), [])
})

test('typing or picking from plan suppresses matching words and links; writing leaves other suggestions', () => {
  const s = notebook()
  s.days[W2] = { ...emptyDay(), tasks: [task('new', { text: ' SYNTHETIC   a ' })] }
  assert.deepEqual(offer(s).map((t) => t.key), ['b'])
  s.days[W2].tasks.push(task('picked', { text: 'renamed weekly work', weekTaskId: 'w' }))
  assert.deepEqual(offer(s), [])
})

test('finished linked work and sync duplicates are omitted; drops affect only selected keys', () => {
  const s = notebook()
  s.days[W1].tasks.push(task('a~duplicate'))
  s.weeks['2026-11-09'].tasks[0].done = true
  assert.deepEqual(offer(s).map((t) => t.key), ['a'])
  assert.deepEqual(daySuggestions(s, W2, W1, W2, ['a']), ['a~duplicate'].map((key) => ({ ...task(key), key })))
})

function device() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-weekcopy-'))
  const store = new Store(dir)
  return {
    store,
    state: () => docsToState(store.allDocs()),
    /** Save what differs between the state before and after an edit, the way a tab does. */
    edit(fn: (s: State) => void) {
      const s = structuredClone(this.state())
      fn(s)
      const keys = [...Object.keys(s.weeks).map((k) => `week:${k}`), 'settings', 'focus', ...Object.keys(s.days).map((k) => `day:${k}`)]
      const value = (k: string) => (k === 'settings' ? s.settings : k === 'focus' ? s.focus : k.startsWith('week:') ? s.weeks[k.slice(5)] : s.days[k.slice(4)])
      const now = new Map(store.allDocs().map((d) => [d.key, d]))
      const changes = keys.filter((k) => JSON.stringify(now.get(k)?.value) !== JSON.stringify(normalizeDoc(k, value(k)))).map((k) => ({ key: k, baseRev: now.get(k)?.rev ?? 0, value: value(k) }))
      if (changes.length) store.putDocs(changes)
    },
    close() {
      store.close()
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

interface Pair {
  a: ReturnType<typeof device>
  b: ReturnType<typeof device>
  /** Both devices sync, then A once more, so each has the other's changes. */
  sync: () => Promise<void>
  syncA: () => Promise<void>
  syncB: () => Promise<void>
}

async function twoDevices(run: (p: Pair) => Promise<void>) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-weekcopy-drive-'))
  const remote = new FolderRemote(folder)
  const a = device()
  const b = device()
  const ra = new SyncRunner(a.store, async () => remote)
  const rb = new SyncRunner(b.store, async () => remote)
  const syncA = () => ra.syncNow()
  const syncB = () => rb.syncNow()
  const sync = async () => {
    await ra.syncNow()
    await rb.syncNow()
    await ra.syncNow()
  }
  try {
    a.edit((s) => Object.assign(s, notebook()))
    await ra.join('start')
    await rb.join('replace')
    await run({ a, b, sync, syncA, syncB })
    assert.deepEqual(a.store.allDocs().map((d) => [d.key, d.value]), b.store.allDocs().map((d) => [d.key, d.value]), 'both devices hold the same pages')
  } finally {
    ra.stop()
    rb.stop()
    a.close()
    b.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

test('sync: independent offline keeps preserve edits and deletion; seen copies are not offered again', async () => {
  await twoDevices(async ({ a, b, sync, syncA }) => {
    a.edit((s) => void keep(s))
    await syncA()
    a.edit((s) => {
      s.days[W2].tasks[0].text = 'synthetic renamed on A'
      s.days[W2].tasks[0].pomos = 4
      s.days[W2].tasks[0].done = true
      s.days[W2].tasks.splice(1, 1)
    })
    b.edit((s) => void keep(s))
    await sync()
    const s = a.state()
    assert.equal(s.days[W2].tasks.length, 3, 'two offline copies may duplicate, never overwrite')
    const changed = s.days[W2].tasks.find((t) => t.text === 'synthetic renamed on A')!
    assert.equal(changed.pomos, 4)
    assert.equal(changed.done, true)
    assert.equal(new Set(s.days[W2].tasks.map((t) => t.id)).size, 3)
    assert.deepEqual(offer(s), [])
    assert.deepEqual(keep(s), [])
  })
})
