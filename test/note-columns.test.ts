// Column blocks in Day notes: the stored text holds each block as plain lines (see src/lib/columns.ts).
// Text outside a block is unchanged, a block's dividers move and go without losing a word, and the
// stored lines stay readable and mergeable. Synthetic text only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { addDivider, asStored, blockAt, moveDivider, removeDivider, roomBelow, rowOfLine, setColumn, setRows, setText, startBlock, thirds, view, type Block } from '../src/lib/columns.ts'
import { noteText, parseNote } from '../src/lib/format.ts'
import { toDoc, toText } from '../src/lib/noteDoc.ts'
import { merge3 } from '../src/lib/tree.ts'

const FORMATTED = 'Sáng nay **trời đẹp**, //viết// __nhật ký__.\n---\nhttp://a.com/x//y và C:\\Users\\me\\__tmp\\x nhé'
const MIN = 10

/** The index in view(s) of the first block. */
const B = (s: string) => view(s).findIndex((it) => it.kind === 'block')
const blockOf = (s: string, i = B(s)) => (view(s)[i] as { block: Block }).block
/** The text of item i, or of all the text items joined by a line when no item is given. */
const textOf = (s: string, i?: number) =>
  view(s)
    .flatMap((it, k) => (it.kind === 'text' && (i === undefined || k === i) ? [it.value] : []))
    .join('\n')
/** A stored value as the reader sees it: the backslash of an escaped marker line is hidden. */
const shown = (value: string) =>
  parseNote(value)
    .map((l) => (l.rule ? l.text : l.pieces.filter((p) => !p.mark).map((p) => p.text).join('')))
    .join('\n')

test('a note without a block is one full-width item, exactly as stored', () => {
  for (const s of ['', 'a', 'a\n', '\n\n', FORMATTED, '|||  \n| ||\n||||', 'trước\n\\|||\nsau']) {
    const items = view(s)
    assert.equal(items.length, 1, JSON.stringify(s))
    assert.equal(items[0].kind === 'text' && items[0].value, s, 'the text reads back as stored')
    assert.equal(setText(s, 0, items[0].kind === 'text' ? items[0].value : ''), s, 'and is written back as stored')
    assert.equal(toText(toDoc(s)), s, 'the editor writes it back exactly')
  }
})

test('plain or already escaped block-marker lines outside a valid block round-trip byte-for-byte', () => {
  for (const s of ['before\n|||\nafter', 'before\n\\|||\nafter', 'before\n||| block rows=2 at=50\nafter']) {
    assert.equal(view(s).length, 1, 'an incomplete block marker stays ordinary note text')
    assert.equal(noteText(parseNote(s)), s, 'the stored bytes are kept, backslash included')
    assert.equal(parseNote(s).map((l) => l.rule ? l.text : l.pieces.filter((p) => !p.mark).map((p) => p.text).join('')).join('\n'), s.replace(/\\(?=\|\|\|)/, ''), 'and an escape backslash is not shown')
    assert.equal(asStored(s), s, 'no unnecessary escape is added')
    assert.equal(setText(s, 0, textOf(s, 0)), s, 'editing another line does not rewrite the markers')
    assert.equal(toText(toDoc(s)), s, 'the note editor preserves the stored bytes')
  }
})

test('an old note matching the complete block grammar is treated as a column block and stays stored as written', () => {
  const s = '||| block rows=2 at=50\nleft\n|||\nright\n||| end'
  assert.equal(view(s).some((item) => item.kind === 'block'), true)
  assert.equal(toText(toDoc(s)), s)
})

test('whole-note text escapes only the header of a complete block-shaped sequence', () => {
  const source = 'before\n||| block rows=2 at=50\nleft\n|||\nright\n||| end\nafter'
  const stored = asStored(source)
  assert.equal(stored, 'before\n\\||| block rows=2 at=50\nleft\n|||\nright\n||| end\nafter')
  assert.equal(view(stored).some((item) => item.kind === 'block'), false)
})

