// npm run build && node test/year.e2e.ts. Owned ephemeral server, synthetic data only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type ElementHandle } from 'puppeteer-core'
import { start } from '../server/main.ts'
import { fmtLong, fmtShort } from '../src/lib/date.ts'
import { API_LEVEL, emptyDay, emptyMonth, emptyState, emptyWeek, type DayPhoto } from '../src/lib/schema.ts'
import { YEAR_QUESTIONS } from '../src/lib/yearReview.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-year-review-e2e-'))
const shots = process.env.E2E_SHOTS ?? fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-year-review-shots-'))
fs.mkdirSync(shots, { recursive: true })
const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!executablePath) throw new Error('No Chrome/Edge found')
const server = await start({ port: 0, dataDir: dir, quiet: true })
const base = `http://localhost:${server.port}`
const browser = await puppeteer.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['year', 'month', 'week', 'reflect', 'day'])))
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(`${base}/#/month/2026-06-01`)
  await page.waitForSelector('.tabs')
  // Synthetic pictures, made in the page and kept through the real photo route.
  const pictures = await page.evaluate(async (level) => {
    const make = async (hue: number, label: string, w: number, h: number) => {
      const c = document.createElement('canvas')
      c.width = w; c.height = h
      const x = c.getContext('2d')!
      x.fillStyle = `hsl(${hue} 45% 70%)`; x.fillRect(0, 0, w, h)
      x.fillStyle = '#26346b'; x.font = `${Math.round(h / 8)}px serif`; x.fillText(label, w * 0.08, h * 0.55)
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9))
      const r = await fetch('/api/photos', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'image/jpeg' }, body: blob })
      return ((await r.json()) as { id: string }).id
    }
    const out: { full: string; thumb: string }[] = []
    for (let i = 0; i < 5; i++) out.push({ full: await make(20 + i * 60, `Synthetic ${i + 1}`, 800, 600), thumb: await make(20 + i * 60, `S${i + 1}`, 200, 150) })
    return out
  }, API_LEVEL)

  const fixture = emptyState()
  fixture.settings.modules.year = true // the Year add-on is off by default; these tests use it
  const photo = (i: number, over: Partial<DayPhoto> = {}): DayPhoto => ({ ...pictures[i], w: 800, h: 600, ...over })
  fixture.months['2026-01'] = { ...emptyMonth(), theme: 'Synthetic beginnings', goals: [{ text: 'Synthetic finished goal', done: true }, { text: 'Synthetic waiting goal', done: false }, { text: '', done: false }] }
  fixture.months['2026-02'] = emptyMonth()
  fixture.months['2026-06'] = { ...emptyMonth(), goals: [{ text: 'Synthetic quiet goal', done: false }, { text: '', done: false }, { text: '', done: false }] }
  fixture.months['2026-12'] = { ...emptyMonth(), theme: 'Synthetic December theme' }
  for (const [day, success, lesson] of [
    ['2026-01-05', '**Synthetic January success**', '//Synthetic January lesson//'],
    ['2026-06-29', 'Synthetic June success', 'Synthetic June lesson'],
    ['2026-07-06', 'Synthetic July success', ''],
    ['2026-12-07', 'Synthetic December success', 'Synthetic December lesson'],
    ['2025-12-29', 'Synthetic previous year', ''],
  ]) fixture.weeks[day] = { ...emptyWeek(), reflection: { ...emptyWeek().reflection, success, lesson } }
  fixture.days['2026-01-05'] = { ...emptyDay(), sentence: 'Synthetic January starred day', starred: true, photos: [photo(0, { starred: true, title: 'Synthetic one', description: 'Synthetic caption one' })] }
  fixture.days['2026-03-14'] = { ...emptyDay(), notes: '**Synthetic** note first line\nsecond line', starred: true, photos: [photo(1, { starred: true }), photo(2)] }
  fixture.days['2026-06-20'] = { ...emptyDay(), sentence: 'Synthetic June starred day', starred: true, photos: [photo(3, { starred: true })] }
  fixture.days['2026-07-02'] = { ...emptyDay(), sentence: 'Synthetic July starred day', starred: true, photos: [photo(4, { starred: true })] }
  fixture.days['2026-12-07'] = { ...emptyDay(), sentence: 'Synthetic December starred day', starred: true }
  fixture.days['2025-12-29'] = { ...emptyDay(), sentence: 'Synthetic last year starred day', starred: true }
  // A heavy year: 60 starred photos (five a month) and 40 starred days (three a month, four more in January).
  for (let m = 1; m <= 12; m++) {
    const month = String(m).padStart(2, '0')
    for (let k = 0; k < 5; k++) fixture.days[`2028-${month}-${String(2 + k * 5).padStart(2, '0')}`] = { ...emptyDay(), photos: [photo((m + k) % 5, { starred: true, title: `Synthetic heavy ${m}.${k + 1}` })] }
    for (const d of [24, 25, 26, ...(m === 1 ? [27, 28, 29, 30] : [])]) fixture.days[`2028-${month}-${d}`] = { ...emptyDay(), sentence: `Synthetic starred day ${month}-${d}`, starred: true }
  }
  const result = await page.evaluate(async (data, level) => {
    const r = await fetch('/api/import', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'application/json' }, body: JSON.stringify({ data, replace: true, source: 'file' }) })
    return r.status
  }, fixture, API_LEVEL)
  assert.equal(result, 200)
  // The Year add-on is read when a page loads, so reload first, then open Year.
  await page.reload()
  await page.goto(`${base}/#/year/2026-06-01`)
  const editor = '[data-question="year-q1"] .ProseMirror'
  const openQ = async (id: string) => {
    if (!(await page.$(`[data-question="${id}"] .ProseMirror`))) await page.click(`[data-question="${id}"] button[aria-expanded]`)
    await page.waitForSelector(`[data-question="${id}"] .ProseMirror`)
  }
  const ready = async () => {
    await page.waitForSelector('.year-review')
    await openQ('year-q1')
  }
  await ready()
  const docs = () => page.evaluate(async () => (await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()).docs as { key: string; rev: number; value: any }[])
  const question = async (key: string, id: string) => (await docs()).find((d) => d.key === key)?.value.questions.find((q: { id: string }) => q.id === id)
  const until = async (check: () => Promise<boolean>) => {
    for (let n = 0; n < 80; n++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)) }
    throw new Error('Timed out waiting for saved review')
  }
  const visit = async (date: string) => { await page.goto(`${base}/#/year/${date}`); await page.waitForSelector(`[data-review="${date.slice(0, 7)}"]`); await ready() }
  const openMonths = async () => { for (const t of await page.$$('.year-month-toggle[aria-expanded="false"]')) await t.click() }
  const control = async (key: string) => { await page.keyboard.down('Control'); await page.keyboard.press(key as never); await page.keyboard.up('Control') }
  const screenshot = async (name: string) => { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png`, fullPage: true }) }
  const waitSaved = () => page.waitForSelector('[data-save="saved"]', { timeout: 8000 })

  // June: the highlights only reach June; months appear only where they add something.
  assert.equal(await page.$$eval('.year-question-toggle', (es) => es.length), 9)
  assert.equal(await page.$$eval('.year-question-toggle[aria-expanded="true"]', (es) => es.length), 1, 'only the question opened by ready() shows its answer')
  assert.deepEqual(await page.$$eval('.year-months li[data-month]', (es) => es.map((e) => (e as HTMLElement).dataset.month)), ['2026-01'])
  assert.equal(await page.$eval('.year-done', (e) => e.textContent!.trim()), '✓ Synthetic finished goal')
  assert.deepEqual(await page.$$eval('.year-month-toggle-name', (es) => es.map((e) => e.textContent)), ['January · 1 day', 'March · 1 day', 'June · 1 day'])
  assert.deepEqual(await page.$$eval('.year-month-preview', (es) => es.map((e) => e.textContent)), ['Synthetic January starred day', 'Synthetic note first line', 'Synthetic June starred day'])
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 0, 'months start collapsed')
  await openMonths()
  assert.deepEqual(await page.$$eval('.year-days .year-day-date', (es) => es.map((e) => e.textContent)), ['2026-01-05', '2026-03-14', '2026-06-20'].map(fmtShort))
  assert.equal(await page.$$eval('.year-days a', (es) => es.length), 0, 'a starred day is a button that opens the overlay, not a link')
  const dayLines = await page.$$eval('.year-days .year-day-line', (es) => es.map((e) => e.textContent))
  assert.deepEqual(dayLines, ['Synthetic January starred day', 'Synthetic note first line', 'Synthetic June starred day'])
  assert.deepEqual(await page.$$eval('.year-album-tile', (es) => es.map((e) => e.getAttribute('aria-label'))), [
    'Starred photos from January, 1',
    'Starred photos from March, 1',
    'Starred photos from June, 1',
  ])
  assert.equal(await page.$eval('.year-weeks summary', (e) => e.textContent), 'Weekly successes and lessons (2)')
  assert.equal(await page.$('.year-mid-reference'), null, 'no mid-year reference in the mid-year review')
  assert.ok(!(await page.evaluate(() => document.body.textContent!.includes('Weeks are grouped by their Monday'))), 'the Monday note is gone')
  await screenshot('june-highlights')
  await page.click('.year-weeks summary')
  assert.deepEqual(await page.$$eval('.year-week .year-week-link', (es) => es.map((e) => e.textContent)), ['Week of Jan 5 ↗', 'Week of Jun 29 ↗'])
  assert.equal(await page.$eval('.year-week .read-note strong', (e) => e.textContent), 'Synthetic January success')
  assert.equal(await page.$eval('.year-week .read-note em', (e) => e.textContent), 'Synthetic January lesson')
  assert.equal(await page.$('.year-reference [contenteditable]'), null)
  assert.ok(!(await docs()).some((d) => d.key.startsWith('yearReview')), 'opening a review does not write a document')
  await page.click('.year-weeks summary')
  const exactMid = YEAR_QUESTIONS.map((q) => q.replaceAll('năm vừa rồi', 'nửa năm vừa rồi').replaceAll('năm vừa qua', 'nửa năm vừa qua').replaceAll('năm tới', 'nửa năm còn lại'))
  assert.deepEqual(await page.$$eval('.year-answer .year-question-text', (es) => es.map((e) => e.textContent)), exactMid)
  console.log('ok - June highlights: starred days and photos, months with a theme or a finished goal, weekly list folded away, exact questions closed by default')

  // Answers: opening a question shows its editor; an answered question gets its marker.
  assert.equal(await page.$('[data-question="year-q1"][data-answered]'), null)
  await page.click(editor)
  await control('b'); await page.keyboard.type('Synthetic bold answer'); await control('b')
  await page.keyboard.press('Enter')
  await control('i'); await page.keyboard.type('Synthetic italic'); await control('i')
  await page.keyboard.press('Enter')
  await control('u'); await page.keyboard.type('Synthetic underline'); await control('u')
  await page.keyboard.press('Enter'); await page.keyboard.type('---'); await page.keyboard.press('Enter'); await page.keyboard.type('Synthetic ending')
  await until(async () => !!(await question('yearReview:2026-06', 'year-q1'))?.notes.includes('Synthetic ending'))
  assert.ok(await page.$(`${editor} strong`)); assert.ok(await page.$(`${editor} em`)); assert.ok(await page.$(`${editor} u`)); assert.ok(await page.$(`${editor} hr`))
  assert.ok(await page.$('[data-question="year-q1"][data-answered="true"]'), 'answered questions are marked')
  const answer = (await question('yearReview:2026-06', 'year-q1'))!.notes
  await page.reload(); await ready()
  assert.ok(await page.$(`${editor} strong`))
  assert.equal((await question('yearReview:2026-06', 'year-q1'))!.notes, answer)
  assert.ok(await page.$('[data-question="year-q1"][data-answered="true"]'), 'the marker survives a reload')
  await screenshot('june-answer-open')
  console.log('ok - rich answers persist; an answered question is marked and opens to its editor')

  // December: the year gathers, the mid-year answers sit behind a closed toggle.
  await page.click('a[href="#/year/2026-12-01"]'); await page.waitForSelector('[data-review="2026-12"]'); await ready()
  assert.deepEqual(await page.$$eval('.year-months li[data-month]', (es) => es.map((e) => (e as HTMLElement).dataset.month)), ['2026-01', '2026-12'])
  assert.equal(await page.$$eval('.year-day-month', (es) => es.length), 5)
  await openMonths()
  assert.deepEqual(await page.$$eval('.year-days .year-day-date', (es) => es.map((e) => e.textContent)), ['2026-01-05', '2026-03-14', '2026-06-20', '2026-07-02', '2026-12-07'].map(fmtShort))
  assert.equal(await page.$$eval('.year-days a', (es) => es.length), 0, 'starred days are buttons, not links')
  assert.equal(await page.$$eval('.year-album-tile', (es) => es.length), 4, 'starred photos across the whole year; an unstarred one stays out')
  assert.equal(await page.$eval('.year-mid-reference', (e) => (e as HTMLDetailsElement).open), false, 'the mid-year answers start closed')
  await page.click('.year-mid-reference summary')
  assert.match(await page.$eval('.year-mid-reference', (e) => e.textContent!), /Synthetic bold answer/)
  assert.ok(await page.$('.year-mid-reference strong'))
  assert.equal(await page.$('.year-mid-reference a[aria-label="Open mid-year review"]') !== null, true)
  await page.click('.year-mid-reference summary')
  assert.deepEqual(await page.$$eval('.year-answer .year-question-text', (es) => es.map((e) => e.textContent)), [...YEAR_QUESTIONS])
  await openQ('year-q1')
  await page.click(editor); await page.keyboard.type('Synthetic end-year answer')
  await until(async () => (await question('yearReview:2026-12', 'year-q1'))?.notes === 'Synthetic end-year answer')
  assert.equal((await question('yearReview:2026-06', 'year-q1'))!.notes, answer)
  await screenshot('december-highlights')
  console.log('ok - December gathers the year, June stays separate, the mid-year toggle is closed until opened')

  // Customise: the pencil edits the list; add, remove and restore keep their answers.
  await page.click('.year-answer-head button')
  await page.click('textarea[aria-label="Question 1"]'); await control('a'); await page.keyboard.type('Synthetic custom prompt')
  await until(async () => (await question('yearReview:2026-12', 'year-q1'))?.text === 'Synthetic custom prompt')
  await page.click('[aria-label="Remove question 1"]')
  await until(async () => (await question('yearReview:2026-12', 'year-q1'))?.removed === true)
  assert.equal((await question('yearReview:2026-12', 'year-q1'))!.notes, 'Synthetic end-year answer')
  await page.click('.year-removed summary')
  await page.click('.year-removed button[title="Restore question"]')
  await until(async () => (await question('yearReview:2026-12', 'year-q1'))?.removed === false)
  await page.click('button.year-add')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Question 10')
  await page.keyboard.type('Synthetic extra question')
  await page.click('.year-answer-head button')
  await until(async () => (await docs()).find((d) => d.key === 'yearReviewDefaults')?.value.questions.length === 10)
  const original = (await docs()).find((d) => d.key === 'yearReview:2026-12')!.value
  await visit('2027-06-01')
  assert.equal(await page.$$eval('.year-answer', (es) => es.length), 10)
  assert.match(await page.$eval('.year-answer .year-question-text', (e) => e.textContent!), /Synthetic custom prompt/)
  assert.equal(await page.$('.year-empty') !== null, true, 'a review with nothing to gather says so')
  await openQ('year-q1')
  assert.equal(await page.$eval(editor, (e) => e.textContent), '')
  await page.click(editor); await page.keyboard.type('Synthetic next year answer')
  await until(async () => (await question('yearReview:2027-06', 'year-q1'))?.notes === 'Synthetic next year answer')
  await visit('2026-12-01')
  assert.deepEqual((await docs()).find((d) => d.key === 'yearReview:2026-12')!.value, original)
  await page.reload(); await ready()
  assert.match(await page.$eval('.year-answer .year-question-text', (e) => e.textContent!), /Synthetic custom prompt/)
  console.log('ok - customise, add, remove and restore keep answers; synced defaults seed new reviews')

  // An in-page toggle keeps the reader's place; a link to another page opens it at the top.
  await page.evaluate(() => window.scrollTo(0, 300))
  const kept = await page.evaluate(() => window.scrollY)
  assert.ok(kept > 0, 'the year page is long enough to scroll')
  await page.click('.year-weeks summary')
  assert.equal(await page.evaluate(() => window.scrollY), kept, 'an in-page toggle keeps the scroll position')
  // Week links open Reflect; the year keyboard and picker still work.
  await page.click('.year-week-link'); await page.waitForSelector('.reflect')
  assert.match(page.url(), /reflect\/2026-01-05$/)
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'a link to another page opens at the top')
  await page.keyboard.press('y'); await ready()
  await page.click('[aria-label="Next year"]'); await page.waitForSelector('[data-review="2027-06"]'); await ready()
  assert.equal(await page.$eval('[aria-label="Review year"]', (e) => (e as HTMLInputElement).value), '2027')
  await page.click('[aria-label="Review year"]'); await control('a'); await page.keyboard.type('2026'); await page.keyboard.press('Enter'); await ready()
  await visit('2026-12-01')
  console.log('ok - Reflect links and the year picker')

  // Stars: the Day page star and the album viewer; starred days on the Year page open read-only.
  await page.click('.year-album-tile')
  await page.waitForSelector('.viewer')
  assert.equal(await page.$eval('.viewer-count', (e) => e.textContent), '1 / 4')
  assert.equal(await page.$eval('.viewer-date', (e) => e.textContent), 'Monday, January 5')
  assert.equal(await page.$eval('.viewer-title', (e) => e.textContent), 'Synthetic one')
  assert.equal(await page.$eval('.viewer-text', (e) => e.textContent), 'Synthetic caption one')
  assert.equal(await page.$eval('.viewer-star', (e) => e.getAttribute('aria-pressed')), 'true')
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.$eval('.viewer-count', (e) => e.textContent), '2 / 4')
  assert.equal(await page.$eval('.viewer-date', (e) => e.textContent), 'Saturday, March 14')
  await screenshot('album-viewer')
  await page.click('.viewer-star')
  await page.waitForSelector('.viewer-star[aria-pressed="false"]')
  assert.equal(await page.$eval('.viewer-count', (e) => e.textContent), '2 / 4', 'unstarring in the album keeps the viewer on the same photos')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.viewer'))
  await until(async () => (await page.$$eval('.year-album-tile', (es) => es.length)) === 3)
  await page.click('.year-album-tile')
  await page.waitForSelector('.viewer')
  await page.click('.viewer-day')
  await page.waitForFunction(() => location.hash === '#/day/2026-01-05')
  await page.waitForSelector('.day-page')
  assert.equal(await page.$eval('.day-star', (e) => e.getAttribute('aria-pressed')), 'true')
  await page.click('.day-star')
  await page.waitForSelector('.day-star[aria-pressed="false"]')
  await waitSaved()
  assert.equal('starred' in (await docs()).find((d) => d.key === 'day:2026-01-05')!.value, false, 'an unstarred day is stored as before')
  await page.goto(`${base}/#/year/2026-12-01`); await page.waitForSelector('[data-review="2026-12"]'); await ready()
  await openMonths()
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 4, 'an unstarred day leaves the highlights')
  await page.goto(`${base}/#/day/2026-02-10`)
  await page.waitForSelector('.day-page')
  // The step badge is the star: the number at rest, an outline star on hover or focus, a filled star once starred.
  const badge = '.day-page .page-title .day-star'
  // The badge is small, so its crops are taken at three times the device scale, after the page has settled.
  const titleShot = async (name: string) => {
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 3 })
    await new Promise((r) => setTimeout(r, 400))
    await (await page.$('.day-page .page-title'))!.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` })
    await page.setViewport({ width: 1440, height: 1000 })
  }
  const numberShown = () => page.$eval(`${badge} .step-star-number`, (e) => getComputedStyle(e).visibility !== 'hidden')
  assert.equal(await page.$eval(badge, (e) => e.getAttribute('aria-pressed')), 'false')
  assert.equal(await page.$eval(badge, (e) => e.getAttribute('aria-label')), 'Star this day')
  await page.mouse.move(0, 0)
  assert.equal(await numberShown(), true, 'at rest the badge shows the step number')
  await titleShot('day-badge-rest')
  await page.hover(badge)
  assert.equal(await numberShown(), false, 'on hover the number gives way to an outline star')
  assert.equal(await page.$eval(badge, (e) => e.getAttribute('title')), 'Star this day')
  await titleShot('day-badge-hover')
  await page.click(badge)
  await page.waitForSelector(`${badge}[aria-pressed="true"]`)
  assert.equal(await page.$eval(badge, (e) => e.getAttribute('title')), 'Unstar this day')
  await page.focus(badge)
  await page.keyboard.press('Enter')
  await page.waitForSelector(`${badge}[aria-pressed="false"]`)
  await page.keyboard.press('Space')
  await page.waitForSelector(`${badge}[aria-pressed="true"]`)
  await waitSaved()
  await page.mouse.move(0, 0)
  // The keyboard focus ring would show here; the resting starred badge is what the shot is for.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  assert.equal(await numberShown(), false, 'once starred the badge stays a star')
  await titleShot('day-badge-starred')
  await page.reload(); await page.waitForSelector(`${badge}[aria-pressed="true"]`)
  assert.equal(await page.$eval(badge, (e) => e.getAttribute('aria-pressed')), 'true', 'the star survives a reload')
  assert.equal(await page.$('.date-field .day-star'), null, 'the date line has no star')
  assert.equal((await docs()).find((d) => d.key === 'day:2026-02-10')!.value.starred, true)
  await page.goto(`${base}/#/year/2026-12-01`); await page.waitForSelector('[data-review="2026-12"]'); await ready()
  await openMonths()
  assert.equal(await page.$eval('.year-days .year-day-date', (e) => e.textContent), fmtShort('2026-02-10'))
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 5)
  await page.goto(`${base}/#/year/2026-06-01`); await page.waitForSelector('[data-review="2026-06"]'); await ready()
  await openMonths()
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 3, 'June lists the day starred in February and not the one unstarred in January')
  // A starred day opens a read-only sheet over the Year page: it does not navigate, and nothing in it can be edited.
  const dayRow = async (date: string) => (await page.evaluateHandle((label) => [...document.querySelectorAll('.year-days .year-day')].find((b) => b.querySelector('.year-day-date')?.textContent === label) ?? null, fmtShort(date))).asElement() as ElementHandle<Element>
  const overlayCount = () => page.$eval('.viewer-count', (e) => e.textContent)
  const heading = () => page.$eval('.day-viewer .read-head h3', (e) => e.textContent)
  const sheetText = (sel: string) => page.$eval(`.day-viewer ${sel}`, (e) => e.textContent)
  const docsBefore = JSON.stringify(await docs())
  await (await dayRow('2026-03-14')).click()
  await page.waitForSelector('.viewer.day-viewer')
  assert.equal(await page.evaluate(() => location.hash), '#/year/2026-06-01', 'a click on a starred day stays on the Year page')
  assert.equal(await heading(), fmtLong('2026-03-14'))
  assert.equal(await overlayCount(), '2 / 3')
  assert.deepEqual(await page.$$eval('.day-viewer .read-note strong', (es) => es.map((e) => e.textContent)), ['Synthetic'], 'stored bold reads as bold')
  assert.match(await sheetText('.read-notes'), /second line/)
  assert.equal(await page.$$eval('.day-viewer .read-photo', (es) => es.length), 2)
  assert.equal(await page.$$eval('.day-viewer .read-photo-star', (es) => es.length), 0, 'the photo unstarred in the album shows no star')
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.day-viewer .read-photo img')].every((i) => i.complete && i.naturalWidth > 0), { timeout: 8000 })
  // The overlay fades in and the sheet rises; the shot waits for both to finish.
  await page.waitForFunction(() => document.querySelector('.day-viewer')!.getAnimations({ subtree: true }).length === 0)
  await page.screenshot({ path: path.join(shots, 'day-overlay-notes.png') as `${string}.png` })
  assert.equal(await page.$$eval('.day-viewer input, .day-viewer textarea, .day-viewer [contenteditable], .day-viewer [role="textbox"], .day-viewer [role="checkbox"], .day-viewer .read-day button', (es) => es.length), 0, 'the overlay has no field, button or checkbox to edit with')
  await page.keyboard.press('ArrowRight')
  assert.equal(await overlayCount(), '3 / 3')
  assert.equal(await heading(), fmtLong('2026-06-20'))
  assert.equal(await sheetText('.read-value'), 'Synthetic June starred day')
  assert.equal(await page.$$eval('.day-viewer .read-photo-star', (es) => es.length), 1, 'a starred photo keeps its star')
  await page.keyboard.press('ArrowRight')
  assert.equal(await overlayCount(), '1 / 3', 'the steps wrap round the days in view')
  assert.match(await sheetText('.read-day'), /Nothing written on this day\./, 'a starred day with nothing written says so')
  await page.click('.viewer-nav.prev')
  assert.equal(await overlayCount(), '3 / 3')
  await page.click('.viewer-nav.next')
  assert.equal(await overlayCount(), '1 / 3')
  await page.click('.viewer-nav.next')
  assert.equal(await overlayCount(), '2 / 3')
  // The year page's own shortcut (y) and other keys stay out of the overlay.
  for (const key of ['a', 'PageDown', 'j', 'y']) await page.keyboard.press(key as never)
  assert.equal(await overlayCount(), '2 / 3', 'other keys do not step the days')
  assert.equal(await page.evaluate(() => location.hash), '#/year/2026-06-01', 'other keys do not leave the Year page')
  for (let k = 0; k < 8; k++) {
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.day-viewer')), true, 'Tab stays inside the sheet')
  }
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.viewer.day-viewer'))
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.year-day') !== null), true, 'closing returns focus to the day that opened it')

  // Keyboard: Enter on a day's row opens it; a click on the sheet keeps it open; a click outside closes it.
  await (await dayRow('2026-06-20')).focus()
  await page.keyboard.press('Enter')
  await page.waitForSelector('.viewer.day-viewer')
  assert.equal(await heading(), fmtLong('2026-06-20'))
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.day-viewer .read-photo img')].every((i) => i.complete && i.naturalWidth > 0), { timeout: 8000 })
  await page.waitForFunction(() => document.querySelector('.day-viewer')!.getAnimations({ subtree: true }).length === 0)
  await page.screenshot({ path: path.join(shots, 'day-overlay-sentence.png') as `${string}.png` })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.viewer.day-viewer'))
  await (await dayRow('2026-03-14')).click()
  await page.waitForSelector('.viewer.day-viewer')
  const sheet = (await (await page.$('.day-sheet'))!.boundingBox())!
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 2)
  assert.ok(await page.$('.viewer.day-viewer'), 'a click on the sheet keeps it open')
  await page.mouse.click(4, 4)
  await page.waitForFunction(() => !document.querySelector('.viewer.day-viewer'))
  await (await dayRow('2026-06-20')).click()
  await page.waitForSelector('.viewer.day-viewer')
  await page.click('.viewer-close')
  await page.waitForFunction(() => !document.querySelector('.viewer.day-viewer'))
  assert.equal(await page.evaluate(() => location.hash), '#/year/2026-06-01', 'every way of closing leaves the Year page where it was')
  assert.equal(JSON.stringify(await docs()), docsBefore, 'opening, stepping and closing the overlay writes nothing')

  // The link in the overlay is the one way to the day's page.
  await (await dayRow('2026-06-20')).click()
  await page.waitForSelector('.viewer.day-viewer')
  await page.click('.day-open')
  await page.waitForFunction(() => location.hash === '#/day/2026-06-20')
  await page.waitForSelector('.day-page')
  assert.equal(await page.$('.viewer.day-viewer'), null, 'the overlay closes when its link is followed')
  console.log('ok - stars: album steps in date order, an unstar in the viewer keeps its place, Day star toggles, starred days open a read-only overlay with keyboard and mouse, and Open day goes to the page')

  // A heavy year stays short: one photo tile a month, and one collapsed row a month for its starred days.
  await visit('2028-12-01')
  assert.equal(await page.$$eval('.year-album-tile', (es) => es.length), 12)
  assert.deepEqual(await page.$$eval('.year-album-count', (es) => es.map((e) => e.textContent)), Array(12).fill('5'))
  assert.equal(await page.$eval('.year-album-tile', (e) => e.getAttribute('aria-label')), 'Starred photos from January, 5')
  assert.equal(await page.$$eval('.year-day-month', (es) => es.length), 12)
  assert.equal(await page.$$eval('.year-month-toggle[aria-expanded="false"]', (es) => es.length), 12, 'every month starts collapsed')
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 0)
  assert.equal(await page.$eval('.year-day-month[data-days-month="2028-01"] .year-month-toggle-name', (e) => e.textContent), 'January · 7 days')
  assert.equal(await page.$eval('.year-day-month[data-days-month="2028-01"] .year-month-preview', (e) => e.textContent), 'Synthetic starred day 01-24')
  assert.equal(await page.$eval('.year-day-month[data-days-month="2028-03"] .year-month-toggle-name', (e) => e.textContent), 'March · 3 days')
  await screenshot('heavy-year')
  const january = '.year-day-month[data-days-month="2028-01"] .year-month-toggle'
  await page.click(january)
  assert.equal(await page.$eval(january, (e) => e.getAttribute('aria-expanded')), 'true')
  assert.equal(await page.$$eval('.year-day-month[data-days-month="2028-01"] .year-days .year-day', (es) => es.length), 7, 'January opens to all seven days')
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 7, 'only the opened month shows its days')
  await screenshot('heavy-year-expanded')
  await page.click(january)
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 0, 'collapsing hides the days again')
  await openMonths()
  assert.equal(await page.$$eval('.year-days .year-day', (es) => es.length), 40, 'opened, the year lists all forty days')
  // A month's tile opens the viewer on its first photo; the viewer steps on into the next month.
  await page.click('.year-album-tile[aria-label="Starred photos from March, 5"]')
  await page.waitForSelector('.viewer')
  assert.equal(await page.$eval('.viewer-count', (e) => e.textContent), '11 / 60')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  assert.equal(await page.$eval('.viewer-count', (e) => e.textContent), '16 / 60')
  assert.match(await page.$eval('.viewer-date', (e) => e.textContent!), /April/)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.viewer'))
  console.log('ok - heavy year: twelve month tiles, folded days, the viewer steps from March into April')

  // An empty year says so, with no highlight sections.
  await visit('2029-12-01')
  assert.equal(await page.$('.year-album'), null)
  assert.equal(await page.$('.year-days'), null)
  assert.equal(await page.$('.year-empty') !== null, true)
  await screenshot('empty-year')
  console.log('ok - empty year: no highlight sections, the note says what will gather')

  // Narrow windows and the largest writing size.
  await page.goto(`${base}/#/year/2026-12-01`); await page.waitForSelector('[data-review="2026-12"]'); await ready()
  await page.click('[aria-label="Settings"]'); await page.waitForSelector('.settings')
  await (await page.waitForSelector('xpath/.//section[contains(@class,"settings")]//button[normalize-space(.)="Largest"]'))!.click()
  await page.keyboard.press('Escape'); await ready()
  assert.equal(await page.$eval(editor, (e) => getComputedStyle(e).fontSize), '24px')
  for (const width of [860, 390]) {
    await page.setViewport({ width, height: 850 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no horizontal overflow at ${width}`)
    await screenshot(`december-${width}-largest`)
  }
  assert.deepEqual(errors, [])
  console.log('ok - largest writing and narrow windows')

  const pin = await page.evaluate(async (level) => {
    const r = await fetch('/api/lock-settings', { method: 'PUT', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '246810', autoLockMin: 0 }) })
    return r.status
  }, API_LEVEL)
  assert.equal(pin, 200)
  await page.reload(); await ready()
  let blocked = true
  await page.setRequestInterception(true)
  page.on('request', (r) => {
    if (blocked && r.method() === 'PUT' && r.url().endsWith('/api/docs')) void r.abort('failed')
    else void r.continue()
  })
  await page.click('.year-answer-head button')
  await page.click('textarea[aria-label="Question 1"]'); await control('a'); await page.keyboard.type('Synthetic question parked by lock')
  await openQ('year-q1')
  await page.click(editor); await control('End'); await page.keyboard.type(' and synthetic parked answer')
  await page.waitForSelector('[data-save="error"]')
  await page.click('[aria-label="Lock"]')
  await page.waitForSelector('.lock-shell')
  assert.equal(await page.$('.year-review'), null, 'private review unmounted while locked')
  blocked = false
  await page.type('#pin', '246810')
  await ready()
  await until(async () => (await question('yearReview:2026-12', 'year-q1'))?.notes.endsWith('synthetic parked answer') === true)
  assert.equal((await question('yearReview:2026-12', 'year-q1'))!.text, 'Synthetic question parked by lock')
  assert.equal((await question('yearReviewDefaults', 'year-q1'))!.text, 'Synthetic question parked by lock')
  console.log('ok - failed saves survive lock/unlock with review answers and custom defaults together')
  // The Year add-on: off hides its tab, the Y key and the route; the reviews and the stars stay.
  const setYearAddOn = async (on: boolean) => {
    await page.click('[aria-label="Settings"]'); await page.waitForSelector('.settings')
    await (await page.waitForSelector('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Add-ons"]'))!.click()
    const sw = await page.waitForSelector('input[aria-label="Year"]')
    if ((await sw!.evaluate((e) => (e as HTMLInputElement).checked)) !== on) await sw!.click()
    await until(async () => (await docs()).find((d) => d.key === 'settings')?.value.modules.year === on)
    await page.click('button[aria-label="Close settings"]')
    await page.waitForFunction(() => !document.querySelector('.settings'))
  }
  await setYearAddOn(false)
  await page.goto(`${base}/#/year/2026-12-01`)
  await page.waitForFunction(() => location.hash.startsWith('#/month/'))
  assert.equal(await page.$('.year-review'), null, 'a direct link to Year, while it is off, opens Month')
  const tabs = await page.$$eval('.tab', (x) => x.map((e) => e.textContent ?? ''))
  assert.equal(tabs.some((t) => t.includes('Year')), false, 'no Year tab while it is off')
  await page.click('body'); await page.keyboard.press('y')
  assert.match(await page.evaluate(() => location.hash), /^#\/month\//, 'Y does nothing while Year is off')
  assert.equal((await question('yearReview:2026-12', 'year-q1'))!.text, 'Synthetic question parked by lock', 'the review is kept while Year is off')
  await page.goto(`${base}/#/day/2026-03-14`); await page.waitForSelector('.day-star.is-on')
  console.log('ok - turning Year off hides its tab, Y and its route, and keeps the review and the stars')
  await setYearAddOn(true)
  await visit('2026-12-01')
  assert.ok((await page.$$eval('.tab', (x) => x.some((e) => (e.textContent ?? '').includes('Year')))), 'the Year tab is back when it is on')
  console.log('ok - turning Year back on brings its tab and review back')
  // Year is a pinnable add-on: unpinned, its tab moves into the “…” menu, and Y still opens it.
  const pinYear = async (pinned: boolean) => {
    await page.click('[aria-label="Settings"]'); await page.waitForSelector('.settings')
    await (await page.waitForSelector('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Add-ons"]'))!.click()
    await page.click(`.settings button[aria-label="${pinned ? 'Pin' : 'Unpin'} Year tab"]`)
    await until(async () => ((await docs()).find((d) => d.key === 'settings')?.value.unpinnedAddOns.year === true) === !pinned)
    await page.click('button[aria-label="Close settings"]')
    await page.waitForFunction(() => !document.querySelector('.settings'))
  }
  const yearTabShown = () => page.$$eval('.tabs .tab', (x) => x.some((e) => (e.textContent ?? '').includes('Year')))
  await pinYear(false)
  await page.goto(`${base}/#/day/2026-03-14`); await page.waitForSelector('.tabs')
  assert.equal(await yearTabShown(), false, 'an unpinned Year leaves the tab row')
  await page.click('body'); await page.keyboard.press('y')
  await page.waitForFunction(() => location.hash.startsWith('#/year/'))
  await page.waitForSelector('.year-review')
  await pinYear(true)
  assert.equal(await yearTabShown(), true, 'a pinned Year is back in the tab row')
  console.log('ok - Year unpinned moves into the Add-ons menu; Y still opens it; pinning brings the tab back')

  const lockedDay = (await docs()).find((d) => d.key === 'day:2026-01-05')!
  const lockStatus = await page.evaluate(async ({ d, level }) => {
    const response = await fetch('/api/docs', {
      method: 'PUT',
      headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: [{ key: d.key, baseRev: d.rev, value: { ...d.value, locked: true } }] }),
    })
    return response.status
  }, { d: lockedDay, level: API_LEVEL })
  assert.equal(lockStatus, 200)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.goto(`${base}/#/year/2026-12-01`); await page.waitForSelector('.year-review')
  await page.click('.year-album-tile[aria-label="Starred photos from January, 1"]')
  await page.waitForSelector('.viewer-star')
  assert.equal(await page.$eval('.viewer-star', (e) => (e as HTMLButtonElement).disabled), true, 'a Year album photo star is disabled when its Day is locked')
  assert.equal(await page.$eval('.viewer-star', (e) => e.getAttribute('title')), 'This day is locked')
  await screenshot('locked-day-photo-star')
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  console.log('ok - Year photo star explains the Day lock')
  console.log(`screenshots: ${shots}`)
} finally {
  await browser.close(); await server.stop(); fs.rmSync(dir, { recursive: true, force: true })
}
