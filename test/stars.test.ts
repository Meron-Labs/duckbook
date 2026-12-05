import { test } from 'node:test'
import assert from 'node:assert/strict'
import { docsToState, emptyDay, emptyState, normalizeDoc, normalizeState, repairDoc, SchemaError, stateToDocs, type DayPhoto } from '../src/lib/schema.ts'

const photo = (over: Partial<DayPhoto> = {}): DayPhoto => ({ full: 'a'.repeat(64), thumb: 'b'.repeat(64), w: 4, h: 3, ...over })

test('a starred day and a starred photo are kept; unstarred ones are stored with no star field', () => {
  const day = normalizeDoc('day:2026-11-14', { ...emptyDay(), starred: true, photos: [photo({ starred: true })] }) as Record<string, unknown>
  assert.equal(day.starred, true)
  assert.equal((day.photos as DayPhoto[])[0].starred, true)

  const plain = normalizeDoc('day:2026-11-15', { ...emptyDay(), starred: false, photos: [photo({ starred: undefined })] }) as Record<string, unknown>
  assert.equal('starred' in plain, false)
  assert.equal('starred' in (plain.photos as DayPhoto[])[0], false)
  assert.deepEqual(normalizeDoc('day:2026-11-15', emptyDay()), emptyDay())
})

test('a star that is not yes or no is refused on save and set aside on repair', () => {
  assert.throws(() => normalizeDoc('day:2026-11-14', { ...emptyDay(), starred: 'yes' }), SchemaError)
  assert.throws(() => normalizeDoc('day:2026-11-14', { ...emptyDay(), photos: [photo({ starred: 1 as never })] }), SchemaError)

  const repaired = repairDoc('day:2026-11-14', { ...emptyDay(), starred: 'yes', photos: [photo({ starred: 'yes' as never })] })
  assert.equal('starred' in (repaired.value as object), false)
  assert.deepEqual(repaired.quarantine.map((q) => q.path).sort(), ['day:2026-11-14.photos.0.starred', 'day:2026-11-14.starred'])
  assert.equal(repaired.quarantine[0].value, 'yes')
})

test('stars survive export, import and a page round trip', () => {
  const s = emptyState()
  s.days['2026-03-02'] = { ...emptyDay(), sentence: 'Synthetic starred day', starred: true, photos: [photo({ starred: true, title: 'Synthetic' }), photo({ full: 'c'.repeat(64) })] }
  s.days['2026-03-03'] = emptyDay()
  const docs = stateToDocs(s)
  const back = docsToState(docs.map((d) => ({ key: d.key, value: normalizeDoc(d.key, d.value) })))
  assert.equal(back.days['2026-03-02'].starred, true)
  assert.equal(back.days['2026-03-02'].photos![0].starred, true)
  assert.equal(back.days['2026-03-02'].photos![1].starred, undefined)
  assert.equal(back.days['2026-03-03'].starred, undefined)

  const imported = normalizeState(JSON.parse(JSON.stringify({ version: 1, days: s.days }))).state
  assert.equal(imported.days['2026-03-02'].starred, true)
  assert.equal(imported.days['2026-03-02'].photos![0].starred, true)
  assert.deepEqual(imported.days['2026-03-03'], emptyDay())
})
