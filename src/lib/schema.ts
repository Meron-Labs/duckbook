// Planner data shape, defaults, and a non-destructive validator.
// Shared by the browser app and the local server, so it must stay free of DOM, React, and Node imports.

import { itemId } from './tree.ts'

export type Quadrant = 'A' | 'B' | 'C' | 'D'

export interface Goal { text: string; done: boolean }
export interface ReviewQuestion { id: string; text: string }
export interface ReviewAnswer extends ReviewQuestion { notes: string; removed: boolean }
export interface YearReview { questions: ReviewAnswer[] }
export interface YearReviewDefaults { questions: ReviewQuestion[] | null }

export interface MonthData {
  /** Explicit manual choice; absent pages follow the automatic past-page setting. */
  locked?: boolean
  theme: string
  goals: Goal[]
  cells: Record<string, string>
  moods: Record<string, number>
  notes: string
  /** A day's own word size, where it differs from settings.monthSize. Absent when there are none. */
  sizes?: Record<string, number>
}

/** `ideaId` links a task back to the Focus Map idea it came from. */
export interface WeekTask { id: string; text: string; q: Quadrant | null; done: boolean; ideaId?: string }
export interface Habit { id: string; name: string; days: boolean[] }
export interface Reflection { checkin: string; success: string; lesson: string; future: string; more: string; reviewed: boolean }

export interface WeekData {
  /** Explicit manual choice; absent pages follow the automatic past-page setting. */
  locked?: boolean
  goal: string
  notes: string
  tasks: WeekTask[]
  habits: Habit[]
  selfCare: string
  reflection: Reflection
}

export interface DayTask { id: string; text: string; estimate: number; pomos: number; done: boolean; weekTaskId?: string }

/**
 * A kept photo: sha256 names of its full-size and thumbnail JPEG files, and the full size in pixels.
 * `title` is written on the white strip under the polaroid; `description` is a caption shown under
 * the photo in the viewer. Both are absent when empty, so photos without them are stored as before.
 * `starred` marks a photo for the year's album. It is absent unless starred.
 */
export interface DayPhoto { full: string; thumb: string; w: number; h: number; title?: string; description?: string; starred?: true }
export const MAX_DAY_PHOTOS = 3
export const MAX_PHOTO_TITLE = 30
export const MAX_PHOTO_DESCRIPTION = 280
/** A caption may be written on at most four lines; later lines are folded into the fourth. */
export const MAX_PHOTO_LINES = 4
export const PHOTO_ID = /^[0-9a-f]{64}$/

/** Cut to `max` code points, never between the two halves of an emoji (which would leave a lone surrogate). */
export const cutText = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** A title is one line: whitespace runs become one space, the ends are trimmed, then it is cut. */
export const photoTitle = (text: string) => cutText(text.replace(/\s+/g, ' ').trim(), MAX_PHOTO_TITLE)

/** Normalise line endings and fold anything past the fourth line into it, joined with a space. */
export const foldPhotoLines = (text: string) => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length <= MAX_PHOTO_LINES) return lines.join('\n')
  const tail = lines
    .slice(MAX_PHOTO_LINES - 1)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
  return [...lines.slice(0, MAX_PHOTO_LINES - 1), tail].join('\n')
}

/** A description keeps its lines (up to four); only the ends are trimmed, then it is cut. */
export const photoDescription = (text: string) => cutText(foldPhotoLines(text.trim()), MAX_PHOTO_DESCRIPTION)

export interface DayData {
  /** Explicit manual choice; absent pages follow the automatic past-page setting. */
  locked?: boolean
  grateful: string
  tasks: DayTask[]
  notes: string
  sentence: string
  /** Absent when there are none, so days without photos are stored exactly as before. */
  photos?: DayPhoto[]
  /** A starred day is listed in the year's highlights. Absent unless starred. */
  starred?: true
}

/** Add-ons with a page of their own, which can hold a tab in the top bar. */
export type AddOnTabId = 'year' | 'focusMap' | 'contacts' | 'photoLibrary'

export interface Settings {
  ink: 'serif' | 'hand'
  focusMin: number
  breakMin: number
  /** Optional modules. Turning one off hides it; its data is kept. */
  modules: { focusMap: boolean; contacts: boolean; holidays: boolean; disc: boolean; year: boolean; photoLibrary: boolean }
  /** The word size Month day cells start at, before they shrink to fit. */
  monthSize: number
  /** Copy the plan from the last week that has one when a new week begins. */
  autoCopyWeek: boolean
  /** Monday of the latest week the automatic copy is finished with, so it runs once per week on any device. */
  autoCopiedWeek: string | null
  /** Lock past day, week and month pages unless the user explicitly unlocked that page. */
  autoLockPast: boolean
  /** Add-ons whose tab is hidden from the top bar. Empty means every enabled add-on shows its tab. */
  unpinnedAddOns: Partial<Record<AddOnTabId, true>>
}

export type IdeaStatus = 'idea' | 'doing' | 'done'

/**
 * Focus Map idea, and the single source of truth for its work item once planned.
 * x: 0 = hard (left) … 1 = easy (right); y: 0 = low impact (bottom) … 1 = high (top). null = in the tray.
 * `date` is an optional planned day (YYYY-MM-DD).
 */
export interface Idea { id: string; text: string; x: number | null; y: number | null; status: IdeaStatus; date: string | null; createdAt: string }
export interface FocusData { ideas: Idea[] }

/**
 * A note for a stretch of days, drawn as a line across the month calendar. It may cross months.
 * `at` is the day (within start…end) where its words sit on the line.
 */
export interface Span { id: string; start: string; end: string; text: string; at: string }
export interface SpansData { spans: Span[] }

export type Gender = 'female' | 'male' | 'other' | ''

export type DiscType = 'D' | 'I' | 'S' | 'C'
export type DiscMix = Partial<Record<DiscType, number>>

/**
 * A person in the Contacts add-on. A birthday may be partial: day and month without a year, or none.
 * `disc` holds the share of each DISC type picked for them; the largest is their main one. Shares add
 * to 100 when written here, but edits merged from two devices may not, so they are read as proportions.
 */
export interface Contact { id: string; name: string; gender: Gender; day: number | null; month: number | null; year: number | null; disc: DiscMix; notes: string }
export interface ContactsData { people: Contact[] }

/** A day to remember every year (an anniversary, a family day). */
export interface Occasion { id: string; name: string; day: number; month: number }
export interface OccasionsData { days: Occasion[] }

export interface State {
  version: typeof SCHEMA_VERSION
  yearReviews: Record<string, YearReview>
  yearReviewDefaults: YearReviewDefaults
  months: Record<string, MonthData>
  weeks: Record<string, WeekData>
  days: Record<string, DayData>
  focus: FocusData
  spans: SpansData
  contacts: ContactsData
  occasions: OccasionsData
  settings: Settings
}

