import { useEffect, useState, useSyncExternalStore } from 'react'
import { produce, type Draft } from 'immer'
import { addDays, fmtLong, fmtMonth, todayKey, weekStart } from './date'
import { pageIsLocked as lockForDate, type LockablePage } from './pageLock'
import { api, ApiError, OfflineError, setLockedHandler } from './api'
import { daySuggestions, keepDaySuggestions, type DaySuggestion } from './dayCopy'
import { seedYearReview } from './yearReview'
import { emptyYearReviewDefaults, type YearReview, type YearReviewDefaults } from './schema'
import { rebaseDoc } from './tree'
import { autoCopy, autoCopyDue, carriedHabits, carryIdea, keepSuggestions, linkedWeekTasks, suggestions, type Suggestions } from './weekCopy'
import { API_LEVEL, DERIVED_KINDS, SINGLETONS, validDayKey, docsToState, stateToDocs, defaultSettings, parseDocKey, unhandledKind, emptyDay, emptyFocus, emptyMonth, emptySpans, emptyContacts, emptyOccasions, emptyState, emptyWeek, type AddOnTabId, type DayData, type DocKind, type FocusData, type SpansData, type ContactsData, type OccasionsData, type IdeaStatus, type MonthData, type Settings, type State, type WeekData } from './schema'

export * from './schema'

// ───────── tiny observable ─────────

function observable<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next: T) {
      value = next
      listeners.forEach((l) => l())
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}

// ───────── session: is the server reachable, is the notebook locked ─────────

export interface Status {
  apiLevel?: number
  pinEnabled: boolean
  autoLockMin: number
  locked: boolean
  retryAfterMs: number
  docCount?: number
  quarantineCount?: number
  dataDir?: string
  migration?: { at: string; sourceHash: string | null; summary: { days: number; weeks: number; months: number } } | null
  lastBackup?: { at: string } | null
  /** Present only in the desktop app. */
  desktop?: { webImport: boolean }
}

export type Phase = 'loading' | 'offline' | 'outdated' | 'locked' | 'unlocked'
export interface Session { phase: Phase; status: Status | null }

const session = observable<Session>({ phase: 'loading', status: null })
export const useSession = () => useSyncExternalStore(session.subscribe, session.get)
export const getSession = () => session.get()
export const onSession = session.subscribe

// ───────── save status ─────────

export type SaveStatus =
  | { kind: 'saved' }
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'error'; message: string; newer?: string[] }
  | { kind: 'conflict'; keys: string[] }

const saveStatus = observable<SaveStatus>({ kind: 'saved' })
export const useSaveStatus = () => useSyncExternalStore(saveStatus.subscribe, saveStatus.get)
export const getSaveStatus = () => saveStatus.get()

// ───────── planner state ─────────

let state: State = emptyState()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Server revision per page, and the exact value object last confirmed saved. */
let revs = new Map<string, number>()
/**
 * Pages whose revision comes from this tab's own save. The server may have stored them normalized,
 * so the next read at that same revision checks its copy; any other page at a revision this tab
 * already has is the very copy it holds, and keeps its object.
 */
let ownSaved = new Set<string>()
/** Settings and the Focus Map exist with defaults even if never saved; defaults count as saved. */
const defaultsSaved = (s: State) => new Map<string, unknown>(SINGLETONS.map((k) => [k, docRef(s, k)]))
let savedRefs = defaultsSaved(state)
/** Edits that could not be sent before a lock; resent (with their original base revision) after unlock. */
let parked: { key: string; baseRev: number; value: unknown }[] = []

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('duckbook') : null

export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)

function splitKey(key: string): [DocKind, string] {
  if ((SINGLETONS as readonly string[]).includes(key)) return [key as DocKind, '']
  const [kind, id = ''] = key.split(':')
  return [kind as DocKind, id]
}

export function isPageLocked(s: State, kind: LockablePage, key: string, today = todayKey()): boolean {
  const manual = kind === 'day' ? s.days[key]?.locked : kind === 'week' ? s.weeks[key]?.locked : s.months[key]?.locked
  return lockForDate(kind, key, manual, s.settings.autoLockPast, today)
}

// One case per page kind. An unknown kind throws (see unhandledKind) instead of landing in settings.

function docRef(s: State, key: string): unknown {
  const [kind, id] = splitKey(key)
  switch (kind) {
    case 'yearReview': return s.yearReviews[id]
    case 'yearReviewDefaults': return s.yearReviewDefaults
    case 'month': return s.months[id]
    case 'week': return s.weeks[id]
    case 'day': return s.days[id]
    case 'settings': return s.settings
    case 'focus': return s.focus
    case 'spans': return s.spans
    case 'contacts': return s.contacts
    case 'occasions': return s.occasions
    default: return unhandledKind(kind)
  }
}

function setDoc(d: Draft<State>, key: string, value: unknown) {
  const [kind, id] = splitKey(key)
  switch (kind) {
    case 'yearReview': d.yearReviews[id] = value as Draft<YearReview>; break
    case 'yearReviewDefaults': d.yearReviewDefaults = value as Draft<YearReviewDefaults>; break
    case 'month': d.months[id] = value as Draft<MonthData>; break
    case 'week': d.weeks[id] = value as Draft<WeekData>; break
    case 'day': d.days[id] = value as Draft<DayData>; break
    case 'settings': d.settings = value as Draft<Settings>; break
    case 'focus': d.focus = value as Draft<FocusData>; break
    case 'spans': d.spans = value as Draft<SpansData>; break
    case 'contacts': d.contacts = value as Draft<ContactsData>; break
    case 'occasions': d.occasions = value as Draft<OccasionsData>; break
    default: unhandledKind(kind)
  }
}

