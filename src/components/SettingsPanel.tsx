import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from '../lib/api'
import { flush, isAddOnPinned, lock, reloadAll, reloadStatus, setAddOnPinned, setAutoCopyWeek, setAutoLockPast, update, useAutoCopyNote, useSession, useSettings } from '../lib/store'
import { migrateLegacy, removeLegacy, type LegacyInfo } from '../lib/legacy'
import { todayKey } from '../lib/date'
import type { Settings, Summary } from '../lib/schema'
import { describe } from './Gates'
import { getPaper, setPaper } from '../lib/paper'
import { setHabitMark, useHabitMark } from '../lib/habitMark'
import { setBlur, useBlur } from '../lib/contactBlur'
import { ADD_ONS, ADD_ON_LIST, ADD_ON_TABS, addOnOn, addOnTabOf, versionOf, type AddOnEntry, type AddOnId, type AddOnTab } from '../lib/addons'
import { TEXT_SIZES, canSetTextSize, setTextSize, useTextSize } from '../lib/textSize'
import { INK_STEPS, setInkStep, useInkStep } from '../lib/inkSize'
import { resetTour } from '../lib/tour'
import { HabitMark } from './HabitMark'
import { Stepper } from './ui'
import { setDefaultView, useDefaultView, type TimerView } from '../lib/timer'
import { SITE, SYNC_RESTART, connectGoogle, loadSync, syncAction, syncNow, useSync, type JoinResult, type SyncInspection, type SyncStatus } from '../lib/sync'
import { SYNC_API_LEVEL } from '../lib/schema'
import { updateAction, useUpdates } from '../lib/updates'

interface Backup { file: string; kind: string; createdAt: string; docs: number; bytes: number; verified: boolean }

