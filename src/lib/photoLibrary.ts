// The Photo Library reads the photos already kept on Day pages: no page or file is changed here.
// Newest day first; within a day, the order the photos were kept.

import { MONTHS, fmtLong, fmtMonth, fmtShort } from './date.ts'
import type { DayData, DayPhoto } from './schema.ts'

export interface LibraryPhoto { day: string; photo: DayPhoto }
export type LibraryFilter = 'all' | 'starred'
export interface LibraryMonth { month: string; items: LibraryPhoto[] }

/** Every kept photo, newest day first. Days without photos are skipped. */
export function libraryPhotos(days: Record<string, DayData>): LibraryPhoto[] {
  return Object.entries(days)
    .filter(([, day]) => day.photos?.length)
    .sort(([a], [b]) => b.localeCompare(a))
    .flatMap(([day, d]) => (d.photos ?? []).map((photo) => ({ day, photo })))
}

export function filterLibrary(items: LibraryPhoto[], filter: LibraryFilter): LibraryPhoto[] {
  return filter === 'starred' ? items.filter((item) => item.photo.starred === true) : items
}

/** Fold case and Vietnamese diacritics, so "tháng 6" and "thang 6" find the same photos. */
const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()

/**
 * Search a photo's title, caption and date text. Date text covers the stored day, the English
 * month names and "2026-06" / "tháng 6" forms; every word in the query must match.
 */
export function searchLibrary(items: LibraryPhoto[], query: string): LibraryPhoto[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return items
  // A number is a whole token, so "6" finds June but not the 6 inside 2026.
  const tests = tokens.map((token) => {
    if (!/^\d+$/.test(token)) return (text: string) => text.includes(token)
    const whole = new RegExp(`(^|\\D)${token}(\\D|$)`)
    return (text: string) => whole.test(text)
  })
  return items.filter(({ day, photo }) => {
    const month = day.slice(0, 7)
    const [year, mon] = month.split('-').map(Number)
    const text = fold(
      `${photo.title ?? ''} ${photo.description ?? ''} ${day} ${fmtLong(day)} ${fmtShort(day)} ${fmtMonth(month)} ${MONTHS[mon - 1]} ${year}-${mon} ${year} tháng ${mon} thang ${mon}`,
    )
    return tests.every((test) => test(text))
  })
}

/** Groups photos that are already in date order into their YYYY-MM month, keeping that order. */
export function libraryGroups(items: LibraryPhoto[]): LibraryMonth[] {
  const groups: LibraryMonth[] = []
  for (const item of items) {
    const month = item.day.slice(0, 7)
    const last = groups[groups.length - 1]
    if (last?.month === month) last.items.push(item)
    else groups.push({ month, items: [item] })
  }
  return groups
}

/** The viewer steps through the same order and filter as the grid. */
export const libraryKeys = (items: LibraryPhoto[]) => items.map(({ day, photo }) => ({ day, full: photo.full }))