/** A page the server no longer has: dated pages go, the always-present ones return to their defaults. */
function clearDoc(d: Draft<State>, key: string) {
  const [kind, id] = splitKey(key)
  switch (kind) {
    case 'yearReview': delete d.yearReviews[id]; break
    case 'yearReviewDefaults': d.yearReviewDefaults = emptyYearReviewDefaults(); break
    case 'month': delete d.months[id]; break
    case 'week': delete d.weeks[id]; break
    case 'day': delete d.days[id]; break
    case 'settings': d.settings = defaultSettings(); break
    case 'focus': d.focus = emptyFocus(); break
    case 'spans': d.spans = emptySpans(); break
    case 'contacts': d.contacts = emptyContacts(); break
    case 'occasions': d.occasions = emptyOccasions(); break
    default: unhandledKind(kind)
  }
}

function allKeys(s: State) {
  return [
    ...Object.keys(s.yearReviews).map((k) => `yearReview:${k}`),
    ...Object.keys(s.months).map((k) => `month:${k}`),
    ...Object.keys(s.weeks).map((k) => `week:${k}`),
    ...Object.keys(s.days).map((k) => `day:${k}`),
    ...SINGLETONS,
  ]
}

const dirtyKeys = () => allKeys(state).filter((k) => docRef(state, k) !== savedRefs.get(k))

export const isUnlocked = () => session.get().phase === 'unlocked'

export function update(recipe: (draft: Draft<State>) => void) {
  // Never let an edit land on the blank state shown while locked or loading.
  if (!isUnlocked()) return
  const next = produce(state, recipe)
  if (next === state) return
  state = next
  emit()
  scheduleSave()
}

export function togglePageLock(kind: LockablePage, key: string) {
  const locked = isPageLocked(state, kind, key)
  update((s) => {
    if (kind === 'day') (s.days[key] ??= emptyDay()).locked = !locked
    else if (kind === 'week') (s.weeks[key] ??= { ...emptyWeek(), habits: carriedHabits(s.weeks, key) }).locked = !locked
    else (s.months[key] ??= emptyMonth()).locked = !locked
  })
}

export function setAutoLockPast(on: boolean) {
  update((s) => void (s.settings.autoLockPast = on))
}

export const getState = () => state

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

