// Handwriting size in a real browser: the five steps in Settings (with a preview, no px), long notes at the
// full step and single lines at half, the Aa − + control in Month's footer (keyboard too), Month day cells
// starting at the page size and keeping their Ctrl+[ / Ctrl+] overrides, and rows and grids that hold at
// Largest, including a narrow window. Throwaway server, temp data dir, synthetic data only.
// Run: node test/ink-size.e2e.ts   (E2E_SHOTS=<folder> saves screenshots; default: a temp folder)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { API_LEVEL } from '../src/lib/schema.ts'

const PORT = Number(process.env.DUCKBOOK_TEST_PORT ?? 5449)
const BASE = `http://localhost:${PORT}`
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-ink-size-e2e-'))
const shots = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'duckbook-ink-size-shots')
fs.mkdirSync(shots, { recursive: true })
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_DATA_DIR: dataDir, DUCKBOOK_PORT: String(PORT) }, stdio: 'ignore' })
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
  } catch {}
  if (i > 50) throw new Error('test server did not start')
  await sleep(100)
}
const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] })

const DAY = '2026-11-09'
const MONTH = '2026-11'
const WEEK = '2026-11-09'
// Synthetic only. A month size of 20 (not the default 15) checks that an existing synced page size still means something.
const fixture = {
  version: 1,
  settings: { ink: 'serif', focusMin: 25, breakMin: 5, monthSize: 20, modules: { focusMap: false, contacts: true, holidays: false, disc: false } },
  days: { [DAY]: { grateful: 'Synthetic gratitude.', notes: 'Synthetic day notes, line one.\nLine two of the notes.', sentence: 'Synthetic sentence.', tasks: [{ id: 'dt1', text: 'Synthetic task one', estimate: 2, pomos: 1, done: false }] } },
  weeks: {
    [WEEK]: {
      goal: 'Synthetic week goal',
      notes: 'Synthetic week notes.',
      selfCare: 'Synthetic walk',
      tasks: [
        { id: 'wt1', text: 'Synthetic quadrant task', q: 'A', done: false },
        { id: 'wt2', text: 'Synthetic unsorted task', q: null, done: false },
      ],
      habits: [{ id: 'h1', name: 'Synthetic habit', days: [true, false, false, false, false, false, false] }],
      reflection: { checkin: 'Synthetic check-in answer.', success: 'Synthetic success.', lesson: '', future: '', more: 'Synthetic more reflection.', reviewed: false },
    },
  },
  months: {
    [MONTH]: {
      theme: 'Synthetic theme',
      goals: [{ text: 'Synthetic goal one', done: false }, { text: '', done: false }, { text: '', done: false }],
      cells: { '2026-11-05': 'ok', '2026-11-12': 'two' },
      moods: {},
      notes: 'Synthetic month notes.',
      sizes: { '2026-11-05': 18 },
    },
  },
  contacts: { people: [{ id: 'p1', name: 'Synthetic person', gender: 'female', day: 3, month: 6, year: null, disc: {}, notes: 'Synthetic contact notes.' }] },
}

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
const step = async (name: string, fn: () => Promise<void>) => {
  await fn()
  console.log(`ok - ${name}`)
}
const shot = async (page: Page, name: string) => {
  await sleep(400)
  await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` })
}
const css = (page: Page, sel: string, prop: 'fontSize' | 'opacity') => page.$eval(sel, (e, p) => getComputedStyle(e)[p as 'fontSize'], prop)
const visit = async (page: Page, view: string, date = DAY) => {
  await page.goto(`${BASE}/#/${view}/${date}`)
  await page.waitForSelector('.tabs')
  await sleep(450)
}
/** Settings → Handwriting size: one of the five steps, by its label, then the panel closes. */
const setSize = async (page: Page, label: string) => {
  await page.click('button[aria-label="Settings"]')
  const btn = await page.waitForSelector(`xpath/.//section[contains(@class,"settings")]//button[normalize-space(.)="${label}"]`)
  await btn!.click()
  await sleep(150)
  await page.keyboard.press('Escape')
  await sleep(300)
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Writing boxes whose text is taller than the box: a box that was measured at another size shows as clipped. */
const clipped = (page: Page) => page.$$eval('textarea.write', (ts) => ts.filter((t) => t.scrollHeight > t.clientHeight + 2).map((t) => t.getAttribute('aria-label')))
try {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts'])))
  await page.setViewport({ width: 1280, height: 800 })
  await page.goto(`${BASE}/#/day/${DAY}`)
  const imported = await call(page, 'POST', '/api/import', { data: fixture, source: 'file', replace: true })
  assert.equal(imported.status, 200, JSON.stringify(imported.json))
  await visit(page, 'day')

  await step('the default is Normal: the same size as before, and the stored page size is kept', async () => {
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-note').trim()), '1')
    assert.equal(await css(page, '.day-page .note-editor', 'fontSize'), '16px')
    assert.equal(await css(page, '.task-row .write', 'fontSize'), '16px')
    assert.equal(await css(page, '.page-foot .write', 'fontSize'), '16px')
  })

  await step('a fresh load measures wrapped text in full, every time', async () => {
    // The handwriting font can arrive after the first measure; a box measured before it must not stay short.
    // A new context each time, so the handwriting font has to arrive from the server during the first measure.
    for (let i = 0; i < 4; i++) {
      const cold = await browser.createBrowserContext()
      const fresh = await cold.newPage()
      await fresh.setViewport({ width: 1280, height: 800 })
      await fresh.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts'])))
      await fresh.goto(`${BASE}/?fresh=${i}#/day/${DAY}`)
      await fresh.waitForSelector('.task-row .write')
      await sleep(400)
      assert.deepEqual(await clipped(fresh), [], `cold load ${i + 1}: no line is cut off`)
      // The column narrows when the window does; the same boxes must measure again.
      for (const width of [900, 1280]) {
        await fresh.setViewport({ width, height: 800 })
        await sleep(300)
        assert.deepEqual(await clipped(fresh), [], `cold load ${i + 1} at ${width} px: no line is cut off`)
      }
      await cold.close()
    }
  })

  await step('Settings: five steps and a preview, with no px in the row', async () => {
    await page.click('button[aria-label="Settings"]')
    await sleep(250)
    const labels = await page.$$eval('.settings .seg button', (bs) => bs.map((b) => b.textContent?.trim()))
    for (const l of ['Small', 'Normal', 'Large', 'Larger', 'Largest']) assert.ok(labels.includes(l), `${l} is offered`)
    const row = await page.$eval('.ink-sample', (e) => ({ text: e.textContent, inRow: !!e.closest('.settings') }))
    assert.ok(row.inRow && row.text?.length, 'a handwritten preview sentence')
    assert.doesNotMatch(await page.$eval('.settings', (e) => (e as HTMLElement).innerText), /\dpx\b/i, 'no px in the settings')
    await shot(page, 'settings-normal')
    await page.keyboard.press('Escape')
    await sleep(250)
  })

  await step('Largest: long notes at the full factor, single lines at half, and the preview follows', async () => {
    await page.click('button[aria-label="Settings"]')
    await sleep(200)
    await (await page.waitForSelector('xpath/.//section[contains(@class,"settings")]//button[normalize-space(.)="Largest"]'))!.click()
    await sleep(150)
    assert.equal(await css(page, '.ink-sample', 'fontSize'), '25.5px', 'the preview grows with the step')
    await shot(page, 'settings-largest')
    await page.keyboard.press('Escape')
    await sleep(300)
    assert.deepEqual(await clipped(page), [], 'the open page is measured again at once')
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-note').trim()), '1.5')
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-line').trim()), '1.25')
    assert.equal(await css(page, '.day-page .note-editor', 'fontSize'), '24px')
    assert.equal(await css(page, '.task-row .write', 'fontSize'), '20px')
    assert.equal(await css(page, '.page-foot .write', 'fontSize'), '20px')
  })

  await step('Largest on Day: the task rows, circles and checkboxes still line up', async () => {
    await visit(page, 'day')
    const grid = () => page.evaluate(() => [...document.querySelectorAll('.task-row .check, .task-row .pomo, .tasks-head .circle-num')].slice(0, 12).map((e) => Math.round(e.getBoundingClientRect().width)))
    const row = () => page.$eval('.task-row', (e) => Math.round(e.getBoundingClientRect().height))
    const big = { grid: await grid(), row: await row() }
    await setSize(page, 'Normal')
    await visit(page, 'day')
    const normal = { grid: await grid(), row: await row() }
    assert.deepEqual(big.grid, normal.grid, 'checkbox and pomodoro boxes keep their size')
    assert.ok(big.row <= normal.row + 16, `task row grows only a little (${normal.row} → ${big.row})`)
    await setSize(page, 'Largest')
    await visit(page, 'day')
    assert.deepEqual(await clipped(page), [], 'no line is cut off at Largest')
    await shot(page, 'day-largest')
  })

  await step('notes areas have no control, and the Day notes show none on hover', async () => {
    assert.equal(await page.$('.ink-size'), null, 'no Aa control on Day')
    await page.hover('.day-page .note-editor')
    await sleep(250)
    assert.equal(await page.$('.ink-size'), null, 'still none on hover')
    await shot(page, 'day-notes-hover')
  })

  await step('the Month footer control is keyboard reachable and shares the value', async () => {
    await setSize(page, 'Normal')
    await visit(page, 'month', `${MONTH}-10`)
    assert.equal(await page.$$eval('.ink-size', (x) => x.length), 1, 'one control, in the Month footer')
    await page.focus('.month-foot button[aria-label="Larger writing"]')
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Larger writing')
    await page.keyboard.press('Enter')
    await sleep(150)
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-note').trim()), '1.2', 'one step up with the keyboard')
    assert.equal(await css(page, '.month-foot .ink-size', 'opacity'), '1', 'the footer control always shows')
    await page.$eval('.month-foot', (e) => e.scrollIntoView({ block: 'end' }))
    await shot(page, 'month-footer')
    await page.focus('.month-foot button[aria-label="Smaller writing"]')
    await page.keyboard.press('Enter')
    await sleep(150)
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-note').trim()), '1', 'back to Normal')
  })

  await step('Settings and the Month footer control share one value', async () => {
    await setSize(page, 'Larger')
    await visit(page, 'month', `${MONTH}-10`)
    assert.equal(await page.$eval('.month-foot .ink-size', (e) => e.getAttribute('aria-label')), 'Writing size: Larger')
    const stored = await page.evaluate(() => localStorage.getItem('duckbook:ink-size'))
    assert.equal(stored, 'larger', 'kept on this device')
    const synced = await call(page, 'GET', '/api/data')
    const doc = (synced.json.docs as { key: string; value: any }[]).find((d) => d.key === 'settings')
    assert.equal(doc?.value.monthSize, 20, 'the synced page size is untouched')
    assert.ok(!JSON.stringify(synced.json.docs).includes('"inkSize"') && !JSON.stringify(synced.json.docs).includes('ink-size'), 'not synced')
    await setSize(page, 'Normal')
  })

  await step('Month: day cells start at the page size, shrink to fit, and Ctrl+[ / Ctrl+] still work', async () => {
    await visit(page, 'month', `${MONTH}-10`)
    const cell = (day: string) => `textarea[aria-label="Notes for ${day}"]`
    assert.equal(await css(page, cell('Nov 10'), 'fontSize'), '20px', 'Normal starts at the stored page size (20)')
    assert.equal(await css(page, cell('Nov 5'), 'fontSize'), '18px', 'a day override of 18 is kept')
    await page.click(cell('Nov 10'))
    await page.keyboard.down('Control')
    await page.keyboard.press('BracketRight')
    await page.keyboard.up('Control')
    await sleep(200)
    assert.equal(await css(page, cell('Nov 10'), 'fontSize'), '21px', 'Ctrl+] makes the day one size bigger')
    await page.keyboard.down('Control')
    await page.keyboard.press('BracketLeft')
    await page.keyboard.up('Control')
    await sleep(200)
    assert.equal(await css(page, cell('Nov 10'), 'fontSize'), '20px', 'Ctrl+[ back to the page size')
    assert.equal(await page.$eval('.month-foot', (e) => (e as HTMLElement).innerText.includes('px')), false, 'no px in the footer')
    assert.equal(await page.$eval('.month-foot .ink-size', (e) => getComputedStyle(e).opacity), '1', 'the footer control always shows')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  })

  await step('Month notes take the full step; the footer control sets the day cells', async () => {
    await setSize(page, 'Largest')
    await visit(page, 'month', `${MONTH}-10`)
    assert.equal(await css(page, '.month-notes', 'fontSize'), '24px')
    assert.equal(await css(page, 'textarea[aria-label="Notes for Nov 10"]', 'fontSize'), '28px', 'Largest is 20 × 1.5, held at the 28 px ceiling')
    assert.equal(await css(page, 'textarea[aria-label="Notes for Nov 5"]', 'fontSize'), '18px', 'the override still shows')
    await page.waitForSelector('.month-notes')
    await shot(page, 'month-largest')
  })

  await step('Largest on Week, Reflect and Contacts: notes at the full step, lines at half', async () => {
    await visit(page, 'week', WEEK)
    assert.equal(await css(page, '.week-free', 'fontSize'), '24px')
    assert.equal(await css(page, '.wtask .write', 'fontSize'), '19.375px')
    assert.deepEqual(await clipped(page), [], 'no line is cut off on Week at Largest')
    await shot(page, 'week-largest')
    await visit(page, 'reflect', WEEK)
    assert.equal(await css(page, 'fieldset.prompt .write', 'fontSize'), '24px')
    assert.equal(await css(page, '.reflect .notes', 'fontSize'), '24px')
    assert.deepEqual(await clipped(page), [], 'no line is cut off on Reflect at Largest')
    await shot(page, 'reflect-largest')
    await page.goto(`${BASE}/#/contacts/${DAY}`)
    await page.waitForSelector('.contact-row')
    await page.click('.contact-row')
    await sleep(350)
    assert.equal(await css(page, '.contact-notes', 'fontSize'), '24px')
    assert.equal(await css(page, '.contact-name-input', 'fontSize'), '24px', 'a name stays as it is')
    assert.deepEqual(await clipped(page), [], 'no line is cut off on Contacts at Largest')
    if (await page.$('.contact-private-veil')) await page.click('.contact-private-veil')
    await shot(page, 'contacts-largest')
  })

  await step('Normal on the same pages: today’s sizes', async () => {
    await setSize(page, 'Normal')
    await visit(page, 'week', WEEK)
    assert.equal(await css(page, '.week-free', 'fontSize'), '16px')
    assert.equal(await css(page, '.wtask .write', 'fontSize'), '15.5px')
    await shot(page, 'week-normal')
    await visit(page, 'day')
    await shot(page, 'day-normal')
    await visit(page, 'month', `${MONTH}-10`)
    await shot(page, 'month-normal')
    await visit(page, 'reflect', WEEK)
    assert.equal(await css(page, 'fieldset.prompt .write', 'fontSize'), '16px')
    await shot(page, 'reflect-normal')
    await page.goto(`${BASE}/#/contacts/${DAY}`)
    await page.waitForSelector('.contact-row')
    await page.click('.contact-row')
    await sleep(350)
    assert.equal(await css(page, '.contact-notes', 'fontSize'), '16px')
    if (await page.$('.contact-private-veil')) await page.click('.contact-private-veil')
    await shot(page, 'contacts-normal')
  })

  await step('a narrow window at Largest: no new sideways scrolling on any of the five pages', async () => {
    const narrow = { width: 860, height: 760 }
    const worst: Record<string, number> = {}
    for (const size of ['Normal', 'Largest'] as const) {
      await setSize(page, size)
      await page.setViewport(narrow)
      for (const [view, date] of [['day', DAY], ['week', WEEK], ['month', `${MONTH}-10`], ['reflect', WEEK], ['contacts', DAY]] as const) {
        await visit(page, view, date)
        if (view === 'contacts') {
          await page.waitForSelector('.contact-row')
          await page.click('.contact-row')
          await sleep(300)
        }
        worst[`${view}/${size}`] = await overflow(page)
        if (size === 'Largest') await shot(page, `narrow-${view}-largest`)
      }
    }
    for (const view of ['day', 'week', 'month', 'reflect', 'contacts']) assert.ok(worst[`${view}/Largest`] <= Math.max(0, worst[`${view}/Normal`]), `${view}: ${JSON.stringify(worst)}`)
    console.log(JSON.stringify(worst))
    await page.setViewport({ width: 1280, height: 800 })
    await setSize(page, 'Normal')
  })

  console.log(`screenshots: ${shots}`)
  console.log('all ink-size checks passed')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close().catch(() => {})
  // The server must exit before its data folder can be removed (Windows keeps the database file open).
  await new Promise<void>((done) => {
    if (server.exitCode !== null) return done()
    server.once('exit', () => done())
    server.kill()
  })
  fs.rmSync(dataDir, { recursive: true, force: true })
}
