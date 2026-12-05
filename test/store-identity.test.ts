// The browser store (src/lib/store.ts) against a real test server: a refresh keeps the object of
// every page that did not change, so views of untouched pages are not redrawn. Synthetic data only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer } from './helpers.ts'
import { loadBrowserStore } from './browser-store.ts'

const day = (i: number) => ({ grateful: `synthetic ${i}`, tasks: [], notes: '', sentence: '' })
const dayKeys = Array.from({ length: 1827 }, (_, i) => {
  const d = new Date(2021, 0, 1 + i)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})

test('a refresh keeps the object of every unchanged page, and still takes the server\'s copy after a save here', async () => {
  const s = await startTestServer()
  let restore = () => {}
  try {
    const seeded = await s.call('PUT', '/api/docs', { changes: dayKeys.map((key, i) => ({ key: `day:${key}`, baseRev: 0, value: day(i) })) })
    assert.equal(seeded.status, 200)
    const loaded = await loadBrowserStore(s.base)
    restore = loaded.restore
    const store = loaded.store
    await store.boot()
    assert.equal(store.getSession().phase, 'unlocked')
    const kept = (before: Record<string, unknown>) => dayKeys.filter((k) => store.getState().days[k] === before[k]).length

    let before = { ...store.getState().days }
    const settings = store.getState().settings
    assert.equal(Object.keys(before).length, 1827)
    await store.refresh()
    assert.equal(kept(before), 1827, 'every unchanged day keeps its object')
    assert.equal(store.getState().settings, settings)

    // Changed in another tab: only that page is new.
    const other = (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === `day:${dayKeys[5]}`)
    await s.call('PUT', '/api/docs', { changes: [{ key: other.key, baseRev: other.rev, value: { ...other.value, notes: 'from another tab' } }] })
    before = { ...store.getState().days }
    await store.refresh()
    assert.equal(kept(before), 1826)
    assert.equal(store.getState().days[dayKeys[5]].notes, 'from another tab')

    // Saved here, and stored by the server as it normalizes it: the next refresh shows the server's copy.
    const photo = { full: 'a'.repeat(64), thumb: 'b'.repeat(64), w: 4, h: 3, title: '  a   synthetic   title ' }
    store.editDay(dayKeys[10], (d) => void (d.photos = [photo]))
    // Saved here exactly as the server stores it: nothing to replace.
    store.editDay(dayKeys[11], (d) => void (d.notes = 'typed here'))
    assert.equal(await store.flush(), true)
    before = { ...store.getState().days }
    assert.equal(before[dayKeys[10]].photos![0].title, photo.title)
    await store.refresh()
    assert.equal(store.getState().days[dayKeys[10]].photos![0].title, 'a synthetic title')
    assert.equal(kept(before), 1826, 'only the page the server stored differently is replaced')
    before = { ...store.getState().days }
    await store.refresh()
    assert.equal(kept(before), 1827, 'and once taken, it is not taken again')
  } finally {
    restore()
    await s.cleanup()
  }
})