/**
 * The data format written to the database (meta `schema_version`), to State (`version`) and to an
 * export file (`formatVersion`). Builds before this one read only 1 and refuse anything higher.
 * 3 = pages may hold what 0.1.2 and earlier would drop without a word (year reviews, day and photo
 * stars, page locks, newer settings), so those builds must refuse the database, an export and a
 * browser-notebook copy instead. 2 is skipped: the scrapbook branch wrote 2 for pages of its own.
 */
export const SCHEMA_VERSION = 3

/** Formats this build reads: the original one and its own. 2 means scrapbook pages and is refused. */
export const readableFormat = (v: unknown) => v === 1 || v === SCHEMA_VERSION

/**
 * What the browser and server must agree on. Bump whenever a page shape or key changes, so a
 * browser with new code refuses to save through a server still running old code (which would
 * reject or silently drop new fields). 2 = Focus Map page, settings.modules, WeekTask.ideaId.
 * 3 = idea status and planned date. 4 = spans page (notes for a range of days). 5 = day photos.
 * 6 = a save of a page that moved on is merged and returned (`merged`), which the page must show.
 * 7 = contacts and occasions pages, settings.modules.contacts, .holidays and .disc, settings.monthSize, MonthData.sizes.
 * 9 = settings.autoCopyWeek and .autoCopiedWeek, day photo title and description. 8 is skipped: another
 * branch's build uses it, and equal levels would pass the handshake while that server dropped these fields.
 * 9 is not released (0.1.1 is 7), so the photo fields join it rather than taking a new level.
 * 10 = mid-year and end-of-year review documents and synced default questions.
 * 11 = day and photo stars, manual page locks and synced automatic past-page setting, settings.modules.year (the Year add-on),
 * which add-ons keep a tab in the top bar, and the Photo Library flag. A 10 server from before these fields would drop them on save, so it must refuse.
 * 12 = pages keep fields this version does not know (a retired add-on's switch and pin, a newer build's
 * field), and a save carries them forward; an 11 server would strip them, so it must refuse.
 */
export const API_LEVEL = 12

/**
 * What the sync routes mean, so a page newer than the server still running can tell sync is not ready
 * while editing goes on (a sync change alone does not change API_LEVEL, which would stop every save).
 * Absent = before pausing: turning sync off forgot the notebook, and nothing checked the Drive.
 * 2 = pause and resume, the Drive check, sign-out results, and the stopping state.
 * 3 = the Drive check on every sync (not once per sign-in), setup tied to the Drive that was looked at
 * (inspect says which, join must carry it back), and setup that Pause and Sign out wait for. A server at
 * level 2 lacks these checks, so a current page must not sign in, set up or sync through it.
 */
export const SYNC_API_LEVEL = 3

export const emptyYearReviewDefaults = (): YearReviewDefaults => ({ questions: null })

export const emptyMonth = (): MonthData => ({
  theme: '',
  goals: [0, 1, 2].map(() => ({ text: '', done: false })),
  cells: {},
  moods: {},
  notes: '',
})

export const emptyWeek = (): WeekData => ({
  goal: '',
  notes: '',
  tasks: [],
  habits: [],
  selfCare: '',
  reflection: { checkin: '', success: '', lesson: '', future: '', more: '', reviewed: false },
})

export const emptyDay = (): DayData => ({ grateful: '', tasks: [], notes: '', sentence: '' })

export const MONTH_SIZE = 15
export const MONTH_SIZE_MIN = 11
export const MONTH_SIZE_MAX = 28

export const defaultSettings = (): Settings => ({ ink: 'serif', focusMin: 25, breakMin: 5, modules: { focusMap: false, contacts: false, holidays: false, disc: false, year: false, photoLibrary: false }, monthSize: MONTH_SIZE, autoCopyWeek: false, autoCopiedWeek: null, autoLockPast: false, unpinnedAddOns: {} })

export const emptyFocus = (): FocusData => ({ ideas: [] })

export const emptySpans = (): SpansData => ({ spans: [] })

export const emptyContacts = (): ContactsData => ({ people: [] })

export const emptyOccasions = (): OccasionsData => ({ days: [] })

export const emptyState = (): State => ({ version: SCHEMA_VERSION, yearReviews: {}, yearReviewDefaults: emptyYearReviewDefaults(), months: {}, weeks: {}, days: {}, focus: emptyFocus(), spans: emptySpans(), contacts: emptyContacts(), occasions: emptyOccasions(), settings: defaultSettings() })

// ───────── documents: how State is stored, one row per page ─────────

export type DocKind = 'yearReview' | 'yearReviewDefaults' | 'month' | 'week' | 'day' | 'settings' | 'focus' | 'spans' | 'contacts' | 'occasions'

/** Pages that always exist in State with a default value, whether or not they were ever saved. */
export const SINGLETONS = ['settings', 'focus', 'spans', 'contacts', 'occasions', 'yearReviewDefaults'] as const
export interface Doc { key: string; value: unknown }

/**
 * Every per-kind switch ends here. A kind added to DocKind without its own case is a type error,
 * and a value that is not a known kind at run time is an error, never written into another page.
 */
