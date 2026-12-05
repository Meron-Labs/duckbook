// Fields and pages this version does not know (a newer build's, a retired add-on's) are kept: through
// validation, a save that lacks them, sync between two devices, backup and restore, export and
// import, and the desktop copy of a browser notebook. Synthetic data, temp dirs, no ports but ephemeral ones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../server/db.ts'
import { importWeb, readWeb } from '../server/web-import.ts'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncRunner } from '../server/sync/runner.ts'
import { SchemaError, carryUnknown, defaultSettings, docsToState, normalizeDoc, normalizeState, photoRefs, repairDoc, unknownCount } from '../src/lib/schema.ts'
import { startTestServer } from './helpers.ts'

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-unknown-'))
const hex = (c: string) => c.repeat(64)
const task = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `synthetic ${id}`, estimate: 1, pomos: 0, done: false, ...extra })
/** A day page as a newer build might write it: a field on the page, on a task and on a photo. */
const newerDay = () => ({
  grateful: '', notes: 'synthetic notes', sentence: '',
  tasks: [task('t1', { energy: 'high' }), task('t2')],
  photos: [{ full: hex('a'), thumb: hex('b'), w: 4, h: 3, caption2: { lang: 'vi', text: 'synthetic' } }],
  mood: { score: 4, tags: ['calm'] },
})
const page = (store: Store, key: string) => store.allDocs().find((d) => d.key === key)
const save = (store: Store, key: string, value: unknown) => store.putDocs([{ key, baseRev: page(store, key)?.rev ?? 0, value }])
const withoutUnknown = (d: ReturnType<typeof newerDay>) => ({
  grateful: d.grateful, notes: d.notes, sentence: d.sentence,
  tasks: d.tasks.map((t) => { const { energy: _e, ...rest } = t as Record<string, unknown>; return rest }),
  photos: d.photos.map(({ caption2: _c, ...p }) => p),
})
/** A row of a page kind this version does not know, as a retired or newer build would leave it. */
const putOther = (store: Store, key: string, value: unknown) =>
  store.db.prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, ?, ?)').run(key, JSON.stringify(value), 9999, new Date().toISOString())

test('validation keeps fields it does not know, at every level, and sets aside what it cannot keep', () => {
  const day = newerDay()
  assert.deepEqual(normalizeDoc('day:2026-10-19', day), { ...day, tasks: day.tasks, photos: day.photos })
  const settings = normalizeDoc('settings', { ...defaultSettings(), modules: { ...defaultSettings().modules, scrapbook: true }, unpinnedAddOns: { scrapbook: true }, theme: 'dusk' }) as Record<string, any>
  assert.equal(settings.modules.scrapbook, true, 'a retired add-on keeps its switch')
  assert.equal(settings.unpinnedAddOns.scrapbook, true, 'and its hidden tab')
  assert.equal(settings.theme, 'dusk')
  assert.equal((docsToState([{ key: 'settings', value: settings }]).settings.modules as Record<string, unknown>).scrapbook, true, 'reading pages keeps it too')
  for (const key of ['week:2026-10-19', 'month:2026-10', 'focus', 'contacts', 'spans', 'occasions', 'yearReview:2026-12']) {
    const out = normalizeDoc(key, { laterField: [1, 'two', { three: null }] }) as Record<string, unknown>
    assert.deepEqual(out.laterField, [1, 'two', { three: null }], key)
  }

  // Not storable or syncable as it is: refused on a save, set aside (never dropped) when repairing.
  for (const bad of [{ 'has space': 1 }, { '@order': ['x'] }, { deep: { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } } }]) {
    assert.throws(() => normalizeDoc('day:2026-10-19', { ...withoutUnknown(day), ...bad }), SchemaError)
    const r = repairDoc('day:2026-10-19', { ...withoutUnknown(day), ...bad })
    assert.equal(r.quarantine.length, 1)
    assert.deepEqual(r.quarantine[0].value, Object.values(bad)[0])
  }
  assert.equal(unknownCount([{ key: 'day:2026-10-19', value: day }, { key: 'scrapbook:2026-10-19', value: {} }]), 4)
})

