import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { addDivider, asStored, heightOf, moveDivider, removeDivider, roomBelow, rowOfLine, setColumn, setRows, setText, startBlock, thirds, view, type Block } from '../lib/columns'
import { Note } from './Note'
import type { NoteProps } from './NoteEditor'
import { usePageLockState } from './PageLock'

/** A row of the dot grid, in px. Each dot sits on the top edge of its row. */
const ROW = 24
/** The inset of the grid from the area's edges, in px: a block's columns start and end this far in. */
const INSET = 4
/** The narrowest column that can show text, in px. */
const MIN_COLUMN = 160
/** How far (px) from a dot a press still grabs it. */
const GRAB = 5
/** How far (px) a press must move before it is a drag. */
const SLOP = 5
/** Rows a block made from the keyboard takes. */
const NEW_ROWS = 3

/** Focuses an editor with the caret at its start (or its end), not whatever it selected before. */
function caretIn(ed: HTMLElement, end: boolean) {
  ed.focus()
  const r = document.createRange()
  r.selectNodeContents(ed)
  r.collapse(!end)
  const s = window.getSelection()
  s?.removeAllRanges()
  s?.addRange(r)
}

/** Focuses the area's first editor (or its last) with the caret at its start (or its end). */
function placeCaret(area: HTMLElement, end: boolean) {
  const eds = area.querySelectorAll<HTMLElement>('.note-editor')
  const ed = end ? eds[eds.length - 1] : eds[0]
  if (ed) caretIn(ed, end)
}

/** Whether the selection covers all of an editor's text. */
function covers(ed: Element) {
  const s = window.getSelection()
  if (!s || s.rangeCount === 0) return false
  const all = document.createRange()
  all.selectNodeContents(ed)
  const r = s.getRangeAt(0)
  return r.compareBoundaryPoints(Range.START_TO_START, all) <= 0 && r.compareBoundaryPoints(Range.END_TO_END, all) >= 0
}

/** A line of text or a block as drawn: where it is in px from the area's top, and its row in the note's text. */
interface Box {
  top: number
  bottom: number
  row: number
  /** The rows it takes in the text: a line is one; a block is its height in rows. */
  rows: number
  view: number
  block: boolean
}

type Gesture =
  | { kind: 'draw'; row: number; top: number; x: number; y0: number; active: boolean }
  | { kind: 'add'; block: number; top: number; height: number; x: number; y0: number; active: boolean }
  | { kind: 'divider'; block: number; j: number; x0: number; startX: number; live: number }
  | { kind: 'length'; block: number; rows0: number; startY: number; live: number }

/** What is drawn while a gesture is going: a line being drawn or added (px), a divider or a block's length. */
type Shown =
  | { kind: 'draw' | 'add'; top: number; height: number; x: number }
  | { kind: 'divider'; block: number; j: number; x: number }
  | { kind: 'length'; block: number; rows: number }

/**
 * A notes area that can hold column blocks. Pull down from any dot of the grid with the right button to draw
 * a line: the text from that row down is split by it into two columns, over the rows the line covers. Pull
 * down inside a block to add a divider to it. The text above and below a block stays full width. A block's
 * dividers move left and right, its length changes, and a divider's × removes it, by pointer or by keyboard
 * (arrow keys on the handles, Delete removes a divider). Ctrl+Alt+Enter starts a block at the caret's line,
 * or makes three columns in a block. Ctrl+A selects the column, then the whole note.
 */
