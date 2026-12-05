import { test } from 'node:test'
import assert from 'node:assert/strict'
import { API_LEVEL, docsToState, emptyDay, emptyMonth, emptyState, emptyWeek, normalizeDoc, normalizeState, parseDocKey, repairDoc, stateToDocs, type YearReview } from '../src/lib/schema.ts'
import { byMonth, firstLine, seedYearReview, starredDays, starredPhotos, yearSources, YEAR_QUESTIONS } from '../src/lib/yearReview.ts'
import { startTestServer, fixtureLegacy } from './helpers.ts'

test('year reviews keep their own question snapshots; new reviews use the last custom list', () => {
  const defaults = { questions: null }
  const mid = seedYearReview('2026-06', defaults)
  const end = seedYearReview('2026-12', defaults)
  assert.equal(mid.questions.length, 9)
  assert.deepEqual(end.questions.map((q) => q.text), [...YEAR_QUESTIONS])
  assert.match(mid.questions[3].text, /nửa năm vừa rồi/)
  assert.match(mid.questions[5].text, /nửa năm vừa rồi/)
  assert.match(mid.questions[7].text, /nửa năm vừa qua/)
  assert.match(mid.questions[8].text, /nửa năm còn lại/)
  const custom = { questions: [{ id: 'custom-one', text: 'Synthetic custom question' }] }
  const next = seedYearReview('2027-06', custom)
  next.questions[0].notes = '**Synthetic answer**'
  next.questions[0].removed = true
  assert.equal(custom.questions[0].text, 'Synthetic custom question')
  assert.equal(end.questions[0].text, YEAR_QUESTIONS[0])
  assert.deepEqual(seedYearReview('2027-12', { questions: [] }).questions, [])
})

test('year review validation, repairs and document round trips preserve answers and old pages', () => {
  assert.deepEqual(parseDocKey('yearReview:2026-06'), ['yearReview', '2026-06'])
  for (const key of ['yearReview:2026-01', 'yearReview:1899-12', 'yearReview:3000-06', 'yearReview:2026-12:extra']) assert.equal(parseDocKey(key), null)
  const old = normalizeState(fixtureLegacy()).state
  assert.deepEqual(old.yearReviews, {})
  assert.equal(old.yearReviewDefaults.questions, null)
  assert.ok(!stateToDocs(old).some((d) => d.key.startsWith('yearReview')))
  const review = seedYearReview('2026-06', old.yearReviewDefaults)
  review.questions[0].notes = '**Synthetic bold**\n//Synthetic italic//\n__Synthetic underline__\n---\nSynthetic text'
  review.questions[0].removed = true
  old.yearReviews['2026-06'] = review
  old.yearReviewDefaults.questions = [{ id: 'default-one', text: 'Synthetic future question' }]
  const imported = normalizeState(JSON.parse(JSON.stringify(old)))
  assert.deepEqual(imported.quarantine, [])
  assert.deepEqual(docsToState(stateToDocs(imported.state)), old)
  assert.deepEqual(normalizeDoc('yearReview:2026-06', review), review)
  const invalid = { questions: [{ id: 'same', text: 'Synthetic one', notes: 'Synthetic kept answer', removed: false }, { id: 'same', text: 'Synthetic two', notes: 'Synthetic other answer', removed: false }, 'Synthetic malformed question'] }
  assert.throws(() => normalizeDoc('yearReview:2026-06', invalid), /duplicate question id/)
  const repaired = repairDoc('yearReview:2026-06', invalid)
  const qs = (repaired.value as YearReview).questions
  assert.equal(new Set(qs.map((q) => q.id)).size, 2)
  assert.deepEqual(qs.map((q) => q.notes), ['Synthetic kept answer', 'Synthetic other answer'])
  assert.ok(repaired.quarantine.some((q) => q.value === 'Synthetic malformed question'))
  const raw = normalizeState({ yearReviews: { '2026-06': invalid, wrong: { synthetic: 'kept aside' } } })
  assert.ok(raw.quarantine.some((q) => q.path === 'yearReviews.wrong'))
})

test('year review sources stop at the selected review and quietly omit empty months and weeks', () => {
  const state = emptyState()
  state.months['2026-01'] = { ...emptyMonth(), theme: 'Synthetic start', goals: [{ text: 'Synthetic done', done: true }, { text: 'Synthetic waiting', done: false }] }
  state.months['2026-02'] = emptyMonth()
  state.months['2026-08'] = { ...emptyMonth(), theme: 'Synthetic later' }
  state.weeks['2026-06-29'] = { ...emptyWeek(), reflection: { ...emptyWeek().reflection, success: 'Synthetic boundary success', lesson: 'Synthetic boundary lesson' } }
  state.weeks['2026-07-06'] = { ...emptyWeek(), reflection: { ...emptyWeek().reflection, success: 'Synthetic July' } }
  state.weeks['2025-12-29'] = { ...emptyWeek(), reflection: { ...emptyWeek().reflection, success: 'Synthetic previous year' } }
  state.weeks['2026-03-02'] = emptyWeek()
  const mid = yearSources(state, '2026-06')
  assert.deepEqual(mid.map((m) => m.month), ['2026-01', '2026-06'])
  assert.deepEqual(mid[0].goals.map((g) => g.done), [true, false])
  assert.equal(mid[1].weeks[0].monday, '2026-06-29')
  assert.deepEqual(yearSources(state, '2026-12').map((m) => m.month), ['2026-01', '2026-06', '2026-07', '2026-08'])
})