export function usePageIsLocked(kind: LockablePage, key: string): boolean {
  const autoLockPast = useStore((s) => s.settings.autoLockPast)
  const manual = useStore((s) => kind === 'day' ? s.days[key]?.locked : kind === 'week' ? s.weeks[key]?.locked : s.months[key]?.locked)
  const [, setToday] = useState(todayKey)
  useEffect(() => {
    if (!autoLockPast) return
    let timer = 0
    const delay = () => {
      const now = new Date()
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 20
    }
    const refreshDay = () => {
      setToday(todayKey())
      timer = window.setTimeout(refreshDay, delay())
    }
    timer = window.setTimeout(refreshDay, delay())
    const onFocus = () => setToday(todayKey())
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [autoLockPast])
  return lockForDate(kind, key, manual, autoLockPast, todayKey())
}

type ServerDoc = { key: string; rev: number; value: unknown }

/**
 * Take pages from the server. Pages with unsaved local edits are always kept (they surface as a
 * conflict on save if the server moved on). 'merge' ignores responses older than what this tab
 * already has; 'replace' also drops pages the server no longer has (after an import or restore).
 */
function adoptDocs(docs: ServerDoc[], mode: 'merge' | 'replace') {
  // A key this build cannot read is not a page it can show; the server keeps it.
  docs = docs.filter((doc) => parseDocKey(doc.key))
  const dirty = new Set(dirtyKeys())
  const fresh = docsToState(docs)
  const confirmed: string[] = []
  const take = docs.filter((doc) => {
    if (dirty.has(doc.key)) return false
    if (mode === 'replace') return true
    const known = revs.get(doc.key) ?? 0
    if (doc.rev !== known) return doc.rev > known
    const now = () => JSON.stringify(docRef(fresh, doc.key))
    // Worked out from other pages, which may have changed: take it if it now reads differently.
    if (DERIVED_KINDS.includes(splitKey(doc.key)[0]) && now() !== JSON.stringify(docRef(state, doc.key))) return true
    if (!ownSaved.has(doc.key)) return false
    // After this tab's own save: take the server's copy only where it stored something else.
    if (now() !== JSON.stringify(savedRefs.get(doc.key))) return true
    confirmed.push(doc.key)
    return false
  })
  const serverKeys = new Set(docs.map((d) => d.key))
  const next = produce(state, (d) => {
    if (mode === 'replace') {
      for (const key of allKeys(state)) if (!serverKeys.has(key) && !dirty.has(key)) clearDoc(d, key)
    }
    for (const doc of take) setDoc(d, doc.key, docRef(fresh, doc.key))
  })
  state = next
  if (mode === 'replace') {
    for (const key of [...revs.keys()]) if (!dirty.has(key)) revs.delete(key)
    for (const key of [...savedRefs.keys()]) if (!dirty.has(key)) savedRefs.delete(key)
    for (const key of [...ownSaved]) if (!dirty.has(key)) ownSaved.delete(key)
    for (const k of SINGLETONS) if (!dirty.has(k) && !serverKeys.has(k)) savedRefs.set(k, docRef(state, k))
  }
  for (const key of confirmed) ownSaved.delete(key)
  for (const doc of take) {
    revs.set(doc.key, doc.rev)
    savedRefs.set(doc.key, docRef(state, doc.key))
    ownSaved.delete(doc.key)
    // The tab now holds the server's copy: nothing of its own is left to refuse.
    refused.delete(doc.key)
  }
  emit()
}

/** Put one page the server merged into a draft of the state (with the other pages, for derived idea states). */
function setPage(d: Draft<State>, key: string, value: unknown) {
  const fresh = docsToState([...stateToDocs(state).filter((x) => x.key !== key), { key, value }])
  setDoc(d, key, docRef(fresh, key))
}

async function loadAll() {
  const { docs } = await api<{ docs: ServerDoc[] }>('GET', '/api/data')
  adoptDocs(docs, 'replace')
}

/** Pull pages changed elsewhere (another tab) without touching unsaved local edits. */
export async function refresh() {
  if (!isUnlocked()) return
  try {
    const { docs } = await api<{ docs: ServerDoc[] }>('GET', '/api/data')
    if (isUnlocked()) adoptDocs(docs, 'merge')
  } catch {
    /* save status already shows connectivity problems */
  }
}

// ───────── saving ─────────

let saveTimer: number | undefined
let inflight: Promise<void> | null = null
let retryMs = 2000
/** Pages the server would not save because a newer duckbook changed them in a way this tab can't save over. */
let refused = new Set<string>()

const pageName = (key: string) => {
  const [kind, id] = splitKey(key)
  return kind === 'month' ? fmtMonth(id) : kind === 'day' ? fmtLong(id) : kind === 'week' ? `The week of ${fmtLong(id)}` : 'A page'
}

function newerStatus(): SaveStatus {
  const names = [...refused].map(pageName)
  const one = names.length === 1
  return {
    kind: 'error',
    newer: [...refused],
    message: `Not saved: ${names.join(', ')} ${one ? 'was' : 'were'} changed by a newer version of duckbook, and this tab can’t save over ${one ? 'it' : 'them'}. Use the saved version to go on; what was typed there in this tab is dropped.`,
  }
}

function scheduleSave(delay = 400) {
  window.clearTimeout(saveTimer)
  if (saveStatus.get().kind === 'saved') saveStatus.set({ kind: 'pending' })
  saveTimer = window.setTimeout(() => void flush(), delay)
}

/** Save every unsaved page now. Resolves true only if everything is saved afterwards. */
export async function flush(force = false): Promise<boolean> {
  window.clearTimeout(saveTimer)
  if (!isUnlocked()) return false
  if (inflight) {
    await inflight
    return dirtyKeys().length ? flush(force) : saveStatus.get().kind === 'saved'
  }
  const st = saveStatus.get()
  if (st.kind === 'conflict' && !force) return false
  // A refused mark stands only while the tab still holds its own, differing copy of that page.
  const dirty = dirtyKeys()
  for (const k of [...refused]) if (!dirty.includes(k)) refused.delete(k)
  // A page refused as changed by a newer duckbook is not sent again by itself (that would only be
  // refused again); "Use the saved version" or a deliberate "Keep this tab's" decides it.
  const keys = dirty.filter((k) => force || !refused.has(k))
  if (!keys.length) {
    if (refused.size) saveStatus.set(newerStatus())
    else if (st.kind !== 'saved') saveStatus.set({ kind: 'saved' })
    return !refused.size
  }
  const sent = keys.map((key) => ({ key, baseRev: revs.get(key) ?? 0, value: docRef(state, key) }))
  saveStatus.set({ kind: 'saving' })
  inflight = (async () => {
    try {
      const { revs: next, merged, refused: notSaved = [] } = await api<{ revs: Record<string, number>; merged: Record<string, unknown>; refused?: string[] }>('PUT', '/api/docs', { changes: sent, force })
      for (const c of sent) {
        if (notSaved.includes(c.key)) {
          refused.add(c.key)
          continue
        }
        refused.delete(c.key)
        if (c.key in merged && isUnlocked()) {
          // The page moved on elsewhere and the server merged this edit into it. Show the merged
          // page, with anything typed here since the save started laid on top (saved next).
          const typed = docRef(state, c.key)
          const page = typed === c.value ? merged[c.key] : rebaseDoc(c.value, typed, merged[c.key])
          state = produce(state, (d) => setPage(d, c.key, page))
          revs.set(c.key, next[c.key])
          savedRefs.set(c.key, typed === c.value ? docRef(state, c.key) : merged[c.key])
          // The merged page is the server's own copy at that revision.
          ownSaved.delete(c.key)
          emit()
          continue
        }
        // If the tab locked while this was in flight, the parked copy is either this exact edit
        // (now saved) or a newer one whose base is now our own save.
        // If the server merged, a newer parked copy gets the merge laid under it, or its resend
        // would undo what came from elsewhere.
        const p = parked.find((x) => x.key === c.key)
        if (p && p.value === c.value) parked = parked.filter((x) => x !== p)
        else if (p) {
          if (c.key in merged) p.value = rebaseDoc(c.value, p.value, merged[c.key])
          p.baseRev = next[c.key]
        }
        if (!isUnlocked()) continue
        revs.set(c.key, next[c.key])
        savedRefs.set(c.key, c.value)
        ownSaved.add(c.key)
      }
      retryMs = 2000
      channel?.postMessage({ type: 'saved', keys: sent.map((c) => c.key) })
      const waiting = dirtyKeys().filter((k) => !refused.has(k))
      saveStatus.set(waiting.length ? { kind: 'saving' } : refused.size ? newerStatus() : { kind: 'saved' })
      if (waiting.length) scheduleSave(50)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body.outdated) {
        // The server is a different version now; nothing more is sent until that is sorted out.
        void reloadStatus().catch(() => {})
      } else if (e instanceof ApiError && e.status === 409) {
        const conflicts = (e.body.conflicts as { key: string }[] | undefined) ?? []
        saveStatus.set({ kind: 'conflict', keys: conflicts.map((c) => c.key) })
      } else if (e instanceof ApiError && e.status === 401) {
        // Locked underneath us: goLocked() already parked these edits to resend after unlock.
      } else {
        const message = e instanceof OfflineError ? 'Not saved: the duckbook server isn’t responding. Retrying…' : `Not saved: ${(e as Error).message}`
        saveStatus.set({ kind: 'error', message })
        scheduleSave(retryMs)
        retryMs = Math.min(30_000, retryMs * 2)
      }
    } finally {
      inflight = null
    }
  })()
  await inflight
  return !dirtyKeys().length && saveStatus.get().kind === 'saved'
}