test('a save that lacks fields it could not see keeps them; removing their item takes them with it', () => {
  const dir = temp()
  const store = new Store(dir)
  try {
    save(store, 'day:2026-10-19', newerDay())
    // The tab never had them: it sends the page without, and with an edit of its own.
    const out = save(store, 'day:2026-10-19', { ...withoutUnknown(newerDay()), notes: 'edited here' })
    const kept = page(store, 'day:2026-10-19')!.value as ReturnType<typeof newerDay>
    assert.deepEqual(kept, { ...newerDay(), notes: 'edited here' })
    assert.deepEqual(out.merged['day:2026-10-19'], kept, 'the tab is given the page as stored, so it shows and resends them')

    // Tasks reordered: each keeps its own field.
    const swapped = withoutUnknown(newerDay())
    swapped.tasks.reverse()
    save(store, 'day:2026-10-19', swapped)
    assert.deepEqual((page(store, 'day:2026-10-19')!.value as any).tasks.map((t: any) => [t.id, t.energy]), [['t2', undefined], ['t1', 'high']])

    // A task removed takes its field along; a photo removed, its own.
    save(store, 'day:2026-10-19', { ...withoutUnknown(newerDay()), tasks: [task('t2')], photos: [] })
    const after = page(store, 'day:2026-10-19')!.value as any
    assert.deepEqual(after.tasks, [task('t2')])
    assert.equal(after.photos, undefined)
    assert.deepEqual(after.mood, newerDay().mood, 'the page-level field stays')

    // A tab that loaded an older revision: its late save is merged, and the fields are still there.
    const rev = page(store, 'day:2026-10-19')!.rev
    save(store, 'day:2026-10-19', { ...after, sentence: 'from another tab' })
    store.putDocs([{ key: 'day:2026-10-19', baseRev: rev, value: { ...withoutUnknown(newerDay()), tasks: [task('t2')], photos: [], grateful: 'late tab' } }])
    const merged = page(store, 'day:2026-10-19')!.value as any
    assert.equal(merged.grateful, 'late tab')
    assert.equal(merged.sentence, 'from another tab')
    assert.deepEqual(merged.mood, newerDay().mood)
    assert.equal(store.quarantined().length, 0, 'nothing needed setting aside')
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('in a list without ids a field stays at its position, the identity sync gives such items; a save that resizes the list is refused', async () => {
  const g = (text: string, extra: Record<string, unknown> = {}) => ({ text, done: false, ...extra })
  const month = (goals: unknown[]) => ({ theme: '', goals, cells: {}, moods: {}, notes: '' })
  const stored = month([g('run', { future: 'A' }), g('read'), g('')])
  const carry = (goals: unknown[]) => carryUnknown('month:2026-10', normalizeDoc('month:2026-10', stored), normalizeDoc('month:2026-10', month(goals))).value
  const fields = (v: unknown) => (v as any).goals.map((x: any) => [x.text, x.done, x.future])

  // Unchanged, edited in place, and two goals ticked in one save: the field stays on goal 1.
  assert.deepEqual(fields(carry([g('run'), g('read'), g('')])), [['run', false, 'A'], ['read', false, undefined], ['', false, undefined]])
  assert.deepEqual(fields(carry([g('run, daily'), g('read'), g('')])), [['run, daily', false, 'A'], ['read', false, undefined], ['', false, undefined]])
  assert.deepEqual(fields(carry([{ ...g('run'), done: true }, { ...g('read'), done: true }, g('')])), [['run', true, 'A'], ['read', true, undefined], ['', false, undefined]])
  // Goals are slots edited in place: words typed into goal 2 that match goal 1's old words do not
  // carry goal 1's field over to goal 2.
  assert.deepEqual(fields(carry([g(''), g('run'), g('')])), [['', false, 'A'], ['run', false, undefined], ['', false, undefined]])

  // A different number of goals means positions no longer name the same goals: refused, nothing attached.
  // Shrinking counts too, though a list shorter than three is padded back to three blank goals.
  assert.throws(() => carry([g('new'), g('run'), g('read'), g('')]), (e: Error) => e instanceof SchemaError && /goals/.test(e.message))
  const sent = (goals: unknown[]) => month(goals)
  const shrink = (goals: unknown[]) => carryUnknown('month:2026-10', normalizeDoc('month:2026-10', stored), normalizeDoc('month:2026-10', sent(goals)), sent(goals))
  assert.throws(() => shrink([g('read'), g('')]), (e: Error) => e instanceof SchemaError && /goals/.test(e.message), '3 -> 2')
  assert.throws(() => shrink([g('read')]), (e: Error) => e instanceof SchemaError && /goals/.test(e.message), '3 -> 1')

  // The same through the store and through the save route: refused, and the stored page is unchanged.
  // The same through the store and through the save route: that page is refused and stays unchanged,
  // while another page in the same save is written.
  const shrinkDir = temp()
  const shrinkStore = new Store(shrinkDir)
  try {
    save(shrinkStore, 'month:2026-10', stored)
    for (const goals of [[g('read'), g('')], [g('read')]]) {
      const rev = page(shrinkStore, 'month:2026-10')!.rev
      const out = shrinkStore.putDocs([{ key: 'month:2026-10', baseRev: rev, value: month(goals) }, { key: 'day:2026-10-19', baseRev: page(shrinkStore, 'day:2026-10-19')?.rev ?? 0, value: { grateful: '', tasks: [], notes: `with ${goals.length}`, sentence: '' } }])
      assert.deepEqual(out.refused, ['month:2026-10'])
      assert.deepEqual(page(shrinkStore, 'month:2026-10')!.value, normalizeDoc('month:2026-10', stored))
      assert.equal((page(shrinkStore, 'day:2026-10-19')!.value as any).notes, `with ${goals.length}`)
    }
  } finally {
    shrinkStore.close()
    fs.rmSync(shrinkDir, { recursive: true, force: true })
  }
  const http = await startTestServer()
  try {
    assert.equal((await http.call('PUT', '/api/docs', { changes: [{ key: 'month:2026-10', baseRev: 0, value: stored }] })).status, 200)
    for (const goals of [[g('read'), g('')], [g('read')]]) {
      const cur = (await http.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === 'month:2026-10')
      const r = await http.call('PUT', '/api/docs', { changes: [{ key: 'month:2026-10', baseRev: cur.rev, value: month(goals) }] })
      assert.equal(r.status, 200, JSON.stringify(r.json))
      assert.deepEqual(r.json.refused, ['month:2026-10'])
      assert.equal(r.json.revs['month:2026-10'], undefined)
      assert.deepEqual((await http.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === 'month:2026-10').value, cur.value)
    }
  } finally {
    await http.cleanup()
  }

  // A late save from a tab whose copy predates the field (so the field is only on the current page)
  // is merged onto that page; a different number of goals is refused there too.
  const lateDir = temp()
  const late = new Store(lateDir)
  try {
    save(late, 'month:2026-10', month([g('run'), g('read'), g('')]))
    const baseRev = page(late, 'month:2026-10')!.rev
    save(late, 'month:2026-10', stored)
    const out = late.putDocs([{ key: 'month:2026-10', baseRev, value: month([g('read'), g('')]) }])
    assert.deepEqual(out.refused, ['month:2026-10'])
    assert.deepEqual(page(late, 'month:2026-10')!.value, normalizeDoc('month:2026-10', stored), 'the field stays on goal 1, nothing lands on another goal')
  } finally {
    late.close()
    fs.rmSync(lateDir, { recursive: true, force: true })
  }

  // A late save that keeps the tab's own number of goals merges as usual, even when the current page
  // has grown a goal carrying a field: only the theme was typed here, and the newer goal stays.
  const growDir = temp()
  const grow = new Store(growDir)
  try {
    save(grow, 'month:2026-10', month([g('run'), g('read'), g('')]))
    const baseRev = page(grow, 'month:2026-10')!.rev
    save(grow, 'month:2026-10', month([g('run'), g('read'), g(''), g('fourth', { future: 'newer' })]))
    const out = grow.putDocs([{ key: 'month:2026-10', baseRev, value: { ...month([g('run'), g('read'), g('')]), theme: 'typed in the tab' } }])
    assert.deepEqual(out.refused, [])
    const merged = page(grow, 'month:2026-10')!.value as any
    assert.equal(merged.theme, 'typed in the tab')
    assert.deepEqual(fields(merged), [['run', false, undefined], ['read', false, undefined], ['', false, undefined], ['fourth', false, 'newer']])
  } finally {
    grow.close()
    fs.rmSync(growDir, { recursive: true, force: true })
  }

  // A goal list that did not change, though its goals look alike (three blank goals), keeps the field
  // in place when only the month's notes are edited, and sync records no removal.
  const blank = month([g('', { tag: 'first' }), g(''), g('')])
  const oneDir = temp()
  const store1 = new Store(oneDir)
  try {
    save(store1, 'month:2026-11', blank)
    save(store1, 'month:2026-11', { ...month([g(''), g(''), g('')]), notes: 'edited notes' })
    assert.equal((page(store1, 'month:2026-11')!.value as any).goals[0].tag, 'first')
    assert.equal(store1.quarantined().length, 0)
    const removals = store1.sync.localOps().map((o) => o.op).filter((o) => o.kind === 'set' && (o.value as { $?: string } | null)?.$ === 'del')
    assert.deepEqual(removals, [])
  } finally {
    store1.close()
    fs.rmSync(oneDir, { recursive: true, force: true })
  }

  const dir = temp()
  const remote = new FolderRemote(path.join(dir, 'drive'))
  fs.mkdirSync(remote.dir)
  const a = new Store(path.join(dir, 'a'))
  const b = new Store(path.join(dir, 'b'))
  const ra = new SyncRunner(a, async () => remote)
  const rb = new SyncRunner(b, async () => remote)
  try {
    save(a, 'month:2026-10', stored)
    await ra.join('start')
    await rb.join('replace')
    // B's tab never had the field and ticks goals 1 and 2 in one save.
    save(b, 'month:2026-10', month([{ ...g('run'), done: true }, { ...g('read'), done: true }, g('')]))
    const removals = b.sync.localOps().map((o) => o.op).filter((o) => o.kind === 'set' && (o.value as { $?: string } | null)?.$ === 'del')
    assert.deepEqual(removals, [], 'no removal is recorded')
    assert.equal(b.quarantined().length, 0)
    await rb.syncNow()
    await ra.syncNow()
    assert.deepEqual(fields(page(a, 'month:2026-10')!.value), [['run', true, 'A'], ['read', true, undefined], ['', false, undefined]], 'the other device keeps it')

    // A save that resizes the list is refused: the page, the op-log and quarantine stay as they were.
    const before = { page: page(b, 'month:2026-10')!.value, ops: b.sync.localOps().length }
    assert.deepEqual(save(b, 'month:2026-10', month([g('new'), g('run'), g('read'), g('')])).refused, ['month:2026-10'])
    assert.deepEqual(page(b, 'month:2026-10')!.value, before.page)
    assert.equal(b.sync.localOps().length, before.ops)
    assert.equal(b.quarantined().length, 0)
  } finally {
    ra.stop()
    rb.stop()
    a.close()
    b.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('sync between two devices never turns a field one of them could not see into a deletion', async () => {
  const dir = temp()
  const remote = new FolderRemote(path.join(dir, 'drive'))
  fs.mkdirSync(remote.dir)
  const a = new Store(path.join(dir, 'a'))
  const b = new Store(path.join(dir, 'b'))
  const ra = new SyncRunner(a, async () => remote)
  const rb = new SyncRunner(b, async () => remote)
  try {
    save(a, 'day:2026-10-19', newerDay())
    save(a, 'settings', { ...defaultSettings(), modules: { ...defaultSettings().modules, scrapbook: true } })
    putOther(a, 'scrapbook:2026-10-19', { items: ['synthetic'] })
    await ra.join('start')
    await rb.join('replace')
    assert.deepEqual(page(b, 'day:2026-10-19')!.value, newerDay(), 'the fields arrive')
    assert.equal(page(b, 'scrapbook:2026-10-19'), undefined, 'a page kind this version does not know never syncs')
    assert.ok(page(a, 'scrapbook:2026-10-19'), 'and is still here')

    // B's tab saves without the fields (as a tab that rebuilt the page would) and edits text.
    save(b, 'day:2026-10-19', { ...withoutUnknown(newerDay()), notes: 'edited on b' })
    save(b, 'settings', defaultSettings())
    const removals = b.sync.localOps().map((o) => o.op).filter((o) => o.kind === 'set' && (o.value as { $?: string } | null)?.$ === 'del')
    assert.deepEqual(removals, [], 'no removal is recorded for them')
    await rb.syncNow()
    await ra.syncNow()
    const day = page(a, 'day:2026-10-19')!.value as any
    assert.equal(day.notes, 'edited on b')
    assert.deepEqual({ ...day, notes: newerDay().notes }, newerDay(), 'every field is still on the other device')
    assert.equal((page(a, 'settings')!.value as any).modules.scrapbook, true)

    // Taking the Drive notebook replaces what syncs, not the page kind it does not know.
    a.takeRemote([])
    assert.ok(page(a, 'scrapbook:2026-10-19'))
  } finally {
    ra.stop()
    rb.stop()
    a.close()
    b.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('backup and restore keep unknown fields and pages, and say how many were kept', () => {
  const dir = temp()
  const store = new Store(dir)
  try {
    save(store, 'day:2026-10-19', newerDay())
    putOther(store, 'scrapbook:2026-10-19', { items: ['in the backup'] })
    const backup = store.createBackup('manual')
    save(store, 'day:2026-10-19', { ...withoutUnknown(newerDay()), notes: 'after the backup' })
    putOther(store, 'retired:x', { since: 'after the backup' })
    const out = store.restoreBackup(backup.file)
    assert.deepEqual(page(store, 'day:2026-10-19')!.value, newerDay())
    assert.deepEqual(page(store, 'scrapbook:2026-10-19')!.value, { items: ['in the backup'] })
    assert.deepEqual(page(store, 'retired:x')!.value, { since: 'after the backup' }, 'one the backup lacks is not removed')
    // The day's three fields, the page in the backup, and the one kept from before.
    assert.equal(out.kept, 5)
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a backup holding a field this version cannot keep as it is restores, and sets that field aside', () => {
  const dir = temp()
  const store = new Store(dir)
  try {
    // As another build might have left it: a field whose own keys sync cannot carry.
    const month = { theme: 'synthetic', goals: [{ text: '', done: false }, { text: '', done: false }, { text: '', done: false }], cells: {}, moods: {}, notes: '', 'month-map': { '2026-10': 1 } }
    store.db.prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, ?, ?)').run('month:2026-10', JSON.stringify(month), 1, new Date().toISOString())
    const backup = store.createBackup('manual')
    save(store, 'month:2026-10', { ...month, 'month-map': undefined, theme: 'after the backup' })
    const out = store.restoreBackup(backup.file)
    assert.equal(out.setAside, 1)
    const { 'month-map': _m, ...rest } = month
    assert.deepEqual(page(store, 'month:2026-10')!.value, rest)
    assert.deepEqual(store.quarantined().map((q) => [q.source, q.path, q.value]), [[`restore:${backup.file}`, 'month:2026-10.month-map', { '2026-10': 1 }]])
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('importing over a notebook replaces its unknown fields too, after a backup that holds them', async () => {
  const s = await startTestServer()
  try {
    assert.equal((await s.call('PUT', '/api/docs', { changes: [{ key: 'day:2026-10-19', baseRev: 0, value: newerDay() }] })).status, 200)
    const r = await s.call('POST', '/api/import', { data: { version: 3, days: { '2026-10-19': { grateful: '', tasks: [], notes: 'imported', sentence: '' } } }, source: 'file', replace: true })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.deepEqual(page(s.store, 'day:2026-10-19')!.value, { grateful: '', notes: 'imported', sentence: '', tasks: [] }, 'nothing from the replaced page is attached to the imported one')
    const backup = s.store.listBackups().find((b) => b.kind === 'pre-import')!
    s.store.restoreBackup(backup.file)
    assert.deepEqual(page(s.store, 'day:2026-10-19')!.value, newerDay(), 'the backup taken first has them')
  } finally {
    await s.cleanup()
  }
})

test('export carries unknown pages in extraPages, and import brings everything back', async () => {
  const from = await startTestServer()
  const to = await startTestServer()
  try {
    assert.equal((await from.call('PUT', '/api/docs', { changes: [{ key: 'day:2026-10-19', baseRev: 0, value: newerDay() }] })).status, 200)
    putOther(from.store, 'scrapbook:2026-10-19', { items: ['synthetic'] })
    const exported = (await from.call('GET', '/api/export')).json
    assert.deepEqual(exported.extraPages, [{ key: 'scrapbook:2026-10-19', value: { items: ['synthetic'] } }])
    assert.deepEqual(exported.state.days['2026-10-19'], newerDay())

    // Something at the top of the state this version cannot read is set aside, not dropped.
    exported.state.scrapbooks = { synthetic: true }
    const r = await to.call('POST', '/api/import', { data: exported, source: 'file' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.kept, 4)
    const docs = new Map((await to.call('GET', '/api/data')).json.docs.map((d: { key: string; value: unknown }) => [d.key, d.value]))
    assert.deepEqual(docs.get('day:2026-10-19'), newerDay())
    assert.deepEqual(docs.get('scrapbook:2026-10-19'), { items: ['synthetic'] })
    assert.deepEqual(to.store.quarantined().map((q) => [q.path, q.value]), [['scrapbooks', { synthetic: true }]])

    // An extra page that claims a known key, or no key, is set aside rather than written.
    const odd = normalizeState({ ...exported, extraPages: [{ key: 'day:2026-10-20', value: {} }, { value: 1 }] })
    assert.deepEqual(odd.extraPages, [])
    assert.equal(odd.quarantine.filter((q) => q.path.startsWith('extraPages')).length, 2)
  } finally {
    await from.cleanup()
    await to.cleanup()
  }
})

test('a page holding only fields this version does not know is exported, imported and brought over, with its photo', async () => {
  const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0x07])
  const singletons = (id: string) => [
    { key: 'focus', value: { ideas: [], laterFocusField: { cover: id } } },
    { key: 'spans', value: { spans: [], laterSpans: true } },
    { key: 'contacts', value: { people: [], laterContacts: 1 } },
    { key: 'occasions', value: { days: [], laterOccasions: 'x' } },
    { key: 'yearReviewDefaults', value: { questions: null, laterDefaults: [1] } },
  ]
  const from = await startTestServer()
  const to = await startTestServer()
  try {
    const id = from.store.savePhoto(photoBytes)
    assert.equal((await from.call('PUT', '/api/docs', { changes: singletons(id).map((d) => ({ ...d, baseRev: 0 })) })).status, 200)
    const exported = (await from.call('GET', '/api/export')).json
    const r = await to.call('POST', '/api/import', { data: exported, source: 'file' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.kept, 5)
    const docs = new Map((await to.call('GET', '/api/data')).json.docs.map((d: { key: string; value: unknown }) => [d.key, d.value]))
    for (const d of singletons(id)) assert.deepEqual(docs.get(d.key), d.value, d.key)
  } finally {
    await from.cleanup()
    await to.cleanup()
  }

  const dir = temp()
  try {
    const web = new Store(path.join(dir, 'web'))
    const id = web.savePhoto(photoBytes)
    for (const d of singletons(id)) save(web, d.key, d.value)
    web.close()
    const source = readWeb(path.join(dir, 'web'))!
    assert.equal(source.photos.size, 1, 'the photo its field names is copied')
    const desk = new Store(path.join(dir, 'desk'))
    try {
      const out = importWeb(desk, source)
      assert.equal(out.kept, 5)
      for (const d of singletons(id)) assert.deepEqual(page(desk, d.key)!.value, d.value, d.key)
      assert.ok(desk.readPhoto(id))
    } finally {
      desk.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the desktop copy of a browser notebook keeps unknown fields and pages', () => {
  const dir = temp()
  try {
    const web = new Store(path.join(dir, 'web'))
    const id = web.savePhoto(Buffer.from([0xff, 0xd8, 0xff, 0x01]))
    save(web, 'day:2026-10-19', { ...newerDay(), photos: [{ full: id, thumb: id, w: 1, h: 1 }], scan: { file: hex('c') } })
    putOther(web, 'scrapbook:2026-10-19', { items: ['synthetic'] })
    web.close()
    const source = readWeb(path.join(dir, 'web'))!
    assert.equal(source.missingPhotos, 0, 'a name in an unknown field without a file is not a missing photo')
    const desk = new Store(path.join(dir, 'desk'))
    try {
      const out = importWeb(desk, source)
      assert.equal(out.kept, 4)
      assert.equal((page(desk, 'day:2026-10-19')!.value as any).scan.file, hex('c'))
      assert.deepEqual(page(desk, 'scrapbook:2026-10-19')!.value, { items: ['synthetic'] })
    } finally {
      desk.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('photo cleanup keeps a file that only a set-aside value names, here and in a backup', () => {
  const dir = temp()
  const store = new Store(dir)
  try {
    const here = store.savePhoto(Buffer.from([0xff, 0xd8, 0xff, 0x11]))
    const inBackup = store.savePhoto(Buffer.from([0xff, 0xd8, 0xff, 0x12]))
    const loose = store.savePhoto(Buffer.from([0xff, 0xd8, 0xff, 0x13]))
    const q = store.db.prepare('INSERT INTO quarantine (at, source, path, value) VALUES (?, ?, ?, ?)')
    q.run(new Date().toISOString(), 'file', 'day:2026-10-19.photos.0', JSON.stringify({ full: inBackup, thumb: inBackup }))
    store.createBackup('manual')
    store.db.exec('DELETE FROM quarantine')
    q.run(new Date().toISOString(), 'file', 'month:2026-10.cover', JSON.stringify({ file: here }))
    const old = new Date(Date.now() - 3 * 86_400_000)
    for (const x of [here, inBackup, loose]) fs.utimesSync(path.join(store.photoDir, `${x}.jpg`), old, old)
    assert.equal(store.cleanPhotos(), 1)
    assert.deepEqual([here, inBackup, loose].map((x) => !!store.readPhoto(x)), [true, true, false])
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('photo names in unknown fields are kept by cleanup but never required', () => {
  const docs = [{ key: 'day:2026-10-19', value: { ...newerDay(), cover: { file: hex('d') } } }]
  assert.ok(photoRefs(docs).has(hex('d')))
  assert.ok(!photoRefs(docs, true).has(hex('d')))
  assert.ok(photoRefs(docs, true).has(hex('a')), 'declared day photos are still required')

  const dir = temp()
  const store = new Store(dir)
  try {
    const kept = store.savePhoto(Buffer.from([0xff, 0xd8, 0xff, 0x02]))
    const loose = store.savePhoto(Buffer.from([0xff, 0xd8, 0xff, 0x03]))
    save(store, 'day:2026-10-19', { ...withoutUnknown(newerDay()), photos: [], cover: { file: kept } })
    const old = new Date(Date.now() - 3 * 86_400_000)
    for (const x of [kept, loose]) fs.utimesSync(path.join(store.photoDir, `${x}.jpg`), old, old)
    assert.equal(store.cleanPhotos(), 1)
    assert.ok(store.readPhoto(kept))
    assert.equal(store.readPhoto(loose), null)
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
