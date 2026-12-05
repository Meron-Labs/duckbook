import { useSyncExternalStore } from 'react'
import { todayKey } from './date'
import { validDayKey } from './schema'
import { ADD_ON_TABS, type AddOnView } from './addons'

export type CoreView = 'month' | 'week' | 'day' | 'reflect'
export type View = CoreView | AddOnView | 'settings'
export interface Route { view: View; date: string }

const VIEWS: View[] = ['month', 'week', 'day', 'reflect', ...ADD_ON_TABS.map((t) => t.view), 'settings']

/** A route as written in the hash or kept from an earlier visit. */
export const validRoute = (r: unknown): r is Route => {
  const { view, date } = (r ?? {}) as Partial<Record<keyof Route, unknown>>
  return VIEWS.includes(view as View) && typeof date === 'string' && validDayKey(date)
}

function parse(hash: string): Route {
  const [, view, date] = hash.replace(/^#/, '').split('/')
  const r = { view, date }
  return validRoute(r) ? r : { view: 'day', date: todayKey() }
}

let current = parse(location.hash)
const listeners = new Set<() => void>()

window.addEventListener('hashchange', () => {
  const before = current
  current = parse(location.hash)
  // A different view or date is a different page, so it opens at the top. In-page actions never change the hash.
  if (current.view !== before.view || current.date !== before.date) window.scrollTo(0, 0)
  listeners.forEach((l) => l())
})

export const href = (view: View, date: string) => `#/${view}/${date}`

export const go = (view: View, date: string) => {
  location.hash = href(view, date)
}

export const useRoute = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