/**
 * Resolve a conflict. One edit can touch several pages (a moved task: the idea and two weeks), so
 * both choices act on the whole batch: "theirs" drops every unsaved edit in this tab and reloads;
 * "mine" saves all of this tab's pages over what is stored.
 */
export async function resolveConflict(choice: 'theirs' | 'mine') {
  if (choice === 'mine') {
    await flush(true)
    return
  }
  const { docs } = await api<{ docs: ServerDoc[] }>('GET', '/api/data')
  state = emptyState()
  revs = new Map()
  ownSaved = new Set()
  refused = new Set()
  savedRefs = defaultsSaved(state)
  saveStatus.set({ kind: 'saved' })
  adoptDocs(docs, 'replace')
}

/**
 * After pages were refused as changed by a newer duckbook: save every other page first, then take the
 * saved copy of the refused pages only. Edits on other pages are kept; only the refused pages' edits go.
 */
export async function takeSavedVersion() {
  const keys = [...refused]
  await flush()
  const { docs } = await api<{ docs: ServerDoc[] }>('GET', '/api/data')
  const fresh = docsToState(docs.filter((d) => parseDocKey(d.key)))
  const byKey = new Map(docs.map((d) => [d.key, d]))
  state = produce(state, (d) => {
    for (const key of keys) {
      if (byKey.has(key)) setDoc(d, key, docRef(fresh, key))
      else clearDoc(d, key)
    }
  })
  for (const key of keys) {
    const doc = byKey.get(key)
    if (doc) revs.set(key, doc.rev)
    else revs.delete(key)
    savedRefs.set(key, docRef(state, key))
    ownSaved.delete(key)
    refused.delete(key)
  }
  emit()
  const waiting = dirtyKeys().filter((k) => !refused.has(k))
  saveStatus.set(waiting.length ? { kind: 'pending' } : refused.size ? newerStatus() : { kind: 'saved' })
  if (waiting.length) scheduleSave(50)
}

window.addEventListener('beforeunload', (e) => {
  const unsaved = (isUnlocked() && (dirtyKeys().length > 0 || inflight !== null)) || parked.length > 0
  if (!unsaved) return
  if (isUnlocked()) void flush()
  e.preventDefault()
})

// The desktop app calls this before closing its window: true when nothing is left unsaved.
Object.assign(window, { duckbookFlush: async () => (isUnlocked() ? await flush() : true) && parked.length === 0 })

/** Pages edited before a lock that still need saving after unlock. */
export const parkedCount = () => parked.length

// ───────── lock / unlock / boot ─────────

function clearPrivate() {
  window.clearTimeout(saveTimer)
  state = emptyState()
  revs = new Map()
  ownSaved = new Set()
  refused = new Set()
  savedRefs = defaultsSaved(state)
  emit()
}

function goLocked(status: Status | null) {
  const pending = isUnlocked() ? dirtyKeys().map((key) => ({ key, baseRev: revs.get(key) ?? 0, value: docRef(state, key) })) : []
  if (pending.length) parked = [...parked.filter((p) => !pending.some((q) => q.key === p.key)), ...pending]
  clearPrivate()
  session.set({ phase: 'locked', status: status ?? (session.get().status ? { ...session.get().status!, locked: true } : null) })
  document.title = 'duckbook'
}

setLockedHandler(() => {
  if (session.get().phase === 'unlocked') goLocked(null)
})

export async function fetchStatus() {
  return api<Status>('GET', '/api/status')
}

async function enter(status: Status) {
  if (status.apiLevel !== API_LEVEL) return session.set({ phase: 'outdated', status })
  await loadAll()
  session.set({ phase: 'unlocked', status })
  saveStatus.set({ kind: 'saved' })
  if (parked.length) {
    const toApply = parked
    parked = []
    // Re-apply the edits on top of what's saved, keeping their original base revisions so a page
    // changed elsewhere in the meantime surfaces as a conflict instead of being overwritten.
    state = produce(state, (d) => {
      for (const p of toApply) setDoc(d, p.key, p.value)
    })
    for (const p of toApply) revs.set(p.key, p.baseRev)
    emit()
    void flush()
  }
  applyPendingCredits()
  // After the parked edits are back: a copy parked by a lock carries its own "done for this week".
  void runAutoCopy()
}

