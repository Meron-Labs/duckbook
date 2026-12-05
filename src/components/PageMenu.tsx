import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { MenuSurface } from './MenuSurface'

/** One action in a page's “…” menu. */
export interface PageAction {
  /** Stable within the page; registering the same id again replaces the action. */
  id: string
  label: string
  icon?: ReactNode
  /** A checked action reads as a toggle and shows a tick. Leave it out for a plain action. */
  checked?: boolean
  disabled?: boolean
  onSelect: () => void
}

interface Registry {
  actions: PageAction[]
  add: (action: PageAction) => () => void
}

const RegistryContext = createContext<Registry | null>(null)

/**
 * Holds actions registered by components inside the current page. Key it by page so a lock or other
 * page-level control cannot leave an action behind when the reader moves on.
 */
export function PageActionsProvider({ children }: { children: ReactNode }) {
  const [actions, setActions] = useState<PageAction[]>([])
  const add = useCallback((action: PageAction) => {
    setActions((list) => [...list.filter((a) => a.id !== action.id), action])
    return () => setActions((list) => list.filter((a) => a !== action))
  }, [])
  return <RegistryContext.Provider value={{ actions, add }}>{children}</RegistryContext.Provider>
}

/**
 * Adds an action to the page's “…” menu for as long as the calling component is mounted.
 * The latest handler is used, so a page lock can pass its current state without re-registering.
 */
export function usePageAction(action: PageAction) {
  const add = useContext(RegistryContext)?.add
  const latest = useRef(action)
  latest.current = action
  const { id, label, checked, disabled } = action
  useEffect(() => {
    if (!add) return
    return add({ id, label, checked, disabled, icon: latest.current.icon, onSelect: () => latest.current.onSelect() })
  }, [add, id, label, checked, disabled])
}

/** A small “…” beside the page's date controls, opening the page's own actions. Shown only when there are some. */
export function PageMenu({ actions, label = 'Page actions' }: { actions: PageAction[]; label?: string }) {
  const registered = useContext(RegistryContext)?.actions ?? []
  const all = [...actions, ...registered.filter((r) => !actions.some((a) => a.id === r.id))]
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  const close = useCallback(() => setOpen(false), [])

  const run = (action: PageAction) => {
    close()
    btn.current?.focus()
    action.onSelect()
  }

  if (!all.length) return null

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`icon-btn page-menu-btn ${open ? 'is-open' : ''}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden>…</span>
      </button>
      {open && btn.current && (
        <MenuSurface anchor={btn.current} label={label} onClose={close} className="page-menu-pop">
          {all.map((action) => (
            <button
              key={action.id}
              type="button"
              role={action.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={action.checked}
              disabled={action.disabled}
              className="menu-item page-menu-item"
              onClick={() => run(action)}
            >
              <span className="menu-check" aria-hidden>
                {action.checked ? '✓' : ''}
              </span>
              {action.icon && (
                <span className="page-menu-icon" aria-hidden>
                  {action.icon}
                </span>
              )}
              <span>{action.label}</span>
            </button>
          ))}
        </MenuSurface>
      )}
    </>
  )
}