export function unhandledKind(kind: never): never {
  throw new Error(`No handling for page kind "${String(kind)}".`)
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
export const validReviewKey = (key: string) => /^(19\d{2}|2\d{3})-(06|12)$/.test(key)

export const validDayKey = (k: string) => {
  if (!DAY_KEY.test(k)) return false
  const [y, m, d] = k.split('-').map(Number)
  // Half-typed dates from a date field (0002-10-22, 0202-…) are not real planner days.
  if (y < 1900 || y > 2999) return false
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

/** "month:2026-10" → ['month', '2026-10']; null if the key is not a valid document key. */
export function parseDocKey(key: string): [DocKind, string] | null {
  if ((SINGLETONS as readonly string[]).includes(key)) return [key as DocKind, '']
  const [kind, id] = key.split(':')
  if (kind === 'yearReview' && validReviewKey(id ?? '') && key === `yearReview:${id}`) return ['yearReview', id]
  if (kind === 'month' && MONTH_KEY.test(id ?? '')) return ['month', id]
  if ((kind === 'week' || kind === 'day') && validDayKey(id ?? '')) return [kind, id]
  return null
}

export function stateToDocs(s: State): Doc[] {
  // Written once used, so older backups and exports stay identical; a page holding fields this
  // version does not know counts as used, or exports, imports and copies would leave it out.
  const used = (key: string, value: unknown, known: boolean) => (known || unknownFields(value, knownOnly(key, value)).length ? [{ key, value }] : [])
  return [
    ...Object.entries(s.yearReviews).map(([k, v]) => ({ key: `yearReview:${k}`, value: v })),
    ...used('yearReviewDefaults', s.yearReviewDefaults, s.yearReviewDefaults.questions !== null),
    ...Object.entries(s.months).map(([k, v]) => ({ key: `month:${k}`, value: v })),
    ...Object.entries(s.weeks).map(([k, v]) => ({ key: `week:${k}`, value: v })),
    ...Object.entries(s.days).map(([k, v]) => ({ key: `day:${k}`, value: v })),
    { key: 'settings', value: s.settings },
    ...used('focus', s.focus, s.focus.ideas.length > 0),
    ...used('spans', s.spans, s.spans.spans.length > 0),
    ...used('contacts', s.contacts, s.contacts.people.length > 0),
    ...used('occasions', s.occasions, s.occasions.days.length > 0),
  ]
}

/**
 * Ideas from before states existed carry no `status`: read it as Completed when every planned copy
 * is done, otherwise Idea. Derived on read, never written back on its own.
 */
export function withIdeaStatus(s: State): State {
  dedupeWeekTasks(s)
  if (!s.focus.ideas.some((i) => !i.status)) return s
  const tasks = Object.values(s.weeks).flatMap((w) => w.tasks)
  s.focus = {
    ...s.focus,
    ideas: s.focus.ideas.map((i) => {
      if (i.status) return i
      const linked = tasks.filter((t) => t.ideaId === i.id)
      return { ...i, status: linked.length && linked.every((t) => t.done) ? 'done' : 'idea', date: i.date ?? null }
    }),
  }
  return s
}

/**
 * A task id should live in one week. If an interrupted move ever left it in two, show it once:
 * in the week of its idea's planned date if that is one of them, otherwise the latest week.
 */
function dedupeWeekTasks(s: State) {
  const where = new Map<string, string[]>()
  for (const [monday, w] of Object.entries(s.weeks)) for (const t of w.tasks) where.set(t.id, [...(where.get(t.id) ?? []), monday])
  for (const [id, mondays] of where) {
    if (mondays.length < 2) continue
    const task = s.weeks[mondays[0]].tasks.find((t) => t.id === id)!
    const date = task.ideaId ? s.focus.ideas.find((i) => i.id === task.ideaId)?.date : null
    const preferred = date ? mondays.find((m) => m === weekMonday(date)) : undefined
    const keep = preferred ?? [...mondays].sort().pop()!
    for (const m of mondays) if (m !== keep) s.weeks[m] = { ...s.weeks[m], tasks: s.weeks[m].tasks.filter((t) => t.id !== id) }
  }
}

const weekMonday = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7))
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/**
 * Kinds whose pages docsToState works out partly from other pages: an older idea's state from its
 * week tasks, and a week task left in two weeks shown in one. Such a page can read differently
 * while its own revision stays the same.
 */
export const DERIVED_KINDS: readonly DocKind[] = ['focus', 'week']

/** Assemble State from already-validated documents. */
export function docsToState(docs: Doc[]): State {
  const s = emptyState()
  for (const { key, value } of docs) {
    const p = parseDocKey(key)
    if (!p) continue
    const [kind, id] = p
    switch (kind) {
      case 'yearReview': s.yearReviews[id] = value as YearReview; break
      case 'yearReviewDefaults': s.yearReviewDefaults = value as YearReviewDefaults; break
      case 'month': s.months[id] = value as MonthData; break
      case 'week': s.weeks[id] = value as WeekData; break
      case 'day': s.days[id] = value as DayData; break
      case 'focus': s.focus = value as FocusData; break
      case 'spans': s.spans = value as SpansData; break
      case 'contacts': s.contacts = value as ContactsData; break
      case 'occasions': s.occasions = value as OccasionsData; break
      // Settings saved by older versions lack newer fields; fill them with defaults.
      case 'settings': s.settings = settings(new Ctx(false), isObj(value) ? value : {}); break
      default: unhandledKind(kind)
    }
  }
  return withIdeaStatus(s)
}

// ───────── validation ─────────

export class SchemaError extends Error {}

/**
 * A save refused because the page holds what this version cannot put back in place (a newer build
 * changed it). Only that page is refused; the rest of the save goes through.
 */
export class NewerPageError extends SchemaError {
  key: string
  constructor(key: string, detail: string) {
    super(detail)
    this.key = key
  }
}

