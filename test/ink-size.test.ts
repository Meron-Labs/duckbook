// Handwriting size: five steps per device, normal is today's look, single lines take half the change, and
// a Month day's starting size keeps the synced page size where it was at normal. No DOM, no storage.
import assert from 'node:assert/strict'
import test from 'node:test'
import { INK_STEPS, lineFactor, monthCellSize, parseInkStep } from '../src/lib/inkSize.ts'
import { MONTH_SIZE, MONTH_SIZE_MAX, MONTH_SIZE_MIN } from '../src/lib/schema.ts'

test('five steps from Small to Largest, with Normal exactly today’s size', () => {
  assert.deepEqual(
    INK_STEPS.map((s) => s.label),
    ['Small', 'Normal', 'Large', 'Larger', 'Largest'],
  )
  const normal = INK_STEPS.find((s) => s.key === 'normal')!
  assert.equal(normal.factor, 1)
  assert.equal(lineFactor(normal.factor), 1)
  const factors = INK_STEPS.map((s) => s.factor)
  assert.deepEqual(factors, [...factors].sort((a, b) => a - b), 'steps only grow')
  assert.equal(new Set(factors).size, factors.length)
  assert.ok(factors[0] >= 0.85 && factors.at(-1)! <= 1.5, 'roughly 0.85x to 1.5x')
})

test('a stored value that is missing or unknown reads as Normal', () => {
  for (const v of [null, undefined, '', 'huge', 'NORMAL', 3, { key: 'large' }]) assert.equal(parseInkStep(v).key, 'normal')
  assert.equal(parseInkStep('largest').key, 'largest')
  assert.equal(parseInkStep('small').key, 'small')
})

test('single lines take about half the change, so rows keep their size', () => {
  assert.equal(lineFactor(1.5), 1.25)
  assert.equal(lineFactor(0.85), 0.925)
  for (const s of INK_STEPS) {
    assert.ok(Math.abs(lineFactor(s.factor) - 1) <= Math.abs(s.factor - 1) / 2 + 1e-12, `${s.label}: lines change by no more than half`)
  }
})

test('a Month day starts at the page size scaled by the step, and at normal it is the page size as before', () => {
  for (let size = MONTH_SIZE_MIN; size <= MONTH_SIZE_MAX; size++) {
    assert.equal(monthCellSize(size, 1), size, `${size} px unchanged at Normal`)
    for (const s of INK_STEPS) {
      const v = monthCellSize(size, s.factor)
      assert.ok(Number.isInteger(v) && v >= MONTH_SIZE_MIN && v <= MONTH_SIZE_MAX, `${size} at ${s.label} stays storable`)
    }
  }
  assert.equal(monthCellSize(MONTH_SIZE, 1.5), 23)
  assert.equal(monthCellSize(MONTH_SIZE, 0.85), 13)
  assert.equal(monthCellSize(MONTH_SIZE_MAX, 1.5), MONTH_SIZE_MAX, 'the largest day override stays in range')
})