export function NoteColumns({ value, onChange, ariaLabel, className = '' }: NoteProps) {
  const locked = usePageLockState()
  const host = useRef<HTMLDivElement>(null)
  // The text as the notebook last sent it; an edit is built on the latest of it.
  const latest = useRef(value)
  const seen = useRef(value)
  if (seen.current !== value) {
    seen.current = value
    latest.current = value
  }
  const gesture = useRef<Gesture | null>(null)
  const focusRow = useRef<number | null>(null)
  // The whole note selected across its parts, and where the caret goes after an edit that replaced it.
  const whole = useRef(false)
  const caret = useRef<'start' | 'end' | null>(null)
  // A right-press on a dot, and a right-drag that drew: the browser's context menu is held back for these.
  const dotPress = useRef(false)
  const menuOff = useRef(false)
  const [shown, setShown] = useState<Shown | null>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = host.current!
    const watch = new ResizeObserver(() => setWidth(el.clientWidth - 2 * INSET))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    if (!locked) return
    gesture.current = null
    whole.current = false
    dotPress.current = false
    menuOff.current = false
    setShown(null)
  }, [locked])

  useEffect(() => {
    const kinds = ['copy', 'cut', 'paste'] as const
    const listen = (kind: (typeof kinds)[number]) => (e: ClipboardEvent) => clip.current(e, kind)
    const handlers = kinds.map((kind) => [kind, listen(kind)] as const)
    for (const [kind, fn] of handlers) document.addEventListener(kind, fn)
    return () => {
      for (const [kind, fn] of handlers) document.removeEventListener(kind, fn)
    }
  }, [])

  // Keyboard edits that change the layout move the caret to the row they worked on.
  useEffect(() => {
    if (caret.current) {
      placeCaret(host.current!, caret.current === 'end')
      caret.current = null
    }
    if (focusRow.current === null) return
    const row = focusRow.current
    focusRow.current = null
    const items = view(value)
    const i = items.findIndex((it) => row >= it.top && row < it.top + it.height)
    const el = host.current?.querySelector<HTMLElement>(`[data-view="${i}"]`)
    const ed = el?.querySelector<HTMLElement>('.note-editor')
    if (ed) caretIn(ed, false)
  })

  const items = view(value)
  const blocks = items.some((it) => it.kind === 'block')
  const runClass = className.replace(/\bdotgrid\b/, '').trim()

  // Measured when used, not from the last render: a block's first split must see the width it will have.
  const live = () => {
    const w = host.current!.clientWidth - 2 * INSET
    return { w, minPct: w > 0 ? Math.ceil((MIN_COLUMN / w) * 100) : 100 }
  }
  /** A position in px from the area's left edge, as a percent of the columns' width. */
  const pct = (px: number, w: number) => Math.round(((px - INSET) / w) * 100)
  /** A distance in px, as a percent of the columns' width. */
  const span = (px: number, w: number) => Math.round((px / w) * 100)

  /**
   * Where each line and block is drawn, from the page itself, so a wrapped line counts for the rows it takes
   * on screen. A line's row is its place in the text; a block's is its place too.
   */
  const boxes = (): Box[] => {
    const el = host.current!
    const top0 = el.getBoundingClientRect().top
    const out: Box[] = []
    items.forEach((it, i) => {
      const node = el.querySelector<HTMLElement>(`:scope > [data-view="${i}"]`)
      if (!node) return
      const r = node.getBoundingClientRect()
      if (it.kind === 'block') {
        out.push({ top: r.top - top0, bottom: r.bottom - top0, row: it.top, rows: it.height, view: i, block: true })
        return
      }
      const lines = node.querySelectorAll<HTMLElement>('.ProseMirror > *')
      if (!lines.length) {
        out.push({ top: r.top - top0, bottom: r.bottom - top0, row: it.top, rows: it.height, view: i, block: false })
        return
      }
      lines.forEach((line, k) => {
        const lr = line.getBoundingClientRect()
        out.push({ top: lr.top - top0, bottom: lr.bottom - top0, row: it.top + k, rows: 1, view: i, block: false })
      })
    })
    return out
  }
  /** The box at height `y` (px from the area's top): the one it is in, or the blank rows below the text. */
  const boxAt = (y: number): Box | null => {
    const bs = boxes()
    const hit = bs.find((b) => y >= b.top && y < b.bottom)
    if (hit) return hit
    const last = bs[bs.length - 1]
    if (!last) return null
    // Below the text: blank rows, one per row of the grid.
    const extra = Math.max(0, Math.floor((y - last.bottom) / ROW))
    return { top: last.bottom + extra * ROW, bottom: last.bottom + (extra + 1) * ROW, row: last.row + (last.block ? last.rows : 1) + extra, rows: 1, view: items.length - 1, block: false }
  }

  const edit = (next: string) => {
    if (locked) return
    latest.current = next
    onChange(next)
  }
  const local = (e: PointerEvent) => {
    const r = host.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  // The rows a drawn line covers: from its top to the row under the pointer, at least one, not into a block below.
  const drawRows = (row: number, y: number) => Math.min(roomBelow(latest.current, row), Math.max(1, (boxAt(y)?.row ?? row) - row))
  const blockOf = (i: number) => (view(latest.current)[i] as { block: Block }).block
  // The space a divider can move in: between its neighbours, and at least a column's width from each.
  const zone = (b: Block, j: number, minPct: number) => [(j > 0 ? b.at[j - 1] : 0) + minPct, (j + 1 < b.at.length ? b.at[j + 1] : 100) - minPct]

  /** Ends a whole-note selection, and drops the selection it left in the editors. */
  const unwhole = () => {
    if (!whole.current) return
    whole.current = false
    window.getSelection()?.removeAllRanges()
  }

  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (locked) return
    unwhole()
    dotPress.current = false
    menuOff.current = false
    const { w } = live()
    // Only the right button draws: the left one selects text.
    if (e.button !== 2 || !w || (e.target as Element).closest('.note-line, .note-end, .note-drop')) return
    const { x, y } = local(e)
    const dotY = Math.round(y / ROW) * ROW
    const k = Math.round((x - 1) / ROW)
    if (Math.abs(y - dotY) > GRAB || Math.abs(x - (k * ROW + 1)) > GRAB) return
    const dotX = pct(k * ROW + 1, w)
    const box = boxAt(dotY)
    if (!box) return
    dotPress.current = true
    if (box.block) {
      gesture.current = { kind: 'add', block: box.view, top: box.top, height: box.bottom - box.top, x: dotX, y0: e.clientY, active: false }
    } else {
      // A dot on a wrapped line's lower row starts the block at that line.
      gesture.current = { kind: 'draw', row: box.row, top: box.top, x: dotX, y0: e.clientY, active: false }
    }
  }

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (locked) return
    const g = gesture.current
    if (!g) return
    const { w, minPct } = live()
    if (g.kind === 'draw' || g.kind === 'add') {
      if (!g.active) {
        if (Math.abs(e.clientY - g.y0) < SLOP) return
        g.active = true
        host.current!.setPointerCapture(e.pointerId)
      }
      if (g.kind === 'draw') {
        const rows = drawRows(g.row, local(e).y)
        setShown({ kind: 'draw', top: g.top, height: rows * ROW, x: g.x })
      } else setShown({ kind: 'add', top: g.top, height: g.height, x: g.x })
    } else if (g.kind === 'divider') {
      const [lo, hi] = zone(blockOf(g.block), g.j, minPct)
      g.live = Math.min(hi, Math.max(lo, g.x0 + span(e.clientX - g.startX, w)))
      setShown({ kind: 'divider', block: g.block, j: g.j, x: Math.round(g.live) })
    } else {
      const floor = Math.max(1, ...blockOf(g.block).cols.map((c) => c.length))
      g.live = Math.max(floor, g.rows0 + Math.round((e.clientY - g.startY) / ROW))
      setShown({ kind: 'length', block: g.block, rows: g.live })
    }
  }

  const release = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    gesture.current = null
    setShown(null)
    dotPress.current = false
    if (locked) return
    // A drawn or added line held the menu back; a press that only clicked does not.
    menuOff.current = !!g && 'active' in g && g.active
    if (!g) return
    const { minPct } = live()
    if (g.kind === 'draw' && g.active && minPct <= 50) {
      const next = startBlock(latest.current, g.row, drawRows(g.row, local(e).y), Math.min(100 - minPct, Math.max(minPct, g.x)))
      if (next !== latest.current) edit(next)
    } else if (g.kind === 'add' && g.active) {
      const next = addDivider(latest.current, g.block, g.x, minPct)
      if (next !== latest.current) edit(next)
    } else if (g.kind === 'divider') {
      const next = moveDivider(latest.current, g.block, g.j, g.live, minPct)
      if (next !== latest.current) edit(next)
    } else if (g.kind === 'length') {
      const next = setRows(latest.current, g.block, g.live)
      if (next !== latest.current) edit(next)
    }
  }

  const menu = (e: MouseEvent<HTMLDivElement>) => {
    if (dotPress.current || menuOff.current) e.preventDefault()
    menuOff.current = false
  }

  /** The note's text in reading order: each editor's lines, the text above, the columns, the text below. */
  const plainText = () =>
    Array.from(host.current!.querySelectorAll<HTMLElement>('.note-editor'))
      .flatMap((ed) => (ed.children.length ? Array.from(ed.children, (p) => p.tagName === 'HR' ? '---' : p.textContent ?? '') : [ed.textContent ?? '']))
      .join('\n')
  /**
   * Selects the whole note: the editors from the first to the last. The range starts and ends outside the
   * editors, because a selection that starts in one would move the focus into it.
   */
  const selectWhole = () => {
    const eds = host.current!.querySelectorAll<HTMLElement>('.note-editor')
    const first = eds[0]
    const last = eds[eds.length - 1]
    if (!first || !last) return
    whole.current = true
    host.current!.focus({ preventScroll: true })
    const r = document.createRange()
    r.setStartBefore(first)
    r.setEndAfter(last)
    const s = window.getSelection()
    s?.removeAllRanges()
    s?.addRange(r)
  }
  /** Replaces the whole note with `value`, and puts the caret at its end. */
  const replaceWhole = (value: string) => {
    whole.current = false
    caret.current = 'end'
    edit(asStored(value))
  }
  // Copy, cut and paste are sent to the page (the focused element or the body), so they are read there.
  const clip = useRef<(e: ClipboardEvent, kind: 'copy' | 'cut' | 'paste') => void>(() => {})
  clip.current = (e, kind) => {
    if (!whole.current || document.activeElement !== host.current) return
    if (locked && kind !== 'copy') return
    e.preventDefault()
    if (kind === 'paste') {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (text === '') return
      return replaceWhole(text)
    }
    e.clipboardData?.setData('text/plain', plainText())
    if (kind === 'cut') replaceWhole('')
  }
  /** Keys while the whole note is selected: typing, Delete and Enter replace it; other keys end the selection. */
  const wholeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const k = e.key
    const mod = e.ctrlKey || e.metaKey
    if (k === 'Shift' || k === 'Control' || k === 'Alt' || k === 'Meta') return
    if (mod && ['c', 'v', 'x'].includes(k.toLowerCase())) return
    if (mod && k.toLowerCase() === 'a') return e.preventDefault()
    if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault()
      return replaceWhole('')
    }
    if (k === 'Enter' && !mod && !e.altKey) {
      e.preventDefault()
      return replaceWhole('\n')
    }
    if (k.length === 1 && !mod && !e.altKey) {
      e.preventDefault()
      return replaceWhole(k)
    }
    whole.current = false
    placeCaret(host.current!, ['ArrowRight', 'ArrowDown', 'End', 'PageDown'].includes(k))
  }

  // Ctrl+Alt+Enter is caught before the editor sees it, so it does not also split the line. In a text run
  // it starts a block at the caret's line; in a block's column it makes three equal columns. Ctrl+A selects
  // the editor's text first and the whole note on a second press (or in an empty column).
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (locked) {
      if (whole.current && e.target === host.current) {
        const mod = e.ctrlKey || e.metaKey
        if (mod && e.key.toLowerCase() === 'c') return
        if (e.key === 'Delete' || e.key === 'Backspace' || (e.key.length === 1 && !mod && !e.altKey)) e.preventDefault()
        else whole.current = false
      }
      return
    }
    // The whole note is only selected while the area itself has the focus; any other focus ends it.
    if (whole.current && e.target === host.current) return wholeKey(e)
    unwhole()
    if (blocks && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
      const ed = (e.target as Element).closest('.note-editor')
      if (ed && (ed.textContent === '' || covers(ed))) {
        // The editor's own select-all would move the selection back into it, so this press stops here.
        e.preventDefault()
        e.stopPropagation()
        selectWhole()
      }
      return
    }
    if (!(e.ctrlKey && e.altKey && e.key === 'Enter')) return
    const { minPct } = live()
    const where = caretAt()
    if (!where || minPct > 50) return
    e.preventDefault()
    if (where.col === undefined) {
      const row = rowOfLine(latest.current, where.view, where.line)
      const next = startBlock(latest.current, row, NEW_ROWS, 50)
      if (next !== latest.current) {
        focusRow.current = row
        edit(next)
      }
    } else {
      const next = thirds(latest.current, where.view, minPct)
      if (next !== latest.current) edit(next)
    }
  }
  /** Where the caret is: a line of a text run (its item and line), or a column of a block. */
  const caretAt = () => {
    const node = window.getSelection()?.anchorNode
    const el = node instanceof Element ? node : node?.parentElement
    const block = el?.closest<HTMLElement>('.note-block')
    const col = el?.closest('.note-col')
    if (block?.dataset.view && col?.parentElement) {
      const cols = Array.from(col.parentElement.children)
      return { view: Number(block.dataset.view), col: cols.indexOf(col), line: 0 }
    }
    const run = el?.closest<HTMLElement>('.note-run')
    const para = el?.closest('.ProseMirror > *')
    if (!run?.dataset.view || !para?.parentElement) return null
    return { view: Number(run.dataset.view), col: undefined, line: Array.from(para.parentElement.children).indexOf(para) }
  }

  return (
    <div
      className={`note-area${blocks ? ' dotgrid has-blocks' : ''}`}
      ref={host}
      tabIndex={-1}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={() => {
        gesture.current = null
        dotPress.current = false
        menuOff.current = false
        setShown(null)
      }}
      onKeyDownCapture={keys}
      onContextMenu={menu}
      onBlur={(e) => {
        if (!host.current!.contains(e.relatedTarget as Node | null)) unwhole()
      }}
    >
      {items.map((it, i) => {
        if (it.kind === 'text')
          return (
            <div className="note-run" data-view={i} key={`t${i}`}>
              {/* The editor takes its classes when it starts, so it is started again when the grid moves onto the area. */}
              <Note key={blocks ? 'grid-on-area' : 'grid-on-editor'} value={it.value} onChange={(v) => edit(setText(latest.current, i, v))} ariaLabel={ariaLabel} className={blocks ? runClass : className} />
            </div>
          )
        const b = it.block
        const at = shown?.kind === 'divider' && shown.block === i ? b.at.map((x, j) => (j === shown.j ? shown.x : x)) : b.at
        const rows = shown?.kind === 'length' && shown.block === i ? shown.rows : heightOf(b)
        const bounds = [0, ...at, 100]
        const floor = Math.max(1, ...b.cols.map((c) => c.length))
        return (
          <div className="note-block" data-view={i} key={`b${i}`} style={{ minHeight: rows * ROW }}>
            <div className="note-cols">
              {b.cols.map((c, j) => (
                <div className="note-col" key={j} style={{ flex: `0 0 ${bounds[j + 1] - bounds[j]}%` }}>
                  <Note
                    value={c.join('\n')}
                    onChange={(v) => edit(setColumn(latest.current, i, j, v))}
                    ariaLabel={`${ariaLabel}, column ${j + 1} of ${b.cols.length}`}
                    className={runClass}
                  />
                </div>
              ))}
            </div>
            {at.map((x, j) => (
              <button
                key={`line${j}`}
                type="button"
                className="note-line"
                disabled={locked}
                style={{ left: `${x}%` }}
                aria-label={`Column divider ${j + 1} of ${at.length}, ${x}% across`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.stopPropagation()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  gesture.current = { kind: 'divider', block: i, j, x0: b.at[j], startX: e.clientX, live: b.at[j] }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault()
                    const step = e.shiftKey ? 5 : 1
                    edit(moveDivider(latest.current, i, j, b.at[j] + (e.key === 'ArrowLeft' ? -step : step), live().minPct))
                  } else if (e.key === 'Delete' || e.key === 'Backspace') {
                    e.preventDefault()
                    focusRow.current = it.top
                    edit(removeDivider(latest.current, i, j))
                  }
                }}
              >
                <span className="note-line-ink" aria-hidden="true" />
              </button>
            ))}
            {at.map((x, j) => (
              <button
                key={`drop${j}`}
                type="button"
                className="note-drop"
                disabled={locked}
                style={{ left: `${x}%` }}
                title="Remove this divider"
                aria-label={`Remove divider ${j + 1} of ${at.length}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  unwhole()
                  focusRow.current = it.top
                  edit(removeDivider(latest.current, i, j))
                }}
              >
                <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                  <path d="M2.6 2.9C4.1 4.3 5.9 6.2 9.5 9.3" />
                  <path d="M9.6 2.7C8.1 4.2 6.2 6.1 2.4 9.6" />
                </svg>
              </button>
            ))}
            {at.map((x, j) => (
              <button
                key={`end${j}`}
                type="button"
                className={`note-end${shown?.kind === 'length' && shown.block === i ? ' is-live' : ''}`}
                disabled={locked}
                style={{ left: `${x}%` }}
                aria-label={`Line ${j + 1} length, ${rows} rows`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.stopPropagation()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  gesture.current = { kind: 'length', block: i, rows0: rows, startY: e.clientY, live: rows }
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                  e.preventDefault()
                  const step = e.shiftKey ? 5 : 1
                  edit(setRows(latest.current, i, Math.max(floor, rows + (e.key === 'ArrowUp' ? -step : step))))
                }}
              />
            ))}
          </div>
        )
      })}
      {shown && (shown.kind === 'draw' || shown.kind === 'add') && (
        <div className="note-rule is-draft" style={{ left: INSET + (shown.x / 100) * width, top: shown.top, height: shown.height }} />
      )}
    </div>
  )
}
