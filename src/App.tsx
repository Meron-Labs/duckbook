import { useEffect, useState, type ReactNode } from 'react'
import { connectGoogle, syncCompatible, syncNow, useSync, useSyncWatch } from './lib/sync'
import { useRoute, go, validRoute, type CoreView, type Route, type View } from './lib/router'
import { todayKey } from './lib/date'
import { boot, getSession, isAddOnPinned, lock, runAutoCopy, setAddOnPinned, useSaveStatus, useSession, useSettings } from './lib/store'
import type { Settings } from './lib/schema'
import { ADD_ON_TABS, addOnOn, addOnTabOf, viewOpen } from './lib/addons'
import { api } from './lib/api'
import { LEGACY_KEY, readLegacy, type LegacyInfo } from './lib/legacy'
import { LockScreen } from './components/LockScreen'
import { Banners, DesktopWelcome, LoadingScreen, MigrationScreen, OfflineScreen, OutdatedScreen } from './components/Gates'
import { MonthView } from './views/MonthView'
import { YearView } from './views/YearView'
import { WeekView } from './views/WeekView'
import { DayView } from './views/DayView'
import { ReflectView } from './views/ReflectView'
import { FocusView } from './views/FocusView'
import { ContactsView } from './views/ContactsView'
import { LibraryView } from './views/LibraryView'
import { dateUnit, stepDate } from './components/DateStepper'
import { FocusTimer } from './components/FocusTimer'
import { Tour } from './components/Tour'
import { SettingsPage, type SettingsSection } from './components/SettingsPanel'
import { AddOnMenu } from './components/AddOnMenu'
import { PageActionsProvider } from './components/PageMenu'

const TABS: { view: CoreView; mark: string; label: string; key: string }[] = [
  { view: 'month', mark: '1', label: 'Month', key: 'M' },
  { view: 'week', mark: '2·3', label: 'Week', key: 'W' },
  { view: 'day', mark: '4', label: 'Day', key: 'D' },
  { view: 'reflect', mark: '5', label: 'Reflect', key: 'R' },
]

// Every page, core or add-on. Add-ons with a page of their own come from lib/addons.ts and keep a tab
// in the row unless unpinned into the “…” menu.
const PAGES: Record<Exclude<View, 'settings'>, (date: string) => ReactNode> = {
  month: (date) => <MonthView date={date} />,
  week: (date) => <WeekView date={date} />,
  day: (date) => <DayView date={date} />,
  reflect: (date) => <ReflectView date={date} />,
  year: (date) => <YearView date={date} />,
  focus: (date) => <FocusView date={date} />,
  contacts: () => <ContactsView />,
  library: () => <LibraryView />,
}

// Settings is a page you step into; remember where you came from (survives a reload of the tab).
const RETURN_KEY = 'duckbook:settings-return'
const SECTION_KEY = 'duckbook:settings-section'

function openSettings(from: Route, section?: SettingsSection) {
  if (from.view !== 'settings') sessionStorage.setItem(RETURN_KEY, JSON.stringify(from))
  if (section) sessionStorage.setItem(SECTION_KEY, section)
  go('settings', from.date)
}

/**
 * The page Settings was opened from; it stays visible behind the dialog. If its add-on was turned off
 * in Settings, the page it goes to instead.
 */
function settingsReturn(settings: Settings, date: string): Route {
  let r: unknown = null
  try {
    r = JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? 'null')
  } catch {}
  if (!validRoute(r) || r.view === 'settings') return { view: 'day', date }
  const tab = addOnTabOf(r.view)
  return tab && !addOnOn(settings, tab.id) ? { view: tab.offTo, date: r.date } : r
}

function leaveSettings(settings: Settings, date: string) {
  const r = settingsReturn(settings, date)
  go(r.view, r.date)
}

