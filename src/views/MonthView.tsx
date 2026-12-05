import { Note } from '../components/Note'
import { DateStepper } from '../components/DateStepper'
import { PageMenu } from '../components/PageMenu'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { PhotoMark, PhotoViewer, type Shown } from '../components/Photos'
import { LANE, SpanEditor, placeSpans, rangeLabel } from '../components/Spans'
import { Popover } from '../components/Popover'
import { CellOccasions, DayCard } from '../components/Occasions'
import { useOccasionsOf } from '../lib/occasions'
import { Check, Page, Spread, Write } from '../components/ui'
import { InkSize } from '../components/InkSize'
import { monthCellSize, useInkStep } from '../lib/inkSize'
import { PROMPTS } from './ReflectView'
import { MONTHS_SHORT, WEEKDAYS, addDays, daysInMonth, fmtShort, isoWeek, monthGrid, monthKeyOf, pad, todayKey, weekStart } from '../lib/date'
import { go, href } from '../lib/router'
import { addOnOn } from '../lib/addons'
import { MONTH_SIZE_MAX, MONTH_SIZE_MIN, editMonth, editSpans, uid, useMonth, useSettings, useSpans, useStore } from '../lib/store'
import { PageLockScope, usePageLockAction } from '../components/PageLock'

/** Where a line starts in the cycle of three hand-drawn strokes; stable per line. */
const pen = (id: string) => [...id].reduce((h, c) => h + c.charCodeAt(0), 0) % 3

/** The calendar day under the pointer, if any. A line's words run over neighbouring days, so look past them. */
const dayAt = (x: number, y: number) =>
  document
    .elementsFromPoint(x, y)
    .find((el) => !el.closest('.span-label, .span-pop'))
    ?.closest<HTMLElement>('[data-day]')?.dataset.day ?? null

/** A press on a day number: a click opens the day, a drag draws a line to another day. */
interface Draw {
  from: string
  to: string
  pointerId: number
  x: number
  y: number
  active: boolean
}

/** A press on a line's words: a click opens its editor, a drag slides the words along the line. */
interface Slide {
  id: string
  at: string
  pointerId: number
  x: number
  y: number
  active: boolean
}