export interface Quarantined { path: string; value: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Collects repairs while normalizing. In lenient mode (imports) values that don't fit are set aside in
 * `quarantine` so no user text is silently lost. In strict mode (live saves) any repair is an error.
 */
class Ctx {
  issues: string[] = []
  quarantine: Quarantined[] = []
  strict: boolean
  /** Off only to see a page as this version alone knows it (to tell which fields are unknown). */
  keepUnknown = true
  constructor(strict: boolean) {
    this.strict = strict
  }
  park(path: string, value: unknown, why: string) {
    if (this.strict) throw new SchemaError(`${path}: ${why}`)
    this.quarantine.push({ path, value })
    this.issues.push(`${path}: ${why}; kept aside.`)
  }
  str(v: unknown, path: string): string {
    if (typeof v === 'string') return v
    if (v === undefined || v === null) return ''
    if (!this.strict && (typeof v === 'number' || typeof v === 'boolean')) return String(v)
    this.park(path, v, 'expected text')
    return ''
  }
  list(v: unknown, path: string): unknown[] {
    if (Array.isArray(v)) return v
    if (v !== undefined && v !== null) this.park(path, v, 'expected a list')
    return []
  }
  record(v: unknown, path: string): Record<string, unknown> {
    if (isObj(v)) return v
    if (v !== undefined && v !== null) this.park(path, v, 'expected a record')
    return {}
  }
}

const bool = (v: unknown) => v === true

// ───────── fields this version does not know ─────────
//
// A field another version wrote (a newer build, a retired add-on) is kept where it is, as it is, so
// saving, syncing, backing up, exporting and restoring never remove what this version cannot show.
// It must be storable and syncable as is (the same limits sync puts on a change); otherwise it is set
// aside in quarantine, visibly, like any other value that does not fit.

/** A field name sync accepts, without the `@` sync uses for its own entries. */
const FIELD_NAME = /^(?:[A-Za-z][A-Za-z0-9_-]{0,40}|\d{4}-\d{2}-\d{2})$/
const MAX_SYNC_DEPTH = 8

function keepable(v: unknown, depth: number): boolean {
  if (depth > MAX_SYNC_DEPTH) return false
  if (v === null || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v === 'string') return v.length <= 200_000
  if (Array.isArray(v)) {
    if (v.length > 1000) return false
    const ids = v.map(itemId)
    if (v.length && ids.every((x) => x !== null)) {
      // A keyed list also stores its order, one level down, by these ids.
      if (depth + 1 > MAX_SYNC_DEPTH || new Set(ids).size !== ids.length || ids.some((x) => x!.length > 100)) return false
    }
    return v.every((x) => keepable(x, depth + 1))
  }
  if (isObj(v)) return Object.entries(v).every(([k, x]) => x === undefined || (FIELD_NAME.test(k) && keepable(x, depth + 1)))
  return false
}

/** The entries of `raw` not in `known`, at `depth` levels inside the page, kept as they are. */
function unknownOf(c: Ctx, raw: Record<string, unknown>, known: readonly string[], p: string, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!c.keepUnknown) return out
  for (const [k, v] of Object.entries(raw)) {
    if (known.includes(k) || v === undefined) continue
    if (FIELD_NAME.test(k) && keepable(v, depth + 1)) out[k] = v
    else c.park(`${p}.${k}`, v, 'a field this version does not know, in a form it cannot keep')
  }
  return out
}
const num = (v: unknown, lo: number, hi: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt
/** Missing ids get a deterministic one from the item's path, so the browser and server agree when verifying. */
const pathId = (path: string) => {
  let h = 5381
  for (let i = 0; i < path.length; i++) h = ((h * 33) ^ path.charCodeAt(i)) >>> 0
  return `p${h.toString(36)}`
}
const id = (v: unknown, path: string) => (typeof v === 'string' && v ? v : pathId(path))

function reviewQuestions(c: Ctx, raw: unknown, p: string, answers: boolean): ReviewAnswer[] {
  const seen = new Set<string>()
  return c.list(raw, p).flatMap((item, i) => {
    const at = `${p}.${i}`
    if (!isObj(item)) { c.park(at, item, 'unrecognized question'); return [] }
    let key = id(item.id, at)
    if (typeof item.id !== 'string' || !item.id || item.id.length > 100 || seen.has(key)) {
      c.park(`${at}.id`, item.id ?? null, 'missing, duplicate question id, or id longer than 100 characters')
      key = pathId(at)
      while (seen.has(key)) key += '_'
    }
    seen.add(key)
    if (answers && typeof item.removed !== 'boolean') c.park(`${at}.removed`, item.removed ?? null, 'expected a boolean')
    const known = answers ? { id: key, text: c.str(item.text, `${at}.text`), notes: c.str(item.notes, `${at}.notes`), removed: item.removed === true } : { id: key, text: c.str(item.text, `${at}.text`) }
    return [{ ...known, ...unknownOf(c, item, Object.keys(known), at, 2) } as ReviewAnswer]
  })
}

function yearReview(c: Ctx, v: Record<string, unknown>, p: string): YearReview {
  return { questions: reviewQuestions(c, v.questions, `${p}.questions`, true), ...unknownOf(c, v, ['questions'], p, 0) }
}

function yearReviewDefaults(c: Ctx, v: Record<string, unknown>, p: string): YearReviewDefaults {
  return { questions: v.questions == null ? null : reviewQuestions(c, v.questions, `${p}.questions`, false), ...unknownOf(c, v, ['questions'], p, 0) }
}

/** A missing manual choice follows auto-lock; false records an explicit unlock. */
function pageLock(c: Ctx, v: unknown, path: string): { locked?: boolean } {
  if (v === undefined || v === null) return {}
  if (typeof v === 'boolean') return { locked: v }
  c.park(path, v, 'expected a boolean')
  return {}
}

function month(c: Ctx, m: Record<string, unknown>, p: string): MonthData {
  const goals = c.list(m.goals, `${p}.goals`).map((g, i) =>
    isObj(g) ? { text: c.str(g.text, `${p}.goals.${i}.text`), done: bool(g.done), ...unknownOf(c, g, ['text', 'done'], `${p}.goals.${i}`, 2) } : { text: c.str(g, `${p}.goals.${i}`), done: false },
  )
  while (goals.length < 3) goals.push({ text: '', done: false })
  const cells: Record<string, string> = {}
  for (const [d, t] of Object.entries(c.record(m.cells, `${p}.cells`))) cells[d] = c.str(t, `${p}.cells.${d}`)
  const moods: Record<string, number> = {}
  for (const [d, v] of Object.entries(c.record(m.moods, `${p}.moods`))) {
    if (typeof v === 'number' && v >= 1 && v <= 5) moods[d] = Math.round(v)
    else c.park(`${p}.moods.${d}`, v, 'mood out of range')
  }
  const sizes: Record<string, number> = {}
  for (const [d, v] of Object.entries(c.record(m.sizes, `${p}.sizes`))) {
    if (typeof v === 'number' && Number.isInteger(v) && v >= MONTH_SIZE_MIN && v <= MONTH_SIZE_MAX) sizes[d] = v
    else c.park(`${p}.sizes.${d}`, v, 'size out of range')
  }
  return { ...pageLock(c, m.locked, `${p}.locked`), theme: c.str(m.theme, `${p}.theme`), goals, cells, moods, notes: c.str(m.notes, `${p}.notes`), ...(Object.keys(sizes).length ? { sizes } : {}), ...unknownOf(c, m, MONTH_FIELDS, p, 0) }
}

const MONTH_FIELDS = ['locked', 'theme', 'goals', 'cells', 'moods', 'notes', 'sizes']
const WEEK_FIELDS = ['locked', 'goal', 'notes', 'selfCare', 'tasks', 'habits', 'reflection']
const DAY_FIELDS = ['locked', 'grateful', 'notes', 'sentence', 'tasks', 'photos', 'starred']

function week(c: Ctx, w: Record<string, unknown>, p: string): WeekData {
  const r = c.record(w.reflection, `${p}.reflection`)
  return {
    ...pageLock(c, w.locked, `${p}.locked`),
    goal: c.str(w.goal, `${p}.goal`),
    notes: c.str(w.notes, `${p}.notes`),
    selfCare: c.str(w.selfCare, `${p}.selfCare`),
    tasks: c.list(w.tasks, `${p}.tasks`).flatMap((t, i) => {
      if (!isObj(t)) {
        c.park(`${p}.tasks.${i}`, t, 'unrecognized task')
        return []
      }
      const q = t.q === 'A' || t.q === 'B' || t.q === 'C' || t.q === 'D' ? t.q : null
      const task: WeekTask = { id: id(t.id, `${p}.tasks.${i}`), text: c.str(t.text, `${p}.tasks.${i}.text`), q, done: bool(t.done) }
      if (typeof t.ideaId === 'string' && t.ideaId) task.ideaId = t.ideaId
      return [{ ...task, ...unknownOf(c, t, ['id', 'text', 'q', 'done', 'ideaId'], `${p}.tasks.${i}`, 2) }]
    }),
    habits: c.list(w.habits, `${p}.habits`).flatMap((h, i) => {
      if (!isObj(h)) {
        c.park(`${p}.habits.${i}`, h, 'unrecognized habit')
        return []
      }
      const days = Array.from({ length: 7 }, (_, d) => bool(Array.isArray(h.days) ? h.days[d] : false))
      return [{ id: id(h.id, `${p}.habits.${i}`), name: c.str(h.name, `${p}.habits.${i}.name`), days, ...unknownOf(c, h, ['id', 'name', 'days'], `${p}.habits.${i}`, 2) }]
    }),
    reflection: {
      checkin: c.str(r.checkin, `${p}.reflection.checkin`),
      success: c.str(r.success, `${p}.reflection.success`),
      lesson: c.str(r.lesson, `${p}.reflection.lesson`),
      future: c.str(r.future, `${p}.reflection.future`),
      more: c.str(r.more, `${p}.reflection.more`),
      reviewed: bool(r.reviewed),
      ...unknownOf(c, r, ['checkin', 'success', 'lesson', 'future', 'more', 'reviewed'], `${p}.reflection`, 1),
    },
    ...unknownOf(c, w, WEEK_FIELDS, p, 0),
  }
}

function day(c: Ctx, d: Record<string, unknown>, p: string): DayData {
  return {
    ...pageLock(c, d.locked, `${p}.locked`),
    grateful: c.str(d.grateful, `${p}.grateful`),
    notes: c.str(d.notes, `${p}.notes`),
    sentence: c.str(d.sentence, `${p}.sentence`),
    tasks: c.list(d.tasks, `${p}.tasks`).flatMap((t, i) => {
      if (!isObj(t)) {
        c.park(`${p}.tasks.${i}`, t, 'unrecognized task')
        return []
      }
      const task: DayTask = {
        id: id(t.id, `${p}.tasks.${i}`),
        text: c.str(t.text, `${p}.tasks.${i}.text`),
        estimate: num(t.estimate, 1, 10, 1),
        pomos: num(t.pomos, 0, 10, 0),
        done: bool(t.done),
      }
      if (typeof t.weekTaskId === 'string') task.weekTaskId = t.weekTaskId
      return [{ ...task, ...unknownOf(c, t, ['id', 'text', 'estimate', 'pomos', 'done', 'weekTaskId'], `${p}.tasks.${i}`, 2) }]
    }),
    ...dayPhotos(c, d.photos, `${p}.photos`),
    ...starOf(c, d.starred, `${p}.starred`),
    ...unknownOf(c, d, DAY_FIELDS, p, 0),
  }
}

/** A star is kept only while it is on, so an unstarred page is stored exactly as before. */
function starOf(c: Ctx, v: unknown, path: string): { starred?: true } {
  if (v === undefined || v === null || v === false) return {}
  if (v === true) return { starred: true }
  c.park(path, v, 'expected yes or no')
  return {}
}

function dayPhotos(c: Ctx, v: unknown, p: string): { photos?: DayPhoto[] } {
  const photos: DayPhoto[] = []
  c.list(v, p).forEach((ph, i) => {
    if (!isObj(ph) || typeof ph.full !== 'string' || typeof ph.thumb !== 'string' || !PHOTO_ID.test(ph.full) || !PHOTO_ID.test(ph.thumb)) {
      c.park(`${p}.${i}`, ph, 'not a photo reference')
    } else if (photos.length >= MAX_DAY_PHOTOS) {
      c.park(`${p}.${i}`, ph, `more than ${MAX_DAY_PHOTOS} photos`)
    } else {
      const photo: DayPhoto = { full: ph.full, thumb: ph.thumb, w: num(ph.w, 1, 100_000, 1), h: num(ph.h, 1, 100_000, 1) }
      // A title or description that is only space is empty, and empty fields are not stored.
      const title = photoTitle(c.str(ph.title, `${p}.${i}.title`))
      const description = photoDescription(c.str(ph.description, `${p}.${i}.description`))
      if (title) photo.title = title
      if (description) photo.description = description
      Object.assign(photo, starOf(c, ph.starred, `${p}.${i}.starred`), unknownOf(c, ph, PHOTO_FIELDS, `${p}.${i}`, 2))
      photos.push(photo)
    }
  })
  return photos.length ? { photos } : {}
}

const PHOTO_FIELDS = ['full', 'thumb', 'w', 'h', 'title', 'description', 'starred']

/**
 * The media files each kind of page refers to. Cleanup, sync and the browser-notebook copy all read
 * references through this, and every kind must be listed, so a new kind declares its files here
 * before any of them can be deleted or left behind.
 */
const MEDIA: Record<DocKind, (v: Record<string, unknown>) => string[]> = {
  day: (v) => (Array.isArray(v.photos) ? v.photos : []).flatMap((ph) => (isObj(ph) ? [ph.full, ph.thumb].filter((x): x is string => typeof x === 'string') : [])),
  yearReview: () => [],
  yearReviewDefaults: () => [],
  month: () => [],
  week: () => [],
  settings: () => [],
  focus: () => [],
  spans: () => [],
  contacts: () => [],
  occasions: () => [],
}

/** Any value anywhere in a page this build cannot read that could name a photo file. */
function anyPhotoIds(v: unknown, out: Set<string>) {
  if (typeof v === 'string') {
    if (PHOTO_ID.test(v)) out.add(v)
  } else if (Array.isArray(v)) for (const x of v) anyPhotoIds(x, out)
  else if (isObj(v)) for (const x of Object.values(v)) anyPhotoIds(x, out)
}

/**
 * Every photo file a set of pages refers to (for cleaning up files nothing needs any more). With
 * `declared`, only the files the page kinds declare (MEDIA), which must exist: a name found in data
 * this version does not know may not be a photo at all, so it is kept and copied where present, never required.
 */
export function photoRefs(docs: Doc[], declared = false): Set<string> {
  const out = new Set<string>()
  for (const d of docs) {
    const p = parseDocKey(d.key)
    if (!p) {
      if (!declared) anyPhotoIds(d.value, out)
    } else if (isObj(d.value)) {
      for (const id of MEDIA[p[0]](d.value)) out.add(id)
      // A field this version does not know may name a photo too.
      if (!declared) for (const f of unknownFields(d.value, knownOnly(d.key, d.value))) anyPhotoIds(f.value, out)
    }
  }
  return out
}

const ADD_ON_TAB_IDS: AddOnTabId[] = ['year', 'focusMap', 'contacts', 'photoLibrary']
const MODULE_IDS = Object.keys(defaultSettings().modules)
const SETTINGS_FIELDS = Object.keys(defaultSettings())

/**
 * Settings, with every newer field at its default. A switch or a hidden tab this version does not
 * know (a retired or renamed add-on, a newer one) is kept as it is, so it is there if the add-on returns.
 */
function settings(c: Ctx, s: Record<string, unknown>, p = 'settings'): Settings {
  const d = defaultSettings()
  const m = isObj(s.modules) ? s.modules : {}
  const unpinned: Record<string, unknown> = {}
  if (Array.isArray(s.unpinnedAddOns)) {
    for (const id of s.unpinnedAddOns) {
      if (ADD_ON_TAB_IDS.includes(id as AddOnTabId)) unpinned[id as string] = true
      else if (c.keepUnknown && typeof id === 'string' && FIELD_NAME.test(id)) unpinned[id] = true
      else if (c.keepUnknown) c.park(`${p}.unpinnedAddOns`, id, 'a hidden tab this version cannot keep')
    }
  } else if (isObj(s.unpinnedAddOns)) {
    for (const id of ADD_ON_TAB_IDS) if (s.unpinnedAddOns[id] === true) unpinned[id] = true
    Object.assign(unpinned, unknownOf(c, s.unpinnedAddOns, ADD_ON_TAB_IDS, `${p}.unpinnedAddOns`, 1))
  }
  return {
    ink: s.ink === 'hand' ? 'hand' : 'serif',
    focusMin: num(s.focusMin, 1, 120, d.focusMin),
    breakMin: num(s.breakMin, 1, 60, d.breakMin),
    modules: { focusMap: bool(m.focusMap), contacts: bool(m.contacts), holidays: bool(m.holidays), disc: bool(m.disc), year: bool(m.year), photoLibrary: bool(m.photoLibrary), ...unknownOf(c, m, MODULE_IDS, `${p}.modules`, 1) },
    monthSize: num(s.monthSize, MONTH_SIZE_MIN, MONTH_SIZE_MAX, d.monthSize),
    autoCopyWeek: bool(s.autoCopyWeek),
    autoCopiedWeek: typeof s.autoCopiedWeek === 'string' && validDayKey(s.autoCopiedWeek) ? s.autoCopiedWeek : null,
    autoLockPast: bool(s.autoLockPast),
    unpinnedAddOns: unpinned as Settings['unpinnedAddOns'],
    ...unknownOf(c, s, SETTINGS_FIELDS, p, 0),
  }
}

/** A missing status stays missing (derived on read); a wrong one is refused on save, set aside on import. */
function ideaStatus(c: Ctx, v: unknown, path: string): { status?: IdeaStatus } {
  if (v === undefined || v === null) return {}
  if (v === 'idea' || v === 'doing' || v === 'done') return { status: v }
  c.park(path, v, 'unknown state')
  return {}
}

function ideaDate(c: Ctx, v: unknown, path: string): string | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v === 'string' && validDayKey(v)) return v
  c.park(path, v, 'not a valid date')
  return null
}

