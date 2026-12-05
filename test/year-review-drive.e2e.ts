// npm run build && node test/year-review-drive.e2e.ts.
// Two owned ephemeral servers and fake Google; synthetic data and credentials only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { start } from '../server/main.ts'
import { API_LEVEL, emptyState, type YearReview } from '../src/lib/schema.ts'
import { startFakeGoogle } from './fake-google.ts'

const shots = process.env.E2E_SHOTS ?? fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-year-drive-shots-'))
fs.mkdirSync(shots, { recursive: true })
const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!executablePath) throw new Error('No Chrome/Edge found')
const google = await startFakeGoogle()
Object.assign(process.env, google.env)
const aDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-year-drive-a-'))
const bDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-year-drive-b-'))
const a = await start({ port: 0, dataDir: aDir, quiet: true })
const b = await start({ port: 0, dataDir: bDir, quiet: true })
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: { width: 1440, height: 1000 } })
const KEY = 'yearReview:2026-12'
const editor = '[data-question="one"] .ProseMirror'
const headers = { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }
const call = (page: Page, method: string, url: string, data?: unknown) => page.evaluate(async (method, url, data, headers) => {
  const r = await fetch(url, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) })
  return { status: r.status, json: await r.json() }
}, method, url, data, headers)
const docs = async (page: Page) => (await call(page, 'GET', '/api/data')).json.docs as { key: string; value: YearReview }[]
const review = async (page: Page) => (await docs(page)).find((d) => d.key === KEY)!.value
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error('Timed out waiting for year review sync')
}
const ctrl = async (page: Page, key: string) => { await page.keyboard.down('Control'); await page.keyboard.press(key as never); await page.keyboard.up('Control') }
// A question's answer is shown only when its row is open.
// A background page does not render, so a click on it would wait forever for its scroll check.
const openQ = async (page: Page, id: string) => {
  if (!(await page.$(`[data-question="${id}"] .ProseMirror`))) {
    await page.bringToFront()
    await page.click(`[data-question="${id}"] button[aria-expanded]`)
  }
  await page.waitForSelector(`[data-question="${id}"] .ProseMirror`)
}
const ready = async (page: Page) => {
  await page.waitForSelector('.year-review')
  await openQ(page, 'one')
}
// The Year add-on is read when a page loads: a fresh load shows it once the settings have synced.
const loadYear = async (page: Page, port: number) => {
  await page.goto('about:blank')
  await page.goto(`http://localhost:${port}/#/year/2026-12-01`)
  await ready(page)
}
try {
  const errors: string[] = []
  const open = async (port: number) => {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(`http://localhost:${port}/#/month/2026-12-01`)
    await page.waitForSelector('.tabs')
    return page
  }
  const pa = await open(a.port), pb = await open(b.port)
  const fixture = emptyState()
  fixture.settings.modules.year = true // the Year add-on is off by default; these tests use it
  fixture.yearReviews['2026-12'] = { questions: [
    { id: 'one', text: 'Synthetic first question', notes: 'Synthetic shared answer', removed: false },
    { id: 'two', text: 'Synthetic second question', notes: '', removed: false },
    { id: 'three', text: 'Synthetic removable question', notes: 'Synthetic original', removed: false },
  ] }
  fixture.yearReviews['2026-06'] = { questions: [{ id: 'mid', text: 'Synthetic mid question', notes: 'Synthetic mid answer', removed: false }] }
  fixture.yearReviewDefaults.questions = fixture.yearReviews['2026-12'].questions.map(({ id, text }) => ({ id, text }))
  assert.equal((await call(pa, 'POST', '/api/import', { data: fixture, source: 'file', replace: true })).status, 200)
  const join = async (page: Page, port: number, mode: 'start' | 'replace') => {
    const connected = await call(page, 'POST', '/api/sync/connect')
    assert.equal(connected.status, 200)
    assert.equal(await google.approve(connected.json.authUrl), 200)
    const seen = (await call(page, 'POST', '/api/sync/inspect')).json
    const joined = await call(page, 'POST', '/api/sync/join', { mode, drive: seen.drive, notebookId: seen.notebookId })
    assert.equal(joined.status, 200, JSON.stringify(joined.json))
    await loadYear(page, port)
  }
  await join(pa, a.port, 'start'); await join(pb, b.port, 'replace')
  assert.deepEqual(await review(pa), await review(pb))
  assert.match(await pb.$eval('.year-mid-reference', (e) => e.textContent!), /Synthetic mid answer/)
  console.log('ok - both reviews and custom defaults reach device B through fake Drive')

  google.setDown(true)
  await pa.bringToFront(); await pa.click(editor)
  await pa.evaluate((sel) => {
    const text = document.querySelector(sel)!.querySelector('p')!.firstChild!
    const at = text.textContent!.indexOf('shared')
    const range = document.createRange(); range.setStart(text, at); range.setEnd(text, at + 6)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range)
  }, editor)
  await new Promise((r) => setTimeout(r, 100))
  await ctrl(pa, 'b')
  await until(async () => (await review(pa)).questions[0].notes === 'Synthetic **shared** answer')
  await pa.click('.year-answer-head button')
  await pa.click('textarea[aria-label="Question 2"]'); await ctrl(pa, 'a'); await pa.keyboard.type('Synthetic question changed on A')
  await pa.click('[aria-label="Remove question 3"]')
  await until(async () => (await review(pa)).questions[2].removed)
  await pb.bringToFront(); await pb.click(editor); await ctrl(pb, 'End'); await pb.keyboard.type(' from B')
  await openQ(pb, 'two'); await pb.click('[data-question="two"] .ProseMirror'); await pb.keyboard.type('Synthetic answer on B')
  await openQ(pb, 'three'); await pb.click('[data-question="three"] .ProseMirror'); await ctrl(pb, 'End'); await pb.keyboard.type(' saved offline on B')
  await until(async () => (await review(pb)).questions[2].notes.endsWith('saved offline on B'))
  google.setDown(false)
  const sync = async (page: Page) => {
    const r = await call(page, 'POST', '/api/sync/now', {})
    assert.equal(r.status, 200, JSON.stringify(r.json))
  }
  await sync(pa); await sync(pb); await sync(pa)
  const result = await review(pa)
  assert.deepEqual(result, await review(pb))
  assert.equal(result.questions[0].notes, 'Synthetic **shared** answer from B')
  assert.equal(result.questions[1].text, 'Synthetic question changed on A')
  assert.equal(result.questions[1].notes, 'Synthetic answer on B')
  assert.equal(result.questions[2].removed, true)
  assert.equal(result.questions[2].notes, 'Synthetic original saved offline on B')
  assert.deepEqual((await docs(pa)).find((d) => d.key === 'yearReview:2026-06')!.value, fixture.yearReviews['2026-06'])
  console.log('ok - concurrent rich text, question and answer edits merge; removal preserves an offline answer')
  for (const [page, name] of [[pa, 'a'], [pb, 'b']] as const) {
    await page.bringToFront()
    await page.reload(); await ready(page)
    assert.equal(await page.$eval(`${editor} strong`, (e) => e.textContent), 'shared')
    assert.match(await page.$eval('[data-question="two"] h3', (e) => e.textContent!), /changed on A/)
    await page.click('.year-removed summary')
    assert.match(await page.$eval('.year-removed', (e) => e.textContent!), /saved offline on B/)
    await page.screenshot({ path: path.join(shots, `year-drive-${name}.png`) as `${string}.png`, fullPage: true })
    console.log(`ok - reload and recovery on ${name}`)
  }
  await pb.goto(`http://localhost:${b.port}/#/year/2027-06-01`)
  await pb.waitForSelector('[data-review="2027-06"]'); await ready(pb)
  assert.equal(await pb.$$eval('.year-answer', (es) => es.length), 2)
  assert.match(await pb.$eval('[data-question="two"] h3', (e) => e.textContent!), /changed on A/)
  assert.equal(await pb.$eval(editor, (e) => e.textContent), '')
  assert.deepEqual(errors, [])
  console.log('ok - reload preserves merged answers and B seeds a new review from synced custom questions')
  console.log(`screenshots: ${shots}`)
} finally {
  google.setDown(false)
  await browser.close()
  await google.stop()
  await Promise.all([a.stop(), b.stop()])
  fs.rmSync(aDir, { recursive: true, force: true }); fs.rmSync(bDir, { recursive: true, force: true })
}
