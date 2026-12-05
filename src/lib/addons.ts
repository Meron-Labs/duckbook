// The add-on registry: what each add-on is called, whether it has a page of its own (route, tab or
// “…” menu entry, shortcut, date arrows), how Settings describes it, and whether it is on.
// Add-ons ship inside the app and update with it; each keeps its own version history.
// When an add-on changes in a release, add a line at the top of its history.
// Type-only imports, so Node tests can load this file as well as the browser.
import type { AddOnTabId, Settings } from './schema.ts'

export interface AddOnRelease {
  version: string
  note: string
}

/** One switch each in `settings.modules`. */
export type AddOnId = keyof Settings['modules']

export interface AddOnPage {
  view: string
  /** The small mark before the label in the tab row and the menu. */
  mark: string
  key: string
  /** What the date arrows step by; null for a page with no date. */
  unit: 'year' | 'week' | null
  /** Where an open page goes once the add-on is turned off. */
  offTo: 'month' | 'week'
}

export interface AddOn {
  label: string
  help: string
  more?: string
  page?: AddOnPage
  /** Offered only while this other add-on is on, and off with it. */
  within?: AddOnId
  history: readonly AddOnRelease[]
}

// In the order of the tab row and of Settings.
export const ADD_ONS = {
  year: {
    label: 'Year',
    help: 'Mid-year and end-of-year reviews, with highlights, starred days and photos.',
    more: 'Day and photo stars work on Day and in photos whether or not this is on.',
    page: { view: 'year', mark: '↶', key: 'Y', unit: 'year', offTo: 'month' },
    history: [{ version: '1.0.0', note: 'Mid-year and end-of-year reviews, with highlights, starred days and a photo album.' }],
  },
  focusMap: {
    label: 'Focus',
    help: 'Map ideas by impact and difficulty.',
    more: 'Focus Map ideas can be planned into a week.',
    page: { view: 'focus', mark: '◎', key: 'F', unit: 'week', offTo: 'week' },
    history: [{ version: '1.0.0', note: 'Sticky notes on an impact × difficulty map, planned into a week.' }],
  },
  contacts: {
    label: 'Contacts',
    help: 'People, birthdays and notes.',
    more: 'Contact birthdays appear on Month and Day.',
    page: { view: 'contacts', mark: '♡', key: 'C', unit: null, offTo: 'month' },
    history: [
      { version: '1.1.0', note: 'Notes start blurred until you open them, with a setting for each section.' },
      { version: '1.0.0', note: 'An address book with an A–Z index; birthdays on Month and Day.' },
    ],
  },
  disc: {
    label: 'DISC colours',
    help: 'Show personality colours on contact cards.',
    within: 'contacts',
    history: [
      { version: '1.1.0', note: 'Starts blurred until you open it.' },
      { version: '1.0.0', note: 'A main and a second colour for each person, with shares you can drag.' },
    ],
  },
  photoLibrary: {
    label: 'Photos',
    help: 'Every photo you have kept, gathered by month.',
    more: 'Reads the photos already on your Day pages. Turning it off hides the page and keeps the photos where they are.',
    page: { view: 'library', mark: '▧', key: 'P', unit: null, offTo: 'month' },
    history: [{ version: '1.0.0', note: 'Every photo you have kept, gathered by month.' }],
  },
  holidays: {
    label: 'Holidays',
    help: 'Vietnamese holidays on Month and Day.',
    more: 'Holidays work offline; use + on a Month day to add your own yearly day.',
    history: [{ version: '1.0.0', note: 'Vietnamese holidays offline, and your own yearly days on Month.' }],
  },
} as const satisfies Record<AddOnId, AddOn>

type Registry = typeof ADD_ONS
type PagedId = { [K in AddOnId]: Registry[K] extends { page: AddOnPage } ? K : never }[AddOnId]
export type AddOnView = Registry[PagedId]['page']['view']

// schema.ts keeps its own list of add-ons with a tab, for saved pins; this stops compiling if the two differ.
export const PAGED_MATCHES_SCHEMA: [PagedId] extends [AddOnTabId] ? ([AddOnTabId] extends [PagedId] ? true : never) : never = true

export type AddOnEntry = AddOn & { id: AddOnId }
export const ADD_ON_LIST: AddOnEntry[] = (Object.keys(ADD_ONS) as AddOnId[]).map((id) => ({ id, ...ADD_ONS[id] }))

/** An add-on with a page of its own, as the tab row and the “…” menu show it. */
export type AddOnTab = Omit<AddOnPage, 'view'> & { id: AddOnTabId; view: AddOnView; label: string }
export const ADD_ON_TABS: AddOnTab[] = ADD_ON_LIST.flatMap((a) => (a.page ? [{ ...a.page, id: a.id as AddOnTabId, view: a.page.view as AddOnView, label: a.label }] : []))

export const versionOf = (id: AddOnId) => ADD_ONS[id].history[0].version

/** The on/off gate. An add-on that lives within another is off while that one is off. */
export function addOnOn(settings: Pick<Settings, 'modules'>, id: AddOnId): boolean {
  const within = (ADD_ONS[id] as AddOn).within
  return settings.modules[id] && (!within || settings.modules[within])
}

export const addOnTabOf = (view: string): AddOnTab | undefined => ADD_ON_TABS.find((t) => t.view === view)

/** Core pages are always open; an add-on's page only while the add-on is on. */
export function viewOpen(settings: Pick<Settings, 'modules'>, view: string): boolean {
  const tab = addOnTabOf(view)
  return !tab || addOnOn(settings, tab.id)
}
