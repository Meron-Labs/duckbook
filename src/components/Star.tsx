import { rng } from '../lib/penMarks'
import { usePageLockState } from './PageLock'

/** Five points of a star in a 20×20 box, each nudged a little, the way a hand draws one. */
const STAR = (() => {
  const r = rng('duckbook-star')
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const R = (i % 2 === 0 ? 8.2 : 3.6) + (r() - 0.5) * 0.7
    return [10 + Math.cos(a) * R, 10.4 + Math.sin(a) * R]
  })
  return 'M' + pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' L') + ' Z'
})()

/** The hand-drawn star, filled when starred. Decorative: the toggle around it carries the name. */
export function StarMark({ className = '' }: { className?: string }) {
  return (
    <svg className={`star-mark ${className}`} viewBox="0 0 20 20" aria-hidden>
      <path d={STAR} />
    </svg>
  )
}

/** The Day page's step badge is its star: the number at rest, an outline star on hover or focus, a filled yellow star once starred. */
export function StarBadge({ step, on, what, onChange }: { step: string; on: boolean; what: string; onChange: (on: boolean) => void }) {
  const locked = usePageLockState()
  return (
    <button
      type="button"
      className={`step-num step-star day-star ${on ? 'is-on' : ''}`}
      aria-pressed={on}
      aria-label={`Star ${what}`}
      title={on ? `Unstar ${what}` : `Star ${what}`}
      disabled={locked}
      onClick={() => onChange(!on)}
    >
      <span className="step-star-number">{step}</span>
      <StarMark className="step-star-mark" />
    </button>
  )
}

/** A quiet star that is starred on or off. `what` names the thing starred, for its label. */
export function StarToggle({ on, what, onChange, className = '', disabled = false, disabledReason }: { on: boolean; what: string; onChange: (on: boolean) => void; className?: string; disabled?: boolean; disabledReason?: string }) {
  const locked = usePageLockState()
  const unavailable = locked || disabled
  return (
    <button
      type="button"
      className={`star-toggle ${on ? 'is-on' : ''} ${className}`}
      aria-pressed={on}
      aria-label={`Star ${what}`}
      title={disabledReason && unavailable ? disabledReason : on ? `Starred. Click to remove the star from ${what}` : `Star ${what}`}
      disabled={unavailable}
      onClick={() => onChange(!on)}
    >
      <StarMark />
    </button>
  )
}