function Notebook({ legacy, onLegacyChange }: { legacy: LegacyInfo | null; onLegacyChange: () => void }) {
  const { view, date } = useRoute()
  const settings = useSettings()
  const { status } = useSession()
  const [section, setSection] = useState<SettingsSection>(() => (sessionStorage.getItem(SECTION_KEY) as SettingsSection) || 'notebook')
  const inSettings = view === 'settings'
  const shown = inSettings ? settingsReturn(settings, date) : { view, date }
  useEffect(() => {
    if (inSettings) setSection((sessionStorage.getItem(SECTION_KEY) as SettingsSection) || 'notebook')
  }, [inSettings])
  const pinEnabled = !!status?.pinEnabled
  const enabledAddOns = ADD_ON_TABS.filter((t) => addOnOn(settings, t.id))
  const tabs = [...TABS, ...enabledAddOns.filter((t) => isAddOnPinned(settings, t.id))]
  const allTabs = [...TABS, ...enabledAddOns]
  // The row's own active tab marks a pinned add-on; “…” marks one that lives only in the menu.
  const activeAddOn = enabledAddOns.find((t) => t.view === shown.view && !isAddOnPinned(settings, t.id)) ?? null
  // Pages not tied to a date (Contacts, Photos) have nothing to step through.
  const dated = !inSettings && dateUnit(view) !== null
  const open = viewOpen(settings, view)

  // A turned-off add-on's page isn't reachable; its data stays untouched.
  useEffect(() => {
    const tab = addOnTabOf(view)
    if (tab && !open) go(tab.offTo, date)
  }, [view, open, date])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.defaultPrevented || el.closest('input, textarea, select, [contenteditable], [role="textbox"]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (inSettings) {
        if (e.key === 'Escape') leaveSettings(settings, date)
        return
      }
      if (e.key === 'ArrowLeft' && dated) go(view, stepDate(view, date, -1))
      else if (e.key === 'ArrowRight' && dated) go(view, stepDate(view, date, 1))
      else if (e.key.toLowerCase() === 't' && dated) go(view, todayKey())
      else if (e.key.toLowerCase() === 'l' && pinEnabled) void lock()
      else {
        const tab = allTabs.find((t) => t.key === e.key.toUpperCase())
        if (tab) go(tab.view, date)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, date, pinEnabled, settings, inSettings])

  useEffect(() => {
    document.documentElement.dataset.ink = settings.ink
  }, [settings.ink])

  return (
    <div className="app">
      <nav className="topbar">
        <a className="wordmark" href="#/" aria-label="duckbook, go to today">
          <em>duck</em>book
        </a>

        <div className="tabs-row">
          <div className="tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.view}
                role="tab"
                aria-selected={shown.view === t.view}
                className={`tab ${shown.view === t.view ? 'is-active' : ''} ${addOnTabOf(t.view) ? 'tab-module' : ''}`}
                onClick={() => go(t.view, date)}
                title={`${t.label} (${t.key})`}
              >
                <span className="step-num">{t.mark}</span>
                {t.label}
              </button>
            ))}
          </div>
          {enabledAddOns.length > 0 && (
            <AddOnMenu
              addOns={enabledAddOns}
              active={activeAddOn}
              isPinned={(id) => isAddOnPinned(settings, id)}
              onOpen={(t) => go(t.view, date)}
              onTogglePin={(id) => setAddOnPinned(id, !isAddOnPinned(settings, id))}
            />
          )}
        </div>

        <div className="topbar-end">
          <SyncIndicator onOpenSync={() => openSettings({ view, date }, 'data')} />
          <SaveIndicator />
          {pinEnabled && (
            <button className="icon-btn" onClick={() => void lock()} aria-label="Lock" title="Lock (L)">
              <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden>
                <rect x="4.5" y="9" width="11" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
                <path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
          )}
          <button
            className={`icon-btn ${inSettings ? 'is-on' : ''}`}
            onClick={() => (inSettings ? leaveSettings(settings, date) : openSettings({ view, date }))}
            aria-label="Settings"
            title="Settings"
          >
            <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden>
              {/* A thin cog with rounded teeth, drawn in the same ink line as the other icons. */}
              <path
                d="M8.2 4.17L8.6 1.82h2.8l.4 2.35 1.63.79 2.09-1.16 1.75 2.2-1.59 1.78.4 1.76 2.21.91-.63 2.74-2.38-.14-1.13 1.42.66 2.29-2.53 1.22-1.38-1.95H9.1l-1.38 1.95-2.53-1.22.66-2.29-1.13-1.42-2.38.14-.63-2.74 2.21-.91.4-1.76-1.59-1.78 1.75-2.2 2.09 1.16z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.15"
                strokeLinejoin="round"
              />
              <circle cx="10" cy="10" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.15" />
            </svg>
          </button>
        </div>
      </nav>

      <Banners legacy={legacy} onOpenSettings={(s) => openSettings({ view, date }, s)} />

      <main className={`desk view-${shown.view}`} key={`${shown.view}`} inert={inSettings}>
        <PageActionsProvider>{shown.view !== 'settings' && viewOpen(settings, shown.view) && PAGES[shown.view](shown.date)}</PageActionsProvider>
      </main>

      {inSettings && (
        <SettingsPage
          section={section}
          onSection={(s) => {
            sessionStorage.setItem(SECTION_KEY, s)
            setSection(s)
          }}
          onBack={() => leaveSettings(settings, date)}
          legacy={legacy}
          onLegacyChange={onLegacyChange}
        />
      )}

      <FocusTimer />
      {!inSettings && open && <Tour page={view} />}
    </div>
  )
}

function SaveIndicator() {
  const s = useSaveStatus()
  const text = s.kind === 'saving' ? 'Saving…' : s.kind === 'conflict' ? 'Not saved: changed elsewhere' : s.kind === 'error' ? 'Not saved' : ''
  return (
    <span className={`save-status is-${s.kind}`} role="status" data-save={s.kind}>
      {text}
    </span>
  )
}

/** Changes here that Drive doesn't have after this long are worth a word in the header. */
const SYNC_BEHIND_MS = 60_000

/**
 * With Drive sync on: says so when this computer's saved changes haven't reached Drive, or sync isn't
 * working, with the next step. Nothing while sync keeps up, and nothing while a save itself is unsettled.
 */
