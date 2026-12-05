// Column blocks in Day notes, in a real browser: a pointer pulled down from any dot of the grid draws a
// line that splits the text below it into columns over the rows it covers; text above and below stays
// full width. Typing, Enter above a block, dividers moved and added, the block's length, reload, the
// keyboard, a narrow window, and a typed bar line that stays text. Throwaway server, temp data dir,
// synthetic data only.
// Run: npm run build && node test/note-columns.e2e.ts   (E2E_SHOTS=<folder> saves screenshots)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { start } from '../server/main.ts'
import { API_LEVEL } from '../src/lib/schema.ts'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-note-columns-e2e-'))
const shots = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'duckbook-note-columns-shots')
fs.mkdirSync(shots, { recursive: true })
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// An in-process server on a free port of its own: two runs at once cannot share one notebook.
const srv = await start({ port: 0, dataDir, distDir: 'dist', quiet: true })
const BASE = `http://localhost:${srv.port}`
const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1500, height: 1000 } })

const DAY = '2026-11-18'
const ED = '.day-page .note-run .note-editor'
const HOST = '.day-page .note-area'
const ROW = 24
// Synthetic notes: two lines with marks, then nothing below them.
const FIRST = 'Sáng nay **trời đẹp**.\nGhi chú hai //nghiêng//.'

const fixture = (notes: string) => ({
  version: 1,
  settings: { ink: 'serif', focusMin: 25, breakMin: 5, modules: { focusMap: false, contacts: false, holidays: false, disc: false } },
  days: { [DAY]: { grateful: '', notes, sentence: '', tasks: [] } },
})
const headers = { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }
const call = (page: Page, method: string, url: string, body?: unknown) =>
  page.evaluate(
    async (method, url, body, headers) => {
      const r = await fetch(url, { method, headers, body })
      return { status: r.status, json: await r.json().catch(() => null) }
    },
    method,
    url,
    body === undefined ? undefined : JSON.stringify(body),
    headers,
  )
const dayDoc = async (page: Page) => ((await call(page, 'GET', '/api/data')).json.docs as { key: string; rev: number; value: any }[]).find((d) => d.key === `day:${DAY}`)!
const stored = async (page: Page) => (await dayDoc(page)).value.notes as string
/** Waits until the stored note satisfies `ok`, and returns it. */
const storedWhen = async (page: Page, ok: (s: string) => boolean, what: string) => {
  let got = ''
  for (let t = 0; t < 6000; t += 100) {
    if (ok((got = await stored(page)))) return got
    await sleep(100)
  }
  assert.fail(`${what}: stored note was ${JSON.stringify(got)}`)
}
const step = async (name: string, fn: () => Promise<void>) => {
  await fn()
  console.log(`ok - ${name}`)
}
const shot = async (page: Page, name: string) => {
  await sleep(400)
  const el = await page.$('.day-page')
  await (el ?? page).screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` })
}
const reset = async (page: Page, notes: string) => {
  if (!page.url().startsWith(BASE)) await page.goto(`${BASE}/#/day/${DAY}`)
  const r = await call(page, 'POST', '/api/import', { data: fixture(notes), source: 'file', replace: true })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector(`${ED}.ProseMirror`)
}

const box = async (page: Page, sel: string) => (await (await page.$(sel))!.boundingBox())!
/** A point in the notes area, `dx` px from its left and `dy` px from its top. */
const at = async (page: Page, dx: number, dy: number) => {
  const h = await box(page, HOST)
  return { x: h.x + dx, y: h.y + dy }
}
/** The dot of the grid at row `row` (its top edge) and column `col`, as the grid draws them. */
const dotAt = (page: Page, row: number, col: number) => at(page, ROW * col + 1, ROW * row)