const coord = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000 : null)

function focus(c: Ctx, f: Record<string, unknown>, p: string): FocusData {
  return {
    ideas: c.list(f.ideas, `${p}.ideas`).flatMap((it, i) => {
      if (!isObj(it)) {
        c.park(`${p}.ideas.${i}`, it, 'unrecognized idea')
        return []
      }
      const x = coord(it.x)
      const y = coord(it.y)
      const placed = x !== null && y !== null
      return [
        {
          id: id(it.id, `${p}.ideas.${i}`),
          text: c.str(it.text, `${p}.ideas.${i}.text`),
          x: placed ? x : null,
          y: placed ? y : null,
          // Ideas saved before states existed have none; it is derived from their tasks when read
          // (see withIdeaStatus), so validation must not invent one here.
          ...ideaStatus(c, it.status, `${p}.ideas.${i}.status`),
          date: ideaDate(c, it.date, `${p}.ideas.${i}.date`),
          createdAt: typeof it.createdAt === 'string' ? it.createdAt : '',
          ...unknownOf(c, it, ['id', 'text', 'x', 'y', 'status', 'date', 'createdAt'], `${p}.ideas.${i}`, 2),
        } as Idea,
      ]
    }),
    ...unknownOf(c, f, ['ideas'], p, 0),
  }
}

