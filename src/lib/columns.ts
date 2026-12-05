// Column blocks stored as plain lines inside the note's text. A block starts at a row, spans some rows,
// and has one or two dividers at free positions (whole percents of the width). Its lines are:
//
//   ||| block rows=4 at=40,70      start: rows = its height in rows at least; at = divider positions
//   first column's lines
//   |||                            a divider between columns
//   second column's lines
//   |||                            (one more divider per extra line)
//   third column's lines
//   ||| end                        the end of the block
//
// Text outside a block is full width. Older versions show the block as plain lines, so nothing is lost
// there. A typed line that would read as block syntax gets a leading backslash: block delimiters inside
// columns, and any header-shaped text line that the reader would otherwise take for the header of a
// block written below it. A marker line that no block completes stays byte-for-byte unchanged.
// Nothing in a block is ever dropped: removing a divider joins the two columns' text in order.
// Shared by the browser and the server: no DOM or Node imports.

import { RULE } from './format.ts'

export interface Block {
  /** The block's height in rows, at least; its columns can make it taller. */
  rows: number
  /** Divider positions, in percent of the width, ascending: one or two. */
  at: number[]
  /** Each column's lines (at least one line each). */
  cols: string[][]
}

type Part = string | Block
export type Item =
  | { kind: 'text'; value: string; top: number; height: number }
  | { kind: 'block'; block: Block; top: number; height: number }

const HEAD = /^\|\|\| block rows=([1-9]\d{0,2}) at=(\d{1,2}(?:,\d{1,2})?)$/
const SEP = '|||'
const END = '||| end'
const isText = (p: Part): p is string => typeof p === 'string'
const lines = (c: string[]) => (c.length ? c : [''])
/** Column delimiters that would split or end their containing block get a leading backslash. */
const stored = (value: string) => value.split('\n').map((l) => (l === SEP || l === END ? `\\${l}` : l))
/** A text line the reader would take for a block's header gets a leading backslash. */
const escapeHeader = (line: string) => (HEAD.test(line) ? `\\${line}` : line)
/** A header's escape comes off where no block below the line needs one. */
const unescapeHeader = (line: string) => (line[0] === '\\' && HEAD.test(line.slice(1)) ? line.slice(1) : line)

/**
 * The lines with each header that would start a block escaped, until none is left. Escaping one header
 * can free the lines under it for another, so this repeats instead of skipping past a whole block.
 */
function escapedText(src: string[]): string[] {
  const out = [...src]
  for (;;) {
    const at = out.findIndex((_, k) => readBlock(out, k) !== null)
    if (at < 0) return out
    out[at] = escapeHeader(out[at])
  }
}

function storedText(value: string): string[] {
  return escapedText(value.split('\n'))
}

/** Text that replaces a whole note, as stored: lines that would read as a section line or a block get a backslash. */
export const asStored = (value: string) => {
  const src = escapedText(value.replace(/\r\n?/g, '\n').split('\n'))
  return src.map((l) => (RULE.test(l) ? `\\${l}` : l)).join('\n')
}

/** The note's parts: lines of text and blocks. A block always has a line of text before, after and between. */
function parts(text: string): Part[] {
  const src = text.split('\n')
  const out: Part[] = []
  for (let k = 0; k < src.length; k++) {
    const found = readBlock(src, k)
    if (found) {
      out.push(found.block)
      k = found.end
    } else out.push(src[k])
  }
  return gaps(out)
}

function readBlock(src: string[], from: number): { block: Block; end: number } | null {
  const head = HEAD.exec(src[from])
  if (!head) return null
  const at = head[2].split(',').map(Number)
  if (at.some((x, j) => x < 1 || x > 99 || (j > 0 && x <= at[j - 1]))) return null
  const cols: string[][] = [[]]
  for (let k = from + 1; k < src.length; k++) {
    if (src[k] === END) {
      if (cols.length !== at.length + 1) return null
      return { block: { rows: Number(head[1]), at, cols: cols.map(lines) }, end: k }
    }
    if (src[k] === SEP) cols.push([])
    else cols[cols.length - 1].push(src[k])
  }
  return null
}