export async function boot() {
  try {
    const status = await fetchStatus()
    // A server started before an update would reject or drop newer fields: don't edit through it.
    if (status.apiLevel !== API_LEVEL) session.set({ phase: 'outdated', status })
    else if (status.locked) session.set({ phase: 'locked', status })
    else await enter(status)
  } catch (e) {
    session.set({ phase: 'offline', status: null })
    console.warn('duckbook: server unavailable', (e as Error).message)
  }
}

export async function unlock(pin: string): Promise<{ ok: true } | { ok: false; error: string; retryAfterMs: number }> {
  try {
    await api('POST', '/api/unlock', { pin })
    await enter(await fetchStatus())
    channel?.postMessage({ type: 'unlocked' })
    return { ok: true }
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.status === 429 ? 'Too many tries.' : 'Wrong PIN.', retryAfterMs: Number(e.body.retryAfterMs ?? 0) }
    return { ok: false, error: (e as Error).message, retryAfterMs: 0 }
  }
}

export async function lock() {
  if (!isUnlocked()) return
  try {
    await Promise.race([flush(), new Promise((r) => setTimeout(r, 3000))])
  } catch {
    /* parked below */
  }
  goLocked(null)
  try {
    await api('POST', '/api/lock')
  } catch {
    /* the server forgets sessions on restart anyway */
  }
  channel?.postMessage({ type: 'locked' })
}

/** Refresh status (PIN on/off, backups, migration) without touching pages. */
export async function reloadStatus() {
  const status = await fetchStatus()
  if (status.apiLevel !== API_LEVEL) {
    goLocked(status)
    session.set({ phase: 'outdated', status })
  } else if (status.locked) goLocked(status)
  else session.set({ ...session.get(), status })
  return status
}

/** After an import or restore replaced every page on the server. */
export async function reloadAll() {
  // Pages were replaced, so the pencil lines this device left alone no longer describe them.
  left.set({})
  try {
    localStorage.removeItem(PENCIL_KEY)
  } catch {
    /* nothing stored */
  }
  await loadAll()
  await reloadStatus()
  channel?.postMessage({ type: 'replaced' })
}

channel?.addEventListener('message', (e: MessageEvent) => {
  const t = e.data?.type
  if (t === 'locked' && isUnlocked()) goLocked(null)
  else if (t === 'unlocked' && session.get().phase === 'locked') void boot()
  else if (t === 'replaced' && isUnlocked()) void loadAll().catch(() => {})
  else if (t === 'saved') void refresh()
})

window.addEventListener('focus', () => void refresh())

// ───────── pomodoro credit, safe while locked ─────────

let pendingCredits: { dayKey: string; taskId: string }[] = []

export function creditPomodoro(dayKey: string, taskId: string) {
  if (!isUnlocked()) {
    pendingCredits.push({ dayKey, taskId })
    return
  }
  update((s) => {
    const t = s.days[dayKey]?.tasks.find((x) => x.id === taskId)
    if (t) t.pomos = Math.min(10, t.pomos + 1)
  })
}

function applyPendingCredits() {
  const list = pendingCredits
  pendingCredits = []
  list.forEach((c) => creditPomodoro(c.dayKey, c.taskId))
}

// ───────── read helpers and edits used by the views ─────────

const EMPTY_MONTH = emptyMonth()
const EMPTY_WEEK = emptyWeek()
const EMPTY_DAY = emptyDay()

export const useMonth = (monthKey: string) => useStore((s) => s.months[monthKey] ?? EMPTY_MONTH)
export const useDay = (dayKey: string) => useStore((s) => s.days[dayKey] ?? EMPTY_DAY)
export const useSettings = () => useStore((s) => s.settings)
export const useFocus = () => useStore((s) => s.focus)
export const editFocus = (fn: (f: Draft<FocusData>) => void) => update((s) => fn(s.focus))
export const useSpans = () => useStore((s) => s.spans.spans)
export const editSpans = (fn: (f: Draft<SpansData>) => void) => update((s) => fn(s.spans))
export const useContacts = () => useStore((s) => s.contacts.people)
export const editContacts = (fn: (f: Draft<ContactsData>) => void) => update((s) => fn(s.contacts))
export const useOccasions = () => useStore((s) => s.occasions.days)
export const editOccasions = (fn: (f: Draft<OccasionsData>) => void) => update((s) => fn(s.occasions))

export const editMonth = (monthKey: string, fn: (m: Draft<MonthData>) => void) => {
  if (isPageLocked(state, 'month', monthKey)) return
  update((s) => fn((s.months[monthKey] ??= emptyMonth())))
}

export function editYearReview(key: string, fn: (review: Draft<YearReview>) => void, rememberQuestions = false) {
  update((s) => {
    const review = s.yearReviews[key] ??= seedYearReview(key, s.yearReviewDefaults)
    fn(review)
    if (rememberQuestions) s.yearReviewDefaults.questions = review.questions.filter((q) => !q.removed).map(({ id, text }) => ({ id, text }))
  })
}