function SyncIndicator({ onOpenSync }: { onOpenSync: () => void }) {
  const st = useSync()
  const save = useSaveStatus()
  if (!st?.joined || save.kind !== 'saved') return null
  const reconnect = !st.google.connected || st.google.needsReconnect
  const behind = !!st.pendingSince && Date.now() - Date.parse(st.pendingSince) > SYNC_BEHIND_MS
  if (!reconnect && !st.wrongDrive && !st.error && !behind) return null
  // A server on an older sync build can't be trusted to check the Drive: no sign-in or sync from here.
  const stale = !syncCompatible(st)
  const kind = stale ? 'restart' : reconnect ? 'reconnect' : st.wrongDrive ? 'wrong-drive' : 'retry'
  const [label, act] = stale ? ['Sync settings', onOpenSync] : reconnect ? ['Reconnect', () => void connectGoogle().catch(() => onOpenSync())] : st.wrongDrive ? ['Sync settings', onOpenSync] : ['Retry', () => void syncNow().catch(() => {})]
  return (
    <span className="sync-status" role="status" data-sync={kind} title={st.error ?? undefined}>
      {st.pendingSince ? 'Saved on this computer, not yet in Drive' : 'Not syncing with Drive'}
      <button className="link-btn" disabled={st.running || st.google.connecting} onClick={act}>
        {label}
      </button>
    </span>
  )
}

/** Locks after the chosen idle time, and keeps the server session alive while you're active. */
function useIdleLock(enabled: boolean, minutes: number) {
  useEffect(() => {
    if (!enabled) return
    // Activity in any duckbook tab counts, so an idle background tab never locks the one you're using.
    const channel = new BroadcastChannel('duckbook-activity')
    let last = Date.now()
    let lastShared = 0
    let lastPing = 0
    const pingEvery = minutes > 0 ? Math.min(60_000, (minutes * 60_000) / 3) : 60_000
    const active = () => {
      last = Date.now()
      if (last - lastShared > 2000) {
        lastShared = last
        channel.postMessage(last)
      }
      if (last - lastPing > pingEvery) {
        lastPing = last
        void api('POST', '/api/ping').catch(() => {})
      }
    }
    channel.onmessage = (e: MessageEvent<number>) => (last = Math.max(last, e.data))
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const
    events.forEach((ev) => window.addEventListener(ev, active, { passive: true }))
    const t = setInterval(() => {
      if (minutes > 0 && Date.now() - last >= minutes * 60_000) void lock()
    }, 5000)
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, active))
      clearInterval(t)
      channel.close()
    }
  }, [enabled, minutes])
}

/** A new week can begin with the notebook open: look now and then, and on coming back to the window. */
function useWeekRollover(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const check = () => void runAutoCopy()
    const t = setInterval(check, 60_000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [enabled])
}

export function App() {
  const { phase, status } = useSession()
  const [legacy, setLegacy] = useState<LegacyInfo | null | undefined>(undefined)
  // Decided once per session, so the "moved and verified" result stays on screen until dismissed.
  const [migration, setMigration] = useState<'unknown' | 'show' | 'done'>('unknown')
  const [welcome, setWelcome] = useState<'unknown' | 'show' | 'done'>('unknown')

  useEffect(() => void boot(), [])

  // Read the marker at call time: callers may hold an older render's copy of this function.
  const checkLegacy = () => void readLegacy(getSession().status?.migration?.sourceHash).then(setLegacy)
  useEffect(() => {
    if (phase !== 'unlocked') return setLegacy(undefined)
    checkLegacy()
    // An old-version tab may still be writing to the browser copy.
    const onStorage = (e: StorageEvent) => e.key === LEGACY_KEY && checkLegacy()
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, status?.migration?.sourceHash])

  useEffect(() => {
    if (migration !== 'unknown' || legacy === undefined) return
    setMigration(legacy && !legacy.migrated && status?.docCount === 0 ? 'show' : 'done')
  }, [legacy, migration, status?.docCount])

  useEffect(() => {
    if (welcome !== 'unknown' || phase !== 'unlocked' || status?.docCount === undefined) return
    setWelcome(status.desktop?.webImport && status.docCount === 0 ? 'show' : 'done')
  }, [welcome, phase, status])

  useIdleLock(phase === 'unlocked' && !!status?.pinEnabled, status?.autoLockMin ?? 0)
  useSyncWatch(phase === 'unlocked')
  useWeekRollover(phase === 'unlocked')

  if (phase === 'loading') return <LoadingScreen />
  if (phase === 'offline') return <OfflineScreen />
  if (phase === 'outdated') return <OutdatedScreen />
  if (phase === 'locked') return <LockScreen />
  if (legacy === undefined || migration === 'unknown') return <LoadingScreen />
  if (migration === 'show' && legacy) {
    return <MigrationScreen legacy={legacy} onDone={() => setMigration('done')} onSkip={() => setMigration('done')} />
  }
  if (welcome === 'unknown') return <LoadingScreen />
  if (welcome === 'show') return <DesktopWelcome onDone={() => setWelcome('done')} />
  return <Notebook legacy={legacy} onLegacyChange={checkLegacy} />
}