/** A text line between any two blocks, and at both ends, so every block can be written around. */
function gaps(ps: Part[]): Part[] {
  const out: Part[] = []
  for (const p of ps) {
    if (!isText(p) && (out.length === 0 || !isText(out[out.length - 1]))) out.push('')
    out.push(p)
  }
  if (out.length === 0 || !isText(out[out.length - 1])) out.push('')
  return out
}

function pack(ps: Part[]): string {
  const out: string[] = []
  const text: number[] = []
  for (const p of gaps(ps)) {
    if (isText(p)) {
      text.push(out.length)
      out.push(unescapeHeader(p))
      continue
    }
    out.push(`||| block rows=${p.rows} at=${p.at.join(',')}`)
    p.cols.forEach((c, j) => {
      if (j > 0) out.push(SEP)
      out.push(...lines(c))
    })
    out.push(END)
  }
  // The reader starts a block at any header-shaped line. A text line that would now start one is not a
  // block the user asked for: it keeps a backslash, so the block written under it stays its own.
  for (;;) {
    const i = text.find((k) => readBlock(out, k) !== null)
    if (i === undefined) break
    out[i] = escapeHeader(out[i])
  }
  return out.join('\n')
}

/** The height of a block in rows: its rows, or its tallest column if that is more. */
export const heightOf = (b: Block) => Math.max(b.rows, ...b.cols.map((c) => c.length))

/** The note as items from top to bottom, each with its top row and height in rows. */
export function view(text: string): Item[] {
  const out: Item[] = []
  let top = 0
  for (const s of spans(parts(text))) {
    if (s.block) {
      const height = heightOf(s.block)
      out.push({ kind: 'block', block: s.block, top, height })
      top += height
    } else {
      const value = s.lines.join('\n')
      out.push({ kind: 'text', value, top, height: s.lines.length })
      top += s.lines.length
    }
  }
  return out
}

/** Consecutive text lines as one span, and each block as a span of its own. */
function spans(ps: Part[]): { lines: string[]; block?: Block; from: number; to: number }[] {
  const out: { lines: string[]; block?: Block; from: number; to: number }[] = []
  ps.forEach((p, k) => {
    if (isText(p)) {
      const last = out[out.length - 1]
      if (last && !last.block && last.to === k) {
        last.lines.push(p)
        last.to = k + 1
      } else out.push({ lines: [p], from: k, to: k + 1 })
    } else out.push({ lines: [], block: p, from: k, to: k + 1 })
  })
  return out
}

/** Edits one item of the note: `i` is its index in view(text). Returns the note unchanged if there is no such item. */
function edit(text: string, i: number, f: (ps: Part[], s: ReturnType<typeof spans>[number]) => void): string {
  const ps = parts(text)
  const s = spans(ps)[i]
  if (!s) return text
  f(ps, s)
  return pack(ps)
}

/** Text item `i` set to `value`; its lines may grow or shrink, and the items after it move with them. */
export function setText(text: string, i: number, value: string): string {
  return edit(text, i, (ps, s) => {
    if (!s.block) ps.splice(s.from, s.to - s.from, ...storedText(value))
  })
}

/** Column `j` of block `i` set to `value`. */
export function setColumn(text: string, i: number, j: number, value: string): string {
  return edit(text, i, (_, s) => {
    if (s.block && s.block.cols[j]) s.block.cols[j] = stored(value)
  })
}

/** Block `i` at `rows` rows: never fewer than its columns' lines, so no written line is hidden. */
export function setRows(text: string, i: number, rows: number): string {
  return edit(text, i, (_, s) => {
    if (s.block) s.block.rows = Math.min(999, Math.max(1, Math.round(rows), ...s.block.cols.map((c) => c.length)))
  })
}

/**
 * Divider `j` of block `i` moved to `x`, kept at least `min` percent from the edges and from the next
 * divider, so no column is too narrow to show text.
 */
export function moveDivider(text: string, i: number, j: number, x: number, min: number): string {
  return edit(text, i, (_, s) => {
    const b = s.block
    if (!b || j >= b.at.length) return
    const lo = (j > 0 ? b.at[j - 1] : 0) + min
    const hi = (j + 1 < b.at.length ? b.at[j + 1] : 100) - min
    if (lo > hi) return
    b.at[j] = Math.min(hi, Math.max(lo, Math.round(x)))
  })
}