const KIND: Record<string, string> = {
  auto: 'Automatic',
  manual: 'Manual',
  'pre-import': 'Before import',
  'pre-migration': 'Before moving browser pages',
  'pre-restore': 'Before restore',
  'pre-sync': 'Before taking the Drive notebook',
  'pre-combine': 'Before combining notebooks',
  'pre-upgrade': 'Before this version first opened it',
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** After a restore or import: what came along that this version keeps but cannot show, and what it set aside. */
const keptNote = (n = 0, aside = 0) =>
  (n ? ` Kept ${n} ${n === 1 ? 'item' : 'items'} this version can’t show.` : '') +
  (aside ? ` Set aside ${aside} ${aside === 1 ? 'value' : 'values'} it can’t keep in place; the export includes them.` : '')

export type SettingsSection = 'notebook' | 'planning' | 'timer' | 'keys' | 'privacy' | 'data' | 'updates' | 'addons'

const TIMER_VIEWS: { key: TimerView; label: string }[] = [
  { key: 'overlay', label: 'Over the page' },
  { key: 'mini', label: 'Small' },
  { key: 'full', label: 'Full screen' },
]

// Thin ink icons for the index, one per section.
const ICONS: Record<SettingsSection, string> = {
  notebook: 'M4 3.5h8.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4zM4 3.5v13M7 7h4',
  planning: 'M4 5h12v11.5H4zM4 8.5h12M7.5 3v3M12.5 3v3',
  timer: 'M10 17a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM10 8v3l2 1.5M8.5 3h3',
  keys: 'M3 6.5h14v8H3zM6 9.5h.01M9 9.5h.01M12 9.5h.01M14.5 9.5h.01M7 12h6',
  privacy: 'M5.5 9h9v7.5h-9zM7.5 9V6.8a2.5 2.5 0 0 1 5 0V9',
  data: 'M10 3.5c3.3 0 6 1 6 2.2v8.6c0 1.2-2.7 2.2-6 2.2s-6-1-6-2.2V5.7c0-1.2 2.7-2.2 6-2.2zM4 5.7c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2',
  updates: 'M10 3.5v9M6.5 9l3.5 3.5L13.5 9M4 16.5h12',
  addons: 'M10 3.5l1.6 4.4 4.4 1.6-4.4 1.6L10 15.5l-1.6-4.4L4 9.5l4.4-1.6z',
}

const GROUPS: { title: string; items: { key: SettingsSection; label: string }[] }[] = [
  { title: 'Notebook', items: [{ key: 'notebook', label: 'Look & feel' }, { key: 'planning', label: 'Planning' }, { key: 'timer', label: 'Focus timer' }, { key: 'keys', label: 'Shortcuts' }] },
  { title: 'This computer', items: [{ key: 'privacy', label: 'Privacy' }, { key: 'data', label: 'Data' }, { key: 'updates', label: 'Updates' }] },
  { title: 'Extras', items: [{ key: 'addons', label: 'Add-ons' }] },
]
const LABEL = Object.fromEntries(GROUPS.flatMap((g) => g.items.map((x) => [x.key, x.label]))) as Record<SettingsSection, string>

const canUpdate = (u: ReturnType<typeof useUpdates>) => !!u && u.status !== 'off'

interface Disclosure { label: string; content: ReactNode; className?: string }

/** One setting: what it is on the left, the control on the right. */
function Row({ title, help, below, details = [], children }: { title: string; help?: ReactNode; below?: ReactNode; details?: Disclosure[]; children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null)
  const id = useId()
  return (
    <div className="sd-row">
      <div className="sd-row-text">
        <div className="sd-row-heading">
          <div className="sd-row-title">{title}</div>
          {details.map((detail, i) => (
            <button key={detail.label} className={`sd-more ${detail.className ?? ''}`} aria-label={`${title}: ${detail.label}`} aria-expanded={open === (detail.className ?? detail.label)} aria-controls={`${id}-${i}`} onClick={() => setOpen(open === (detail.className ?? detail.label) ? null : detail.className ?? detail.label)}>
              {detail.label}
            </button>
          ))}
        </div>
        {help && <p className="sd-row-help">{help}</p>}
        {below}
      </div>
      <div className="sd-row-control" role="group" aria-label={title}>{children}</div>
      {details.map((detail, i) => <div key={i} id={`${id}-${i}`} className="sd-row-details" hidden={open !== (detail.className ?? detail.label)}>{detail.content}</div>)}
    </div>
  )
}

/** Settings as a dialog over the page you came from; ✕ or Esc returns to it. */
export function SettingsPage({
  section,
  onSection,
  onBack,
  legacy,
  onLegacyChange,
}: {
  section: SettingsSection
  onSection: (s: SettingsSection) => void
  onBack: () => void
  legacy: LegacyInfo | null
  onLegacyChange: () => void
}) {
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const el = dialog.current!
    el.querySelector<HTMLButtonElement>('.sd-tab[aria-current]')?.focus()
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const items = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([hidden]), select:not(:disabled), summary, a[href], [tabindex="0"]')]
        .filter((item) => item.getClientRects().length > 0)
      const first = items[0]
      const last = items.at(-1)
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    el.addEventListener('keydown', trap)
    return () => { el.removeEventListener('keydown', trap); opener?.focus() }
  }, [])
  useEffect(() => { dialog.current?.querySelector('.sd-body')?.scrollTo(0, 0) }, [section])
  const s = useSettings()
  const [tourMsg, setTourMsg] = useState('')
  const [paper, setPaperState] = useState(getPaper)
  const habitMark = useHabitMark()
  const textSize = useTextSize()
  const inkStep = useInkStep()
  const timerView = useDefaultView()
  const copyNote = useAutoCopyNote()
  const { status } = useSession()
  // Only the installed desktop app updates itself; elsewhere the section isn't there.
  const updatable = canUpdate(useUpdates())
  const current = LABEL[section] && (section !== 'updates' || updatable) ? section : 'notebook'

  return (
    <div className="settings-dialog">
      <div className="sd-backdrop" onClick={onBack} />
      <section ref={dialog} className="sheet settings" role="dialog" aria-modal="true" aria-label="Settings">
        <nav className="sd-nav" aria-label="Settings sections">
          <div className="sd-title">Settings</div>
          {GROUPS.map((g) => (
            <div key={g.title} className="sd-group">
              <div className="sd-group-title">{g.title}</div>
              {g.items.filter((x) => x.key !== 'updates' || updatable).map((x) => (
                <button key={x.key} className={`sd-tab ${current === x.key ? 'is-on' : ''}`} aria-current={current === x.key ? 'page' : undefined} onClick={() => onSection(x.key)}>
                  <svg viewBox="0 0 20 20" aria-hidden>
                    <path d={ICONS[x.key]} />
                  </svg>
                  {x.label}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sd-body">
          <header className="sd-head">
            <h2>{LABEL[current]}</h2>
            <button className="icon-btn sd-close" onClick={onBack} aria-label="Close settings" title="Close (Esc)">
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </header>

          {current === 'notebook' && (
            <>
              <Row title="Ink">
                <div className="seg">
                  {(['serif', 'hand'] as const).map((ink) => (
                    <button key={ink} aria-pressed={s.ink === ink} className={s.ink === ink ? 'is-on' : ''} onClick={() => update((st) => void (st.settings.ink = ink))} data-ink-sample={ink}>
                      {ink === 'serif' ? 'Serif' : 'Handwritten'}
                    </button>
                  ))}
                </div>
              </Row>
              <Row title="Writing size" help="Your writing only. Saved on this device." details={[{ label: 'More', content: 'Writing size changes your text, not labels or headings; notes grow most. Writing size is saved on this device.' }]}>
                <div className="seg">
                  {INK_STEPS.map((k) => (
                    <button key={k.key} aria-pressed={inkStep.key === k.key} className={inkStep.key === k.key ? 'is-on' : ''} onClick={() => setInkStep(k)}>
                      {k.label}
                    </button>
                  ))}
                </div>
                <p className="ink ink-note ink-sample">Today I wrote this in my own hand.</p>
              </Row>
              <Row title="Paper" details={[{ label: 'More', content: 'Paper is saved on this device and also applies to the lock screen.' }]}>
                <div className="seg">
                  {(['white', 'cream'] as const).map((p) => (
                    <button key={p} aria-pressed={paper === p} className={paper === p ? 'is-on' : ''} onClick={() => (setPaper(p), setPaperState(p))}>
                      <span className={`swatch swatch-${p}`} aria-hidden />
                      {p === 'white' ? 'White' : 'Cream'}
                    </button>
                  ))}
                </div>
              </Row>
              {canSetTextSize && (
                <Row title="Size" help="Scale the whole notebook on this device.">
                  <div className="seg">
                    {TEXT_SIZES.map((t) => (
                      <button key={t.factor} aria-pressed={textSize === t.factor} className={textSize === t.factor ? 'is-on' : ''} onClick={() => setTextSize(t.factor)}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                </Row>
              )}
              <Row title="Habit marks" help="Completed days in the habit tracker." details={[{ label: 'More', content: 'Habit marks are saved on this device.' }]}>
                <div className="seg seg-marks">
                  {(['dot', 'hatch', 'tick'] as const).map((m) => (
                    <button key={m} aria-pressed={habitMark === m} className={habitMark === m ? 'is-on' : ''} onClick={() => setHabitMark(m)}>
                      <HabitMark on seed={`sample-${m}`} as={m} />
                      {m === 'dot' ? 'Ink dot' : m === 'hatch' ? 'Hatched' : 'Tick'}
                    </button>
                  ))}
                </div>
              </Row>
              <Row title="Tour" help={tourMsg || 'Tips for each page.'}>
                <button className="text-btn" onClick={() => (resetTour(), setTourMsg('Tips will appear on your next visit.'))}>
                  Show the tour again
                </button>
              </Row>
            </>
          )}

          {current === 'planning' && (
            <>
              <Row title="Lock past pages automatically" help="After each day, week or month ends. You can unlock any page.">
                <label className="module-toggle switch">
                  <input type="checkbox" role="switch" checked={s.autoLockPast} onChange={(e) => setAutoLockPast(e.target.checked)} aria-label="Lock past days, weeks and months" />
                  <span className="switch-track" aria-hidden />
                </label>
              </Row>
              <Row title="Copy the plan into each new week" help="Bring unfinished plans forward. Starts next week." details={[{ label: 'More', content: 'Copies unfinished tasks, habits, Self-care and planned Focus Map work once per week. With Drive sync on, copying waits for a successful sync. Other lines appear in pencil on Weekly planning to keep or drop.' }]} below={copyNote?.kind === 'waiting' && <p className="sd-row-help copy-waiting">This week’s copy is waiting for a sync with Drive.</p>}>
                <label className="module-toggle switch">
                  <input type="checkbox" role="switch" checked={s.autoCopyWeek} onChange={(e) => setAutoCopyWeek(e.target.checked)} aria-label="Copy the plan into each new week" />
                  <span className="switch-track" aria-hidden />
                </label>
              </Row>
            </>
          )}

          {current === 'timer' && (
            <>
              <Row title="Focus" help="One block per Day circle. Applies next block.">
                <Stepper label="minutes of focus" unit="min" value={s.focusMin} min={5} max={90} step={5} onChange={(v) => update((st) => void (st.settings.focusMin = v))} />
              </Row>
              <Row title="Break">
                <Stepper label="minutes of break" unit="min" value={s.breakMin} min={1} max={30} onChange={(v) => update((st) => void (st.settings.breakMin = v))} />
              </Row>
              <Row title="Open the timer" help="Choose the starting view.">
                <div className="seg">
                  {TIMER_VIEWS.map((v) => (
                    <button key={v.key} aria-pressed={timerView === v.key} className={timerView === v.key ? 'is-on' : ''} onClick={() => setDefaultView(v.key)}>
                      {v.label}
                    </button>
                  ))}
                </div>
              </Row>
            </>
          )}

          {current === 'keys' && (
            <div className="sd-keys">
              {[
                ['Previous / next', '\u2190 \u2192'],
                ['Today', 'T'],
                ['Month, Week, Day, Reflect', 'M W D R'],
                ...ADD_ON_TABS.filter((t) => addOnOn(s, t.id)).map((t) => [t.label, t.key]),
                ...(status?.pinEnabled ? [['Lock now', 'L']] : []),
                ['Month day text size', 'Ctrl [ ]'],
                ['Pause / resume timer', 'Space'],
                ['Close Settings / shrink timer', 'Esc'],
              ].map(([title, key]) => <Row key={key} title={title}><kbd>{key}</kbd></Row>)}
            </div>
          )}

          {current === 'privacy' && <PrivacyLock pinEnabled={!!status?.pinEnabled} autoLockMin={status?.autoLockMin ?? 15} />}

          {current === 'data' && (
            <>
              <SyncSection />
              <Backups />
              <DataSection dataDir={status?.dataDir} quarantineCount={status?.quarantineCount ?? 0} />
              {status?.desktop?.webImport && <FromBrowserVersion />}
              {legacy && <OldBrowserCopy legacy={legacy} onChange={onLegacyChange} />}
            </>
          )}

          {current === 'updates' && <UpdatesSection />}

          {current === 'addons' && (
            <>
              <p className="sd-caption">Turn off an add-on to hide it. Its data stays saved. Unpin one to move its tab into the “…” menu.</p>
              {ADD_ON_LIST.filter((a) => !a.within).map((a) => {
                const Extra = EXTRA_ROWS[a.id]
                return (
                  <Fragment key={a.id}>
                    <AddOnRow addOn={a} settings={s} />
                    {s.modules[a.id] && ADD_ON_LIST.filter((c) => c.within === a.id).map((c) => <AddOnRow key={c.id} addOn={c} settings={s} />)}
                    {s.modules[a.id] && Extra && <Extra />}
                  </Fragment>
                )
              })}
            </>
          )}
        </div>
      </section>
    </div>
  )
}

/** An add-on's row in Settings, from lib/addons.ts: its switch, its version and, for one with a tab, the pin. */
function AddOnRow({ addOn, settings }: { addOn: AddOnEntry; settings: Settings }) {
  const on = settings.modules[addOn.id]
  const tab = addOn.page && addOnTabOf(addOn.page.view)
  return (
    <Row
      title={addOn.label}
      help={addOn.help}
      below={
        <>
          <AddOnVersion id={addOn.id} />
          {on && tab && <AddOnPin tab={tab} pinned={isAddOnPinned(settings, tab.id)} />}
        </>
      }
      details={addOn.more ? [{ label: 'More', content: addOn.more }] : []}
    >
      <label className="module-toggle switch">
        <input type="checkbox" role="switch" checked={on} onChange={(e) => update((st) => void (st.settings.modules[addOn.id] = e.target.checked))} aria-label={addOn.label} />
        <span className="switch-track" aria-hidden />
      </label>
    </Row>
  )
}

/** Choices kept on this device that belong to an add-on, shown under it while it is on. */
const EXTRA_ROWS: Partial<Record<AddOnId, () => ReactNode>> = {
  contacts: function ContactBlurRows() {
    const blurNotes = useBlur('notes')
    const blurDisc = useBlur('disc')
    return (
      <>
        <Row title="Blur notes" help="Hide contact notes until revealed." details={[{ label: 'More', content: 'Blur choices stay on this device.' }]}>
          <label className="module-toggle switch">
            <input type="checkbox" role="switch" checked={blurNotes} onChange={(e) => setBlur('notes', e.target.checked)} aria-label="Blur notes" />
            <span className="switch-track" aria-hidden />
          </label>
        </Row>
        <Row title="Blur DISC" help="Hide DISC details until revealed." details={[{ label: 'More', content: 'Blur choices stay on this device.' }]}>
          <label className="module-toggle switch">
            <input type="checkbox" role="switch" checked={blurDisc} onChange={(e) => setBlur('disc', e.target.checked)} aria-label="Blur DISC" />
            <span className="switch-track" aria-hidden />
          </label>
        </Row>
      </>
    )
  },
}

/** The same pin choice as the “…” menu, for when a reader is already in Settings. */
function AddOnPin({ tab, pinned }: { tab: AddOnTab; pinned: boolean }) {
  return (
    <button
      type="button"
      className="text-btn addon-pin"
      aria-label={`${pinned ? 'Unpin' : 'Pin'} ${tab.label} tab`}
      onClick={() => setAddOnPinned(tab.id, !pinned)}
      title={pinned ? 'Move this add-on into the “…” menu' : 'Show this add-on’s tab in the row'}
    >
      {pinned ? 'Unpin tab' : 'Pin tab'}
    </button>
  )
}

/** An add-on's own version; its history folds out. */
function AddOnVersion({ id }: { id: AddOnId }) {
  const { history } = ADD_ONS[id]
  return (
    <details className="addon-version">
      <summary>Version {versionOf(id)}</summary>
      <ul>
        {history.map((h) => (
          <li key={h.version}>
            <span className="addon-version-num">{h.version}</span> {h.note}
          </li>
        ))}
      </ul>
    </details>
  )
}

function PinField({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  return (
    <label className="pin-field">
      <span>{label}</span>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    </label>
  )
}

function PrivacyLock({ pinEnabled, autoLockMin }: { pinEnabled: boolean; autoLockMin: number }) {
  const [mode, setMode] = useState<'idle' | 'set' | 'change' | 'remove'>('idle')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState('')

  const reset = () => {
    setMode('idle')
    setCurrent('')
    setNext('')
    setAgain('')
  }

  const save = async () => {
    if (mode !== 'remove' && (next.length !== 6 || next !== again)) return setMsg(next.length !== 6 ? 'Use exactly 6 digits.' : 'The two PINs don’t match.')
    try {
      await api('PUT', '/api/lock-settings', { currentPin: current || undefined, pin: mode === 'remove' ? null : next })
      setMsg(mode === 'remove' ? 'PIN removed.' : 'PIN saved.')
      reset()
      await reloadStatus()
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  const setAuto = async (min: number) => {
    await api('PUT', '/api/lock-settings', { autoLockMin: min })
    await reloadStatus()
  }

  return (
    <div className="setting">
      {mode === 'idle' ? (
        pinEnabled ? (
          <>
            <Row details={[{ label: 'More', content: 'The PIN is an access lock, not encryption. Anyone who can open files on this computer can still read the database.' }]} title="Privacy lock" help="PIN is on."><div className="sd-btns">
              <button className="text-btn" onClick={() => void lock()}>
                Lock now
              </button>
              <button className="text-btn" onClick={() => setMode('change')}>
                Change PIN
              </button>
              <button className="text-btn" onClick={() => setMode('remove')}>
                Turn off
              </button>
            </div></Row>
            <Row title="Lock after">
              <select aria-label="Lock after" value={autoLockMin} onChange={(e) => void setAuto(Number(e.target.value))}>
                {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min idle</option>)}
                <option value={0}>only when I lock</option>
              </select>
            </Row>
          </>
        ) : (
          <Row details={[{ label: 'More', content: 'The PIN is an access lock, not encryption. Anyone who can open files on this computer can still read the database.' }]} title="Privacy lock" help="Keep pages behind a PIN."><button className="text-btn" onClick={() => setMode('set')}>
            Set a 6-digit PIN
          </button></Row>
        )
      ) : (
        <div className="pin-form">
          {mode !== 'set' && <PinField label="Current PIN" value={current} onChange={setCurrent} autoFocus />}
          {mode !== 'remove' && (
            <>
              <PinField label="New PIN" value={next} onChange={setNext} autoFocus={mode === 'set'} />
              <PinField label="Again" value={again} onChange={setAgain} />
            </>
          )}
          <div className="row-btns">
            <button className="text-btn" onClick={() => void save()}>
              {mode === 'remove' ? 'Turn off lock' : 'Save PIN'}
            </button>
            <button className="text-btn" onClick={reset}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && <p className="small setting-msg">{msg}</p>}
    </div>
  )
}

const ago = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : fmtTime(iso)
}

/** Desktop app updates: one line of status, one next step. Nothing downloads or installs unasked. */
function UpdatesSection() {
  const u = useUpdates()
  const [busy, setBusy] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000)
    return () => window.clearInterval(t)
  }, [])
  if (!u || u.status === 'off') return null
  const btn = (label: string, action: Parameters<typeof updateAction>[0]) => (
    <button
      className="text-btn"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void updateAction(action).finally(() => setBusy(false))
      }}
    >
      {label}
    </button>
  )

  let help: ReactNode = `Duckbook ${u.current} · ${u.checkedAt ? `up to date, checked ${ago(u.checkedAt)}` : 'not checked yet'}`
  let control: ReactNode = btn('Check now', 'check')
  if (u.status === 'checking') [help, control] = ['Checking for updates…', null]
  else if (u.status === 'available') [help, control] = [`Duckbook ${u.version} is available. You have ${u.current}.`, btn('Download', 'download')]
  else if (u.status === 'downloading') [help, control] = [`Downloading Duckbook ${u.version}… ${u.percent ?? 0}%`, null]
  else if (u.status === 'ready') [help, control] = [`Duckbook ${u.version} is ready to install.`, btn('Install and restart', 'install')]
  else if (u.status === 'installing') [help, control] = ['Saving your pages and closing…', null]
  else if (u.status === 'error') [help, control] = [u.version ? `Duckbook ${u.version} is available. You have ${u.current}.` : `Duckbook ${u.current}`, btn('Try again', u.version ? 'download' : 'check')]

  return (
    <div className="update-setting">
      <Row title="App updates" help={help} details={[
        { label: 'More', content: 'Installing saves your pages, closes Duckbook and opens the new version.' },
        ...(u.notes && ['available', 'downloading', 'ready', 'error'].includes(u.status) && u.version ? [{ label: "What's new", content: <div className="small update-notes">
          <strong>What’s new in {u.version}</strong>
          {'\n' + u.notes}
        </div> }] : []),
      ]}>
        {control}
      </Row>
      {u.status === 'downloading' && <progress className="update-progress" max={100} value={u.percent ?? 0} aria-label="Download progress" />}
      {u.error && (
        <p className="small setting-msg update-msg" role="alert">
          {u.error}
        </p>
      )}
    </div>
  )
}

const connectedAs = (a: SyncStatus['google']['account']) => {
  const who = a?.name && a.email ? `${a.name} (${a.email})` : (a?.email ?? a?.name)
  return who ? `Connected as ${who}.` : 'Connected.'
}

/**
 * Where to remove duckbook's access by hand when Google didn't confirm a sign-out (as on the website).
 * Shown as text: the desktop app opens only Google sign-in and Duckbook's own pages outside.
 */
const GOOGLE_CONNECTIONS = 'myaccount.google.com/permissions'

/** What joining did, one part per line. A first sync that failed afterwards does not undo the join. */
function joinReport(mode: 'start' | 'replace' | 'merge', r: JoinResult): string[] {
  if (r.resumed) return ['This computer was already part of this notebook, so sync carried on with it instead of combining. Changes made here since then go to Drive as well.']
  const lines: string[] = []
  if (mode === 'replace') lines.push('Drive’s pages are now on this computer.')
  if (mode === 'merge') lines.push(r.syncError ? 'This computer has joined the Drive notebook. Drive’s pages arrive here, and the two notebooks are combined, once sync finishes.' : 'Both notebooks are combined on this computer.')
  if (r.backup) {
    lines.push(mode === 'replace' ? 'Your previous pages were backed up first: “Before taking the Drive notebook” in Backups.' : 'Your pages were backed up first: “Before combining notebooks” in Backups.')
    lines.push('If you restore that backup while this computer syncs with Drive (or is paused), the restore reaches every computer that syncs with this notebook, not just this one.')
  }
  if (r.syncError) lines.push(`Sync hasn’t finished yet: ${r.syncError} Duckbook keeps trying.`)
  return lines
}

/** Google Drive sync: one line saying where things stand, one control for the next step. */
function SyncSection() {
  const st = useSync()
  const [inspect, setInspect] = useState<SyncInspection | null>(null)
  /** Bumped to look at the Drive again, as when what was shown is no longer what is there. */
  const [looks, setLooks] = useState(0)
  const [msg, setMsg] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [merging, setMerging] = useState(false)
  const [moving, setMoving] = useState(false)
  const [halting, setHalting] = useState(false)
  const [, tick] = useState(0)
  const connected = !!st?.google.connected && !st.google.needsReconnect
  const member = !!(st?.joined || st?.paused)

  useEffect(() => void loadSync().catch(() => {}), [])
  // "Synced 2 min ago" stays true; and while Google's page is open, watch for the sign-in to land.
  useEffect(() => {
    const t = window.setInterval(() => (st?.google.connecting ? void loadSync().catch(() => {}) : tick((n) => n + 1)), st?.google.connecting ? 2000 : 30_000)
    return () => window.clearInterval(t)
  }, [st?.google.connecting])
  useEffect(() => {
    if (!connected || member) return setInspect(null)
    let live = true
    void api<SyncInspection>('POST', '/api/sync/inspect').then(
      (seen) => {
        if (!live) return
        // A server that doesn't say which Drive it looked at can't tie setting up to it.
        if (typeof seen.drive !== 'string') return setMsg([SYNC_RESTART])
        setInspect(seen)
      },
      (e) => live && setMsg([(e as Error).message]),
    )
    return () => void (live = false)
  }, [connected, member, looks])
  useEffect(() => {
    if (!st?.wrongDrive) setMoving(false)
  }, [st?.wrongDrive])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setMsg([])
    try {
      await fn()
    } catch (e) {
      setMsg([(e as Error).message])
    } finally {
      setBusy(false)
    }
  }
  const connect = () => run(connectGoogle)
  const join = (mode: 'start' | 'replace' | 'merge') =>
    run(async () => {
      if (!inspect) return
      if (!(await flush())) throw new Error('Some edits aren’t saved yet (see the message at the top). Resolve that first, so nothing typed is lost.')
      try {
        // Only for the Drive and notebook that were shown: the server refuses if either is another by now.
        const r = await syncAction<JoinResult>('/api/sync/join', { mode, drive: inspect.drive, notebookId: inspect.notebookId })
        setMerging(false)
        setMsg(joinReport(mode, r))
      } catch (e) {
        setMerging(false)
        setInspect(null)
        setLooks((n) => n + 1)
        throw e
      } finally {
        // The pages may have changed even if the answer never arrived.
        if (mode !== 'start') await reloadAll().catch(() => {})
      }
    })
  /** Pause, Sign out and Use this Drive instead each wait until no transfer can start or continue. */
  const halt = (path: string) =>
    run(async () => {
      setHalting(true)
      try {
        await syncAction(path)
      } finally {
        setHalting(false)
      }
    })

  if (!st) return null
  const g = st.google
  // A page newer than the server still running (or older): its sync routes mean something else.
  const apiGap = (st.syncApi ?? 1) - SYNC_API_LEVEL
  const btn = (label: string, onClick: () => void) => (
    <button className="text-btn" disabled={busy} onClick={onClick}>
      {label}
    </button>
  )
  const toggle = (on: boolean, onChange: () => void, disabled = busy) => (
    <label className="switch">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={onChange} aria-label="Sync with Google Drive" />
      <span className="switch-track" aria-hidden />
    </label>
  )

  let help: ReactNode
  let control: ReactNode = null
  let below: ReactNode = null
  if (!g.configured) help = 'Not available in this copy of duckbook.'
  else if (apiGap < 0)
    help = (
      <>
        duckbook was updated, but its background server still runs the old sync. Open <strong>Duckbook</strong> again (desktop shortcut or <code>Duckbook.cmd</code>) to restart it; sync settings come back then. Your pages can still be edited.
      </>
    )
  else if (apiGap > 0) help = 'duckbook was updated. Reload this tab to change sync settings. Your pages can still be edited.'
  else if (g.connecting) {
    help = 'Finish signing in with Google in your browser…'
    control = btn('Cancel', () => void run(() => syncAction('/api/sync/cancel')))
  } else if (!connected) {
    help = g.connectError ?? (g.needsReconnect ? 'Google access has ended. Connect again to keep syncing.' : st.paused ? 'Paused on this computer. Sign in to turn sync back on.' : 'Keep your computers in sync.')
    control = btn(g.connectError || g.needsReconnect ? 'Try again' : st.paused ? 'Sign in' : 'Connect', () => void connect())
    if (!g.connected && g.signedOut)
      below = (
        <p className="small setting-msg sync-msg" data-sync-signout={g.signedOut.revoked ? 'revoked' : 'not-revoked'}>
          {g.signedOut.revoked ? (
            'Signed out on this computer. Google access for duckbook was revoked.'
          ) : (
            <>
              Signed out on this computer, but Google didn’t confirm that duckbook’s access was revoked. You can remove it yourself in your Google Account, under Third-party connections ({GOOGLE_CONNECTIONS}).
            </>
          )}
        </p>
      )
  } else if (halting || st.stopping) {
    help = (
      <span className="sync-line is-busy">
        <span className="sync-dot" aria-hidden />
        Stopping sync… the transfer under way finishes first.
      </span>
    )
    control = toggle(false, () => {}, true)
  } else if (st.joined) {
    const state = st.running ? 'Syncing…' : st.error ? `Couldn’t sync: ${st.error}` : st.lastSync ? `Synced ${ago(st.lastSync)}${st.warning ? ` · ${st.warning}` : ''}` : 'Waiting to sync…'
    help = (
      <span className={`sync-line${st.error ? ' is-error' : st.running ? ' is-busy' : ''}`}>
        <span className="sync-dot" aria-hidden />
        {state} · not encrypted
      </span>
    )
    control = (
      <span className="sd-btns">
        <button className="icon-btn sync-now" disabled={busy || st.running} onClick={() => void run(syncNow)} aria-label="Sync now" title="Sync now">
          <svg viewBox="0 0 20 20" aria-hidden>
            <path d="M15.5 8.5A5.6 5.6 0 0 0 5 7M4.5 11.5A5.6 5.6 0 0 0 15 13M5 3.8V7h3.2M15 16.2V13h-3.2" />
          </svg>
        </button>
        {toggle(true, () => void halt('/api/sync/pause'))}
      </span>
    )
    if (st.wrongDrive)
      below = moving ? (
        <div className="sync-choice" data-sync-choice="confirm">
          <p className="small">This computer stops syncing with the notebook in the other Drive. Nothing there changes, and your other computers keep syncing with it. Your pages stay here, and next you choose what to do with this Drive.</p>
          <span className="sd-btns">
            {btn('Cancel', () => setMoving(false))}
            {btn('Set up this Drive', () => void halt('/api/sync/forget'))}
          </span>
        </div>
      ) : (
        <div className="sync-choice" data-sync-choice="wrong-drive">
          <p className="small">Sign in with the Google account you synced with before, or set up this Drive as a new place to sync.</p>
          <span className="sd-btns">
            {btn('Switch account', () => void connect())}
            {btn('Use this Drive instead', () => setMoving(true))}
          </span>
        </div>
      )
  } else if (st.paused) {
    help = 'Paused on this computer. Changes made here go to Drive when you turn sync back on.'
    control = toggle(false, () => void run(() => syncAction('/api/sync/resume')))
  } else {
    if (!inspect) help = 'Looking in your Drive…'
    else if (merging) {
      help = 'For two different notebooks: keeps the pages of both. Where both have text in the same place, the two are joined into one, which may need tidying. Your pages are backed up first.'
      control = (
        <span className="sd-btns">
          {btn('Cancel', () => setMerging(false))}
          {btn('Combine', () => void join('merge'))}
        </span>
      )
    } else if (!inspect.hasNotebook) {
      help = 'Save to Duckbook Sync in Drive. Not encrypted.'
      control = btn('Start syncing', () => void join('start'))
    } else if (!inspect.localPages) {
      help = 'A notebook is ready in Drive. Not encrypted.'
      control = btn('Use it here', () => void join('replace'))
    } else {
      help = (
        <>
          Replace local pages with Drive’s notebook. Backed up first.{' '}
          <button className="link-btn" disabled={busy} onClick={() => setMerging(true)}>
            Combine both instead
          </button>
        </>
      )
      control = btn('Use Drive’s notebook', () => void join('replace'))
    }
  }

  return (
    <div className="sync-setting">
      <Row title="Sync with Google Drive" help={help} details={[{ label: 'More', content: <>
        <p>Drive sync sends pages and photos directly to Google. Local files and Drive copies are not encrypted. Turning sync off pauses it on this computer and keeps both copies; turning it on again carries on with the same notebook.</p>
        {g.configured && <p className="small muted sync-links">
          How duckbook uses Google:{' '}
          <a href={`${SITE}/privacy`} target="_blank" rel="noopener noreferrer">
            Privacy policy
          </a>{' '}
          ·{' '}
          <a href={`${SITE}/terms`} target="_blank" rel="noopener noreferrer">
            Terms
          </a>
        </p>}
      </> }]} >
        {control}
      </Row>
      {below}
      {connected && apiGap === 0 && (
        <Row title="Google account" help={`${connectedAs(g.account)}${member ? ' Pauses sync here; keeps both copies.' : ''}`}>
          {btn('Sign out', () => void halt('/api/sync/signout'))}
        </Row>
      )}
      {msg.length > 0 && (
        <div className="small setting-msg sync-msg" role="status">
          {msg.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </div>
      )}
    </div>
  )
}

function Backups() {
  const [list, setList] = useState<Backup[] | null>(null)
  const [dir, setDir] = useState('')
  const [msg, setMsg] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    const r = await api<{ backups: Backup[]; dir: string }>('GET', '/api/backups')
    setList(r.backups)
    setDir(r.dir)
  }
  useEffect(() => void load().catch((e) => setMsg((e as Error).message)), [])

  const backUp = async () => {
    setBusy(true)
    try {
      if (!(await flush())) return setMsg('Some edits aren’t saved yet (see the message at the top). Resolve that first, so the backup holds everything typed.')
      await api('POST', '/api/backups')
      setMsg('Backup saved and verified.')
      await load()
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const restore = async (file: string) => {
    setBusy(true)
    try {
      if (!(await flush())) return setMsg('Some edits aren’t saved yet (see the message at the top). Resolve that first, so nothing typed is lost.')
      const r = await api<{ summary: Summary; kept?: number; setAside?: number }>('POST', '/api/backups/restore', { file })
      await reloadAll()
      setMsg(`Restored and verified: ${describe(r.summary)}.${keptNote(r.kept, r.setAside)} Your pages from just before are in a “Before restore” backup.`)
      setConfirm(null)
      await load()
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="setting">
      <Row title="Backups" help="Automatic while you write, and before replacing pages." details={[
        ...(list?.length ? [{ label: `Restore a backup (${list.length})`, className: 'sd-backups', content: <ul className="backup-list">
          {list.map((b) => (
            <li key={b.file}>
              <span>
                {fmtTime(b.createdAt)}
                <span className="muted small"> · {KIND[b.kind] ?? b.kind} · {b.docs} pages</span>
              </span>
              {confirm === b.file ? (
                <span className="confirm">
                  <button className="text-btn" disabled={busy} onClick={() => void restore(b.file)}>
                    Restore
                  </button>
                  <button className="text-btn" onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button className="text-btn restore-open" onClick={() => setConfirm(b.file)}>
                  Restore…
                </button>
              )}
            </li>
          ))}
        </ul> }] : []),
        ...(dir ? [{ label: 'Show folder', content: <p className="muted small">
            <code>{dir}</code>
            <br />
            Backups sit on this same computer: copy that folder elsewhere to survive a lost or broken disk.
          </p> }] : []),
      ]}>
        <button className="text-btn" disabled={busy} onClick={() => void backUp()}>
          Back up now
        </button>
      </Row>
      {confirm && <p className="small setting-msg">Restoring replaces all current pages. They are backed up first.</p>}
      {msg && <p className="small setting-msg">{msg}</p>}
    </div>
  )
}

function DataSection({ dataDir, quarantineCount }: { dataDir?: string; quarantineCount: number }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ data: unknown; summary: Summary; issueCount: number; existing: number } | null>(null)
  const [msg, setMsg] = useState('')

  const exportData = async () => {
    setMsg('')
    try {
      if (!(await flush())) return setMsg('Some edits aren’t saved yet (see the message at the top). Resolve that first, so the export holds everything typed.')
      const data = await api('GET', '/api/export')
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `duckbook-${todayKey()}.json`
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  const pick = async (file: File) => {
    setMsg('')
    try {
      const data = JSON.parse(await file.text())
      const r = await api<{ summary: Summary; issueCount: number; existingPages: number }>('POST', '/api/import/preview', { data })
      setPending({ data, summary: r.summary, issueCount: r.issueCount, existing: r.existingPages })
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'That file isn’t readable duckbook data.')
    }
  }

  const apply = async () => {
    try {
      if (!(await flush())) return setMsg('Some edits aren’t saved yet (see the message at the top). Resolve that first, so nothing typed is lost.')
      const r = await api<{ summary: Summary; kept?: number; setAside?: number }>('POST', '/api/import', { data: pending!.data, source: 'file', replace: true })
      await reloadAll()
      setMsg(`Imported: ${describe(r.summary)}.${keptNote(r.kept, r.setAside)} Your previous pages are in a “Before import” backup.`)
      setPending(null)
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  return (
    <div className="setting">
      <Row title="Your pages" help="Save a copy or import a notebook." details={[
        { label: 'More', content: <>
        Exported files are plain, readable text. Keep them somewhere private. Day photos aren’t inside the export; they stay in the
        data folder’s <code>photos</code> folder, which backups rely on too.
        {quarantineCount > 0 && ` ${quarantineCount} odd values set aside during imports are included in the export.`}
      </> },
        ...(dataDir ? [{ label: 'Show folder', content: <p className="muted small">
            <code>{dataDir}</code>
          </p> }] : []),
      ]}>
        <div className="sd-btns">
          <button className="text-btn" onClick={() => void exportData()}>Export JSON</button>
          <button className="text-btn" onClick={() => fileRef.current?.click()}>Import…</button>
        </div>
      </Row>
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        hidden
        onChange={(e) => {
          if (e.target.files?.[0]) void pick(e.target.files[0])
          e.target.value = ''
        }}
      />
      {pending && (
        <div className="confirm-box">
          <p className="small">
            File holds <strong>{describe(pending.summary)}</strong>
            {pending.issueCount ? `, with ${pending.issueCount} odd values that will be kept aside` : ''}.{' '}
            {pending.existing ? 'Importing replaces all current pages (backed up first).' : ''}
          </p>
          <div className="row-btns">
            <button className="text-btn" onClick={() => void apply()}>
              {pending.existing ? 'Replace my pages' : 'Import'}
            </button>
            <button className="text-btn" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && <p className="small setting-msg">{msg}</p>}
    </div>
  )
}

interface WebPreview { found: boolean; summary: Summary | null; photos: number; missingPhotos: number; webServerRunning: boolean; existingPages: number }

/** Desktop app only: bring the pages and photos over from the browser version's database, which is only read, and only once asked. */
function FromBrowserVersion() {
  const [preview, setPreview] = useState<WebPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [msg, setMsg] = useState('')

  const check = async () => {
    setMsg('')
    try {
      setPreview(await api<WebPreview>('GET', '/api/import/web/preview'))
    } catch (e) {
      setMsg((e as Error).message)
    }
  }
  const bring = async () => {
    setBusy(true)
    setMsg('')
    try {
      if (!(await flush())) return setMsg('Some edits aren’t saved yet (see the message at the top). Resolve that first, so nothing typed is lost.')
      const r = await api<{ summary: Summary; photosCopied: number; backup: string | null; kept?: number; setAside?: number }>('POST', '/api/import/web', { replace: true })
      await reloadAll()
      setMsg(
        `Brought over and verified: ${describe(r.summary)}, ${r.photosCopied} ${r.photosCopied === 1 ? 'photo' : 'photos'}.` + keptNote(r.kept, r.setAside) +
          (r.backup ? ' Your previous desktop pages are in a “Before import” backup.' : '') +
          ' The browser version still has its own copy, untouched.',
      )
      setConfirm(false)
      void check()
    } catch (e) {
      setMsg(e instanceof ApiError && e.body.webServerRunning ? 'The browser version is still running. Close its server window first, then try again.' : (e as Error).message)
      void check()
    } finally {
      setBusy(false)
    }
  }

  const p = preview
  return (
    <div className="setting">
      {!p ? (
        <>
          <Row title="Browser notebook" help="Copy pages and photos into this app." details={[{ label: 'More', content: 'Desktop and browser notebooks are separate. Copying only reads the browser notebook; it never changes it. Paper and habit marks stay in each app. Choose them again here after copying browser pages.' }]}>
            <button className="text-btn" onClick={() => void check()}>
              Look for pages…
            </button>
          </Row>
        </>
      ) : !p.found ? (
        <p className="muted small">No pages from the browser version were found on this computer.</p>
      ) : (
        <>
          {p.summary ? (
            <p className="small">
              The browser version on this computer holds <strong>{describe(p.summary)}</strong> and {p.photos} {p.photos === 1 ? 'photo' : 'photos'}
              {p.missingPhotos ? ` (${p.missingPhotos} missing from its folder, so it can’t be brought over yet)` : ''}. This app keeps its own pages, separate from it.
            </p>
          ) : (
            <p className="small">The browser version’s pages are on this computer. This app keeps its own pages, separate from it.</p>
          )}
          {p.webServerRunning ? (
            <p className="small setting-msg">
              The browser version is running right now. Close its server window so nothing changes mid-copy, then{' '}
              <button className="text-link" onClick={() => void check()}>
                check again
              </button>
              .
            </p>
          ) : confirm ? (
            <div className="confirm-box">
              <p className="small">
                {p.existingPages ? 'This replaces every page in this app (backed up first). ' : ''}The browser version is only read, never changed.
              </p>
              <div className="row-btns">
                <button className="text-btn" disabled={busy} onClick={() => void bring()}>
                  {busy ? 'Bringing over…' : p.existingPages ? 'Replace my pages' : 'Bring them over'}
                </button>
                <button className="text-btn" disabled={busy} onClick={() => setConfirm(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="row-btns">
              <button className="text-btn" onClick={() => setConfirm(true)}>
                Bring pages and photos over…
              </button>
            </div>
          )}
        </>
      )}
      {msg && <p className="small setting-msg">{msg}</p>}
    </div>
  )
}

function OldBrowserCopy({ legacy, onChange }: { legacy: LegacyInfo; onChange: () => void }) {
  const [msg, setMsg] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [confirmMove, setConfirmMove] = useState(false)

  const move = async () => {
    try {
      if (!(await flush())) return setMsg('Some edits aren’t saved yet (see the message at the top). Resolve that first, so nothing typed is lost.')
      const summary = await migrateLegacy(true)
      await reloadAll()
      setMsg(`Moved and verified: ${describe(summary)}. Your previous database pages are in a backup.`)
      setConfirmMove(false)
      onChange()
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  return (
    <div className="setting">
      <Row details={[{ label: 'More', content: <>{legacy.summary && `${describe(legacy.summary)}. `}Moving replaces database pages after a backup. The old browser copy stays until you remove it yourself.</> }]} title="Old browser copy" help={legacy.error ? 'Could not read this copy.' : legacy.migrated ? 'Moved and verified. Old copy kept.' : 'Earlier pages found in this browser.'}>
        <div className="sd-btns">
          {!legacy.migrated && !legacy.error && (
            <button className="text-btn" onClick={() => setConfirmMove(true)}>
              Move them in…
            </button>
          )}
          {legacy.migrated && (
            <button className="text-btn" onClick={() => setConfirmRemove(true)}>
              Remove old copy…
            </button>
          )}
        </div>
      </Row>
      {legacy.error && <p className="small setting-msg" role="alert">{legacy.error}</p>}
      {confirmMove && (
        <div className="confirm-box">
          <p className="small">This replaces all pages in the database with the browser copy. Current database pages are backed up first.</p>
          <div className="row-btns">
            <button className="text-btn" onClick={() => void move()}>
              Replace with browser copy
            </button>
            <button className="text-btn" onClick={() => setConfirmMove(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {confirmRemove && (
        <div className="confirm-box">
          <p className="small">Delete the old copy from this browser? The database and its backups are not affected.</p>
          <div className="row-btns">
            <button
              className="text-btn"
              onClick={() => {
                removeLegacy()
                setConfirmRemove(false)
                onChange()
              }}
            >
              Remove
            </button>
            <button className="text-btn" onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && <p className="small setting-msg">{msg}</p>}
    </div>
  )
}

