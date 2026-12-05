import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { usePageLockState } from './PageLock'

const HOLD_MS = 500
const DRAG_PX = 24
const SLOP_PX = 10
const STRIKE_MS = 420

/**
 * A suggested line, in pencil, until it is kept. A plain click keeps it. The small pencil × at
 * the end, drawing a horizontal line across it, or pressing and holding drops it on this device;
 * Delete drops a focused line. The strike is drawn over the text, so the line never changes size.
 */
export function PencilTask({ text, period, onKeep, onDrop, as: Tag = 'li' }: { text: string; period: string; onKeep: () => void; onDrop: () => void; as?: 'li' | 'div' }) {
  const locked = usePageLockState()
  const [dropping, setDropping] = useState(false)
  const press = useRef<{ x: number; y: number; hold: number } | null>(null)
  const dropTimer = useRef(0)
  const suppressClick = useRef(false)

  const cancelPress = () => {
    if (!press.current) return
    window.clearTimeout(press.current.hold)
    press.current = null
  }

  const drop = () => {
    if (locked || dropping) return
    cancelPress()
    suppressClick.current = true
    // The line is crossed out, then fades (styles.css); it leaves the list when the fade ends.
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return void onDrop()
    setDropping(true)
    dropTimer.current = window.setTimeout(() => onDrop(), STRIKE_MS)
  }

  useEffect(
    () => () => {
      window.clearTimeout(dropTimer.current)
      if (press.current) window.clearTimeout(press.current.hold)
    },
    [],
  )

  useEffect(() => {
    if (!locked) return
    cancelPress()
    window.clearTimeout(dropTimer.current)
    setDropping(false)
  }, [locked])

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (locked || dropping || e.button !== 0) return
    suppressClick.current = false
    e.currentTarget.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)
    press.current = { x: e.clientX, y: e.clientY, hold: window.setTimeout(drop, HOLD_MS) }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = press.current
    if (!p || dropping) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return
    // Travel means it is a drag, not a hold; a mostly horizontal stroke drops the line.
    window.clearTimeout(p.hold)
    p.hold = 0
    if (Math.abs(dx) >= DRAG_PX && Math.abs(dx) > Math.abs(dy)) drop()
  }

  const onClick = () => {
    if (locked) return
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (!dropping) onKeep()
  }

  return (
    <Tag className={`pencil-task ${dropping ? 'is-dropping' : ''}`}>
      <button
        className="pencil-keep"
        disabled={locked}
        aria-label={`Suggestion from ${period}: ${text}. Press to keep it; drag across, hold, or press Delete to drop it.`}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => cancelPress()}
        onPointerCancel={() => cancelPress()}
        onKeyDown={(e) => {
          if (locked) return
          if (e.key !== 'Delete' && e.key !== 'Backspace') return
          e.preventDefault()
          drop()
        }}
      >
        {text}
      </button>
      <button className="pencil-drop" disabled={locked} title="Drop this suggestion" aria-label={`Drop the suggestion: ${text}`} onClick={drop}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
          <path d="M2.6 2.9C4.1 4.3 5.9 6.2 9.5 9.3" />
          <path d="M9.6 2.7C8.1 4.2 6.2 6.1 2.4 9.6" />
        </svg>
      </button>
    </Tag>
  )
}

