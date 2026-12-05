import { useMemo, useState, type ReactNode } from 'react'
import { DateStepper } from '../components/DateStepper'
import { PageMenu } from '../components/PageMenu'
import { Note } from '../components/Note'
import { Label, Page, PageTitle, Spread, Write } from '../components/ui'
import { Thumb, PhotoViewer, type Shown } from '../components/Photos'
import { StarMark } from '../components/Star'
import { DayOverlay } from '../components/DayOverlay'
import { NoteText } from '../components/NoteText'
import { fmtMonth, fmtShort } from '../lib/date'
import { go, href } from '../lib/router'
import { editYearReview, uid, useStore } from '../lib/store'
import { byMonth, reviewKeyOf, seedYearReview, starredDays, starredPhotos, yearSources } from '../lib/yearReview'

/** A month's name without its year, which the year's own page already shows. */
const monthName = (month: string) => fmtMonth(month).replace(/ \d+$/, '')

export function YearView({ date }: { date: string }) {
  const reviewKey = reviewKeyOf(date)
  return <YearReviewPages key={reviewKey} reviewKey={reviewKey} />
}

function YearReviewPages({ reviewKey }: { reviewKey: string }) {
  const year = reviewKey.slice(0, 4)
  const mid = reviewKey.endsWith('-06')
  const date = `${reviewKey}-01`
  const stored = useStore((s) => s.yearReviews[reviewKey])
  const defaults = useStore((s) => s.yearReviewDefaults)
  const review = useMemo(() => stored ?? seedYearReview(reviewKey, defaults), [stored, reviewKey, defaults])
  const months = useStore((s) => s.months)
  const weeks = useStore((s) => s.weeks)
  const days = useStore((s) => s.days)
  const sources = useMemo(() => yearSources({ months, weeks }, reviewKey), [months, weeks, reviewKey])
  const starred = useMemo(() => starredDays({ days }, reviewKey), [days, reviewKey])
  const photos = useMemo(() => starredPhotos({ days }, reviewKey), [days, reviewKey])
  const photoMonths = useMemo(() => byMonth(photos, (p) => p.day), [photos])
  const dayMonths = useMemo(() => byMonth(starred, (d) => d.date), [starred])
  // Every starred day of the review, in date order: the day overlay steps through these.
  const dayKeys = useMemo(() => dayMonths.flatMap((m) => m.items.map((d) => d.date)), [dayMonths])
  const [dayView, setDayView] = useState<{ days: string[]; start: number } | null>(null)
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set())
  const toggleDays = (month: string) =>
    setExpandedDays((s) => {
      const next = new Set(s)
      if (next.has(month)) next.delete(month)
      else next.add(month)
      return next
    })
  const earlier = useStore((s) => s.yearReviews[`${year}-06`])
  const reference = !mid ? earlier?.questions.filter((q) => q.notes.trim()) ?? [] : []
  const [viewer, setViewer] = useState<{ keys: { day: string; full: string }[]; start: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const [added, setAdded] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const questions = review.questions.filter((q) => !q.removed)
  const removed = review.questions.filter((q) => q.removed)
  const monthLines = sources.filter((m) => m.theme.trim() || m.goals.some((g) => g.done))
  const weekLines = sources.flatMap((m) => m.weeks)
  // The album keeps the photos it opened with, so unstarring one in the viewer does not shift the others.
  const album: Shown[] | undefined = viewer?.keys.flatMap((k) => {
    const photo = days[k.day]?.photos?.find((p) => p.full === k.full)
    return photo ? [{ day: k.day, photo }] : []
  })
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const change = (id: string, field: 'text' | 'notes' | 'removed', value: string | boolean) => editYearReview(reviewKey, (r) => {
    const q = r.questions.find((q) => q.id === id)
    if (!q) return
    if (field === 'removed') q.removed = value as boolean
    else q[field] = value as string
  }, field !== 'notes')
  const empty = !starred.length && !photos.length && !monthLines.length && !weekLines.length
  return (
    <Spread className="year-review">
      <Page side="left" className="year-reference">
        <PageTitle caps="YEAR" italic="review">
          <div className="title-tools">
            <DateStepper view="year" date={date}>
              <input key={year} className="year-number" type="number" min="1900" max="2999" defaultValue={year} aria-label="Review year"
                onBlur={(e) => {
                  const value = Number(e.currentTarget.value)
                  if (Number.isInteger(value) && value >= 1900 && value <= 2999) go('year', `${value}-${reviewKey.slice(5)}-01`)
                  else e.currentTarget.value = year
                }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
            </DateStepper>
            <PageMenu actions={[]} />
          </div>
        </PageTitle>
        <div className="year-period" role="group" aria-label="Choose review">
          <a className={mid ? 'is-on' : ''} aria-current={mid ? 'page' : undefined} href={href('year', `${year}-06-01`)}>Mid-year · June</a>
          <a className={!mid ? 'is-on' : ''} aria-current={!mid ? 'page' : undefined} href={href('year', `${year}-12-01`)}>End of year · December</a>
        </div>
        <p className="year-caption">Look back · January — {mid ? 'June' : 'December'} {year}</p>
        {reference.length > 0 && <details className="year-mid-reference">
          <summary>Your mid-year answers</summary>
          {reference.map((q) => <div key={q.id} className="year-reference-answer">
            <p className="year-question-text" lang="vi">{q.text}{q.removed ? ' (removed question)' : ''}</p>
            <NoteText text={q.notes} />
          </div>)}
          <a className="icon-btn" href={href('year', `${year}-06-01`)} aria-label="Open mid-year review" title="Open mid-year review">
            <OpenIcon />
          </a>
        </details>}
        {photoMonths.length > 0 && <section className="year-block" aria-label="Starred photos">
          <Label>Photos</Label>
          <ul className="year-album">
            {photoMonths.map(({ month, items }) => <li key={month} data-album-month={month}>
              <button className="year-album-tile" aria-label={`Starred photos from ${monthName(month)}, ${items.length}`} title={`${fmtMonth(month)} · ${items.length}`}
                onClick={() => setViewer({ keys: photos.map((p) => ({ day: p.day, full: p.photo.full })), start: photos.indexOf(items[0]) })}>
                <Thumb photo={items[0].photo} alt="" />
              </button>
              <span className="year-album-date">{monthName(month)} <span className="year-album-count">{items.length}</span></span>
            </li>)}
          </ul>
        </section>}
        {dayMonths.length > 0 && <section className="year-block" aria-label="Starred days">
          <Label>Starred days</Label>
          {dayMonths.map(({ month, items }) => {
            const expanded = expandedDays.has(month)
            const panel = `year-days-${month}`
            return <div className="year-day-month" key={month} data-days-month={month}>
              <button className="year-month-toggle" aria-expanded={expanded} aria-controls={expanded ? panel : undefined} onClick={() => toggleDays(month)}>
                <span className="year-month-toggle-name">{monthName(month)} <span className="year-month-count">· {items.length} {items.length === 1 ? 'day' : 'days'}</span></span>
                {!expanded && items[0].line && <span className="year-month-preview ink">{items[0].line}</span>}
                <Chevron open={expanded} />
              </button>
              {expanded && <ul id={panel} className="year-days">
                {items.map(({ date: day, line }) => <li key={day}>
                  <button className="year-day" aria-haspopup="dialog" onClick={() => setDayView({ days: dayKeys, start: dayKeys.indexOf(day) })}>
                    <StarMark className="year-day-star" />
                    <span className="year-day-date">{fmtShort(day)}</span>
                    <span className="year-day-line ink">{line}</span>
                  </button>
                </li>)}
              </ul>}
            </div>
          })}
        </section>}
        {monthLines.length > 0 && <section className="year-block" aria-label="Months">
          <Label>Months</Label>
          <ul className="year-months">
            {monthLines.map((m) => <li key={m.month} data-month={m.month}>
              <a className="year-month-name" href={href('month', `${m.month}-01`)}>{fmtMonth(m.month)}</a>
              {m.theme.trim() && <span className="ink year-theme">{m.theme}</span>}
              {m.goals.some((g) => g.done) && <span className="year-done"><span aria-hidden>✓ </span>{m.goals.filter((g) => g.done).map((g) => g.text).join(' · ')}</span>}
            </li>)}
          </ul>
        </section>}
        {weekLines.length > 0 && <details className="year-weeks">
          <summary>Weekly successes and lessons ({weekLines.length})</summary>
          {sources.flatMap((m) => m.weeks.map((w) => <div className="year-week" key={w.monday}>
            <a className="year-week-link" href={href('reflect', w.monday)}>Week of {fmtShort(w.monday)} ↗</a>
            {w.success.trim() && <div><span className="line-label">Success</span><NoteText text={w.success} /></div>}
            {w.lesson.trim() && <div><span className="line-label">Lesson</span><NoteText text={w.lesson} /></div>}
          </div>))}
        </details>}
        {empty && <p className="year-empty">Starred days and photos, and months with a theme or a finished goal, will gather here as you write them.</p>}
        {dayView && dayView.days.length > 0 && <DayOverlay days={dayView.days} start={dayView.start} onClose={() => setDayView(null)} />}
        {viewer && album && album.length > 0 && <PhotoViewer items={album} start={Math.min(viewer.start, album.length - 1)} onClose={() => setViewer(null)} showDayLink />}
      </Page>
      <Page side="right" className="year-answers">
        <div className="year-answer-head">
          <h2 data-review={reviewKey}>{mid ? 'Mid-year' : 'End of year'} <em>{year}</em></h2>
          <button className="icon-btn" aria-pressed={editing} aria-label="Edit questions" title={editing ? 'Finish editing questions' : 'Edit questions'} onClick={() => setEditing(!editing)}>
            <PencilIcon />
          </button>
        </div>
        {editing && <p className="year-caption">Your question list is also remembered for new reviews. Existing reviews keep their own questions and answers.</p>}
        {questions.map((q, i) => {
          const isOpen = open.has(q.id)
          const answered = q.notes.trim() !== ''
          const panel = `year-answer-${reviewKey}-${q.id}`
          const chevron = <Chevron open={isOpen} />
          return <section key={q.id} className="year-answer" data-question={q.id} data-answered={answered || undefined}>
            {editing ? <div className="year-question-edit">
              <button className="icon-btn" aria-expanded={isOpen} aria-controls={isOpen ? panel : undefined} aria-label={`${isOpen ? 'Hide' : 'Show'} answer ${i + 1}`} title={`${isOpen ? 'Hide' : 'Show'} answer`} onClick={() => toggle(q.id)}>
                {chevron}
              </button>
              <Write value={q.text} onChange={(v) => change(q.id, 'text', v)} ariaLabel={`Question ${i + 1}`} autoFocus={q.id === added} />
              <button className="icon-btn" aria-label={`Remove question ${i + 1}`} title="Remove question" onClick={() => change(q.id, 'removed', true)}>
                <CrossIcon />
              </button>
            </div> : <h3 className="year-question">
              <button className="year-question-toggle" aria-expanded={isOpen} aria-controls={isOpen ? panel : undefined} onClick={() => toggle(q.id)}>
                <span className="year-question-n">{i + 1}.</span>
                <span className="year-question-text" lang="vi">{q.text || 'Your question'}</span>
                {answered && <span className="year-answered" aria-hidden />}
                {answered && <span className="sr-only"> (answered)</span>}
                {chevron}
              </button>
            </h3>}
            {isOpen && <div id={panel} className="year-answer-body">
              <Note key={`${reviewKey}:${q.id}`} className="ink-note" value={q.notes} onChange={(v) => change(q.id, 'notes', v)} ariaLabel={`Answer ${i + 1}`} />
            </div>}
          </section>
        })}
        {(editing || !questions.length) && <button className="icon-btn year-add" aria-label="Add question" title="Add question" onClick={() => {
          const id = uid()
          editYearReview(reviewKey, (r) => { r.questions.push({ id, text: '', notes: '', removed: false }) }, true)
          setEditing(true)
          setAdded(id)
          setOpen((s) => new Set(s).add(id))
        }}>
          <PlusIcon />
        </button>}
        {removed.length > 0 && <details className="year-removed">
          <summary>Removed questions ({removed.length})</summary>
          <p className="year-caption">Their answers are kept here.</p>
          {removed.map((q) => <div key={q.id}>
            <div className="year-removed-head">
              <p className="year-question-text">{q.text || 'Untitled question'}</p>
              <button className="icon-btn" aria-label={`Restore question: ${q.text || 'Untitled question'}`} title="Restore question" onClick={() => change(q.id, 'removed', false)}>
                <RestoreIcon />
              </button>
            </div>
            <NoteText text={q.notes} />
          </div>)}
        </details>}
      </Page>
    </Spread>
  )
}

// Small pen-drawn icons for this page's controls; the labels and titles on the buttons say what they do.
const icon = (path: ReactNode) => <svg viewBox="0 0 20 20" aria-hidden>{path}</svg>
const PencilIcon = () => icon(<><path d="M13.6 3.4 L16.6 6.4 L6.6 16.4 L3.2 16.8 L3.6 13.4 Z" /><path d="M11.8 5.2 L14.8 8.2" /></>)
const PlusIcon = () => icon(<path d="M10 4.5 V15.5 M4.5 10 H15.5" />)
const CrossIcon = () => icon(<path d="M5.5 5.5 L14.5 14.5 M14.5 5.5 L5.5 14.5" />)
const RestoreIcon = () => icon(<><path d="M4.6 10.2 A5.5 5.5 0 1 0 6 5.6" /><path d="M4.4 3.8 V7.2 H7.8" /></>)
const OpenIcon = () => icon(<><path d="M9 4.5 H4.5 V15.5 H15.5 V11" /><path d="M11 4.5 H15.5 V9 M15.5 4.5 L9.5 10.5" /></>)
function Chevron({ open }: { open: boolean }) {
  return <span className={`year-chevron ${open ? 'is-open' : ''}`} aria-hidden>{icon(<path d="M7.5 5 L12.5 10 L7.5 15" />)}</span>
}