test('whole-note text escapes every header a block-shaped sequence hides, not only the first', () => {
  const source = '||| block rows=2 at=50\n||| block rows=1 at=50\nx\n|||\ny\n||| end'
  const stored = asStored(source)
  assert.equal(stored, '\\||| block rows=2 at=50\n\\||| block rows=1 at=50\nx\n|||\ny\n||| end')
  assert.equal(view(stored).some((it) => it.kind === 'block'), false, 'the whole sequence stays text')
})

test('a block is written as plain lines that an older version shows as they are', () => {
  const s = startBlock('Một\nhai\nba', 1, 2, 50)
  assert.equal(s, 'Một\n||| block rows=2 at=50\nhai\nba\n|||\n\n||| end\n')
  assert.equal(noteText(parseNote(s)), s, 'as plain text every line is kept')
})

test('a block starts at its row, takes the lines in its rows, and leaves the text below full width', () => {
  const s = startBlock('một\nhai\nba\nbốn\nnăm', 1, 2, 40)
  const items = view(s)
  assert.deepEqual(
    items.map((i) => [i.kind, i.top, i.height]),
    [
      ['text', 0, 1],
      ['block', 1, 2],
      ['text', 3, 2],
    ],
  )
  assert.equal(items[2].kind === 'text' && items[2].value, 'bốn\nnăm')
  const b = blockOf(s)
  assert.equal(b.at.join(), '40')
  assert.deepEqual(b.cols, [['hai', 'ba'], ['']])
})

test('a row inside a block is not a start, and a block at the top keeps a blank line above it', () => {
  const s = startBlock('một\nhai\nba', 1, 2, 50)
  assert.equal(startBlock(s, 2, 1, 50), s, 'row 2 is inside the block')
  assert.equal(blockAt(s, 2), 1)
  assert.equal(blockAt(s, 0), -1)
  assert.equal(startBlock('', 0, 2, 40), '\n||| block rows=2 at=40\n\n|||\n\n||| end\n')
})

test('a bare ||| in the text that starts a block is stored escaped and stays in the column', () => {
  const body = 'a\n|||\nb'
  const s = startBlock(body, 0, 3, 50)
  assert.equal(view(s).filter((it) => it.kind === 'block').length, 1, 'the block is still one valid block')
  assert.deepEqual(blockOf(s).cols, [['a', '\\|||', 'b'], ['']])
  assert.deepEqual(blockOf(s).at, [50], 'the divider written by startBlock is the block\'s own')
  const shown = parseNote(s).map((l) => l.rule ? l.text : l.pieces.filter((p) => !p.mark).map((p) => p.text).join(''))
  assert.deepEqual(shown.slice(2, 5), ['a', '|||', 'b'], 'the text is shown as written, without the escape backslash')
})

test('a bare ||| end in the text that starts a block is stored escaped and stays in the column', () => {
  const body = 'a\n||| end\nb'
  const s = startBlock(body, 0, 3, 50)
  assert.equal(view(s).filter((it) => it.kind === 'block').length, 1, 'the block is still one valid block')
  assert.deepEqual(blockOf(s).cols, [['a', '\\||| end', 'b'], ['']])
  const shown = parseNote(s).map((l) => l.rule ? l.text : l.pieces.filter((p) => !p.mark).map((p) => p.text).join(''))
  assert.deepEqual(shown.slice(2, 5), ['a', '||| end', 'b'], 'the text is shown as written')
})

test('both marker kinds in the starting text stay in the first column as escaped text', () => {
  const body = 'a\n|||\nb\n||| end\nc'
  const s = startBlock(body, 0, 5, 50)
  assert.equal(view(s).filter((it) => it.kind === 'block').length, 1)
  assert.deepEqual(blockOf(s).cols, [['a', '\\|||', 'b', '\\||| end', 'c'], ['']])
  assert.equal(view(s)[B(s)].height, 5, 'all five lines stay in the block')
})

test('an already escaped marker in the starting text is not escaped twice', () => {
  const s = startBlock('a\n\\|||\n\\||| end\nb', 0, 4, 50)
  assert.deepEqual(blockOf(s).cols, [['a', '\\|||', '\\||| end', 'b'], ['']])
  assert.equal(view(s).filter((it) => it.kind === 'block').length, 1)
})