export const editWeek = (anyDayKey: string, fn: (w: Draft<WeekData>) => void) => {
  const monday = weekStart(anyDayKey)
  if (isPageLocked(state, 'week', monday)) return
  update((s) => fn((s.weeks[monday] ??= { ...emptyWeek(), habits: carriedHabits(s.weeks, monday) })))
}

export const editDay = (dayKey: string, fn: (d: Draft<DayData>) => void) => {
  if (isPageLocked(state, 'day', dayKey)) return
  update((s) => fn((s.days[dayKey] ??= emptyDay())))
}

/** A starred day is listed in the year's highlights. Unstarring removes the field, so the page is stored as before. */
export const setDayStarred = (dayKey: string, on: boolean) =>
  editDay(dayKey, (d) => {
    if (on) d.starred = true
    else delete d.starred
  })

/** Week as it will look once touched, including carried-over habits. */
export function useWeekWithSeed(mondayKey: string): WeekData {
  return useStore((s) => s.weeks[mondayKey] ?? seeded(s.weeks, mondayKey))
}

const seedCache = new Map<string, { src: Record<string, WeekData>; week: WeekData }>()
function seeded(weeks: Record<string, WeekData>, mondayKey: string): WeekData {
  const hit = seedCache.get(mondayKey)
  if (hit && hit.src === weeks) return hit.week
  const habits = carriedHabits(weeks, mondayKey)
  const week = habits.length ? { ...EMPTY_WEEK, habits } : EMPTY_WEEK
  seedCache.set(mondayKey, { src: weeks, week })
  return week
}

/** Complete/uncomplete a week task and keep linked day tasks in sync (and vice versa). */
// ───────── one work item: idea ↔ week task(s) ↔ day task(s) ─────────
//
// A planned Focus Map idea is one piece of work. The idea holds the truth (title, state, planned
// date); week tasks link to it with `ideaId`, day tasks link to a week task with `weekTaskId`.
// Every edit goes through applyWork() so all copies change in the same save.

export type WorkPatch = Partial<{ text: string; status: IdeaStatus; date: string | null }>

type S = Draft<State>

function findWeekTask(s: State | S, taskId: string) {
  for (const monday of Object.keys(s.weeks)) {
    const task = s.weeks[monday].tasks.find((t) => t.id === taskId)
    if (task) return { monday, task }
  }
  return null
}

/** The idea behind a week task, if it came from the Focus Map and the idea still exists. */
export const ideaOfWeekTask = (s: State, task: { ideaId?: string }) => (task.ideaId ? s.focus.ideas.find((i) => i.id === task.ideaId) : undefined)

/** The idea behind a day task (through the week task it was pulled from). */
export function ideaOfDayTask(s: State, task: { weekTaskId?: string }) {
  if (!task.weekTaskId) return undefined
  const wt = findWeekTask(s, task.weekTaskId)
  return wt ? ideaOfWeekTask(s, wt.task) : undefined
}

export const plannedWeeks = (s: State, ideaId: string) => [...new Set(linkedWeekTasks(s, ideaId).map((l) => l.monday))]

function ensureWeek(s: S, monday: string) {
  return (s.weeks[monday] ??= { ...emptyWeek(), habits: carriedHabits(s.weeks, monday) })
}

function applyWork(s: S, ideaId: string, patch: WorkPatch) {
  const idea = s.focus.ideas.find((i) => i.id === ideaId)
  if (!idea) return
  if (patch.date && !validDayKey(patch.date)) return
  const linkedBefore = linkedWeekTasks(s, ideaId)
  if (patch.date && linkedBefore.length && linkedBefore[linkedBefore.length - 1].monday !== weekStart(patch.date)) {
    if (workMoveBlockReason(s as State, ideaId, weekStart(patch.date))) return
  }
  if (patch.text !== undefined) idea.text = patch.text
  if (patch.status !== undefined) idea.status = patch.status
  if (patch.date !== undefined) idea.date = patch.date
  const linked = linkedWeekTasks(s, ideaId)
  const done = idea.status === 'done'
  // Titles are only rewritten when the title is what changed, so older copies renamed on their
  // own keep their wording until the work item itself is renamed.
  // An emptied title is a moment in typing (or a row about to be deleted), not a new name for the work.
  const retitle = patch.text !== undefined && patch.text.trim() !== ''
  const restate = patch.status !== undefined
  for (const { task } of linked) {
    if (retitle) task.text = idea.text
    if (restate) task.done = done
  }
  const ids = new Set(linked.map((l) => l.task.id))
  for (const d of Object.values(s.days))
    for (const t of d.tasks)
      if (t.weekTaskId && ids.has(t.weekTaskId)) {
        if (retitle) t.text = idea.text
        if (restate) t.done = done
      }
  // A new planned date carries the planned work along to that week (see carryIdea).
  if (patch.date && linked.length && !isPageLocked(s as State, 'week', weekStart(patch.date))) carryIdea(s, ideaId, weekStart(patch.date), emptyWeek)
}

export function editWork(ideaId: string, patch: WorkPatch): string | null {
  if (patch.date && validDayKey(patch.date)) {
    const reason = workMoveBlockReason(state, ideaId, weekStart(patch.date))
    if (reason) return reason
  }
  update((s) => applyWork(s, ideaId, patch))
  return null
}

/**
 * Put an idea into a week's plan. Never creates a second task: if it is already planned elsewhere
 * its copies in the latest week move here as one line (see carryIdea), and earlier copies stay where they are.
 * Lands unsorted, ready for the matrix.
 */