export function MonthView({ date }: { date: string }) {
  const mk = monthKeyOf(date)
  const pageLock = usePageLockAction('month', mk)
  const { locked } = pageLock
  const month = useMonth(mk)
  const rows = monthGrid(mk)
  const [year, mon] = mk.split('-').map(Number)
  const today = todayKey()
  const first = `${mk}-01`
  const last = `${mk}-${pad(daysInMonth(mk))}`
  const placed = placeSpans(useSpans(), first, last)
  const [open, setOpen] = useState<string | null>(null)
  const [draw, setDrawState] = useState<Draw | null>(null)
  const [slide, setSlideState] = useState<Slide | null>(null)
  // The live gesture, read by the window listeners; state only drives the drawing.
  const live = useRef<{ draw: Draw | null; slide: Slide | null; placed: typeof placed }>({ draw: null, slide: null, placed })
  live.current.placed = placed
  const setDraw = (d: Draw | null) => setDrawState((live.current.draw = d))
  const setSlide = (s: Slide | null) => setSlideState((live.current.slide = s))
  const swallowClick = useRef(false)
  const days = useStore((s) => s.days)
  const occasionsOf = useOccasionsOf()
  const settings = useSettings()
  const { monthSize } = settings
  const holidaysOn = addOnOn(settings, 'holidays')
  // Day cells start at the page's size (scaled by this device's handwriting size) and shrink to fit.
  const start = monthCellSize(monthSize, useInkStep().factor)
  const [dayCard, setDayCard] = useState<{ key: string; at: HTMLElement } | null>(null)
  // Ctrl+[ and Ctrl+] set one day's word size; back at the page's default it stops being special.
  const resize = (key: string, by: number) =>
    editMonth(mk, (m) => {
      const next = Math.min(MONTH_SIZE_MAX, Math.max(MONTH_SIZE_MIN, (m.sizes?.[key] ?? start) + by))
      if (next === start) {
        if (m.sizes) delete m.sizes[key]
        if (m.sizes && !Object.keys(m.sizes).length) delete m.sizes
      } else (m.sizes ??= {})[key] = next
    })
  // Every photo of the month in day order, so the viewer can step from one day to the next.
  const shown: Shown[] = Object.keys(days)
    .filter((k) => k >= first && k <= last)
    .sort()
    .flatMap((day) => (days[day].photos ?? []).map((photo) => ({ day, photo })))
  const [viewing, setViewing] = useState<number | null>(null)

  // Lines in a week row reserve room at the foot of every cell in that row, so the rows line up.
  const rowLanes = rows.map((r) => {
    const days = r.filter(Boolean) as string[]
    return Math.max(0, ...placed.filter((p) => p.span.start <= days[days.length - 1] && p.span.end >= days[0]).map((p) => p.lane + 1))
  })

  const gesturing = !!draw || !!slide
  useEffect(() => {
    if (locked) {
      setDraw(null)
      setSlide(null)
      return
    }
    if (!gesturing) return
    const move = (e: PointerEvent) => {
      const { draw, slide, placed } = live.current
      const g = draw ?? slide
      if (!g) return
      if (e.pointerId !== g.pointerId) return
      const active = g.active || Math.hypot(e.clientX - g.x, e.clientY - g.y) > 4
      if (!active) return
      const day = dayAt(e.clientX, e.clientY)
      if (draw) setDraw({ ...draw, active, to: day && day >= first && day <= last ? day : draw.to })
      else {
        const s = placed.find((p) => p.span.id === slide!.id)?.span
        const ok = s && day && day >= s.start && day <= s.end && day >= first && day <= last
        setSlide({ ...slide!, active, at: ok ? day : slide!.at })
      }
    }
    const up = (e: PointerEvent) => {
      const { draw, slide } = live.current
      const g = draw ?? slide
      if (!g) return
      if (e.pointerId !== g.pointerId) return
      if (draw) {
        swallowClick.current = draw.active
        if (draw.active && draw.to !== draw.from) {
          const [start, end] = draw.from < draw.to ? [draw.from, draw.to] : [draw.to, draw.from]
          const id = uid()
          editSpans((f) => void f.spans.push({ id, start, end, text: '', at: start }))
          setOpen(id)
        }
        setDraw(null)
      } else {
        const s = slide!
        if (!s.active) setOpen(s.id)
        else editSpans((f) => {
          const x = f.spans.find((y) => y.id === s.id)
          if (x) x.at = s.at
        })
        setSlide(null)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [gesturing, first, last, locked])

  const drawing = draw?.active ? (draw.from < draw.to ? [draw.from, draw.to] : [draw.to, draw.from]) : null

  const cell = (key: string | null, i: number) => {
    if (!key) return <div key={`empty-${i}`} className="cal-cell is-empty" />
    const ri = Math.floor(i / 7)
    const ci = i % 7
    const sideEnd = ci < 3 ? 2 : 6
    const here = placed.filter((p) => p.span.start <= key && p.span.end >= key)
    return (
      <div
        key={key}
        data-day={key}
        className={`cal-cell ${key === today ? 'is-today' : ''} ${drawing && key >= drawing[0] && key <= drawing[1] ? 'is-drawing' : ''}`}
        style={rowLanes[ri] ? { paddingBottom: 10 + rowLanes[ri] * LANE } : undefined}
      >
        <a
          className="cal-num"
          href={href('day', key)}
          title={`Open ${fmtShort(key)} · drag to another day to note a stretch of days`}
          onPointerDown={(e: ReactPointerEvent) => {
            if (locked) return
            if (e.button !== 0) return
            e.preventDefault()
            setDraw({ from: key, to: key, pointerId: e.pointerId, x: e.clientX, y: e.clientY, active: false })
          }}
          onClick={(e) => {
            if (swallowClick.current) e.preventDefault()
            swallowClick.current = false
          }}
          draggable={false}
        >
          {Number(key.slice(8))}
        </a>
        <CellOccasions items={occasionsOf(key)} nudge={!!days[key]?.photos?.length} canAdd={holidaysOn} onOpen={(at) => setDayCard({ key, at })} />
        {days[key]?.photos?.length ? <PhotoMark count={days[key].photos!.length} day={key} onOpen={() => setViewing(shown.findIndex((s) => s.day === key))} /> : null}
        <Write value={month.cells[key] ?? ''} onChange={(v) => editMonth(mk, (m) => void (m.cells[key] = v))} ariaLabel={`Notes for ${fmtShort(key)}`}
          // Words start at the chosen size and shrink as they fill the cell, like a Focus note.
          fit={{ min: MONTH_SIZE_MIN, max: month.sizes?.[key] ?? start }}
          onKeyDown={(e) => {
            if (locked) return
            if (!e.ctrlKey || e.altKey || (e.code !== 'BracketLeft' && e.code !== 'BracketRight')) return
            e.preventDefault()
            resize(key, e.code === 'BracketLeft' ? -1 : 1)
          }}
        />
        {here.map(({ span, lane }) => {
          const at = slide?.id === span.id ? slide.at : span.at
          const anchor = at < first ? first : at > last ? last : at
          const isOpen = open === span.id
          // The words may run along the line to the end of this row on this page.
          let room = 1
          for (let d = addDays(key, 1), c = ci + 1; c <= sideEnd && d <= span.end && d <= last; d = addDays(d, 1), c++) room++
          return (
            <div key={span.id} className="span-bit" style={{ bottom: 9 + lane * LANE }}>
              <div
                className={`span-seg hand-${(pen(span.id) + Number(key.slice(8))) % 3} ${key === span.start ? 'is-start' : ''} ${key === span.end ? 'is-end' : ''} ${isOpen ? 'is-open' : ''}`}
                onClick={() => setOpen(span.id)}
                title={`${rangeLabel(span)}${span.text ? `: ${span.text}` : ''}`}
              />
              {key === anchor && (
                <button
                  className={`span-label ${span.text ? '' : 'is-empty'} ${slide?.id === span.id && slide.active ? 'is-sliding' : ''}`}
                  style={{ maxWidth: `calc(${room * 100}% + ${room - 1}px - 14px)` }}
                  aria-label={`Note for ${rangeLabel(span)}: ${span.text || 'empty'}. Open`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    if (locked) {
                      e.stopPropagation()
                      return
                    }
                    e.preventDefault()
                    e.stopPropagation()
                    setSlide({ id: span.id, at: anchor, pointerId: e.pointerId, x: e.clientX, y: e.clientY, active: false })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setOpen(span.id)
                    }
                  }}
                  onClick={() => locked && setOpen(span.id)}
                >
                  {span.text || '+ note'}
                </button>
              )}
              {key !== anchor && span.text && (key === span.start || key === first || ci === 0 || ci === 3) && !(anchor >= key && anchor <= addDays(key, room - 1)) && (
                <button className="span-label is-echo" style={{ maxWidth: `calc(${room * 100}% + ${room - 1}px - 14px)` }} tabIndex={-1} aria-hidden onClick={() => setOpen(span.id)}>
                  {span.text}
                </button>
              )}
              {key === anchor && isOpen &&<SpanEditor span={span} alignRight={ci >= 5 || ci === 2} onClose={() => setOpen(null)} />}
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <PageLockScope locked={locked}>
    <Spread className={`month-spread${locked ? ' is-page-locked' : ''}`}>
      <Page side="left" className="month-left">
        <div className="month-head">
          <div className="month-picker" aria-label="Choose month">
            <div className="month-stepper">
              <DateStepper view="month" date={date} locked={locked}>
                <div className="from-to">
                  <span className="ink">{MONTHS_SHORT[mon - 1]} {year}</span>
                </div>
              </DateStepper>
              <PageMenu actions={[]} />
            </div>
            {MONTHS_SHORT.map((m, i) => (
              <button
                key={m}
                className={`picker-m ${i + 1 === mon ? 'is-on' : ''}`}
                onClick={() => go('month', `${year}-${pad(i + 1)}-01`)}
              >
                {m}
              </button>
            ))}
          </div>
          <div className="theme">
            <div className="line-label">This month will be:</div>
            <Write className="theme-input" value={month.theme} onChange={(v) => editMonth(mk, (m) => void (m.theme = v))} singleLine ariaLabel="Theme of the month" placeholder="a word, a feeling, a direction" />
          </div>
        </div>

        <div className="month-body">
          <div className="month-notes-col">
            <div className="cal-wd month-notes-head">Notes</div>
            <Note key={mk} className="dotgrid notes month-notes ink-note" value={month.notes} onChange={(v) => editMonth(mk, (m) => void (m.notes = v))} ariaLabel="Month notes" />
          </div>
          <div className="cal cal-3">
            {WEEKDAYS.slice(0, 3).map((w) => (
              <div key={w} className="cal-wd">
                {w}
              </div>
            ))}
            {rows.flatMap((r, ri) => [<WeekMark key={`wk-${ri}`} monday={weekStart(r.find(Boolean)!)} />, ...r.slice(0, 3).map((k, ci) => cell(k, ri * 7 + ci))])}
          </div>
        </div>
      </Page>

      {dayCard && <DayCard date={dayCard.key} items={occasionsOf(dayCard.key)} canAdd={holidaysOn} anchor={dayCard.at} onClose={() => setDayCard(null)} />}

      {viewing !== null && shown.length > 0 && <PhotoViewer items={shown} start={viewing} onClose={() => setViewing(null)} showDayLink />}

      <Page side="right" className="month-right">
        <div className="month-head">
          <div className="goals">
            <div className="goals-label">
              <span className="caps-word">GOALS</span>
              <em>of the month:</em>
            </div>
            <ol>
              {month.goals.map((g, i) => (
                <li key={i} className={g.done ? 'is-done' : ''}>
                  <span className="goal-n">{i + 1}</span>
                  <Write value={g.text} onChange={(v) => editMonth(mk, (m) => void (m.goals[i].text = v))} singleLine ariaLabel={`Goal ${i + 1}`} />
                  <Check checked={g.done} onChange={(v) => editMonth(mk, (m) => void (m.goals[i].done = v))} label={`Goal ${i + 1} done`} />
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="month-body">
          <div className="cal cal-4">
            {WEEKDAYS.slice(3).map((w) => (
              <div key={w} className="cal-wd">
                {w}
              </div>
            ))}
            {rows.flatMap((r, ri) => r.slice(3).map((k, ci) => cell(k, ri * 7 + ci + 3)))}
          </div>
        </div>
        <div className="month-foot" title="Change one day with Ctrl+[ and Ctrl+]">
          <span className="line-label">Day notes</span>
          <InkSize />
        </div>
      </Page>
    </Spread>
    </PageLockScope>
  )
}

/** The week's column on the Month calendar: its number opens the week; marks appear only for a goal or reflection that was written. */
function WeekMark({ monday }: { monday: string }) {
  const week = useStore((s) => s.weeks[monday])
  const [peek, setPeek] = useState<{ kind: 'goal' | 'reflect'; at: HTMLElement } | null>(null)
  const n = isoWeek(monday)
  const goal = week?.goal.trim() ?? ''
  const r = week?.reflection
  const said = PROMPTS.filter((p) => r?.[p.key].trim())
  const toggle = (kind: 'goal' | 'reflect', at: HTMLElement) => setPeek(peek?.kind === kind ? null : { kind, at })
  return (
    <div className={`cal-wk ${monday === weekStart(todayKey()) ? 'is-now' : ''}`} onKeyDown={(e) => e.key === 'Escape' && peek && (e.stopPropagation(), setPeek(null))}>
      <a className="wk-name" href={href('week', monday)} title={`Open week ${n} · ${fmtShort(monday)} – ${fmtShort(addDays(monday, 6))}`}>
        W{n}
      </a>
      {goal && (
        <button className={`wk-peek ${peek?.kind === 'goal' ? 'is-on' : ''}`} aria-label={`Goal of week ${n}`} title="Goal of the week" onClick={(e) => toggle('goal', e.currentTarget)}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="11" cy="13" r="8.5" />
            <circle cx="11" cy="13" r="4.5" />
            <path d="M11 13 L21 3" />
            <path d="M18 6 V3 M18 6 H21 M20.5 3.5 V1 M20.5 3.5 H23" />
          </svg>
        </button>
      )}
      {said.length > 0 && (
        <button className={`wk-peek ${peek?.kind === 'reflect' ? 'is-on' : ''}`} aria-label={`Reflection of week ${n}`} title="Reflection" onClick={(e) => toggle('reflect', e.currentTarget)}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M3.5 12 A8.5 8.5 0 1 0 6 6" />
            <path d="M3 3 V7.5 H7.5" />
            <path d="M12 7.5 V12 L15 14" />
          </svg>
        </button>
      )}
      {peek && (
        <Popover anchor={peek.at} onClose={() => setPeek(null)} beside className="wk-pop" label={peek.kind === 'goal' ? `Goal of week ${n}` : `Reflection of week ${n}`}>
          <div className="wk-pop-head">
            W{n} <span>{fmtShort(monday)} – {fmtShort(addDays(monday, 6))}</span>
          </div>
          {peek.kind === 'goal' ? (
            <>
              <div className="wk-pop-label">Biggest goal of the week</div>
              <p className="ink">{goal}</p>
              <a className="text-link" href={href('week', monday)}>
                Open week →
              </a>
            </>
          ) : (
            <>
              {said.map((p) => (
                <div key={p.key} className="wk-pop-item">
                  <div className="wk-pop-label">{p.title}</div>
                  <p className="ink">{r![p.key]}</p>
                </div>
              ))}
              <a className="text-link" href={href('reflect', monday)}>
                Open reflection →
              </a>
            </>
          )}
        </Popover>
      )}
    </div>
  )
}
