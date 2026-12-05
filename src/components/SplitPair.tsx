import { Children, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { resetCompanionSplit, setCompanionSplit, useCompanionSplit } from '../lib/companionSplit'

// Keep in step with `.pair-divider` in styles.css.
const DIVIDER = 14
// The narrowest a column may be, in the page's type size: a plan line and a habit name still read.
const MIN_PLAN_EM = 12
const MIN_HABITS_EM = 8

/**
 * Two columns side by side with an almost invisible divider between them. Drag it, or focus it and use
 * the arrow keys (Home and End for the ends, Enter to reset); a double-click resets it too. Only shown
 * when the columns sit side by side (see the container query in styles.css).
 */
export function SplitPair({ children }: { children: ReactNode }) {
  const split = useCompanionSplit()
  const parts = Children.toArray(children)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  const [dragging, setDragging] = useState(false)

  // The plan's share of the row, kept so both columns keep their minimum width.
  const limits = () => {
    const el = box.current!
    const width = el.clientWidth - DIVIDER
    const em = parseFloat(getComputedStyle(el).fontSize)
    const min = (MIN_PLAN_EM * em) / width
    const max = 1 - (MIN_HABITS_EM * em) / width
    return { min, max }
  }
  const fit = (v: number) => {
    const { min, max } = limits()
    return Math.min(Math.max(v, min), max)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = true
    setDragging(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const el = box.current!
    const plan = e.clientX - el.getBoundingClientRect().left - DIVIDER / 2
    setCompanionSplit(fit(plan / (el.clientWidth - DIVIDER)))
  }
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = false
    setDragging(false)
    e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.03
    const { min, max } = limits()
    const next: Record<string, number | undefined> = {
      ArrowLeft: split - step,
      ArrowRight: split + step,
      Home: min,
      End: max,
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      resetCompanionSplit()
    } else if (next[e.key] !== undefined) {
      e.preventDefault()
      setCompanionSplit(fit(next[e.key]!))
    }
  }

  return (
    <div ref={box} className="companion-pair" style={{ '--split': String(split) } as CSSProperties}>
      {parts[0]}
      {parts.length > 1 && (
        <>
          <div
            className={`pair-divider ${dragging ? 'is-dragging' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Width of the plan and habits columns"
            aria-valuemin={20}
            aria-valuemax={90}
            aria-valuenow={Math.round(split * 100)}
            aria-valuetext={`Plan ${Math.round(split * 100)} percent of the width`}
            tabIndex={0}
            title="Drag to resize. Double-click to reset."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={resetCompanionSplit}
            onKeyDown={onKeyDown}
          />
          {parts[1]}
        </>
      )}
    </div>
  )
}