export function planIdea(ideaId: string, monday: string) {
  if (isPageLocked(state, 'week', monday)) return
  update((s) => {
    const idea = s.focus.ideas.find((i) => i.id === ideaId)
    if (!idea || !idea.text.trim()) return
    const linked = linkedWeekTasks(s, ideaId)
    if (linked.some((l) => l.monday === monday)) return
    if (workMoveBlockReason(s as State, ideaId, monday)) return
    if (linked.length) carryIdea(s, ideaId, monday, emptyWeek)
    else ensureWeek(s, monday).tasks.push({ id: uid(), text: idea.text.trim(), q: null, done: idea.status === 'done', ideaId })
  })
}

/** Why moving this planned idea to a week is refused, if its source or target is locked. */
export function workMoveBlockReason(s: State, ideaId: string, monday: string): string | null {
  const linked = linkedWeekTasks(s, ideaId)
  if (!linked.length) return null
  const source = linked[linked.length - 1].monday
  if (source === monday) return null
  if (isPageLocked(s, 'week', source)) return 'The current planned week is locked. Unlock it before moving this work.'
  if (isPageLocked(s, 'week', monday)) return 'The target week is locked. Unlock it before moving this work.'
  if (linked.some((l) => l.monday === monday)) return 'This work is already planned in the target week.'
  return null
}

/** Complete/uncomplete a week task and keep linked day tasks (and its idea) in sync. */
export function setWeekTaskDone(mondayKey: string, taskId: string, done: boolean) {
  update((s) => {
    if (isPageLocked(s as State, 'week', mondayKey)) return
    const t = s.weeks[mondayKey]?.tasks.find((x) => x.id === taskId)
    if (!t) return
    if (ideaOfWeekTask(s as State, t)) return applyWork(s, t.ideaId!, { status: done ? 'done' : 'doing' })
    t.done = done
    for (const d of Object.values(s.days))
      d.tasks.forEach((dt) => {
        if (dt.weekTaskId === taskId) dt.done = done
      })
  })
}

export function setDayTaskDone(dayKey: string, taskId: string, done: boolean) {
  update((s) => {
    if (isPageLocked(s as State, 'day', dayKey)) return
    const dt = s.days[dayKey]?.tasks.find((x) => x.id === taskId)
    if (!dt) return
    const idea = ideaOfDayTask(s as State, dt)
    if (idea) return applyWork(s, idea.id, { status: done ? 'done' : 'doing' })
    dt.done = done
    if (dt.weekTaskId) {
      const wt = findWeekTask(s, dt.weekTaskId)
      if (wt) wt.task.done = done
    }
  })
}

/** Rename a week or day task; a linked one renames the whole work item. */
export function renameWeekTask(mondayKey: string, taskId: string, text: string) {
  update((s) => {
    if (isPageLocked(s as State, 'week', mondayKey)) return
    const t = s.weeks[mondayKey]?.tasks.find((x) => x.id === taskId)
    if (!t) return
    t.text = text
    if (text.trim() && ideaOfWeekTask(s as State, t)) applyWork(s, t.ideaId!, { text })
  })
}

export function renameDayTask(dayKey: string, taskId: string, text: string) {
  update((s) => {
    if (isPageLocked(s as State, 'day', dayKey)) return
    const dt = s.days[dayKey]?.tasks.find((x) => x.id === taskId)
    if (!dt) return
    dt.text = text
    const idea = text.trim() ? ideaOfDayTask(s as State, dt) : undefined
    if (idea) applyWork(s, idea.id, { text })
  })
}

/** Starting focus time on a linked task means the idea is in progress. */
export function markStarted(dayKey: string, taskId: string) {
  if (isPageLocked(state, 'day', dayKey)) return
  const dt = state.days[dayKey]?.tasks.find((x) => x.id === taskId)
  const idea = dt && ideaOfDayTask(state, dt)
  if (idea && idea.status === 'idea') editWork(idea.id, { status: 'doing' })
}

// ───────── pencil lines: last week's unfinished work, offered until someone keeps it (see weekCopy.ts) ─────────