test('text typed above a block moves the block down with it', () => {
  const s = startBlock('một\nhai', 1, 1, 50)
  assert.equal(view(setText(s, 0, 'một\nthêm\n'))[1].top, 3, 'two new lines above it: it moves down two rows')
  assert.equal(view(setText(s, 0, 'một\n'))[1].top, 2, 'a new line moves it down one row')
})

test('a column value cannot make a block of its own', () => {
  const s = startBlock('một\nhai', 0, 2, 50)
  const i = B(s)
  const col = setColumn(s, i, 1, '|||\n||| end\n||| block rows=2 at=20')
  assert.deepEqual(blockOf(col, B(col)).cols[1], ['\\|||', '\\||| end', '||| block rows=2 at=20'])
  assert.deepEqual(blockOf(col, B(col)).at, [50], 'the block still has its one divider')
  assert.equal(view(col).length, 3, 'and is the only block: the text around it is kept')
})

test('setRows keeps the block at least as tall as its tallest column', () => {
  let s = startBlock('một\nhai\nba\nbốn', 1, 2, 50)
  s = setColumn(s, B(s), 1, 'x\ny\nz')
  s = setRows(s, B(s), 1)
  assert.equal(view(s)[B(s)].height, 3, 'it cannot shrink into the lines written in its columns')
  s = setRows(s, B(s), 6)
  assert.equal(view(s)[B(s)].height, 6, 'it grows with blank rows')
})

test('setRows caps the stored header at the parser limit', () => {
  const s = setRows(startBlock('one\ntwo', 0, 2, 50), 1, 1000)
  assert.match(s, /\|\|\| block rows=999 at=50/)
  assert.equal(view(s).some((item) => item.kind === 'block'), true)
  assert.equal((view(s).find((item) => item.kind === 'block') as { block: Block }).block.rows, 999)
})

test('startBlock keeps rows and at inside the parser limits', () => {
  for (const [rows, x, wantRows, wantAt] of [[1000, 100, 999, 99], [1000, 0, 999, 1], [1, -20, 1, 1]]) {
    const s = startBlock('a\nb\nc', 0, rows, x)
    const b = blockOf(s)
    assert.equal(b.rows, wantRows)
    assert.deepEqual(b.at, [wantAt])
    assert.match(s, new RegExp(`^\\n\\|\\|\\| block rows=${wantRows} at=${wantAt}\\n`))
    assert.equal(view(s).filter((it) => it.kind === 'block').length, 1)
  }
})

test('a divider moves within its zone so no column is too narrow, and dividers never cross', () => {
  let s = startBlock('một\nhai', 1, 2, 50)
  s = addDivider(s, B(s), 80, MIN)
  assert.deepEqual(blockOf(s).at, [50, 80])
  s = moveDivider(s, B(s), 0, 95, MIN)
  assert.deepEqual(blockOf(s).at, [70, 80], 'the first divider stops short of the second')
  s = moveDivider(s, B(s), 1, 0, MIN)
  assert.deepEqual(blockOf(s).at, [70, 80], 'the second stops after the first')
  s = moveDivider(s, B(s), 0, -20, MIN)
  assert.deepEqual(blockOf(s).at, [MIN, 80], 'and at the edge, a minimum width from it')
})

test('a divider that would leave a column too narrow is not added, and there are at most two', () => {
  const s = startBlock('một\nhai', 1, 2, 50)
  const i = B(s)
  assert.equal(addDivider(s, i, 95, MIN), s, 'the right column would be too narrow')
  assert.equal(addDivider(s, i, 52, MIN), s, 'or the left one')
  const two = addDivider(s, i, 80, MIN)
  assert.deepEqual(blockOf(two, i).at, [50, 80], 'a second divider in the free column')
  assert.equal(addDivider(two, i, 20, MIN), two, 'a third is refused')
})