function spans(c: Ctx, f: Record<string, unknown>, p: string): SpansData {
  return {
    spans: c.list(f.spans, `${p}.spans`).flatMap((it, i) => {
      const q = `${p}.spans.${i}`
      if (!isObj(it) || typeof it.start !== 'string' || typeof it.end !== 'string' || !validDayKey(it.start) || !validDayKey(it.end) || it.start > it.end) {
        c.park(q, it, 'not a range of days')
        return []
      }
      const at = typeof it.at === 'string' && it.at >= it.start && it.at <= it.end ? it.at : null
      if (at === null && it.at !== undefined) c.park(`${q}.at`, it.at, 'outside its range')
      return [{ id: id(it.id, q), start: it.start, end: it.end, text: c.str(it.text, `${q}.text`), at: at ?? it.start, ...unknownOf(c, it, ['id', 'start', 'end', 'text', 'at'], q, 2) }]
    }),
    ...unknownOf(c, f, ['spans'], p, 0),
  }
}

const GENDERS: Gender[] = ['female', 'male', 'other', '']

/** A day of a month, or null. Checked against a leap year, so 29 Feb is a real birthday. */
function dayOfMonth(day: unknown, month: unknown): [number, number] | null {
  if (!Number.isInteger(day) || !Number.isInteger(month)) return null
  const d = day as number
  const m = month as number
  if (m < 1 || m > 12 || d < 1) return null
  return d <= new Date(2000, m, 0).getDate() ? [d, m] : null
}

const absent = (v: unknown) => v === null || v === undefined

function contacts(c: Ctx, f: Record<string, unknown>, p: string): ContactsData {
  return {
    people: c.list(f.people, `${p}.people`).flatMap((it, i) => {
      const q = `${p}.people.${i}`
      if (!isObj(it)) {
        c.park(q, it, 'unrecognized person')
        return []
      }
      const gender = GENDERS.includes(it.gender as Gender) ? (it.gender as Gender) : ''
      if (gender !== it.gender && !absent(it.gender)) c.park(`${q}.gender`, it.gender, 'unknown gender')
      const none = absent(it.day) && absent(it.month)
      const dm = none ? null : dayOfMonth(it.day, it.month)
      if (!none && !dm) c.park(`${q}.day`, { day: it.day, month: it.month }, 'not a day of the year')
      const yearOk = dm && Number.isInteger(it.year) && (it.year as number) >= 1800 && (it.year as number) <= 2999
      if (!yearOk && !absent(it.year)) c.park(`${q}.year`, it.year, 'not a birth year')
      const disc: DiscMix = {}
      for (const [k, v] of Object.entries(c.record(it.disc, `${q}.disc`))) {
        if ((k === 'D' || k === 'I' || k === 'S' || k === 'C') && Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100) disc[k] = v as number
        else c.park(`${q}.disc.${k}`, v, 'not a DISC share')
      }
      return [
        {
          id: id(it.id, q),
          name: c.str(it.name, `${q}.name`),
          gender,
          day: dm ? dm[0] : null,
          month: dm ? dm[1] : null,
          year: yearOk ? (it.year as number) : null,
          disc,
          notes: c.str(it.notes, `${q}.notes`),
          ...unknownOf(c, it, ['id', 'name', 'gender', 'day', 'month', 'year', 'disc', 'notes'], q, 2),
        },
      ]
    }),
    ...unknownOf(c, f, ['people'], p, 0),
  }
}