/** Presses `button` at `from`, moves to `to` in steps, and lets go. Lines are drawn with the right button. */
const drag = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }, button: 'left' | 'right' = 'left') => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down({ button })
  for (let k = 1; k <= 8; k++) await page.mouse.move(from.x + ((to.x - from.x) * k) / 8, from.y + ((to.y - from.y) * k) / 8)
  await page.mouse.up({ button })
  await sleep(250)
}
/** Pulls a line down from a dot of the grid, with the right button. */
const pull = (page: Page, from: { x: number; y: number }, to: { x: number; y: number }) => drag(page, from, to, 'right')
/** The dot of the grid in row `row` nearest to `frac` of the way across the block. */
const dotInBlock = async (page: Page, row: number, frac: number) => {
  const b = await box(page, '.day-page .note-block')
  const h = await box(page, HOST)
  return dotAt(page, row, Math.round((b.x - h.x + frac * b.width - 1) / ROW))
}
/** The row the block starts on, plus one: a row inside it. */
const rowInBlock = async (page: Page) => {
  const b = await box(page, '.day-page .note-block')
  const h = await box(page, HOST)
  return Math.round((b.y - h.y) / ROW) + 1
}
const blocks = (page: Page) => page.$$eval('.day-page .note-block', (xs) => xs.length)
const columns = (page: Page) => page.$$eval('.day-page .note-block .note-col', (xs) => xs.map((x) => (x as HTMLElement).getBoundingClientRect().width))
const columnTexts = (page: Page) => page.$$eval('.day-page .note-block .note-col .note-editor', (xs) => xs.map((x) => x.textContent))
const dividers = (page: Page) => page.$$eval('.day-page .note-line', (xs) => xs.map((x) => parseFloat((x as HTMLElement).style.left)))
const blockTop = (page: Page) => page.$eval('.day-page .note-block', (x) => x.getBoundingClientRect().top)
const blockHeight = (page: Page) => page.$eval('.day-page .note-block', (x) => x.getBoundingClientRect().height)
const focusedColumn = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('.day-page .note-block .note-col')].findIndex((c) => c.contains(document.activeElement)))
/** Puts the caret at the end of the last line of the first editor matching `sel`, by a click just past it. */
const endOf = async (page: Page, sel: string) => {
  const p = await page.evaluate((sel) => {
    const ed = document.querySelector(sel)!
    const ps = [...ed.querySelectorAll('.ProseMirror > *')]
    const r = (ps[ps.length - 1] ?? ed).getBoundingClientRect()
    return { x: r.right - 2, y: r.top + r.height / 2 }
  }, sel)
  await page.mouse.click(p.x, p.y)
  await sleep(150)
}
const hoverBlock = async (page: Page) => {
  const b = await box(page, '.day-page .note-block')
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(200)
}

const page = await browser.newPage()
const errors: string[] = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus'])))

await step('a note with no block is one full-width editor, with no handles at rest', async () => {
  await reset(page, FIRST)
  assert.equal(await blocks(page), 0)
  assert.equal(await page.$$eval('.day-page .note-line, .day-page .note-end', (xs) => xs.length), 0, 'no handles without a block')
  await shot(page, '1-single-note')
})

await step('a left drag from a dot selects text and draws nothing', async () => {
  const from = await dotAt(page, 2, 9)
  await drag(page, from, { x: from.x, y: from.y + 3 * ROW + 6 })
  assert.equal(await blocks(page), 0, 'no block from a left drag')
  assert.equal(await stored(page), FIRST, 'nothing stored')
})

await step('pulling down from a blank dot draws a line; its columns cover the rows it spans', async () => {
  const from = await dotAt(page, 2, 9)
  await pull(page, from, { x: from.x, y: from.y + 3 * ROW + 6 })
  assert.equal(await blocks(page), 1, 'one block')
  assert.equal((await columns(page)).length, 2, 'two columns')
  const note = await storedWhen(page, (s) => s.includes('||| block rows='), 'the block is stored')
  assert.ok(note.startsWith(`${FIRST}\n`), 'the text above is unchanged')
  assert.match(note, /\|\|\| block rows=3 at=\d+\n/, 'three rows, one divider')
  const cols = await columns(page)
  assert.ok(cols.every((w) => w >= 159), `every column can show text: ${cols}`)
  // One dot layer: the grid is drawn once, on the notes area, never again on an editor under it.
  const layers = await page.evaluate(() => [...document.querySelectorAll('.day-page .dotgrid')].map((e) => e.className))
  assert.deepEqual(layers, ['note-area dotgrid has-blocks'], 'the grid is drawn once')
  await shot(page, '2-two-columns')
})

