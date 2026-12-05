import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { togglePageLock, usePageIsLocked } from '../lib/store'
import type { LockablePage } from '../lib/pageLock'
import { usePageAction } from './PageMenu'

const PageLockContext = createContext(false)

export function PageLockScope({ locked, children }: { locked: boolean; children: ReactNode }) {
  return <PageLockContext.Provider value={locked}>{children}</PageLockContext.Provider>
}

export const usePageLockState = () => useContext(PageLockContext)

export interface PageLockAction {
  locked: boolean
  label: string
  toggle: () => void
}

/** The shared lock state and action for a page; a page menu can use this without owning lock rules. */
export function usePageLockAction(kind: LockablePage, key: string): PageLockAction {
  const locked = usePageIsLocked(kind, key)
  const toggle = useCallback(() => togglePageLock(kind, key), [kind, key])
  const label = locked ? 'Unlock page' : 'Lock page'
  usePageAction({ id: 'page-lock', label, icon: <LockGlyph locked={locked} />, checked: locked, onSelect: toggle })
  return { locked, label, toggle }
}

export function PageLockIndicator({ locked }: { locked: boolean }) {
  if (!locked) return null
  return (
    <span className="page-lock-indicator" role="img" aria-label="This page is locked" title="This page is locked">
      <LockGlyph locked />
    </span>
  )
}

function LockGlyph({ locked }: { locked: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden>
      <rect x="4" y="8.5" width="12" height="9" rx="1.5" />
      <path d={locked ? 'M6.5 8.5V6a3.5 3.5 0 0 1 7 0v2.5' : 'M6.5 8.5V6a3.5 3.5 0 0 1 6.7-1.4'} />
      <circle cx="10" cy="12.5" r=".8" />
    </svg>
  )
}
