import { weekStart } from './date.ts'

export type LockablePage = 'day' | 'week' | 'month'

/** Past means before today, before this Monday, or before this month respectively. */
export function isPastPage(kind: LockablePage, key: string, today: string): boolean {
  if (kind === 'day') return key < today
  if (kind === 'week') return weekStart(key) < weekStart(today)
  return key < today.slice(0, 7)
}

/** An explicit manual choice takes precedence over the automatic setting. */
export function pageIsLocked(kind: LockablePage, key: string, manual: boolean | undefined, autoLockPast: boolean, today: string): boolean {
  return manual ?? (autoLockPast && isPastPage(kind, key, today))
}