test('the keyboard makes three equal columns from one divider, each side keeping its text', () => {
  let s = startBlock('một\nhai\nba', 1, 2, 50)
  s = setColumn(s, B(s), 0, 'trái')
  s = setColumn(s, B(s), 1, 'phải')
  s = thirds(s, B(s), MIN)
  assert.deepEqual(blockOf(s).at, [33, 67])
  assert.deepEqual(blockOf(s).cols, [['trái'], [''], ['phải']])
  assert.equal(thirds(s, B(s), MIN), s, 'a second pair of dividers is not added')
  assert.equal(thirds(startBlock('một', 1, 2, 50), 1, 40), startBlock('một', 1, 2, 50), 'refused when a third is too narrow')
})

test('removing a divider joins the columns in order, and never loses a line', () => {
  let s = startBlock('một\nhai\nba', 1, 3, 40)
  s = addDivider(s, B(s), 70, MIN)
  let i = B(s)
  s = setColumn(s, i, 0, 'A\nB')
  s = setColumn(s, i, 1, 'C')
  s = setColumn(s, i, 2, 'D\nE')
  s = removeDivider(s, i, 0)
  assert.deepEqual(blockOf(s).cols, [['A', 'B', 'C'], ['D', 'E']])
  assert.deepEqual(blockOf(s).at, [70])
  s = removeDivider(s, B(s), 0)
  assert.equal(B(s), -1, 'with no divider left the block is plain lines')
  assert.equal(textOf(s).includes('A\nB\nC\nD\nE'), true)
})

test('splitting a note and joining it again leaves the note as it was', () => {
  for (const s0 of ['một\nhai', 'một\n\nhai\n', '\n']) {
    const s = startBlock(s0, 0, 2, 50)
    assert.equal(removeDivider(s, B(s), 0), s0)
  }
})

test('removing the divider after escaping marker lines returns them as text, and setText keeps them', () => {
  const raw = 'a\n|||\nb\n||| end\nc'
  const s = startBlock(raw, 0, 5, 50)
  const plain = removeDivider(s, B(s), 0)
  assert.equal(plain, 'a\n\\|||\nb\n\\||| end\nc', 'the escaped lines stay text when the block goes')
  assert.equal(view(plain).length, 1)
  assert.equal(setText(plain, 0, textOf(plain, 0)), plain, 'editing the joined text keeps it byte-for-byte')
  assert.deepEqual(blockOf(startBlock(plain, 0, 5, 50)).cols, [['a', '\\|||', 'b', '\\||| end', 'c'], ['']], 'and it can be a block again')
})

test('a typed header line above a new block is not taken for that block\'s header', () => {
  const original = '||| block rows=1 at=42\nordinary text'
  const s = startBlock(original, 1, 1, 50)
  assert.equal(s, '\\||| block rows=1 at=42\n||| block rows=1 at=50\nordinary text\n|||\n\n||| end\n', 'the typed line is kept as text')
  assert.equal(view(s).filter((it) => it.kind === 'block').length, 1, 'and is not a second block')
  assert.deepEqual(blockOf(s).cols, [['ordinary text'], ['']], 'the new block holds only the line it started on')
  assert.equal(shown(textOf(s).split('\n')[0]), original.split('\n')[0], 'the typed line reads exactly as typed')
  assert.equal(removeDivider(s, B(s), 0), original, 'joining gives the note back byte-for-byte')
})

test('a header-like line joined out of a column cannot take over the block below it', () => {
  let s = startBlock('a\nb\nc\nd', 1, 1, 50)
  s = startBlock(s, 3, 1, 50)
  s = setColumn(s, 1, 1, '||| block rows=1 at=42')
  const joined = removeDivider(s, 1, 0)
  const items = view(joined)
  assert.equal(items.filter((it) => it.kind === 'block').length, 1, 'the block below is still a block')
  assert.equal(shown(items[0].kind === 'text' ? items[0].value : ''), 'a\nb\n||| block rows=1 at=42\nc', 'the joined lines stay text above it')
  assert.equal(shown(removeDivider(joined, B(joined), 0)), 'a\nb\n||| block rows=1 at=42\nc\nd', 'and stay text when the last divider goes')
})