test('year reviews and defaults survive API export, backup restore and replacement; stale API writes fail', async () => {
  const server = await startTestServer()
  try {
    const fixture = normalizeState(fixtureLegacy()).state
    fixture.yearReviews['2026-06'] = seedYearReview('2026-06', fixture.yearReviewDefaults)
    fixture.yearReviews['2026-06'].questions[0].notes = 'Synthetic recoverable answer'
    fixture.yearReviewDefaults.questions = [{ id: 'custom-default', text: 'Synthetic custom default' }]
    const imported = await server.call('POST', '/api/import', { data: fixture, source: 'file' })
    assert.equal(imported.status, 200)
    assert.equal(imported.json.summary.yearReviews, 1)
    const exported = await server.call('GET', '/api/export')
    assert.equal(exported.status, 200)
    assert.deepEqual(normalizeState(exported.json).state, fixture)
    const backup = await server.call('POST', '/api/backups')
    assert.equal(backup.status, 200)
    const replaced = await server.call('POST', '/api/import', { data: emptyState(), replace: true, source: 'file' })
    assert.equal(replaced.status, 200)
    assert.equal((await server.call('GET', '/api/data')).json.docs.some((d: { key: string }) => d.key.startsWith('yearReview')), false)
    const restored = await server.call('POST', '/api/backups/restore', { file: backup.json.backup.file })
    assert.equal(restored.status, 200, JSON.stringify(restored.json))
    assert.deepEqual(docsToState((await server.call('GET', '/api/data')).json.docs), fixture)
    const stale = await server.call('PUT', '/api/docs', { changes: [{ key: 'yearReview:2026-12', baseRev: 0, value: seedYearReview('2026-12', fixture.yearReviewDefaults) }] }, { 'X-Duckbook-Api': String(API_LEVEL - 1) })
    assert.equal(stale.status, 409)
  } finally { await server.cleanup() }
})

test('starred days and photos stop at the review\'s period, in date order, with a plain first line', () => {
  const state = emptyState()
  const photo = (seed: string, over = {}) => ({ full: seed.repeat(64), thumb: seed.repeat(64), w: 4, h: 3, ...over })
  state.days['2026-03-14'] = { ...emptyDay(), notes: '---\n||| block rows=2 at=1,2\n**Synthetic** first line\nsecond', starred: true, photos: [photo('a', { starred: true }), photo('b')] }
  state.days['2026-01-05'] = { ...emptyDay(), sentence: 'Synthetic sentence wins', notes: 'Synthetic notes', starred: true, photos: [photo('c', { starred: true, description: 'Synthetic caption' })] }
  state.days['2026-06-30'] = { ...emptyDay(), sentence: 'Synthetic last day of June', starred: true }
  state.days['2026-07-01'] = { ...emptyDay(), sentence: 'Synthetic July', starred: true, photos: [photo('d', { starred: true })] }
  state.days['2025-12-31'] = { ...emptyDay(), sentence: 'Synthetic last year', starred: true }
  state.days['2026-02-02'] = { ...emptyDay(), sentence: 'Synthetic not starred' }
  assert.deepEqual(starredDays(state, '2026-06'), [
    { date: '2026-01-05', line: 'Synthetic sentence wins' },
    { date: '2026-03-14', line: 'Synthetic first line' },
    { date: '2026-06-30', line: 'Synthetic last day of June' },
  ])
  assert.deepEqual(starredDays(state, '2026-12').map((d) => d.date), ['2026-01-05', '2026-03-14', '2026-06-30', '2026-07-01'])
  assert.deepEqual(starredPhotos(state, '2026-06').map((p) => [p.day, p.photo.starred]), [['2026-01-05', true], ['2026-03-14', true]])
  assert.deepEqual(starredPhotos(state, '2026-12').map((p) => p.day), ['2026-01-05', '2026-03-14', '2026-07-01'])
  assert.deepEqual(starredDays(emptyState(), '2026-12'), [])
  // A rule line is skipped; a typed `---` kept as text (with a backslash) is the first line.
  assert.equal(firstLine('---\n\\---\n'), '---')
  assert.equal(firstLine('|||\n||| block rows=1 at=1\n\\||| end'), '||| end')
})

test('highlights group by month in date order, so a heavy year stays short', () => {
  const items = [{ d: '2026-01-02' }, { d: '2026-01-19' }, { d: '2026-03-01' }, { d: '2026-03-30' }, { d: '2026-03-31' }]
  const groups = byMonth(items, (i) => i.d)
  assert.deepEqual(groups.map((g) => [g.month, g.items.length]), [['2026-01', 2], ['2026-03', 3]])
  assert.equal(groups[1].items[0], items[2], 'items keep their order and identity')
  assert.deepEqual(byMonth([], (i: { d: string }) => i.d), [])
})
