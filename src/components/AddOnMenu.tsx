import { useRef, useState } from 'react'
import type { AddOnTabId } from '../lib/schema'
import type { AddOnTab } from '../lib/addons'
import { MenuSurface } from './MenuSurface'

/**
 * The “…” at the end of the tab row: every enabled add-on, whether its tab is pinned or not.
 * Opening one keeps the pin choice; the pin beside it moves the tab in or out of the row.
 */
export function AddOnMenu({
  addOns,
  active,
  isPinned,
  onOpen,
  onTogglePin,
}: {
  addOns: AddOnTab[]
  active: AddOnTab | null
  isPinned: (id: AddOnTabId) => boolean
  onOpen: (tab: AddOnTab) => void
  onTogglePin: (id: AddOnTabId) => void
}) {
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const label = active ? `Add-ons: ${active.label} is open` : 'Add-ons'

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`tab-more ${open ? 'is-open' : ''} ${active ? 'is-active' : ''}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden>…</span>
      </button>
      {open && btn.current && (
        <MenuSurface
          anchor={btn.current}
          label="Add-ons"
          onClose={close}
          className="tab-menu-pop"
          header={<p className="tab-menu-caption">Add-ons</p>}
          footer={<p className="tab-menu-note">Pin an add-on to keep its tab in the row.</p>}
        >
          {addOns.map((addOn) => {
            const pinned = isPinned(addOn.id)
            return (
              <div key={addOn.id} className="tab-menu-row" role="none">
                <button
                  type="button"
                  role="menuitem"
                  className={`tab-menu-item ${active?.id === addOn.id ? 'is-current' : ''}`}
                  onClick={() => {
                    setOpen(false)
                    btn.current?.focus()
                    onOpen(addOn)
                  }}
                >
                  <span className="step-num">{addOn.mark}</span>
                  <span>{addOn.label}</span>
                  {active?.id === addOn.id && <span className="menu-hint">open</span>}
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={pinned}
                  className="tab-pin"
                  aria-label={`${pinned ? 'Unpin' : 'Pin'} ${addOn.label} tab`}
                  title={pinned ? `Unpin ${addOn.label} from the tab row` : `Pin ${addOn.label} to the tab row`}
                  onClick={() => onTogglePin(addOn.id)}
                >
                  <PinIcon />
                </button>
              </div>
            )
          })}
        </MenuSurface>
      )}
    </>
  )
}

function PinIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="5" r="2.1" />
      <path d="M8 7.1v6.1M5.9 2.9h4.2" />
    </svg>
  )
}