/**
 * A divider at `x` in block `i`, if there is room for it: the column it falls in keeps its text on the left
 * and the new column on the right is empty.
 */
export function addDivider(text: string, i: number, x: number, min: number): string {
  return edit(text, i, (_, s) => {
    const b = s.block
    if (!b || b.at.length >= 2) return
    const at = Math.round(x)
    const col = b.at.findIndex((a) => at < a)
    const k = col < 0 ? b.at.length : col
    const lo = k > 0 ? b.at[k - 1] : 0
    const hi = k < b.at.length ? b.at[k] : 100
    if (at < lo + min || at > hi - min) return
    b.at.splice(k, 0, at)
    b.cols.splice(k + 1, 0, [''])
  })
}

/**
 * A block with one divider becomes three columns of equal width, dividers at a third and two thirds, for the
 * keyboard. The left column keeps its text, the right one keeps its text at the right; the middle is empty.
 * Refused when a third of the width is too narrow to show text.
 */
export function thirds(text: string, i: number, min: number): string {
  return edit(text, i, (_, s) => {
    const b = s.block
    if (!b || b.at.length !== 1 || min > 33) return
    b.at = [33, 67]
    b.cols.splice(1, 0, [''])
  })
}

/**
 * Divider `j` of block `i` removed: columns `j` and `j + 1` join, their text in order. A column that is
 * one blank line adds nothing. With no divider left, the block becomes plain lines, padded to its rows.
 */
export function removeDivider(text: string, i: number, j: number): string {
  return edit(text, i, (ps, s) => {
    const b = s.block
    if (!b || j >= b.at.length) return
    const [a, c] = [b.cols[j], b.cols[j + 1]]
    const merged = isBlank(a) ? c : isBlank(c) ? a : [...a, ...c]
    b.cols.splice(j, 2, merged)
    b.at.splice(j, 1)
    if (b.at.length === 0) {
      const plain = [...b.cols[0]]
      while (plain.length < heightOf(b)) plain.push('')
      // The blank lines a block was given to write around (see gaps) go with it, when it is the only thing there.
      const topGap = s.from === 1 && ps[0] === ''
      const endGap = s.from === ps.length - 2 && ps[ps.length - 1] === ''
      ps.splice(s.from, 1, ...plain)
      if (endGap) ps.pop()
      if (topGap) ps.shift()
    }
  })
}

const isBlank = (c: string[]) => c.length === 1 && c[0] === ''

/**
 * A block starting at `row` (rows count from the top of the note, 24px each), `rows` tall, with a divider at
 * `x`. The text lines in its rows become its first column, and the text below its rows stays full width.
 * Returns the note unchanged when `row` is inside a block.
 */
export function startBlock(text: string, row: number, rows: number, x: number): string {
  const ps = parts(text)
  // Pad with blank lines so the row exists, and a text line starts it.
  while (ps.reduce((n, p) => n + (isText(p) ? 1 : heightOf(p)), 0) <= row) ps.push('')
  let top = 0
  let k = 0
  while (top < row) {
    top += isText(ps[k]) ? 1 : heightOf(ps[k] as Block)
    k++
  }
  if (top !== row || !isText(ps[k])) return text
  let end = k
  while (end < ps.length && isText(ps[end]) && end - k < rows) end++
  // Stopped by the next block: the block stops with its lines.
  const stopped = end < ps.length && !isText(ps[end])
  const block: Block = {
    rows: Math.min(999, Math.max(1, stopped ? end - k : rows)),
    at: [Math.min(99, Math.max(1, Math.round(x)))],
    cols: [stored(ps.slice(k, end).join('\n')), ['']],
  }
  ps.splice(k, end - k, block)
  return pack(ps)
}

/** How many rows below `row` a block can take before the next block starts. */
export function roomBelow(text: string, row: number): number {
  const next = view(text).find((it) => it.kind === 'block' && it.top > row)
  return next ? next.top - row : Infinity
}

/** The index in view(text) of the block that covers `row`, or -1. */
export function blockAt(text: string, row: number): number {
  return view(text).findIndex((it) => it.kind === 'block' && row >= it.top && row < it.top + it.height)
}

/** The row of line `line` of text item `i`. */
export function rowOfLine(text: string, i: number, line: number): number {
  return (view(text)[i]?.top ?? 0) + line
}