await step('text in the columns is typed and keeps its marks', async () => {
  await endOf(page, '.day-page .note-block .note-col:nth-child(1) .note-editor')
  await page.keyboard.type('trái **đậm**')
  await endOf(page, '.day-page .note-block .note-col:nth-child(2) .note-editor')
  await page.keyboard.type('phải')
  await storedWhen(page, (s) => s.includes('trái **đậm**') && s.includes('phải'), 'both columns typed')
  assert.deepEqual(await columnTexts(page), ['trái đậm', 'phải'])
})

await step('Enter in the text above moves the whole line down with it', async () => {
  const before = await blockTop(page)
  await endOf(page, ED)
  await page.keyboard.press('Enter')
  await sleep(250)
  const after = await blockTop(page)
  assert.ok(Math.abs(after - before - ROW) < 2, `the block moved down one row: ${before} → ${after}, stored ${JSON.stringify(await stored(page))}`)
  await storedWhen(page, (s) => s.startsWith(`${FIRST}\n\n||| block`), 'a blank row above the block')
})

await step('a divider is dragged left and right, and never narrower than a column that shows text', async () => {
  const line = await box(page, '.day-page .note-line')
  await drag(page, { x: line.x + line.width / 2, y: line.y + 20 }, { x: line.x + 600, y: line.y + 20 })
  let cols = await columns(page)
  assert.equal(cols.length, 2)
  assert.ok(cols.every((w) => w >= 159), `right side stops at its minimum: ${cols}`)
  const moved = await box(page, '.day-page .note-line')
  await drag(page, { x: moved.x + moved.width / 2, y: moved.y + 20 }, { x: moved.x - 900, y: moved.y + 20 })
  cols = await columns(page)
  assert.ok(cols.every((w) => w >= 159), `left side stops at its minimum: ${cols}`)
  await shot(page, '3-divider-at-edge')
})

await step('a pull down inside a block adds a second divider; the two never cross', async () => {
  // The free zone right of the divider runs from it to the far edge, less a column's width at the edge: aim at its middle.
  const [divider] = await dividers(page)
  const from = await dotInBlock(page, await rowInBlock(page), (divider + 100) / 200)
  await pull(page, from, { x: from.x, y: from.y + ROW * 2 })
  assert.equal((await columns(page)).length, 3, 'three columns')
  const xs = await dividers(page)
  assert.equal(xs.length, 2)
  assert.ok(xs[0] < xs[1], `the dividers keep their order: ${xs}`)
  await storedWhen(page, (s) => /\|\|\| block rows=\d+ at=\d+,\d+/.test(s), 'two dividers stored')
  // The first divider dragged past the second stops short of it.
  const first = await box(page, '.day-page .note-line')
  await drag(page, { x: first.x + first.width / 2, y: first.y + 20 }, { x: first.x + 900, y: first.y + 20 })
  const after = await dividers(page)
  assert.ok(after[0] < after[1], `the first stops before the second: ${after}`)
  assert.ok((await columns(page)).every((w) => w >= 159), 'every column still shows text')
  await shot(page, '4-three-columns')
})