function occasions(c: Ctx, f: Record<string, unknown>, p: string): OccasionsData {
  return {
    days: c.list(f.days, `${p}.days`).flatMap((it, i) => {
      const q = `${p}.days.${i}`
      const dm = isObj(it) ? dayOfMonth(it.day, it.month) : null
      if (!isObj(it) || !dm) {
        c.park(q, it, 'not a day of the year')
        return []
      }
      return [{ id: id(it.id, q), name: c.str(it.name, `${q}.name`), day: dm[0], month: dm[1], ...unknownOf(c, it, ['id', 'name', 'day', 'month'], q, 2) }]
    }),
    ...unknownOf(c, f, ['days'], p, 0),
  }
}

function validate(c: Ctx, kind: DocKind, v: Record<string, unknown>, key: string): unknown {
  switch (kind) {
    case 'yearReview': return yearReview(c, v, key)
    case 'yearReviewDefaults': return yearReviewDefaults(c, v, key)
    case 'month': return month(c, v, key)
    case 'week': return week(c, v, key)
    case 'day': return day(c, v, key)
    case 'focus': return focus(c, v, key)
    case 'spans': return spans(c, v, key)
    case 'contacts': return contacts(c, v, key)
    case 'occasions': return occasions(c, v, key)
    case 'settings': return settings(c, v, key)
    default: return unhandledKind(kind)
  }
}

/** Validate one stored page. Strict: throws SchemaError instead of repairing. Used for every save. */
export function normalizeDoc(key: string, value: unknown): unknown {
  const p = parseDocKey(key)
  if (!p) throw new SchemaError(`Unknown page key "${key}".`)
  if (!isObj(value)) throw new SchemaError(`${key}: expected a record.`)
  return validate(new Ctx(true), p[0], value, key)
}

/** Validate one page leniently: values that don't fit are returned in `quarantine` instead of failing. */
export function repairDoc(key: string, value: unknown): { value: unknown; quarantine: Quarantined[] } {
  const p = parseDocKey(key)
  if (!p) throw new SchemaError(`Unknown page key "${key}".`)
  const c = new Ctx(false)
  const out = validate(c, p[0], isObj(value) ? value : {}, key)
  return { value: out, quarantine: c.quarantine }
}

// ───────── pages and fields this version does not know: found, carried forward, counted ─────────

/** A page key of a kind this version does not know (a retired or newer kind). Kept as stored; never shown or synced. */
const OTHER_KEY = /^[A-Za-z][\w.:-]{0,199}$/
export const otherPageKey = (key: string) => !parseDocKey(key) && OTHER_KEY.test(key)

/** The page as this version alone reads it, with every field it does not know left out. */
function knownOnly(key: string, value: unknown): unknown {
  const p = parseDocKey(key)
  if (!p || !isObj(value)) return undefined
  const c = new Ctx(false)
  c.keepUnknown = false
  return validate(c, p[0], value, key)
}

type Seg = string | number | { id: string }
interface UnknownField { path: Seg[]; key: string; value: unknown }

/** Fields of `full` that `known` (the same page read by this version alone) lacks, outermost only. */
function unknownFields(full: unknown, known: unknown, path: Seg[] = [], out: UnknownField[] = []): UnknownField[] {
  if (Array.isArray(full) && Array.isArray(known)) {
    // Addressed as sync addresses list items: by id where every item has one, otherwise by position.
    const keyed = full.length > 0 && full.every((x) => itemId(x) !== null)
    full.forEach((item, i) => {
      if (!keyed) return i < known.length && unknownFields(item, known[i], [...path, i], out)
      const id = itemId(item)!
      const k = known.find((x) => itemId(x) === id)
      if (k !== undefined) unknownFields(item, k, [...path, { id }], out)
    })
  } else if (isObj(full) && isObj(known)) {
    for (const [k, v] of Object.entries(full)) {
      if (v === undefined) continue
      if (!(k in known)) out.push({ path, key: k, value: v })
      else unknownFields(v, known[k], [...path, k], out)
    }
  }
  return out
}

const segText = (s: Seg) => (typeof s === 'object' ? `[${s.id}]` : String(s))

/**
 * Put back into a page being saved the fields this version does not know that the stored copy has
 * and the new one lacks: whoever saved it could not have removed what it cannot see. Fields stay
 * with their own item; an item that was removed takes its fields with it.
 *
 * An item is found the way sync finds it: by id (a photo by its file), and in a list without ids
 * (month goals) by position, the only identity such an item has; the browser edits those items in
 * place and never adds, removes or reorders them. A save that changes how many items such a list
 * holds, while one of them carries a field this version does not know, is refused: its positions
 * no longer name the same items, and either attaching the field elsewhere or leaving it out (which
 * sync would pass on as a removal) would be a guess.
 */
export function carryUnknown(key: string, stored: unknown, next: unknown, sent: unknown = next): { value: unknown } {
  const storedKnown = knownOnly(key, stored)
  const fields = storedKnown === undefined ? [] : unknownFields(stored, storedKnown)
  if (!fields.length || !isObj(next)) return { value: next }
  const out = structuredClone(next) as Record<string, unknown>
  for (const f of fields) {
    let node: unknown = out
    let was: unknown = stored
    // As the tab sent it, before validation filled anything in (month goals are padded to three).
    let raw: unknown = sent
    for (const seg of f.path) {
      if (typeof seg === 'string') {
        node = isObj(node) ? node[seg] : undefined
        was = isObj(was) ? was[seg] : undefined
        raw = isObj(raw) ? raw[seg] : undefined
      } else if (typeof seg === 'number') {
        const count = (list: unknown) => (Array.isArray(list) ? list.length : -1)
        if (count(was) < 0 || count(node) !== count(was) || count(raw) !== count(was)) {
          throw new NewerPageError(key, `${[key, ...f.path.map(segText)].join('.')}: a list whose items carry fields this version does not know cannot change length here`)
        }
        node = (node as unknown[])[seg]
        was = (was as unknown[])[seg]
        raw = (raw as unknown[])[seg]
      } else {
        const find = (list: unknown) => (Array.isArray(list) ? list.find((x) => itemId(x) === seg.id) : undefined)
        node = find(node)
        was = find(was)
        raw = find(raw)
      }
      if (node === undefined) break
    }
    // Gone with its item; or still there, and kept as the save has it.
    if (node === undefined || (isObj(node) && f.key in node)) continue
    if (!isObj(node)) throw new NewerPageError(key, `${[key, ...f.path.map(segText)].join('.')}: holds fields this version does not know and cannot become a plain value here`)
    node[f.key] = f.value
  }
  return { value: out }
}

