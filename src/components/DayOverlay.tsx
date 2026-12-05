import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fmtLong } from '../lib/date'
import { href } from '../lib/router'
import { DayPaper } from './DayPaper'

/**
 * Starred days read over the Year page, as a sheet like the photo viewer. ‹ › or the arrow keys step through the
 * days in view, Esc or a click outside closes, and “Open day” goes to the day's page. Read only: no field or
 * control here changes the notebook. Focus stays inside while it is open and returns to the day that opened it.
 */
export function DayOverlay({ days, start, onClose }: { days: string[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start)
  const root = useRef<HTMLDivElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const n = days.length
  const date = days[Math.min(i, n - 1)]
  const step = (d: number) => setI((x) => (x + d + n) % n)

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    closeBtn.current?.focus()
    // Tab stays inside the sheet: the controls and the links in it, in order.
    const trap = (e: KeyboardEvent) => {
      const items = Array.from(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])
      if (!items.length) return
      e.preventDefault()
      const at = items.indexOf(document.activeElement as HTMLElement)
      const next = at < 0 ? items[e.shiftKey ? items.length - 1 : 0] : items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length]
      next.focus()
    }
    // The notebook behind keeps its own keys while the sheet is open.
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return trap(e)
      e.stopPropagation()
      if (e.key === 'Escape') close.current()
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
      else return
      e.preventDefault()
    }
    addEventListener('keydown', key, true)
    return () => {
      removeEventListener('keydown', key, true)
      back?.focus()
    }
  }, [n])

  if (!date) return null
  return createPortal(
    <div
      ref={root}
      className="viewer day-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`Day from ${fmtLong(date)}`}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="viewer-controls">
        {n > 1 && (
          <span className="viewer-count">
            {i + 1} / {n}
          </span>
        )}
        <a className="day-open" href={href('day', date)} onClick={onClose}>
          Open day
        </a>
        <button ref={closeBtn} className="viewer-close" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      {n > 1 && (
        <button className="viewer-nav prev" aria-label="Previous starred day" onClick={() => step(-1)}>
          ‹
        </button>
      )}
      <div className="viewer-mount day-sheet">
        <DayPaper key={date} date={date} />
      </div>
      {n > 1 && (
        <button className="viewer-nav next" aria-label="Next starred day" onClick={() => step(1)}>
          ›
        </button>
      )}
    </div>,
    document.body,
  )
}