await step('the block is lengthened by its end handle, and never shorter than the writing in it', async () => {
  await hoverBlock(page)
  const h0 = await blockHeight(page)
  const end = await box(page, '.day-page .note-end')
  await drag(page, { x: end.x + end.width / 2, y: end.y + end.height / 2 }, { x: end.x + end.width / 2, y: end.y + end.height / 2 + 2 * ROW })
  const h2 = await blockHeight(page)
  assert.ok(Math.abs(h2 - h0 - 2 * ROW) < 2, `two rows longer: ${h0} → ${h2}, stored ${JSON.stringify(await stored(page))}`)
  const end2 = await box(page, '.day-page .note-end')
  await drag(page, { x: end2.x + end2.width / 2, y: end2.y + end2.height / 2 }, { x: end2.x + end2.width / 2, y: end2.y - 20 * ROW })
  // Every column's writing ends within the block (3px: the editors' 2px top offset from the grid).
  const overhang = await page.evaluate(() => {
    const block = document.querySelector('.day-page .note-block')!.getBoundingClientRect()
    return Math.max(...[...document.querySelectorAll('.day-page .note-block .note-editor')].map((x) => x.getBoundingClientRect().bottom - block.bottom))
  })
  assert.ok(overhang <= 3, `the block is not shorter than the writing in its columns (${overhang}px over)`)
  await shot(page, '5-length')
})

await step('a reload shows the same blocks and text', async () => {
  const before = await columnTexts(page)
  await page.reload()
  await page.waitForSelector(`${ED}.ProseMirror`)
  assert.equal(await blocks(page), 1)
  assert.equal((await columns(page)).length, 3)
  assert.deepEqual(await columnTexts(page), before)
})

await step('the keyboard moves a divider, and Delete on a divider joins its two columns in order', async () => {
  const before = await dividers(page)
  await page.focus('.day-page .note-line')
  // The first divider sits at the far end of its zone after the drag above, so it moves left.
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowLeft')
  assert.ok((await dividers(page))[0] < before[0], `the divider moved left: ${before[0]} → ${(await dividers(page))[0]}`)
  const texts = await columnTexts(page)
  await page.focus('.day-page .note-line')
  await page.keyboard.press('Delete')
  await sleep(250)
  assert.equal((await columns(page)).length, 2, 'one divider fewer')
  assert.deepEqual(await columnTexts(page), [texts[0] + texts[1], texts[2]], 'the first two columns joined, in order')
})

await step('the last divider removed leaves the text as plain lines, nothing lost', async () => {
  await page.focus('.day-page .note-line')
  await page.keyboard.press('Delete')
  await sleep(250)
  assert.equal(await blocks(page), 0)
  const note = await storedWhen(page, (s) => !s.includes('||| block'), 'the block is gone')
  assert.ok(note.includes('Sáng nay **trời đẹp**.') && note.includes('trái **đậm**') && note.includes('phải'), note)
})

await step('Ctrl+Alt+Enter starts a block at the caret line, with the caret in its first column', async () => {
  await reset(page, FIRST)
  await endOf(page, ED)
  await page.keyboard.down('Control')
  await page.keyboard.down('Alt')
  await page.keyboard.press('Enter')
  await page.keyboard.up('Alt')
  await page.keyboard.up('Control')
  await sleep(300)
  assert.equal(await blocks(page), 1)
  assert.equal(await focusedColumn(page), 0, 'the caret is in the first column')
  const note = await storedWhen(page, (s) => s.includes('||| block rows=3 at=50'), 'the new block is saved')
  assert.ok(note.includes('Ghi chú hai //nghiêng//.'), 'the line the caret was on is kept')
  // In a column, the same keys add a divider across the middle of that column.
  await page.keyboard.down('Control')
  await page.keyboard.down('Alt')
  await page.keyboard.press('Enter')
  await page.keyboard.up('Alt')
  await page.keyboard.up('Control')
  await sleep(300)
  assert.equal((await columns(page)).length, 3, 'a second divider from the keyboard')
  await storedWhen(page, (s) => /\|\|\| block rows=3 at=\d+,\d+/.test(s), 'two dividers saved')
})

