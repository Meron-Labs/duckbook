import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Popover } from './Popover'

const ITEM = '[role^="menuitem"]:not(:disabled)'

/**
 * The paper card behind a small menu. Focus moves into it, arrow keys and Home/End walk its items,
 * and Escape or Tab closes it and hands focus back to the button that opened it.
 */
export function MenuSurface({
  anchor,
  label,
  onClose,
  header,
  footer,
  className = '',
  children,
}: {
  anchor: HTMLElement
  label: string
  onClose: () => void
  header?: ReactNode
  footer?: ReactNode
  className?: string
  children: ReactNode
}) {
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const first = list.current?.querySelector<HTMLElement>(ITEM)
    ;(first ?? list.current)?.focus()
  }, [])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      onClose()
      anchor.focus()
      return
    }
    const items = [...(list.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])]
    if (!items.length) return
    const i = items.indexOf(document.activeElement as HTMLElement)
    let next = -1
    if (e.key === 'ArrowDown') next = (i + 1) % items.length
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    else if (e.key.length === 1) next = items.findIndex((el) => el.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()))
    if (next < 0) return
    e.preventDefault()
    e.stopPropagation()
    items[next].focus()
  }

  return (
    <Popover anchor={anchor} onClose={onClose} label={label} className={`menu-pop ${className}`}>
      {header}
      <div ref={list} role="menu" aria-label={label} tabIndex={-1} className="menu-surface" onKeyDown={onKeyDown}>
        {children}
      </div>
      {footer}
    </Popover>
  )
}
