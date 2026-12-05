// The browser store and a page the server refused because a newer duckbook changed it: the refused
// mark (banner, blocked Backup and Export) stands exactly while the tab holds its own differing copy.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer } from './helpers.ts'
import { loadBrowserStore } from './browser-store.ts'

const goal = (text: string, extra: Record<string, unknown> = {}) => ({ text, done: false, ...extra })
const month = (theme: string, goals: unknown[]) => ({ theme, goals, cells: {}, moods: {}, notes: '' })
const KEY = 'month:2026-10'

test('a refused mark stays while the tab holds its own copy, and goes once the tab takes the saved copy', async () => {
  const s = await startTestServer()
  let restore = () => {}
  try {
    assert.equal((await s.call('PUT', '/api/docs', { changes: [{ key: KEY, baseRev: 0, value: month('synthetic', [goal(''), goal(''), goal('')]) }] })).status, 200)
    const loaded = await loadBrowserStore(s.base)
    restore = loaded.restore
    const { store } = loaded
    await store.boot()

    /** Another device edits the month 25 times (so this tab's copy is too old to merge) and ends at `last`. */
    const outside = async (last: unknown) => {
      for (let i = 0; i < 25; i++) {
        const cur = (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === KEY)
        await s.call('PUT', '/api/docs', { changes: [{ key: KEY, baseRev: cur.rev, value: i < 24 ? month(`outside ${i}`, [goal(''), goal(''), goal('')]) : last }] })
      }
    }
    const refuse = async () => {
      store.editMonth('2026-10', (m) => void (m.theme = 'typed in this tab'))
      assert.equal(await store.flush(), false)
      assert.equal(store.getSaveStatus().kind, 'conflict')
      await store.resolveConflict('mine')
      assert.deepEqual(store.getSaveStatus().newer, [KEY])
    }
    const newer = month('newer', [goal(''), goal(''), goal(''), goal('fourth', { future: 'from a newer build' })])

    await outside(newer)
    await refuse()
    // Pages replaced elsewhere (a restore, another tab's import): the tab keeps its differing copy, so the mark stays.
    await store.reloadAll()
    assert.equal(store.getState().months['2026-10'].theme, 'typed in this tab')
    assert.deepEqual(store.getSaveStatus().newer, [KEY])
    assert.equal(await store.flush(), false, 'Backup and Export still refuse: an edit is unsaved')

    // Taking the saved copy ends it.
    await store.takeSavedVersion()
    assert.equal(store.getSaveStatus().kind, 'saved')
    assert.equal(store.getState().months['2026-10'].goals.length, 4)
    assert.equal(await store.flush(), true)

    // Editing that page again now saves as usual, and its field stays.
    store.editMonth('2026-10', (m) => void (m.theme = 'after taking the saved copy'))
    assert.equal(await store.flush(), true)
    assert.equal(store.getSaveStatus().kind, 'saved')
    const saved = (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === KEY).value
    assert.equal(saved.theme, 'after taking the saved copy')
    assert.equal(saved.goals[3].future, 'from a newer build')
  } finally {
    restore()
    await s.cleanup()
  }
})