await step('the context menu is held back for a right-drag that draws, and kept on text', async () => {
  await reset(page, FIRST)
  await page.evaluate(() => {
    document.body.dataset.menu = ''
    window.addEventListener('contextmenu', (e) => {
      document.body.dataset.menu += e.defaultPrevented ? 'x' : 'o'
    })
  })
  const from = await dotAt(page, 2, 9)
  await drag(page, from, { x: from.x, y: from.y + 3 * ROW + 6 }, 'right')
  assert.equal(await blocks(page), 1, 'the right-drag drew a line')
  const text = await at(page, 40, 12)
  await page.mouse.click(text.x, text.y, { button: 'right' })
  await sleep(200)
  assert.equal(await page.evaluate(() => document.body.dataset.menu), 'xo', 'the drag held the menu back, the click on text did not')
})

const TWO = `${FIRST}\n\n||| block rows=3 at=40,70\nTrái **đậm** một\n|||\nPhải hai\n|||\nBa ba\n||| end\nSau khối.`

await step('a divider’s × removes it with the mouse, joining its columns in order; the last one leaves plain lines', async () => {
  await reset(page, TWO)
  await hoverBlock(page)
  assert.equal((await columns(page)).length, 3, 'three columns to start')
  await shot(page, '7-divider-remove')
  await page.click('.day-page .note-drop')
  await sleep(250)
  assert.equal((await columns(page)).length, 2, 'one divider fewer')
  await storedWhen(page, (s) => s.includes('Trái **đậm** một\nPhải hai\n|||\nBa ba'), 'the first two columns joined, in order')
  await hoverBlock(page)
  await page.click('.day-page .note-drop')
  await sleep(250)
  assert.equal(await blocks(page), 0, 'no block left')
  const note = await storedWhen(page, (s) => !s.includes('||| block'), 'the block is gone')
  assert.ok(note.includes('Trái **đậm** một\nPhải hai\nBa ba\n'), `the text is kept as plain lines: ${JSON.stringify(note)}`)
})

const ctrlA = async (page: Page) => {
  await page.keyboard.down('Control')
  await page.keyboard.press('a')
  await page.keyboard.up('Control')
  await sleep(150)
}
const selected = (page: Page) => page.evaluate(() => window.getSelection()!.toString().trim())

await step('Ctrl+A selects a column, then the whole note; copy gives it in reading order; Delete empties it', async () => {
  await reset(page, TWO)
  await endOf(page, '.day-page .note-block .note-col:nth-child(1) .note-editor')
  await ctrlA(page)
  assert.equal(await selected(page), 'Trái đậm một', 'the first Ctrl+A selects the column')
  await ctrlA(page)
  const all = await selected(page)
  assert.ok(all.includes('Sáng nay') && all.includes('Phải hai') && all.includes('Sau khối'), `the second selects the note: ${all}`)
  await shot(page, '8-whole-note-selected')
  await page.evaluate(() => {
    window.addEventListener('copy', (e) => {
      document.body.dataset.copied = e.clipboardData?.getData('text/plain') ?? ''
    })
  })
  // Puppeteer's synthetic Ctrl+C does not run the browser's copy command, so the copy command is run directly.
  await page.evaluate(() => document.execCommand('copy'))
  await sleep(150)
  const copied = await page.evaluate(() => document.body.dataset.copied ?? '')
  assert.deepEqual(copied.split('\n').filter(Boolean), ['Sáng nay trời đẹp.', 'Ghi chú hai nghiêng.', 'Trái đậm một', 'Phải hai', 'Ba ba', 'Sau khối.'], 'the copy is the plain text in reading order')
  await page.keyboard.press('Delete')
  await storedWhen(page, (s) => s === '', 'Delete empties the note')
  assert.equal(await blocks(page), 0, 'and leaves no block')
})

await step('whole-note copy keeps section lines', async () => {
  const note = 'Synthetic before\n---\nSynthetic after'
  await reset(page, note)
  await endOf(page, ED)
  await ctrlA(page)
  await ctrlA(page)
  await page.evaluate(() => {
    window.addEventListener('copy', (e) => { document.body.dataset.copied = e.clipboardData?.getData('text/plain') ?? '' }, { once: true })
    document.execCommand('copy')
  })
  assert.equal(await page.evaluate(() => document.body.dataset.copied ?? ''), note, 'the copied text matches stored note text')
})

