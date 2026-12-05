import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fmtMonth } from '../lib/date'

export interface RailMark { month: string; fraction: number }

const clamp = (n: number) => Math.min(1, Math.max(0, n))

/** The month whose heading starts at or before `fraction`; the first month above the top. */
function monthAt(marks: RailMark[], fraction: number) {
  let index = 0
  for (let i = 0; i < marks.length; i++) if (marks[i].fraction <= fraction) index = i
  return index
}

/**
 * The timeline rail at the right edge: a year label where each year starts, a dot per month,
 * and a month label that follows the scroll or the pointer. Click or drag to jump to a month;
 * the arrow keys do the same from the keyboard. Quiet when idle: years and dots only.
 */
export function LibraryRail({ marks, onJump }: { marks: RailMark[]; onJump: (month: string) => void }) {
  const rail = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(0)
  const [tip, setTip] = useState<{ index: number; fraction: number } | null>(null)
  const [shown, setShown] = useState(false)
  const [awake, setAwake] = useState(false)
  const hovering = useRef(false)
  const dragging = useRef(false)
  const focused = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const sleepTimer = useRef<number | undefined>(undefined)
  const lastJump = useRef<string | null>(null)
  const latest = useRef({ marks, current })
  latest.current = { marks, current }
  const now = Math.min(current, Math.max(0, marks.length - 1))

  const hideSoon = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (!hovering.current && !dragging.current) setShown(false)
    }, 900)
  }

  const wake = () => {
    window.clearTimeout(sleepTimer.current)
    setAwake(true)
  }

  const sleepSoon = () => {
    window.clearTimeout(sleepTimer.current)
    sleepTimer.current = window.setTimeout(() => {
      if (!hovering.current && !dragging.current && !focused.current) setAwake(false)
    }, 1200)
  }

  const showAt = (fraction: number, fromScroll: boolean) => {
    const list = latest.current.marks
    if (!list.length) return
    setTip({ index: monthAt(list, fraction), fraction })
    setShown(true)
    if (fromScroll) hideSoon()
    else window.clearTimeout(timer.current)
  }

  // The current month follows the middle of the window; a scroll wakes the rail and shows its label.
  useEffect(() => {
    const update = (show: boolean) => {
      const list = latest.current.marks
      if (!list.length) return
      const total = Math.max(1, document.documentElement.scrollHeight)
      const fraction = clamp((window.scrollY + window.innerHeight / 2) / total)
      setCurrent(monthAt(list, fraction))
      if (show) showAt(fraction, true)
    }
    update(false)
    const onScroll = () => {
      if (dragging.current) return
      update(true)
      wake()
      sleepSoon()
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.clearTimeout(timer.current)
      window.clearTimeout(sleepTimer.current)
    }
  }, [])

  // A new set of marks (filter or search) starts from the current scroll position, asleep unless held.
  useEffect(() => {
    const total = Math.max(1, document.documentElement.scrollHeight)
    const fraction = clamp((window.scrollY + window.innerHeight / 2) / total)
    setCurrent(monthAt(marks, fraction))
    setTip(null)
    setShown(false)
    if (!focused.current && !hovering.current) setAwake(false)
    lastJump.current = null
  }, [marks])

  if (!marks.length) return null

  const fractionOf = (event: { clientY: number }) => {
    const rect = rail.current!.getBoundingClientRect()
    return clamp((event.clientY - rect.top) / Math.max(1, rect.height))
  }

  const jump = (index: number) => {
    const next = Math.min(Math.max(0, index), marks.length - 1)
    setCurrent(next)
    lastJump.current = marks[next].month
    onJump(marks[next].month)
  }

  const scrub = (event: { clientY: number }) => {
    const fraction = fractionOf(event)
    const index = monthAt(marks, fraction)
    showAt(fraction, false)
    setCurrent(index)
    if (marks[index].month !== lastJump.current) {
      lastJump.current = marks[index].month
      onJump(marks[index].month)
    }
  }

  const years = marks.filter((mark, i) => i === 0 || mark.month.slice(0, 4) !== marks[i - 1].month.slice(0, 4))
  const tipMonth = tip ? marks[Math.min(tip.index, marks.length - 1)] : null

  return createPortal(
    <div
      ref={rail}
      className={`library-rail ${awake ? 'is-awake' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label="Timeline"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={marks.length - 1}
      aria-valuenow={now}
      aria-valuetext={fmtMonth(marks[now].month)}
      onPointerEnter={(e) => {
        hovering.current = true
        wake()
        showAt(fractionOf(e), false)
      }}
      onPointerDown={(e) => {
        dragging.current = true
        wake()
        rail.current?.setPointerCapture(e.pointerId)
        scrub(e)
      }}
      onPointerMove={(e) => {
        if (dragging.current) return scrub(e)
        hovering.current = true
        wake()
        showAt(fractionOf(e), false)
      }}
      onPointerUp={(e) => {
        dragging.current = false
        if (rail.current?.hasPointerCapture(e.pointerId)) rail.current.releasePointerCapture(e.pointerId)
        hideSoon()
        sleepSoon()
      }}
      onPointerCancel={() => {
        dragging.current = false
        hideSoon()
        sleepSoon()
      }}
      onPointerLeave={() => {
        hovering.current = false
        if (dragging.current || focused.current) return
        setShown(false)
        setAwake(false)
      }}
      onFocus={() => {
        focused.current = true
        wake()
        showAt(marks[now]?.fraction ?? 0, false)
      }}
      onBlur={() => {
        focused.current = false
        if (hovering.current) return
        setShown(false)
        setAwake(false)
      }}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
        if (step) {
          e.preventDefault()
          jump(now + step)
        } else if (e.key === 'Home') {
          e.preventDefault()
          jump(0)
        } else if (e.key === 'End') {
          e.preventDefault()
          jump(marks.length - 1)
        }
      }}
    >
      <span className="library-rail-line" aria-hidden />
      {years.map((mark) => (
        <span key={mark.month.slice(0, 4)} className="library-rail-year" style={{ top: `${mark.fraction * 100}%` }} aria-hidden>
          {mark.month.slice(0, 4)}
        </span>
      ))}
      {marks.map((mark) => (
        <span key={mark.month} className="library-rail-dot" style={{ top: `${mark.fraction * 100}%` }} aria-hidden />
      ))}
      <span className={`library-rail-tip ${shown ? 'is-on' : ''}`} style={{ top: `${(tip?.fraction ?? 0) * 100}%` }} aria-hidden>
        {tipMonth ? fmtMonth(tipMonth.month) : ''}
      </span>
    </div>,
    document.body,
  )
}
