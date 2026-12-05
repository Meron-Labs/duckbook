// The browser store keeps the object of a page whose revision did not change, but some of what it
// shows is worked out from other pages: an older idea's state from its week tasks, and a week task
// left in two weeks by an interrupted move. When those other pages change, the shown page must too.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer } from './helpers.ts'
import { loadBrowserStore } from './browser-store.ts'

const week = (tasks: unknown[]) => ({ goal: '', notes: '', tasks, habits: [], selfCare: '', reflection: { checkin: '', success: '', lesson: '', future: '', more: '', reviewed: false } })
const task = (id: string, done: boolean, ideaId?: string) => ({ id, text: `synthetic ${id}`, q: null, done, ...(ideaId ? { ideaId } : {}) })

test('a refresh shows what other pages now say about a page whose revision did not change', async () => {
  const s = await startTestServer()
  let restore = () => {}
  try {
    // An idea from before ideas had a state: it is read as done once all its week tasks are.
    const seeded = await s.call('PUT', '/api/docs', { changes: [
      { key: 'focus', baseRev: 0, value: { ideas: [{ id: 'i1', text: 'synthetic idea', x: null, y: null, date: null, createdAt: '' }] } },
      { key: 'week:2026-10-19', baseRev: 0, value: week([task('w1', false, 'i1')]) },
      { key: 'week:2026-10-12', baseRev: 0, value: week([task('dup', false)]) },
    ] })
    assert.equal(seeded.status, 200, JSON.stringify(seeded.json))
    const loaded = await loadBrowserStore(s.base)
    restore = loaded.restore
    const { store } = loaded
    await store.boot()
    assert.equal(store.getState().focus.ideas[0].status, 'idea')

    // Nothing changed: the derived pages keep their objects too.
    const focus = store.getState().focus
    const earlier = store.getState().weeks['2026-10-12']
    await store.refresh()
    assert.equal(store.getState().focus, focus)
    assert.equal(store.getState().weeks['2026-10-12'], earlier)

    // Another tab ticks the linked week task. The focus page itself is unchanged on the server.
    const docs = (await s.call('GET', '/api/data')).json.docs as { key: string; rev: number }[]
    const rev = (key: string) => docs.find((d) => d.key === key)!.rev
    await s.call('PUT', '/api/docs', { changes: [{ key: 'week:2026-10-19', baseRev: rev('week:2026-10-19'), value: week([task('w1', true, 'i1'), task('dup', false)]) }] })
    await store.refresh()
    assert.equal(store.getState().focus.ideas[0].status, 'done', 'the idea reads as done, as a fresh load shows it')
    // The same task now sits in two weeks (an interrupted move): it is shown once, in the later week.
    assert.deepEqual(store.getState().weeks['2026-10-12'].tasks, [])
    assert.deepEqual(store.getState().weeks['2026-10-19'].tasks.map((t) => t.id), ['w1', 'dup'])

    // Planning the idea saves the state the page shows.
    assert.equal(store.editWork('i1', { date: '2026-10-21' }), null)
    assert.equal(await store.flush(), true)
    const saved = (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === 'focus').value
    assert.equal(saved.ideas[0].status, 'done')
  } finally {
    restore()
    await s.cleanup()
  }
})
