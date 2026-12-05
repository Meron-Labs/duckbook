import { useSyncExternalStore } from 'react'
import { MONTH_SIZE_MAX, MONTH_SIZE_MIN } from './schema.ts'

// How big your own handwriting is. A display choice for this device, kept out of the synced notebook.
// Long notes take the whole factor; single lines take half the change, so rows and grids hold.
export const INK_STEPS = [
  { key: 'small', label: 'Small', factor: 0.85 },
  { key: 'normal', label: 'Normal', factor: 1 },
  { key: 'large', label: 'Large', factor: 1.2 },
  { key: 'larger', label: 'Larger', factor: 1.35 },
  { key: 'largest', label: 'Largest', factor: 1.5 },
] as const

export type InkStep = (typeof INK_STEPS)[number]

const KEY = 'duckbook:ink-size'
const listeners = new Set<() => void>()
let current: InkStep | null = null

export function parseInkStep(v: unknown): InkStep {
  return INK_STEPS.find((s) => s.key === v) ?? INK_STEPS[1]
}

export const lineFactor = (f: number) => 1 + (f - 1) / 2

/** A Month day's starting word size: the page's size setting, scaled, kept where a day's own override can be stored. */
export const monthCellSize = (base: number, f: number) => Math.min(MONTH_SIZE_MAX, Math.max(MONTH_SIZE_MIN, Math.round(base * f)))

export function getInkStep(): InkStep {
  if (current) return current
  try {
    current = parseInkStep(localStorage.getItem(KEY))
  } catch {
    current = INK_STEPS[1]
  }
  return current
}

export function applyInkStep(step: InkStep = getInkStep()) {
  const s = document.documentElement.style
  s.setProperty('--ink-note', String(step.factor))
  s.setProperty('--ink-line', String(lineFactor(step.factor)))
}

export function setInkStep(step: InkStep) {
  current = step
  try {
    localStorage.setItem(KEY, step.key)
  } catch {
    // Storage off: the choice lasts until the page is closed.
  }
  applyInkStep(step)
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))

export const useInkStep = () => useSyncExternalStore(subscribe, getInkStep)
