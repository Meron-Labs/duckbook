import { INK_STEPS, setInkStep, useInkStep } from '../lib/inkSize'
import { usePageLockState } from './PageLock'

/** Aa − +: one step smaller or larger writing. Settings and this control share one value. */
export function InkSize() {
  const locked = usePageLockState()
  const step = useInkStep()
  const i = INK_STEPS.indexOf(step)
  return (
    <span className="ink-size" role="group" aria-label={`Writing size: ${step.label}`} title={`Writing size: ${step.label}`}>
      <span className="ink-size-aa" aria-hidden>
        Aa
      </span>
      <button type="button" aria-label="Smaller writing" disabled={locked || i === 0} onClick={() => setInkStep(INK_STEPS[i - 1])}>
        −
      </button>
      <button type="button" aria-label="Larger writing" disabled={locked || i === INK_STEPS.length - 1} onClick={() => setInkStep(INK_STEPS[i + 1])}>
        +
      </button>
    </span>
  )
}