const PENCIL_KEY = 'duckbook:pencil'
/** Per period, the pencil lines this device has kept or dropped. Kept here, not in the notebook, so no data changes. */
type Left = Record<string, string[]>
const readLeft = (): Left => {
  try {
    const v = JSON.parse(localStorage.getItem(PENCIL_KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}
const left = observable<Left>(readLeft())
const prevWeek = (monday: string) => addDays(monday, -7)

/** Remember kept or dropped lines on this device, and forget periods already past. */
function leave(period: string, keys: string[]) {
  if (!keys.length) return
  const thisWeek = weekStart(todayKey())
  const next: Left = {}
  for (const [w, ks] of Object.entries(left.get())) if (w.startsWith('day:') ? w.slice(4) >= todayKey() : w >= thisWeek) next[w] = ks
  next[period] = [...new Set([...(next[period] ?? []), ...keys])]
  try {
    localStorage.setItem(PENCIL_KEY, JSON.stringify(next))
  } catch {
    /* Storage full or off: the lines come back on reload, which is harmless. */
  }
  left.set(next)
}

/** The pencil lines for a week. Read as JSON so the value stays the same until the lines change. */
export function usePencil(monday: string): Suggestions {
  const dropped = useSyncExternalStore(left.subscribe, left.get)[monday] ?? []
  const json = useStore((s) => JSON.stringify(suggestions(s, monday, prevWeek(monday), weekStart(todayKey()), dropped)))
  return JSON.parse(json) as Suggestions
}

export const dropPencil = (monday: string, key: string) => {
  if (!isPageLocked(state, 'week', monday)) leave(monday, [key])
}

/** Keep the pencil lines in `keys` as tasks of the week, and save. Only what is still offered is added. */
export async function keepPencil(monday: string, keys: string[]): Promise<boolean> {
  if (!isUnlocked() || isPageLocked(state, 'week', monday)) return false
  let kept: string[] = []
  update((s) => void (kept = keepSuggestions(s, monday, prevWeek(monday), weekStart(todayKey()), new Set(keys), emptyWeek)))
  // Record the lines as left only once the tasks are saved. If the save fails and the tab closes
  // first, they must still be offered: nothing was kept.
  const saved = await flush()
  if (saved) leave(monday, kept)
  return saved
}

/** Day keys share the local pencil memory, with a namespace separate from Monday week keys. */
export function useDayPencil(date: string): DaySuggestion[] {
  const dropped = useSyncExternalStore(left.subscribe, left.get)[`day:${date}`] ?? []
  const json = useStore((s) => JSON.stringify(daySuggestions(s, date, addDays(date, -1), todayKey(), dropped)))
  return JSON.parse(json) as DaySuggestion[]
}

export const dropDayPencil = (date: string, key: string) => {
  if (!isPageLocked(state, 'day', date)) leave(`day:${date}`, [key])
}

export async function keepDayPencil(date: string, keys: string[]): Promise<boolean> {
  if (!isUnlocked() || isPageLocked(state, 'day', date)) return false
  let kept: string[] = []
  update((s) => void (kept = keepDaySuggestions(s, date, addDays(date, -1), todayKey(), new Set(keys), emptyDay)))
  const saved = await flush()
  if (saved) leave(`day:${date}`, kept)
  return saved
}

/** Turning it on starts with the next week: the one under way is already being planned by hand. */
export function setAutoCopyWeek(on: boolean) {
  update((s) => {
    s.settings.autoCopyWeek = on
    if (on) s.settings.autoCopiedWeek = weekStart(todayKey())
  })
}

/** A pinned add-on keeps its tab in the top bar; unpinned ones live in the “…” menu. */
export const isAddOnPinned = (settings: Settings, id: AddOnTabId) => !settings.unpinnedAddOns[id]

export function setAddOnPinned(id: AddOnTabId, pinned: boolean) {
  update((s) => {
    if (pinned) delete s.settings.unpinnedAddOns[id]
    else s.settings.unpinnedAddOns[id] = true
  })
}

type AutoCopyNote = { kind: 'failed'; message: string } | { kind: 'waiting' } | null
const autoCopyNote = observable<AutoCopyNote>(null)

/** What to say about this week's automatic copy: nothing once it is no longer due, however that came about. */
export function useAutoCopyNote() {
  const note = useSyncExternalStore(autoCopyNote.subscribe, autoCopyNote.get)
  const due = useStore((s) => autoCopyDue(s, weekStart(todayKey())))
  return due ? note : null
}

let autoCopying = false

/**
 * The automatic copy, for the real current week only. Once for that week on any device: the "done"
 * mark is saved with the copy, in one batch. A notebook on Drive copies only straight after a sync
 * that succeeded, so it sees what other devices copied, deleted and marked; while no sync succeeds
 * the copy waits, however long that takes. A notebook not on Drive copies at once. Tabs take turns,
 * saving before letting go: two tabs creating the same new page would be a conflict to resolve.
 */
export async function runAutoCopy() {
  const monday = weekStart(todayKey())
  if (!autoCopyDue(state, monday)) return autoCopyNote.set(null)
  if (isPageLocked(state, 'week', monday)) return
  if (autoCopying || !isUnlocked()) return
  autoCopying = true
  const copy = async () => {
    // A joined notebook copies only after a sync that succeeded; a failed one answers 503 with the same status.
    const sync = await api<{ joined: unknown; synced: boolean }>('POST', '/api/sync/now', {}).catch((e) => {
      if (e instanceof ApiError && e.status === 503) return { joined: e.body.joined, synced: false }
      throw e
    })
    if (sync.joined && !sync.synced) return autoCopyNote.set({ kind: 'waiting' })
    const { docs } = await api<{ docs: ServerDoc[] }>('GET', '/api/data')
    if (!isUnlocked()) return
    adoptDocs(docs, 'merge')
    autoCopyNote.set(null)
    if (!autoCopyDue(state, monday)) return
    if (isPageLocked(state, 'week', monday)) return
    update((s) => void autoCopy(s, monday, emptyWeek))
    // Send the mark now, not a few seconds on: until it arrives another device can copy as well.
    if ((await flush()) && sync.joined) void api('POST', '/api/sync/now', {}).catch(() => {})
  }
  try {
    await (navigator.locks ? navigator.locks.request('duckbook-week-copy', copy) : copy())
  } catch (e) {
    // A lock is not a failure: it runs again on unlock. Anything else is said, and tried again.
    if (isUnlocked()) autoCopyNote.set({ kind: 'failed', message: `The plan wasn’t copied into this week: ${(e as Error).message} Trying again shortly.` })
  } finally {
    autoCopying = false
  }
}
