import type { ReactNode } from 'react'
import { go, type View } from '../lib/router'
import { addDays, addMonths, fmtShort, monthKeyOf, todayKey, weekStart } from '../lib/date'
import { addOnTabOf } from '../lib/addons'
import { PageLockIndicator } from './PageLock'

type Unit = 'year' | 'month' | 'week' | 'day'

/** What a page's date arrows step by; null for a page with no date to step through. */
export function dateUnit(view: View): Unit | null {
  if (view === 'month' || view === 'week' || view === 'day') return view
  if (view === 'reflect') return 'week'
  return addOnTabOf(view)?.unit ?? null
}

export function stepDate(view: View, date: string, dir: 1 | -1) {
  const unit = dateUnit(view)
  if (unit === 'year') return addMonths(date, 12 * dir)
  if (unit === 'month') return addMonths(date, dir)
  if (unit === 'day') return addDays(date, dir)
  return addDays(date, 7 * dir)
}

function isCurrent(view: View, date: string) {
  const t = todayKey()
  const unit = dateUnit(view)
  if (unit === 'year') return date.slice(0, 4) === t.slice(0, 4)
  if (unit === 'month') return monthKeyOf(date) === monthKeyOf(t)
  if (unit === 'day') return date === t
  return weekStart(date) === weekStart(t)
}

/**
 * The date written on a page, with small arrows to the page before or after. A small mark leads back
 * to today, only once you've left it; it keeps its place while hidden, so the arrows never move.
 */
export function DateStepper({ view, date, children, locked }: { view: View; date: string; children: ReactNode; locked?: boolean }) {
  const unit = dateUnit(view) ?? 'week'
  return (
    <div className="date-stepper" role="group" aria-label="Change date">
      <button className="today-btn tip" disabled={isCurrent(view, date)} onClick={() => go(view, todayKey())} aria-label="Back to today" data-tip="Back to today">
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="5.5" />
          <circle className="today-dot" cx="8" cy="8" r="1.6" />
        </svg>
      </button>
      <button className="icon-btn tip" onClick={() => go(view, stepDate(view, date, -1))} aria-label={`Previous ${unit}`} data-tip={`Previous ${unit}`}>
        ‹
      </button>
      <button className="icon-btn tip" onClick={() => go(view, stepDate(view, date, 1))} aria-label={`Next ${unit}`} data-tip={`Next ${unit}`}>
        ›
      </button>
      {children}
      {locked && <PageLockIndicator locked />}
    </div>
  )
}

/** A week's dates, stepped a week at a time. */
export function WeekStepper({ view, date, locked }: { view: View; date: string; locked?: boolean }) {
  const monday = weekStart(date)
  return (
    <DateStepper view={view} date={date} locked={locked}>
      <div className="from-to">
        From: <span className="ink">{fmtShort(monday)}</span> &nbsp; To: <span className="ink">{fmtShort(addDays(monday, 6))}</span>
      </div>
    </DateStepper>
  )
}