/** How many goals or other position-addressed items there are at `path`'s lists. */
const listCount = (list: unknown) => (Array.isArray(list) ? list.length : -1)

/**
 * For a late save merged onto a page that moved on. Positions keep naming the same items only while
 * the tab keeps its own number of items: refused (NewerPageError) when the tab changed how many items
 * a list without ids holds, relative to its starting copy `base`, where that copy or the current page
 * has items carrying fields this version does not know. When the counts match, the positional merge
 * keeps whatever the other side added, fields and all.
 */
export function guardListCounts(key: string, base: unknown, current: unknown, sent: unknown) {
  for (const page of [base, current]) {
    const known = knownOnly(key, page)
    if (known === undefined) continue
    for (const f of unknownFields(page, known)) {
      let was: unknown = base
      let raw: unknown = sent
      for (const seg of f.path) {
        if (typeof seg === 'string') {
          was = isObj(was) ? was[seg] : undefined
          raw = isObj(raw) ? raw[seg] : undefined
        } else if (typeof seg === 'number') {
          if (listCount(was) !== listCount(raw)) throw new NewerPageError(key, `${[key, ...f.path.map(segText)].join('.')}: a list whose items carry fields this version does not know cannot change length here`)
          was = (was as unknown[])[seg]
          raw = (raw as unknown[])[seg]
        } else {
          const find = (list: unknown) => (Array.isArray(list) ? list.find((x) => itemId(x) === seg.id) : undefined)
          was = find(was)
          raw = find(raw)
        }
        if (was === undefined || raw === undefined) break
      }
    }
  }
}

/** How many pages and fields in these pages this version keeps without being able to show them. */
export function unknownCount(docs: Doc[]): number {
  let n = 0
  for (const d of docs) {
    if (!parseDocKey(d.key)) n++
    else n += unknownFields(d.value, knownOnly(d.key, d.value)).length
  }
  return n
}

/** Pages of a kind this version does not know, from an export's `extraPages`, kept as they are. */
function extraPages(c: Ctx, raw: unknown): Doc[] {
  const seen = new Set<string>()
  return c.list(raw, 'extraPages').flatMap((d, i) => {
    if (isObj(d) && typeof d.key === 'string' && otherPageKey(d.key) && !seen.has(d.key) && d.value !== undefined) {
      seen.add(d.key)
      return [{ key: d.key, value: d.value }]
    }
    c.park(`extraPages.${i}`, d, 'not a page this version can keep')
    return []
  })
}

const STATE_FIELDS = ['version', 'yearReviews', 'yearReviewDefaults', 'months', 'weeks', 'days', 'focus', 'spans', 'contacts', 'occasions', 'settings']

export interface NormalizeResult {
  state: State
  issues: string[]
  quarantine: Quarantined[]
  /** Pages of a kind this version does not know, carried by an export, to be kept as they are. */
  extraPages: Doc[]
}

/** Refuse data in a format this build would read only in part. */
function unreadableFormat(version: unknown) {
  if (readableFormat(version)) return
  if (typeof version === 'number' && version > SCHEMA_VERSION) throw new SchemaError(`This was made by a newer version of duckbook (data version ${version}).`)
  throw new SchemaError(`This was made by a build of duckbook this one can't read (data version ${String(version)}).`)
}

/**
 * Lenient validation for imports and migration. Never drops user text: values that don't fit are
 * returned in `quarantine`. Throws SchemaError only when the input is not planner data at all,
 * or comes from a newer app version.
 */
export function normalizeState(raw: unknown): NormalizeResult {
  let extra: unknown
  if (isObj(raw) && raw.format === 'duckbook-export' && isObj(raw.state)) {
    unreadableFormat(raw.formatVersion ?? 1)
    extra = raw.extraPages
    raw = raw.state
  }
  if (!isObj(raw)) throw new SchemaError('This is not duckbook data.')
  if (!('days' in raw) && !('weeks' in raw) && !('months' in raw) && !('yearReviews' in raw)) throw new SchemaError('No months, weeks, days, or year reviews found.')
  unreadableFormat(raw.version ?? 1)

  const c = new Ctx(false)
  const s = emptyState()
  // Something at the top this version does not know is not a page it can keep in place: set it aside.
  for (const [k, v] of Object.entries(raw)) if (!STATE_FIELDS.includes(k) && v !== undefined) c.park(k, v, 'not something this version can read')
  for (const [k, review] of Object.entries(c.record(raw.yearReviews, 'yearReviews'))) {
    if (validReviewKey(k) && isObj(review)) s.yearReviews[k] = yearReview(c, review, `yearReviews.${k}`)
    else c.park(`yearReviews.${k}`, review, 'unrecognized year review')
  }
  s.yearReviewDefaults = yearReviewDefaults(c, c.record(raw.yearReviewDefaults, 'yearReviewDefaults'), 'yearReviewDefaults')
  for (const [k, m] of Object.entries(c.record(raw.months, 'months'))) {
    if (MONTH_KEY.test(k) && isObj(m)) s.months[k] = month(c, m, `months.${k}`)
    else c.park(`months.${k}`, m, 'unrecognized month')
  }
  for (const [k, w] of Object.entries(c.record(raw.weeks, 'weeks'))) {
    if (validDayKey(k) && isObj(w)) s.weeks[k] = week(c, w, `weeks.${k}`)
    else c.park(`weeks.${k}`, w, 'unrecognized week')
  }
  for (const [k, d] of Object.entries(c.record(raw.days, 'days'))) {
    if (validDayKey(k) && isObj(d)) s.days[k] = day(c, d, `days.${k}`)
    else c.park(`days.${k}`, d, 'unrecognized day')
  }
  s.settings = settings(c, c.record(raw.settings, 'settings'))
  s.focus = focus(c, c.record(raw.focus, 'focus'), 'focus')
  s.spans = spans(c, c.record(raw.spans, 'spans'), 'spans')
  s.contacts = contacts(c, c.record(raw.contacts, 'contacts'), 'contacts')
  s.occasions = occasions(c, c.record(raw.occasions, 'occasions'), 'occasions')
  const pages = extraPages(c, extra)
  // Imported state is written as-is, so keep stored ideas without a status as they were.
  return { state: s, issues: c.issues, quarantine: c.quarantine, extraPages: pages }
}

export interface Summary { months: number; weeks: number; days: number; yearReviews?: number; first: string | null; last: string | null }

export function summarize(s: State): Summary {
  const dates = [...Object.keys(s.days), ...Object.keys(s.weeks)].sort()
  return {
    ...(Object.keys(s.yearReviews).length ? { yearReviews: Object.keys(s.yearReviews).length } : {}),
    months: Object.keys(s.months).length,
    weeks: Object.keys(s.weeks).length,
    days: Object.keys(s.days).length,
    first: dates[0] ?? null,
    last: dates[dates.length - 1] ?? null,
  }
}
