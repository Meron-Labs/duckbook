import { useSyncExternalStore } from 'react'

// The share of the Day page's row that the plan takes, the rest going to habits. A display choice for
// this device, like the habit mark: kept in this browser, not in the synced notebook.
export const SPLIT_DEFAULT = 2 / 3
const KEY = 'duckbook:companion-split'
const listeners = new Set<() => void>()
let current: number | null = null

const clampShare = (v: number) => Math.min(0.9, Math.max(0.2, v))

export function getCompanionSplit(): number {
  if (current !== null) return current
  try {
    const v = Number(localStorage.getItem(KEY))
    current = localStorage.getItem(KEY) === null || !Number.isFinite(v) ? SPLIT_DEFAULT : clampShare(v)
  } catch {
    current = SPLIT_DEFAULT
  }
  return current
}

export function setCompanionSplit(v: number) {
  current = clampShare(v)
  try {
    localStorage.setItem(KEY, String(current))
  } catch {
    // Storage off: the choice lasts until the page is closed.
  }
  listeners.forEach((l) => l())
}

/** Back to the default; the stored choice is removed so a later default change applies. */
export function resetCompanionSplit() {
  current = SPLIT_DEFAULT
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing stored when storage is off.
  }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))

export function useCompanionSplit() {
  return useSyncExternalStore(subscribe, getCompanionSplit)
}
