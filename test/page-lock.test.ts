import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageIsLocked, isPastPage } from '../src/lib/pageLock.ts'
import { defaultSettings, normalizeDoc, normalizeState, repairDoc, stateToDocs } from '../src/lib/schema.ts'

test('past pages end at the local calendar day, week and month boundaries', () => {
  const today = '2026-11-15'
  assert.equal(isPastPage('day', '2026-11-14', today), true)
  assert.equal(isPastPage('day', today, today), false)
  assert.equal(isPastPage('week', '2026-11-09', today), false)
  assert.equal(isPastPage('week', '2026-11-02', today), true)
  assert.equal(isPastPage('month', '2026-11', today), false)
  assert.equal(isPastPage('month', '2026-10', today), true)
})

test('manual choices override auto-lock, including an explicit unlock', () => {
  assert.equal(pageIsLocked('day', '2026-11-14', undefined, false, '2026-11-15'), false)
  assert.equal(pageIsLocked('day', '2026-11-14', undefined, true, '2026-11-15'), true)
  assert.equal(pageIsLocked('day', '2026-11-14', false, true, '2026-11-15'), false)
  assert.equal(pageIsLocked('day', '2026-11-15', true, false, '2026-11-15'), true)
})

test('manual lock fields validate, repair, import and export on each page document', () => {
  const day = { grateful: 'synthetic', tasks: [], notes: '', sentence: '', locked: true }
  const week = { goal: '', notes: '', selfCare: '', tasks: [], habits: [], reflection: { checkin: '', success: '', lesson: '', future: '', more: '', reviewed: false }, locked: false }
  const month = { theme: '', goals: [], cells: {}, moods: {}, notes: '', locked: true }
  assert.equal((normalizeDoc('day:2026-11-14', day) as typeof day).locked, true)
  assert.equal((normalizeDoc('week:2026-11-09', week) as typeof week).locked, false)
  assert.equal((normalizeDoc('month:2026-11', month) as typeof month).locked, true)
  assert.throws(() => normalizeDoc('day:2026-11-14', { ...day, locked: 'yes' }), /boolean/)
  const repaired = repairDoc('day:2026-11-14', { ...day, locked: 'yes' })
  assert.equal('locked' in (repaired.value as object), false)
  assert.equal(repaired.quarantine.length, 1)

  const imported = normalizeState({ version: 1, days: { '2026-11-14': day }, weeks: { '2026-11-09': week }, months: { '2026-11': month } }).state
  assert.equal(imported.days['2026-11-14'].locked, true)
  assert.equal(imported.weeks['2026-11-09'].locked, false)
  assert.equal(imported.months['2026-11'].locked, true)
  const docs = stateToDocs(imported)
  assert.equal((docs.find((d) => d.key === 'day:2026-11-14')!.value as typeof day).locked, true)
  assert.equal((docs.find((d) => d.key === 'week:2026-11-09')!.value as typeof week).locked, false)
  assert.equal((docs.find((d) => d.key === 'month:2026-11')!.value as typeof month).locked, true)
})

test('auto-lock setting defaults off and survives settings repair, import and export', () => {
  assert.equal(defaultSettings().autoLockPast, false)
  const legacy = normalizeState({ version: 1, days: {}, settings: { ink: 'hand', focusMin: 25, breakMin: 5 } }).state
  assert.equal(legacy.settings.autoLockPast, false)
  const settings = { ...defaultSettings(), autoLockPast: true }
  assert.equal((normalizeDoc('settings', settings) as typeof settings).autoLockPast, true)
  assert.equal((repairDoc('settings', { ...settings, autoLockPast: 'yes' }).value as typeof settings).autoLockPast, false)
  const imported = normalizeState({ version: 1, days: {}, settings }).state
  assert.equal(imported.settings.autoLockPast, true)
  assert.equal((stateToDocs(imported).find((d) => d.key === 'settings')!.value as typeof settings).autoLockPast, true)
})