test('a block stops at the next block, and roomBelow says how far one can go', () => {
  const s = startBlock('a\nb\nc\nd\ne', 3, 1, 50)
  assert.equal(roomBelow(s, 1), 2, 'two rows of text before the block at row 3')
  const t = startBlock(s, 1, 5, 50)
  assert.equal(view(t)[1].height, 2, 'the block from row 1 stops at the block below')
  assert.equal(roomBelow(t, 0), 1)
})

test('rows map to items and lines', () => {
  const s = startBlock('một\nhai\nba', 1, 2, 50)
  assert.equal(rowOfLine(s, 2, 0), 3)
  assert.equal(rowOfLine(s, 0, 0), 0)
  assert.equal(blockAt(s, 1), 1)
})

test('the note stays valid through a random run of edits, and no word is lost', () => {
  let seed = 7
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  // The words written in the text and the columns, not the block headers around them. An escaped
  // delimiter reads as the text it shows, without its backslash.
  const words = (s: string) =>
    view(s)
      .flatMap((it) => (it.kind === 'text' ? [it.value] : it.block.cols.map((c) => c.join('\n'))))
      .join(' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => (w.startsWith('\\|||') ? w.slice(1) : w))
  let s = 'một\nhai\n|||\nba\n||| end\nbốn\nnăm\nsáu\nbảy'
  for (let step = 0; step < 400; step++) {
    const before = words(s)
    const items = view(s)
    const k = rnd(10)
    const i = rnd(items.length)
    const it = items[i]
    if (k < 2) {
      const row = rnd(16)
      const was = blockAt(s, row)
      const count = view(s).filter((x) => x.kind === 'block').length
      s = startBlock(s, row, [1, 2, 3, 4, 999, 1000][rnd(6)], [0, 1, 5, 50, 99, 100][rnd(6)])
      if (was === -1) assert.equal(view(s).filter((x) => x.kind === 'block').length, count + 1, `a block starts on row ${row} at step ${step}`)
    }
    else if (it.kind === 'block' && k < 4) s = addDivider(s, i, 5 + rnd(90), MIN)
    else if (it.kind === 'block' && k < 6) s = moveDivider(s, i, rnd(it.block.at.length), 5 + rnd(90), MIN)
    else if (it.kind === 'block' && k < 7) s = setRows(s, i, 1 + rnd(6))
    else if (it.kind === 'block' && k < 8) s = removeDivider(s, i, 0)
    else if (it.kind === 'text') s = setText(s, i, `${it.value}\n${rnd(3) === 0 ? '|||' : `mới${step}`}`)
    else if (it.kind === 'block') s = setColumn(s, i, rnd(it.block.cols.length), `${it.block.cols[0].join('\n')}\n${rnd(3) === 0 ? '||| end' : `thêm${step}`}`)
    // Nothing that was written is lost.
    const after = words(s)
    for (const w of before) assert.ok(after.includes(w), `"${w}" survived step ${step}`)
    // Every block stays inside the parser's stored limits.
    for (const x of view(s)) {
      if (x.kind !== 'block') continue
      assert.ok(x.block.rows >= 1 && x.block.rows <= 999, `rows ${x.block.rows} at step ${step}`)
      for (const at of x.block.at) assert.ok(at >= 1 && at <= 99, `at ${at} at step ${step}`)
    }
    // Every text item re-reads as it was written.
    for (const [j, x] of view(s).entries()) {
      if (x.kind === 'text') assert.equal(setText(s, j, x.value), s, `text item ${j} reads back at step ${step}`)
    }
  }
})

test('random notes with marker-like lines keep the lines outside the split block, and joining restores the note', () => {
  let seed = 20261205
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  // Header-shaped lines can be kept byte-for-byte; a typed `|||` or `||| end` line inside a column is
  // stored with the backslash that keeps it text, so joining restores what it reads as, not its bytes.
  const HEADERS = [
    'ordinary text',
    'dòng thường',
    '',
    '  khoảng trắng  ',
    '||| block rows=1 at=42',
    '||| block rows=2 at=50',
    '||| block rows=3 at=10,90',
    '||| block rows=2 at=50  ',
    '||| block rows=1 at=42 ',
    '\\|||',
    '\\||| end',
    '---',
    '--- ',
    'text ||| inside',
  ]
  const DELIMITERS = ['|||', '||| ', '||| end', '||| end ']
  const SHAPE = ['||| block rows=1 at=42', 'left', '|||', 'right', '||| end']
  /** The lines a reader sees, with the escape backslash of marker-like lines hidden. */
  const read = (value: string) => shown(value).split('\n')
  for (const [pool, exact] of [[HEADERS, true], [[...HEADERS, ...DELIMITERS], false]] as const) {
    for (let n = 0; n < 40; n++) {
      const lines = Array.from({ length: 1 + rnd(10) }, () => pool[rnd(pool.length)])
      // A block is stored with a blank text line at either end when the note has none there, so the
      // generated notes keep a real line at both ends and every outside line is compared as it is.
      lines[0] = lines[0] === '' ? 'ordinary text' : lines[0]
      lines[lines.length - 1] = lines[lines.length - 1] === '' ? 'ordinary text' : lines[lines.length - 1]
      if (!exact && n % 3 === 0) lines.splice(rnd(lines.length + 1), 0, ...SHAPE)
      let note = asStored(lines.join('\n'))
      assert.equal(view(note).some((it) => it.kind === 'block'), false, `note ${n} starts as plain text`)
      for (let round = 0; round < 3; round++) {
        const source = note.split('\n')
        const want = read(note)
        const row = rnd(source.length)
        const rows = 1 + rnd(source.length - row)
        const split = startBlock(note, row, rows, 1 + rnd(99))
        const items = view(split)
        const b = items.findIndex((it) => it.kind === 'block')
        assert.ok(b >= 0, `note ${n} round ${round}: the split makes a block`)
        const before = items.slice(0, b).flatMap((it) => (it.kind === 'text' ? read(it.value) : []))
        const after = items.slice(b + 1).flatMap((it) => (it.kind === 'text' ? read(it.value) : []))
        // A block at either end of the note gets a blank text line to sit against; there is no text
        // there, so that is the only line allowed outside the block that the note did not have.
        assert.deepEqual(before, row > 0 ? want.slice(0, row) : [''], `note ${n} round ${round}: text above the block`)
        assert.deepEqual(after, row + rows < source.length ? want.slice(row + rows) : [''], `note ${n} round ${round}: text below the block`)
        const block = items[b]
        assert.ok(block.kind === 'block')
        assert.deepEqual(read(block.block.cols[0].join('\n')), want.slice(row, row + rows), `note ${n} round ${round}: the rows the block took`)
        const joined = removeDivider(split, b, 0)
        if (exact) assert.equal(joined, note, `note ${n} round ${round}: joining gives the note back byte-for-byte`)
        else {
          assert.equal(shown(joined), shown(note), `note ${n} round ${round}: joining gives the note's text back`)
          assert.equal(view(joined).some((it) => it.kind === 'block'), false, `note ${n} round ${round}: no block is left`)
        }
        note = joined
      }
    }
  }
})

test('text that replaces a whole note is stored with rule and block lines escaped, and line breaks normalised', () => {
  assert.equal(asStored('một\r\nhai'), 'một\nhai')
  assert.equal(asStored('a\n---\n|||\n||| end\nb'), 'a\n\\---\n|||\n||| end\nb')
  assert.equal(asStored(''), '')
  const s = asStored('x\n---')
  assert.equal(view(s).length, 1, 'and it is a note without a block')
  assert.equal(textOf(s), 'x\n\\---', 'the rule-like line reads back as text')
})

test('two people editing a block and the text above it merge into one note', () => {
  const base = startBlock('Một\nhai\nba', 1, 2, 50)
  const mine = setText(base, 0, 'Một\nthêm')
  const theirs = setColumn(base, B(base), 0, 'HAI\nBA')
  const merged = merge3(base, mine, theirs)
  assert.equal(textOf(merged, 0), 'Một\nthêm')
  assert.deepEqual(blockOf(merged).cols[0], ['HAI', 'BA'], 'both edits kept')
})
