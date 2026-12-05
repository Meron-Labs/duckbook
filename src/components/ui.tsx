import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react'
import { useInkStep } from '../lib/inkSize'
import { usePageLockState } from './PageLock'

/** A textarea that grows with its content — the app's universal "place to write". */
export function Write({
  value,
  onChange,
  placeholder,
  className = '',
  rows = 1,
  onKeyDown,
  onBlur,
  autoFocus,
  ariaLabel,
  singleLine,
  readOnly = false,
  fit,
  maxLength,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
  rows?: number
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  onBlur?: () => void
  autoFocus?: boolean
  ariaLabel?: string
  singleLine?: boolean
  readOnly?: boolean
  /** Fill a fixed-height box: the biggest font size (px) in this range that still shows all the text. */
  fit?: { min: number; max: number }
  maxLength?: number
}) {
  const locked = usePageLockState()
  const ref = useRef<HTMLTextAreaElement>(null)
  const fitMin = fit?.min
  const fitMax = fit?.max
  // A new handwriting size changes the lines a box needs, so the height is measured again.
  const inkSize = useInkStep().key
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fitting = fitMin !== undefined && fitMax !== undefined
    const run = () => {
      if (!fitting) {
        el.style.height = 'auto'
        el.style.height = `${el.scrollHeight}px`
        return
      }
      let lo = fitMin
      let hi = fitMax
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        el.style.fontSize = `${mid}px`
        if (el.scrollHeight <= el.clientHeight) lo = mid
        else hi = mid - 1
      }
      el.style.fontSize = `${lo}px`
    }
    run()
    // The handwriting font may arrive after the first measure, and the box may change size later.
    void document.fonts?.ready.then(run)
    let w = el.clientWidth
    let h = el.clientHeight
    const ro = new ResizeObserver(() => {
      // A fitted box is fixed-height; a grown box changes its own height, so only its width counts.
      if (el.clientWidth === w && (!fitting || el.clientHeight === h)) return
      w = el.clientWidth
      h = el.clientHeight
      run()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [value, fitMin, fitMax, inkSize])
  return (
    <textarea
      ref={ref}
      className={`write ink ${className}`}
      value={value}
      rows={rows}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      autoFocus={autoFocus}
      spellCheck={false}
      maxLength={maxLength}
      readOnly={locked || readOnly}
      aria-readonly={locked || readOnly || undefined}
      onChange={(e) => onChange(singleLine ? e.target.value.replace(/\n/g, ' ') : e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (singleLine && e.key === 'Enter' && !onKeyDown) {
          e.preventDefault()
          ;(e.target as HTMLTextAreaElement).blur()
        }
        onKeyDown?.(e)
      }}
    />
  )
}

export function Check({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const locked = usePageLockState()
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={locked || disabled}
      className={`check ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M3.5 8.5 L7 12 L13.5 3.5" />
      </svg>
    </button>
  )
}

/** Page heading in the book's voice: a numbered circle, CAPS word, italic word. */
export function PageTitle({ step, badge, caps, italic, children }: { step?: string; badge?: ReactNode; caps: string; italic: string; children?: ReactNode }) {
  return (
    <header className="page-title">
      <h2>
        {badge ?? (step && <span className="step-num">{step}</span>)}
        <span className="caps-word">{caps}</span> <em>{italic}</em>
      </h2>
      {children}
    </header>
  )
}

export function Label({ children, hint, info }: { children: ReactNode; hint?: string; info?: string }) {
  return (
    <div className="label">
      <span>
        {children}
        {info && <Info text={info} />}
      </span>
      {hint && <span className="label-hint">{hint}</span>}
    </div>
  )
}

/** A small (i): the how-to shows on hover or focus instead of always. */
export function Info({ text }: { text: string }) {
  return (
    <span className="info" tabIndex={0} role="note" aria-label={text} data-tip={text}>
      i
    </span>
  )
}

/** A quiet eye beside a private section's heading: shows or hides it, with a short tooltip. */
export function EyeToggle({ shown, what, onClick, className = '' }: { shown: boolean; what: string; onClick: () => void; className?: string }) {
  const action = shown ? 'Hide' : 'Show'
  return (
    <button type="button" className={`contact-eye ${className}`} aria-label={`${action} ${what}`} data-tip={action} onClick={onClick}>
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M1.8 8s2.3-3.7 6.2-3.7S14.2 8 14.2 8s-2.3 3.7-6.2 3.7S1.8 8 1.8 8Z" />
        <circle cx="8" cy="8" r="1.8" />
        {shown && <path d="M3 3l10 10" />}
      </svg>
    </button>
  )
}

/**
 * Personal writing kept out of sight until asked for: blurred, inert and hidden from assistive tech.
 * A transparent veil catches a click on the blur; the eye in the heading is the keyboard control.
 */
export function Private({ hidden, onReveal, children }: { hidden: boolean; onReveal: () => void; children: ReactNode }) {
  return (
    <div className={`contact-private ${hidden ? 'is-hidden' : ''}`}>
      <div className="contact-private-body" inert={hidden} aria-hidden={hidden || undefined}>
        {children}
      </div>
      {hidden && <div className="contact-private-veil" aria-hidden onClick={onReveal} />}
    </div>
  )
}

/** The second step of removing something: a bin to confirm, an arrow to keep it. */
export function ConfirmRemove({ what, onRemove, onKeep, className = '' }: { what: string; onRemove: () => void; onKeep: () => void; className?: string }) {
  const locked = usePageLockState()
  return (
    <span className={`confirm-remove ${className}`} role="group" aria-label={`Remove ${what}?`}>
      <button type="button" className="icon-btn is-danger" aria-label={`Remove ${what}`} title="Remove" onClick={onRemove} autoFocus disabled={locked}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.5h6.6l.7-8.5M6.8 7v4M9.2 7v4" />
        </svg>
      </button>
      <button type="button" className="icon-btn" aria-label="Keep it" title="Keep" onClick={onKeep} disabled={locked}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7" />
        </svg>
      </button>
    </span>
  )
}

/** A labelled single line, like "Today I am grateful for: ________". */
export function Line({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="line">
      <span className="line-label">{label}</span>
      <Write value={value} onChange={onChange} placeholder={placeholder} singleLine ariaLabel={label} />
    </label>
  )
}

export function Spread({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`spread ${className}`}>
      {children}
      <div className="gutter" aria-hidden />
    </div>
  )
}

export function Page({ children, className = '', side }: { children: ReactNode; className?: string; side: 'left' | 'right' }) {
  return <section className={`page page-${side} ${className}`}>{children}</section>
}

/** − n + for a whole number. Typing is free; the value is kept in range when you leave the field. */
export function Stepper({ value, onChange, min, max, step = 1, label, unit }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; label: string; unit?: string }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (v: number) => {
    const n = Math.min(max, Math.max(min, Math.round(Number.isFinite(v) ? v : value)))
    setDraft(String(n))
    if (n !== value) onChange(n)
  }
  return (
    <span className="stepper">
      <button type="button" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => commit(value - step)}>
        −
      </button>
      <input
        inputMode="numeric"
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
        onBlur={() => commit(parseInt(draft, 10))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            commit(value + (e.key === 'ArrowUp' ? step : -step))
          }
        }}
      />
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => commit(value + step)}>
        +
      </button>
      {unit && <span className="stepper-unit">{unit}</span>}
    </span>
  )
}