await step('an empty-text whole-note paste leaves the note alone', async () => {
  const note = 'Synthetic before\nSynthetic after'
  await reset(page, note)
  await endOf(page, ED)
  await ctrlA(page)
  await ctrlA(page)
  await page.evaluate(() => {
    const data = new DataTransfer()
    document.querySelector('.day-page .note-area')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await sleep(250)
  assert.equal(await stored(page), note, 'an image-only clipboard does not clear the note')
})

await step('with the whole note selected, typing replaces it and the caret goes on after it', async () => {
  await reset(page, TWO)
  await endOf(page, '.day-page .note-block .note-col:nth-child(1) .note-editor')
  await ctrlA(page)
  await ctrlA(page)
  await page.keyboard.type('x')
  await storedWhen(page, (s) => s === 'x', 'typing replaced the note')
  await page.keyboard.type('y')
  await storedWhen(page, (s) => s === 'xy', 'and the caret is after it')
})

await step('after a click on a divider’s ×, typing does not replace the note that was selected', async () => {
  await reset(page, TWO)
  await endOf(page, '.day-page .note-block .note-col:nth-child(1) .note-editor')
  await ctrlA(page)
  await ctrlA(page)
  await hoverBlock(page)
  await page.click('.day-page .note-drop')
  await sleep(250)
  await page.keyboard.type('q')
  const note = await storedWhen(page, (s) => s.includes('block rows=3 at=70\n'), 'the divider is removed and saved')
  assert.ok(note.includes('Sáng nay **trời đẹp**.') && note.includes('Trái **đậm** một') && note.includes('Phải hai') && note.includes('|||\nBa ba'), `the note is kept, and the typing did not replace it: ${JSON.stringify(note)}`)
})

await step('with the whole note selected, a paste replaces it, and a line that reads as a rule is kept as text', async () => {
  await reset(page, TWO)
  await endOf(page, '.day-page .note-block .note-col:nth-child(1) .note-editor')
  await ctrlA(page)
  await ctrlA(page)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'một\n---\nhai')
    document.querySelector('.day-page .note-area')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await storedWhen(page, (s) => s === 'một\n\\---\nhai', 'the paste replaced the note')
  assert.equal(await blocks(page), 0)
})

await step('a plain bar line typed as text stays unchanged', async () => {
  await reset(page, FIRST)
  await endOf(page, ED)
  await page.keyboard.press('Enter')
  await page.keyboard.type('|||')
  const note = await storedWhen(page, (s) => s.endsWith('|||'), 'the literal bar line is stored')
  assert.equal(await blocks(page), 0)
  assert.equal(note, `${FIRST}\n|||`)
})

await step('Writing size scales the text in the columns as it scales the rest', async () => {
  await reset(page, FIRST)
  const from = await dotAt(page, 2, 9)
  await pull(page, from, { x: from.x, y: from.y + 3 * ROW + 6 })
  await page.keyboard.press('Escape')
  const size = () => page.$eval('.day-page .note-block .note-editor', (x) => parseFloat(getComputedStyle(x).fontSize))
  const before = await size()
  // Writing size is set in Settings only; the columns follow it like the rest of the notes.
  const setWriting = async (label: string) => {
    await page.click('button[aria-label="Settings"]')
    await sleep(200)
    await (await page.waitForSelector(`xpath/.//section[contains(@class,"settings")]//button[normalize-space(.)="${label}"]`))!.click()
    await sleep(150)
    await page.keyboard.press('Escape')
    await sleep(300)
  }
  await setWriting('Larger')
  assert.ok((await size()) > before, `the columns grew: ${before} → ${await size()}`)
  await setWriting('Normal')
  assert.equal(await size(), before, 'and back')
})

await step('a block starts on the dot under wrapped text, where the grid shows it', async () => {
  const LONG = 'Một dòng rất dài ' + 'để nó phải xuống dòng nhiều lần trong khung hẹp này '.repeat(2) + 'hết.'
  await reset(page, `${LONG}\nDòng hai.`)
  await page.setViewport({ width: 420, height: 900 })
  await sleep(400)
  const h = await box(page, HOST)
  const bottom = await page.evaluate(() => {
    const ps = [...document.querySelectorAll('.day-page .note-run .ProseMirror > *')]
    return ps[ps.length - 1].getBoundingClientRect().bottom
  })
  const row = Math.ceil((bottom - h.y) / ROW)
  const from = await dotAt(page, row, 3)
  const under = await page.evaluate((x, y) => (document.elementFromPoint(x, y) as HTMLElement).className, from.x, from.y)
  await pull(page, from, { x: from.x, y: from.y + 2 * ROW })
  assert.equal(await blocks(page), 1, `a block from row ${row} at ${JSON.stringify(from)} (host ${JSON.stringify(h)}, bottom ${bottom}) under ${under}`)
  const top = (await box(page, '.day-page .note-block')).y - h.y
  assert.ok(Math.abs(top - row * ROW) < 1, `the block starts on the dot: ${top} vs ${row * ROW}`)
  const note = await storedWhen(page, (s) => s.includes('||| block rows='), 'the block is stored')
  assert.ok(note.startsWith(`${LONG}\nDòng hai.\n`), 'after the whole wrapped line, not inside it')
  await shot(page, '6-wrapped')
  await page.setViewport({ width: 1500, height: 1000 })
})

await step('drawing over part of one wrapped line does not take the following text line', async () => {
  const LONG = 'Synthetic wrapped line ' + 'that should take several visible rows in the narrow note area '.repeat(3)
  await reset(page, `${LONG}\nSynthetic following line.`)
  await page.setViewport({ width: 420, height: 900 })
  await sleep(300)
  const height = await page.$eval('.day-page .note-run .ProseMirror > *', (p) => p.getBoundingClientRect().height)
  assert.ok(height >= ROW * 2, `first stored line wraps over multiple grid rows (${height}px)`)
  const from = await dotAt(page, 0, 3)
  await pull(page, from, { x: from.x, y: from.y + ROW * 2 + 3 })
  assert.equal(await blocks(page), 1)
  assert.equal(await page.$eval('.day-page .note-block .note-col:first-child .note-editor', (e) => e.textContent), LONG, 'only the starting text line enters the block')
  const note = await storedWhen(page, (s) => s.includes('||| block rows='), 'the block is stored')
  assert.match(note, /Synthetic following line\./, 'the following line remains outside the block')
  await page.setViewport({ width: 1500, height: 1000 })
})

await step('in a narrow window a block keeps the columns it fits, and a second divider does not fit', async () => {
  await reset(page, FIRST)
  await page.setViewport({ width: 420, height: 900 })
  await sleep(300)
  const from = await dotAt(page, 2, 3)
  await pull(page, from, { x: from.x, y: from.y + 3 * ROW })
  assert.equal(await blocks(page), 1)
  assert.equal((await columns(page)).length, 2, 'two columns fit')
  const inside = await dotInBlock(page, await rowInBlock(page), 0.8)
  await pull(page, inside, { x: inside.x, y: inside.y + ROW })
  assert.equal((await dividers(page)).length, 1, 'a second divider does not fit')
  const narrowCols = await columns(page)
  assert.ok(narrowCols.every((w) => w >= 159), `columns keep their minimum width: ${narrowCols} in ${(await box(page, HOST)).width}`)
  await shot(page, '6-narrow')
  await page.setViewport({ width: 1500, height: 1000 })
})

assert.deepEqual(errors, [], 'no page errors')
await browser.close()
await srv.stop()
console.log(`all column checks passed; screenshots in ${shots}`)
