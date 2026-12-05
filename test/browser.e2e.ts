// Browser checks against a throwaway server (port 5399, temp data dir, synthetic data only).
// Run: npm run build && npm run test:browser   (uses the locally installed Chrome or Edge)

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type ElementHandle, type Page } from 'puppeteer-core'
import { fixtureLegacy } from './helpers.ts'
import { API_LEVEL } from '../src/lib/schema.ts'

const PORT = 5399
const BASE = `http://localhost:${PORT}`
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-e2e-'))
const shots = process.env.E2E_SHOTS ?? ''
const browserPath = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')

let server: ChildProcess
async function startServer() {
  server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_DATA_DIR: dataDir, DUCKBOOK_PORT: String(PORT) }, stdio: 'ignore' })
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) return
    } catch {}
    await sleep(100)
  }
  throw new Error('test server did not start')
}
const stopServer = async () => {
  server.kill()
  await sleep(300)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const results: string[] = []
async function step(name: string, fn: () => Promise<void>) {
  await fn()
  results.push(`ok - ${name}`)
  console.log(`ok - ${name}`)
}

const textOf = (page: Page) => page.evaluate(() => document.body.innerText + [...document.querySelectorAll('textarea, input')].map((e) => (e as HTMLInputElement).value).join(' '))
const valueOf = (page: Page, sel: string) => page.$eval(sel, (e) => (e as HTMLTextAreaElement).value)

/** Wait until an element's box has stopped changing, or give up after `budget` ms. */
async function holdStill(handle: ElementHandle, budget = 2000) {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < budget) {
    const box = await handle.boundingBox().catch(() => null)
    if (!box) return
    const now = [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(',')
    if (now === last) return
    last = now
    await sleep(25)
  }
}

// Pages animate as they arrive: the desk settles 4px on every page change, and the tour card slides to
// its target over 0.4s. A click is measured at one point and sent a moment later, so on a loaded
// machine it can land beside a button that moved in between — the tour then stays open and the step
// times out. Every click now waits for its target to hold still, so none of them can land beside it.
// Puppeteer keeps the element handle class private, so patch the prototype a real handle shows.
function patchClicks(handle: ElementHandle) {
  let proto: any = Object.getPrototypeOf(handle)
  while (proto && !Object.getOwnPropertyDescriptor(proto, 'click')) proto = Object.getPrototypeOf(proto)
  if (!proto) throw new Error('could not find the element handle click to make wait')
  const click = proto.click
  proto.click = function (this: ElementHandle, ...args: any[]) {
    return holdStill(this).then(() => click.apply(this, args))
  }
}

/** An element's box once the page has settled, for dragging from a point that will not move. */
async function boxOf(page: Page, sel: string) {
  const handle = (await page.waitForSelector(sel))!
  await holdStill(handle)
  return (await handle.boundingBox())!
}

/**
 * Wait until the notebook reports every page saved. A save waits for a pause in typing and is then
 * written, and a busy machine can take seconds over it, so the budget is generous. When it runs out,
 * the states it went through are reported: stopping at "saving" points at the write, bouncing back to
 * "error" at the connection, where a bare timeout says neither.
 */
const waitSaved = async (page: Page, timeout = 20_000) => {
  const started = Date.now()
  const seen: string[] = []
  let last = ''
  for (;;) {
    const now = await page.evaluate(() => document.querySelector('[data-save]')?.getAttribute('data-save') ?? 'missing').catch(() => 'navigating')
    if (now !== last) {
      seen.push(now)
      last = now
    }
    if (now === 'saved') return
    if (Date.now() - started > timeout) {
      const banner = await page.evaluate(() => document.querySelector('.banner')?.textContent?.trim() ?? '').catch(() => '')
      throw new Error(`the notebook did not finish saving within ${timeout}ms (went through ${seen.join(' → ')})${banner ? `; it says: ${banner}` : ''}`)
    }
    await sleep(50)
  }
}

/**
 * Type a PIN into the lock screen. Its field is disabled while a PIN is being checked and is refocused
 * when it comes back, so digits sent in that gap are dropped and the six dots never fill: nothing is
 * submitted and the notebook appears to ignore the right PIN. Each digit is typed only once the field
 * can take it, and the dot count proves it landed.
 */
async function enterPin(page: Page, pin: string) {
  await page.waitForFunction(() => {
    const field = document.querySelector<HTMLInputElement>('.pin-input')
    return !!field && !field.disabled && document.activeElement === field
  })
  for (let i = 1; i <= pin.length; i++) {
    await page.keyboard.type(pin[i - 1])
    // The last digit starts the check, which clears the dots by itself.
    if (i < pin.length) await page.waitForFunction((n) => document.querySelectorAll('.pin-dots .is-on').length === n, {}, i)
  }
}

async function typeInto(page: Page, sel: string, text: string) {
  await page.click(sel, { count: 3 })
  await page.keyboard.type(text)
}
async function openSettings(page: Page, section: 'Look & feel' | 'Focus timer' | 'Shortcuts' | 'Privacy' | 'Data' | 'Add-ons') {
  await page.click('button[aria-label="Settings"]')
  await page.waitForSelector('.settings')
  const tab = await page.waitForSelector(`xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="${section}"]`)
  await tab!.click()
  await page.waitForFunction((s) => document.querySelector('.sd-tab.is-on')?.textContent === s, {}, section)
}
async function closeSettings(page: Page) {
  await page.click('button[aria-label="Close settings"]')
  await page.waitForFunction(() => !document.querySelector('.settings'))
}
/** Open the date chip's calendar, page to the month, and click the day. */
async function chooseDate(page: Page, chip: string, value: string) {
  await page.click(chip)
  await page.waitForSelector('.dp-pop')
  for (let i = 0; i < 24; i++) {
    const month = await page.$eval('.dp-pop .dp', (e) => (e as HTMLElement).dataset.month!)
    if (month === value.slice(0, 7)) break
    await page.click(`.dp-pop button[aria-label="${month < value.slice(0, 7) ? 'Next' : 'Previous'} month"]`)
  }
  await page.click(`.dp-pop [data-date="${value}"]`)
  await page.waitForFunction(() => !document.querySelector('.dp-pop'))
}
async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
  await page.mouse.up()
}
const apiDocs = (page: Page) =>
  page.evaluate(async () => ((await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; value: any }[] }).docs)
const shot = async (page: Page, name: string) => shots && (await page.screenshot({ path: path.join(shots, `${name}.png`) }))

const errors: string[] = []

// The first-visit tour would sit over the pages these steps click; one step below checks it.
const tourSeen = () => localStorage.getItem('duckbook:tour') === null && localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus']))

async function main() {
  await startServer()
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true })
  try {
    const page = await browser.newPage()
    patchClicks((await page.$('html'))!)
    await page.evaluateOnNewDocument(tourSeen)
    await page.setViewport({ width: 1440, height: 900 })
    page.on('console', (m) => m.type() === 'error' && !/401|409|Failed to load resource/.test(m.text()) && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))

    await step('legacy pages are offered for moving, not hidden behind an empty notebook', async () => {
      await page.goto(`${BASE}/#/day/2026-10-19`)
      await page.evaluate((raw) => localStorage.setItem('duckbook:v1', raw), JSON.stringify(fixtureLegacy()))
      await page.reload()
      await page.waitForSelector('.lock-card.wide')
      const t = await textOf(page)
      assert.match(t, /1 day, 1 week, 1 month/)
      assert.doesNotMatch(t, /fixture gratitude/, 'no journal content shown before moving')
      await shot(page, '01-migration')
    })

    await step('move: verified copy, old browser key kept', async () => {
      const [btn] = await page.$$('xpath/.//button[contains(., "Move my pages")]')
      await btn.click()
      await page.waitForFunction(() => document.body.innerText.includes('Moved and verified'))
      await shot(page, '02-migrated')
      const [open] = await page.$$('xpath/.//button[contains(., "Open my notebook")]')
      await open.click()
      await page.waitForSelector('.day-page')
      assert.equal(await valueOf(page, '.day-page .line textarea'), 'fixture gratitude')
      assert.ok(await page.evaluate(() => localStorage.getItem('duckbook:v1') !== null), 'legacy key retained')
    })

    await step('edits save to the database and survive reload', async () => {
      await typeInto(page, '.day-page .line textarea', 'saved through the server')
      await waitSaved(page)
      await page.reload()
      await page.waitForSelector('.day-page')
      assert.equal(await valueOf(page, '.day-page .line textarea'), 'saved through the server')
    })

    await step('server down: visible "Not saved", then saves once it is back', async () => {
      await stopServer()
      await typeInto(page, '.page-foot textarea', 'written while offline')
      await page.waitForSelector('.save-status.is-error', { timeout: 5000 })
      await page.waitForSelector('.banner.is-warn')
      await shot(page, '03-offline')
      await startServer()
      await waitSaved(page, 40_000)
      const r = await fetch(`${BASE}/api/data`, { headers: { 'X-Duckbook': '1' } })
      const docs = ((await r.json()) as { docs: { key: string; value: { sentence: string } }[] }).docs
      assert.equal(docs.find((d) => d.key === 'day:2026-10-19')!.value.sentence, 'written while offline')
    })

    await step('another writer changed the page: both edits kept, no conflict', async () => {
      await page.evaluate(async (apiLevel: string) => {
        const data = (await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; rev: number; value: object }[] }
        const d = data.docs.find((x) => x.key === 'day:2026-10-19')!
        await fetch('/api/docs', {
          method: 'PUT',
          headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': apiLevel, 'Content-Type': 'application/json' },
          body: JSON.stringify({ changes: [{ key: d.key, baseRev: d.rev, value: { ...d.value, notes: 'from elsewhere' } }] }),
        })
      }, String(API_LEVEL))
      await typeInto(page, '.page-foot textarea', 'this tab edit')
      await page.waitForFunction(() => document.querySelector('.day-page .note-editor')?.textContent === 'from elsewhere')
      await waitSaved(page)
      assert.equal(await valueOf(page, '.page-foot textarea'), 'this tab edit')
      const r = await fetch(`${BASE}/api/data`, { headers: { 'X-Duckbook': '1' } })
      const saved = ((await r.json()) as { docs: { key: string; value: { notes: string; sentence: string } }[] }).docs.find((d) => d.key === 'day:2026-10-19')!.value
      assert.deepEqual([saved.notes, saved.sentence], ['from elsewhere', 'this tab edit'])
    })

    await step('page changed elsewhere beyond what can be merged: conflict banner, nothing overwritten', async () => {
      // More outside saves than the server keeps versions of, so this tab's base is unknown.
      await page.evaluate(async (apiLevel: string) => {
        for (let i = 0; i < 25; i++) {
          const data = (await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; rev: number; value: object }[] }
          const d = data.docs.find((x) => x.key === 'day:2026-10-19')!
          await fetch('/api/docs', {
            method: 'PUT',
            headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': apiLevel, 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: [{ key: d.key, baseRev: d.rev, value: { ...d.value, notes: `outside ${i}` } }] }),
          })
        }
      }, String(API_LEVEL))
      await typeInto(page, '.page-foot textarea', 'conflicting tab edit')
      await page.waitForSelector('.save-status.is-conflict', { timeout: 5000 })
      await shot(page, '04-conflict')
      const [use] = await page.$$('xpath/.//button[contains(., "Use the saved version")]')
      await use.click()
      await page.waitForFunction(() => document.querySelector('.day-page .note-editor')?.textContent === 'outside 24')
      await waitSaved(page)
    })

    await step('restore is refused while an edit is unsaved; the edit survives', async () => {
      await page.evaluate(async (apiLevel: string) => {
        const data = (await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; rev: number; value: object }[] }
        const d = data.docs.find((x) => x.key === 'day:2026-10-19')!
        let rev = d.rev
        for (let i = 0; i < 25; i++) {
          const r = await fetch('/api/docs', {
            method: 'PUT',
            headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': apiLevel, 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: [{ key: d.key, baseRev: rev, value: { ...d.value, notes: `second outside edit ${i}` } }] }),
          })
          rev = ((await r.json()) as { revs: Record<string, number> }).revs[d.key]
        }
        await fetch('/api/backups', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': apiLevel } })
      }, String(API_LEVEL))
      await typeInto(page, '.page-foot textarea', 'unsaved precious words')
      await page.waitForSelector('.save-status.is-conflict', { timeout: 5000 })
      await openSettings(page, 'Data')
      await (await page.waitForSelector('.sd-backups'))!.click()
      await page.waitForSelector('.backup-list li:first-child .restore-open')
      await page.click('.backup-list li:first-child .restore-open')
      const [restore] = await page.$$('xpath/.//li//button[normalize-space(.)="Restore"]')
      await restore.click()
      await page.waitForFunction(() => document.querySelector('.settings')!.textContent!.includes('aren’t saved yet'))
      await closeSettings(page)
      assert.equal(await valueOf(page, '.page-foot textarea'), 'unsaved precious words')
      const [mine] = await page.$$('xpath/.//button[contains(., "Keep this tab")]')
      await mine.click()
      await waitSaved(page)
    })

    await step('second tab sees saves from the first', async () => {
      const page2 = await browser.newPage()
      await page2.evaluateOnNewDocument(tourSeen)
      await page2.setViewport({ width: 1440, height: 900 })
      await page2.goto(`${BASE}/#/day/2026-10-19`)
      await page2.waitForSelector('.day-page')
      await page.bringToFront()
      await typeInto(page, '.day-page .line textarea', 'typed in tab one')
      await waitSaved(page)
      await page2.waitForFunction(() => (document.querySelector('.day-page .line textarea') as HTMLTextAreaElement).value === 'typed in tab one', { timeout: 5000 })
      await page2.close()
      await page.bringToFront()
    })

    await step('backup, change, restore from Settings: pages come back exactly', async () => {
      await openSettings(page, 'Data')
      const [now] = await page.$$('xpath/.//button[contains(., "Back up now")]')
      await now.click()
      await page.waitForFunction(() => document.body.innerText.includes('Backup saved and verified'))
      await closeSettings(page)
      await typeInto(page, '.day-page .line textarea', 'changed after backup')
      await waitSaved(page)
      await openSettings(page, 'Data')
      await (await page.waitForSelector('.sd-backups'))!.click()
      await page.waitForSelector('.backup-list li:first-child .restore-open')
      await page.click('.backup-list li:first-child .restore-open')
      const [restore] = await page.$$('xpath/.//li//button[normalize-space(.)="Restore"]')
      await restore.click()
      await page.waitForFunction(() => document.body.innerText.includes('Restored and verified'))
      await shot(page, '05-restored')
      await closeSettings(page)
      assert.equal(await valueOf(page, '.day-page .line textarea'), 'typed in tab one')
    })

    await step('import rejects a non-duckbook file without touching pages', async () => {
      const bad = path.join(dataDir, 'not-duckbook.json')
      fs.writeFileSync(bad, JSON.stringify({ hello: 'world' }))
      await openSettings(page, 'Data')
      const input = await page.$('.settings input[type=file]')
      await input!.uploadFile(bad)
      await page.waitForFunction(() => /not duckbook data|No months/.test(document.querySelector('.settings')!.textContent!))
      await closeSettings(page)
      assert.equal(await valueOf(page, '.day-page .line textarea'), 'typed in tab one')
    })

    await step('Tour: shows once per page, keys step through it without flipping the page, Skip ends all', async () => {
      await page.evaluate(() => localStorage.setItem('duckbook:tour', '[]'))
      await page.goto(`${BASE}/#/week/2026-10-19`)
      await page.waitForFunction(() => document.querySelector('.tour-card h3')?.textContent === 'Empty your head')
      await page.keyboard.press('ArrowRight')
      await page.waitForFunction(() => document.querySelector('.tour-card h3')?.textContent === 'Sort what matters')
      assert.equal(await page.evaluate(() => location.hash), '#/week/2026-10-19', 'arrow stepped the tour, not the week')
      await page.keyboard.press('Enter')
      const done = await page.waitForSelector('xpath/.//div[contains(@class,"tour-card")]//button[normalize-space(.)="Got it"]')
      await done!.click()
      await page.waitForFunction(() => !document.querySelector('.tour'))
      await page.reload()
      await page.waitForSelector('.matrix')
      await sleep(400)
      assert.equal(await page.$('.tour'), null, 'a seen tour stays away')
      await page.goto(`${BASE}/#/day/2026-10-19`)
      const skip = await page.waitForSelector('xpath/.//div[contains(@class,"tour-card")]//button[normalize-space(.)="Skip tour"]')
      await skip!.click()
      await page.goto(`${BASE}/#/month/2026-10-19`)
      await page.waitForSelector('.cal-3')
      await sleep(400)
      assert.equal(await page.$('.tour'), null, 'Skip ends the tour on every page')
    })

    await step('Pomodoro: minutes can be typed; the timer opens over the page, ticks, shrinks, asks before switching, survives a reload', async () => {
      await openSettings(page, 'Focus timer')
      const mins = (await page.waitForSelector('input[aria-label="minutes of focus"]'))!
      await mins.click({ count: 3 })
      await page.keyboard.type('40')
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => (document.querySelector('input[aria-label="minutes of focus"]') as HTMLInputElement).value === '40')
      await mins.click({ count: 3 })
      await page.keyboard.type('25')
      await page.keyboard.press('Enter')
      await waitSaved(page)
      await closeSettings(page)
      await page.goto(`${BASE}/#/day/2026-10-23`)
      await page.waitForSelector('.task-add textarea')
      await page.click('.task-add textarea')
      await page.keyboard.type('synthetic focus one')
      await page.keyboard.press('Enter')
      await page.keyboard.type('synthetic focus two')
      await page.keyboard.press('Enter')
      await waitSaved(page)
      const rows = await page.$$('.task-row')
      await rows[0].hover()
      await (await rows[0].$('.play'))!.click()
      await page.waitForSelector('.ft-overlay .ft-time')
      assert.match(await page.$eval('.ft-name', (e) => e.textContent!), /synthetic focus one/)
      const t1 = await page.$eval('.ft-time', (e) => e.textContent)
      await page.waitForFunction((t) => document.querySelector('.ft-time')?.textContent !== t, {}, t1)
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.evaluate(() => location.hash), '#/day/2026-10-23', 'arrows stay with the timer')
      await page.keyboard.press('Escape')
      await page.waitForSelector('.ft-mini')
      await rows[1].hover()
      await (await rows[1].$('.play'))!.click()
      const keep = await page.waitForSelector('xpath/.//div[contains(@class,"ft-switch")]//button[normalize-space(.)="Keep going"]')
      await keep!.click()
      await page.reload()
      await page.waitForSelector('.ft-mini .ft-mini-time')
      assert.match(await page.$eval('.ft-mini-name', (e) => e.textContent!), /synthetic focus one/, 'the running block came back after reload')
      await page.click('.ft-mini-main')
      const stopBtn = await page.waitForSelector('xpath/.//div[contains(@class,"ft-card")]//button[normalize-space(.)="Stop"]')
      await stopBtn!.click()
      await page.waitForFunction(() => !document.querySelector('.focus-timer'))
      assert.equal(await page.evaluate(() => localStorage.getItem('duckbook:timer')), null)
    })

    await step('Settings opens over the page you were on and Esc returns to it', async () => {
      await page.goto(`${BASE}/#/week/2026-10-19`)
      await page.waitForSelector('.week-plan')
      await openSettings(page, 'Focus timer')
      await page.waitForSelector('input[aria-label="minutes of focus"]')
      assert.ok(await page.$('.week-plan'), 'the week stays behind the dialog')
      await shot(page, '08-settings')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => location.hash === '#/week/2026-10-19')
    })

    await step('Paper: White or Cream, remembered by this browser and kept on the lock screen', async () => {
      const paper = () => page.evaluate(() => document.documentElement.dataset.paper)
      assert.equal(await paper(), 'white')
      await openSettings(page, 'Look & feel')
      await (await page.waitForSelector('xpath/.//div[@class="seg"]/button[normalize-space(.)="Cream"]'))!.click()
      assert.equal(await paper(), 'cream')
      await closeSettings(page)
      await page.reload()
      await page.waitForSelector('.week-plan')
      assert.equal(await paper(), 'cream', 'kept after reload')
      await openSettings(page, 'Look & feel')
      await (await page.waitForSelector('xpath/.//div[@class="seg"]/button[normalize-space(.)="White"]'))!.click()
      assert.equal(await paper(), 'white')
      await closeSettings(page)
    })

    await step('Habit marks: Ink dot, Hatched or Tick, remembered by this browser', async () => {
      const mark = () => page.evaluate(() => localStorage.getItem('duckbook:habit-mark'))
      await openSettings(page, 'Look & feel')
      await (await page.waitForSelector('xpath/.//div[contains(@class,"seg-marks")]/button[normalize-space(.)="Tick"]'))!.click()
      assert.equal(await mark(), 'tick')
      await page.waitForSelector('.seg-marks button.is-on .habit-tick')
      await (await page.waitForSelector('xpath/.//div[contains(@class,"seg-marks")]/button[normalize-space(.)="Ink dot"]'))!.click()
      assert.equal(await mark(), 'dot')
      await closeSettings(page)
    })

    await step('Focus Map: off by default; turning it on (Add-ons) adds the tab', async () => {
      assert.equal(await page.$$eval('.tab-module', (x) => x.length), 0)
      await openSettings(page, 'Add-ons')
      await page.click('.module-toggle input[aria-label="Focus"]')
      await closeSettings(page)
      await page.waitForSelector('.tab-module')
      await page.click('body')
      await page.keyboard.press('f')
      await page.waitForSelector('.canvas')
    })

    await step('Focus Map: write a note in the tray, drag it onto the map, nudge it with keys', async () => {
      await page.click('.pad textarea')
      await page.keyboard.type('synthetic note alpha')
      await page.keyboard.press('Enter')
      await page.waitForSelector('.tray .note')
      const note = await boxOf(page, '.tray .note .note-head')
      const cv = await boxOf(page, '.canvas')
      await dragTo(page, { x: note.x + 20, y: note.y + 6 }, { x: cv.x + cv.width * 0.8, y: cv.y + cv.height * 0.2 })
      await page.waitForSelector('.canvas .note')
      assert.match(await page.$eval('.canvas .note', (n) => n.getAttribute('aria-label')!), /Quick wins/)
      assert.equal(await page.$$eval('.tray .note', (x) => x.length), 0)
      await page.focus('.canvas .note')
      for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowLeft")
      await page.waitForFunction(() => /Big bets/.test(document.querySelector('.canvas .note')!.getAttribute('aria-label')!))
      assert.equal(await page.evaluate(() => location.hash), '#/focus/2026-10-19', 'arrow keys did not flip the week')
      for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowDown")
      await page.waitForFunction(() => /Let go/.test(document.querySelector('.canvas .note')!.getAttribute('aria-label')!))
      await waitSaved(page)
    })

    await step('Focus Map: date and plan from the note; one week task, unsorted, marked', async () => {
      await page.click('.canvas .note .note-head')
      await chooseDate(page, '.canvas .note .date-chip', '2026-10-24')
      await page.waitForFunction(() => document.querySelector('.canvas .note .date-chip')?.textContent === 'Oct 24')
      const plan = await page.waitForSelector('xpath/.//div[contains(@class,"canvas")]//button[contains(., "Plan · Wk 43")]')
      await plan!.click()
      await page.waitForSelector('xpath/.//div[contains(@class,"canvas")]//a[contains(., "Wk 43")]')
      await waitSaved(page)
      await shot(page, '07-focus-map')
      await page.goto(`${BASE}/#/week/2026-10-19`)
      await page.waitForSelector('.dump-list')
      const dump = await page.$$eval('.dump-list .wtask textarea', (x) => x.map((e) => (e as HTMLTextAreaElement).value))
      assert.equal(dump.filter((t) => t === 'synthetic note alpha').length, 1, 'arrives once, unsorted')
      assert.equal(await page.$eval('.dump-list .wtask:last-child .date-chip', (e) => e.textContent), 'Oct 24')
    })

    await step('Linked work: rename from Week, complete from Day, reopen on the note, all consistent', async () => {
      await typeInto(page, '.dump-list .wtask:last-child textarea', 'synthetic work renamed')
      await waitSaved(page)
      await page.goto(`${BASE}/#/day/2026-10-24`)
      const pull = await page.waitForSelector('xpath/.//button[contains(@class,"pull-item")][contains(., "synthetic work renamed")]')
      await pull!.click()
      const row = await page.waitForSelector('.task-row')
      const check = await row!.$('.check')
      await check!.click()
      await waitSaved(page)
      let docs = await apiDocs(page)
      const idea = docs.find((d) => d.key === 'focus')!.value.ideas[0]
      const wk = docs.find((d) => d.key === 'week:2026-10-19')!.value.tasks.filter((t: any) => t.ideaId === idea.id)
      const day = docs.find((d) => d.key === 'day:2026-10-24')!.value.tasks
      assert.equal(idea.text, 'synthetic work renamed')
      assert.equal(idea.status, 'done')
      assert.equal(wk.length, 1)
      assert.equal(wk[0].text, 'synthetic work renamed')
      assert.equal(wk[0].done, true)
      assert.equal(day[0].text, 'synthetic work renamed')
      assert.equal(day[0].done, true)

      await page.goto(`${BASE}/#/focus/2026-10-19`)
      await page.waitForSelector('.canvas .note.state-done')
      await page.click('.canvas .note .note-head')
      const reopen = await page.waitForSelector('xpath/.//div[contains(@class,"canvas")]//button[normalize-space(.)="Reopen"]')
      await reopen!.click()
      await page.waitForSelector('.canvas .note.state-doing')
      await waitSaved(page)
      docs = await apiDocs(page)
      assert.equal(docs.find((d) => d.key === 'week:2026-10-19')!.value.tasks.find((t: any) => t.ideaId)!.done, false)
      assert.equal(docs.find((d) => d.key === 'day:2026-10-24')!.value.tasks[0].done, false)
    })

    await step('Linked work: changing the date from Week moves the one task to that week', async () => {
      await page.goto(`${BASE}/#/week/2026-10-19`)
      await page.waitForSelector('.dump-list')
      await page.hover('.dump-list .wtask:last-child')
      // Dates are picked from a calendar, so a half-typed year can't reach the data.
      await chooseDate(page, '.dump-list .wtask:last-child .date-chip', '2026-10-28')
      await waitSaved(page)
      const docs = await apiDocs(page)
      const all = docs.filter((d) => d.key.startsWith('week:')).flatMap((d) => d.value.tasks.filter((t: any) => t.ideaId).map(() => d.key))
      assert.deepEqual(all, ['week:2026-10-26'], 'exactly one linked task, now in the week of the date')
      assert.ok(docs.every((d) => !/^week:(0|1[0-8])/.test(d.key)), 'no pages for half-typed years')
      await page.goto(`${BASE}/#/focus/2026-10-19`)
      await page.waitForSelector('xpath/.//div[contains(@class,"canvas")]//a[contains(., "Wk 44")]')
    })

    await step('Focus filters show notes by state', async () => {
      const count = () => page.$$eval('.canvas .note, .tray .note', (x) => x.length)
      const pick = async (label: string) => {
        const b = await page.waitForSelector(`xpath/.//button[contains(@class,"filter")][starts-with(normalize-space(.), "${label}")]`)
        await b!.click()
      }
      await pick('Completed')
      assert.equal(await count(), 0)
      await pick('In progress')
      assert.equal(await count(), 1)
      await pick('All')
      assert.equal(await count(), 1)
    })

    await step('Focus Map: turning it off hides it but keeps the ideas and links', async () => {
      await openSettings(page, 'Add-ons')
      await page.click('.module-toggle input[aria-label="Focus"]')
      await closeSettings(page)
      await waitSaved(page)
      await page.goto(`${BASE}/#/week/2026-10-26`)
      await page.waitForSelector('.dump-list')
      assert.equal(await page.$$eval('.tab-module', (x) => x.length), 0)
      assert.equal(await page.$$eval('.idea-mark', (x) => x.length), 0)
      await page.goto(`${BASE}/#/focus/2026-10-19`)
      await page.waitForFunction(() => location.hash.startsWith('#/week/'))
      await openSettings(page, 'Add-ons')
      await page.click('.module-toggle input[aria-label="Focus"]')
      await closeSettings(page)
      await waitSaved(page)
      await page.goto(`${BASE}/#/focus/2026-10-19`)
      await page.waitForSelector('.canvas .note')
      await page.goto(`${BASE}/#/week/2026-10-26`)
      await page.waitForSelector('.dump-list .idea-mark')
      await page.goto(`${BASE}/#/day/2026-10-19`)
      await page.waitForSelector('.day-page')
    })

    await step('Deleting a linked task by backspacing never blanks the idea', async () => {
      await page.goto(`${BASE}/#/week/2026-10-26`)
      const sel = '.dump-list .wtask:last-child textarea'
      await page.waitForSelector(sel)
      await page.click(sel, { count: 3 })
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Backspace')
      await waitSaved(page)
      const docs = await apiDocs(page)
      assert.equal(docs.find((d) => d.key === 'focus')!.value.ideas[0].text, 'synthetic work renamed')
      assert.ok(!docs.find((d) => d.key === 'week:2026-10-26')!.value.tasks.some((t: any) => t.ideaId), 'row removed')
      assert.equal(docs.find((d) => d.key === 'day:2026-10-24')!.value.tasks[0].text, 'synthetic work renamed', 'day copy keeps its title')
      await page.goto(`${BASE}/#/day/2026-10-19`)
      await page.waitForSelector('.day-page')
    })

    await step('Month: no mood column; each week row has its own mark that peeks at the goal and opens the week', async () => {
      await page.goto(`${BASE}/#/week/2026-11-02`)
      await page.waitForSelector('[aria-label="Biggest goal of the week:"]')
      await page.click('[aria-label="Biggest goal of the week:"]')
      await page.keyboard.type('synthetic week goal')
      await waitSaved(page)
      await page.goto(`${BASE}/#/month/2026-11-05`)
      await page.waitForSelector('.cal-wk')
      assert.equal(await page.$$eval('.mood, .weeks-of-month', (x) => x.length), 0)
      assert.equal(await page.$$eval('.cal-wk', (x) => x.length), 6, 'November 2026 spans six week rows')
      await page.click('[aria-label="Goal of week 45"]')
      await page.waitForFunction(() => document.querySelector('.wk-pop')?.textContent!.includes('synthetic week goal'))
      assert.equal(await page.$$eval('[aria-label^="Reflection of week"], [aria-label="Goal of week 46"]', (x) => x.length), 0, 'no marks for what was not written')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.wk-pop'))
      await page.click('.cal-wk a[title^="Open week 45"]')
      await page.waitForFunction(() => location.hash === '#/week/2026-11-02')
    })

    await step('Month: draw a line across days, write on it, cross into next month, slide the words, remove', async () => {
      await page.goto(`${BASE}/#/month/2026-10-19`)
      await page.waitForSelector('[data-day="2026-10-13"] .cal-num')
      const a = await boxOf(page, '[data-day="2026-10-13"] .cal-num')
      const b = await boxOf(page, '[data-day="2026-10-16"]')
      await dragTo(page, { x: a.x + 6, y: a.y + 6 }, { x: b.x + b.width / 2, y: b.y + b.height / 2 })
      await page.waitForSelector('.span-pop')
      await page.keyboard.type('synthetic stretch')
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => !document.querySelector('.span-pop'))
      await waitSaved(page)
      assert.equal(await page.evaluate(() => location.hash), '#/month/2026-10-19', 'drawing did not open the day')
      let spans = (await apiDocs(page)).find((d) => d.key === 'spans')!.value.spans
      assert.equal(spans.length, 1)
      assert.deepEqual([spans[0].start, spans[0].end, spans[0].text, spans[0].at], ['2026-10-13', '2026-10-16', 'synthetic stretch', '2026-10-13'])

      // Words slide along the line, never off it.
      const label = await boxOf(page, '.span-label:not(.is-echo)')
      const c15 = await boxOf(page, '[data-day="2026-10-15"]')
      await dragTo(page, { x: label.x + 4, y: label.y + 4 }, { x: c15.x + 20, y: label.y + 4 })
      await page.waitForFunction(() => !!document.querySelector('[data-day="2026-10-15"] .span-label:not(.is-echo)'))
      await waitSaved(page)
      spans = (await apiDocs(page)).find((d) => d.key === 'spans')!.value.spans
      assert.equal(spans[0].at, '2026-10-15')

      // A click on the words opens the small editor; To moves into November.
      await page.click('[data-day="2026-10-15"] .span-label')
      await page.waitForSelector('.span-pop')
      await chooseDate(page, '.span-pop .date-chip[aria-label^="To"]', '2026-11-04')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.span-pop'))
      await waitSaved(page)
      spans = (await apiDocs(page)).find((d) => d.key === 'spans')!.value.spans
      assert.equal(spans[0].end, '2026-11-04')
      await page.goto(`${BASE}/#/month/2026-11-02`)
      await page.waitForSelector('[data-day="2026-11-04"] .span-seg.is-end')
      await page.waitForFunction(() => !document.documentElement.dataset.turn)
      // Its words sit where the line enters November, and echo faintly where it wraps to the next row.
      assert.ok(await page.$('[data-day="2026-11-01"] .span-label:not(.is-echo)'), 'November shows the line, with its words')
      assert.ok(await page.$('[data-day="2026-11-02"] .span-label.is-echo'))

      await page.click('[data-day="2026-11-01"] .span-label')
      await page.click('.span-pop .span-x')
      const rm = await page.waitForSelector('.span-pop button[aria-label="Remove this line"]')
      await rm!.click()
      await waitSaved(page)
      assert.equal((await apiDocs(page)).find((d) => d.key === 'spans')!.value.spans.length, 0)
      assert.equal(await page.$$eval('.span-seg', (x) => x.length), 0)

      // Leave one behind for the lock check below.
      await page.goto(`${BASE}/#/month/2026-10-19`)
      const p = await boxOf(page, '[data-day="2026-10-20"] .cal-num')
      const q = await boxOf(page, '[data-day="2026-10-22"]')
      await dragTo(page, { x: p.x + 6, y: p.y + 6 }, { x: q.x + q.width / 2, y: q.y + q.height / 2 })
      await page.waitForSelector('.span-pop')
      await page.keyboard.type('synthetic stretch kept')
      await page.keyboard.press('Enter')
      await waitSaved(page)
      await page.goto(`${BASE}/#/day/2026-10-19`)
      await page.waitForSelector('.day-page')
    })

    await step('Day photos: add up to three, see the mark on the month, view them in place', async () => {
      // A synthetic picture drawn in the page, not a real photo.
      const pngs = await page.evaluate(() =>
        ['#7f8fbf', '#bf8f7f', '#8fbf7f', '#bfbf7f'].map((color) => {
          const c = document.createElement('canvas')
          c.width = 300
          c.height = 200
          const g = c.getContext('2d')!
          g.fillStyle = color
          g.fillRect(0, 0, 300, 200)
          g.fillStyle = '#fff'
          g.fillRect(40, 40, 60, 60)
          return c.toDataURL('image/png').split(',')[1]
        }),
      )
      const files = pngs.map((png, i) => {
        const f = path.join(dataDir, `synthetic-${i}.png`)
        fs.writeFileSync(f, Buffer.from(png, 'base64'))
        return f
      })
      await page.goto(`${BASE}/#/day/2026-10-21`)
      await page.waitForSelector('.day-photos input[type=file]')
      await (await page.$('.day-photos input[type=file]'))!.uploadFile(...files)
      await page.waitForFunction(() => document.querySelectorAll('.day-photos .polaroid-img img').length === 3, { timeout: 20000 })
      assert.match(await page.$eval('.photo-error', (e) => e.textContent!), /up to 3/)
      assert.equal(await page.$$eval('.polaroid.is-add', (x) => x.length), 0, 'no add frame once full')
      await waitSaved(page)
      let photos = (await apiDocs(page)).find((d) => d.key === 'day:2026-10-21')!.value.photos
      assert.equal(photos.length, 3)

      await page.goto(`${BASE}/#/month/2026-10-21`)
      await page.waitForSelector('[data-day="2026-10-21"] .photo-mark')
      await page.click('[data-day="2026-10-21"] .photo-mark')
      await page.waitForSelector('.viewer img')
      await page.keyboard.press('ArrowRight')
      await page.waitForFunction(() => /2 \/ 3/.test(document.querySelector('.viewer-count')!.textContent!))
      assert.equal(await page.evaluate(() => location.hash), '#/month/2026-10-21', 'arrows step photos, not months')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.viewer'))

      // Remove one on the day page.
      await page.goto(`${BASE}/#/day/2026-10-21`)
      await page.waitForSelector('.day-photos .polaroid-img img')
      await page.hover('.day-photos .polaroid')
      await page.click('.day-photos .polaroid-x')
      const rm = await page.waitForSelector('.polaroid-confirm button[aria-label^="Remove photo"]')
      await rm!.click()
      await waitSaved(page)
      photos = (await apiDocs(page)).find((d) => d.key === 'day:2026-10-21')!.value.photos
      assert.equal(photos.length, 2)
      assert.equal(await page.$$eval('.polaroid.is-add', (x) => x.length), 1)
      await page.goto(`${BASE}/#/day/2026-10-19`)
      await page.waitForSelector('.day-page')
    })

    await step('PIN lock: blank shell, no journal in the DOM, API refuses', async () => {
      await openSettings(page, 'Privacy')
      const [set] = await page.$$('xpath/.//button[contains(., "Set a 6-digit PIN")]')
      await set.click()
      const fields = await page.$$('.pin-field input')
      await fields[0].type('246810')
      await fields[1].type('246810')
      const [save] = await page.$$('xpath/.//button[contains(., "Save PIN")]')
      await save.click()
      await page.waitForFunction(() => document.body.innerText.includes('PIN saved'))
      await closeSettings(page)
      await page.goto(`${BASE}/#/day/2026-10-21`)
      await page.waitForSelector('.day-photos .polaroid-img img')
      const blob = await page.$eval('.day-photos .polaroid-img img', (e) => (e as HTMLImageElement).src)
      await page.goto(`${BASE}/#/day/2026-10-19`)
      await page.waitForSelector('.day-page')
      await page.click('button[aria-label="Lock"]')
      await page.waitForSelector('.lock-shell .pin-dots')
      await shot(page, '06-locked')
      assert.equal(await page.$$eval('img', (x) => x.length), 0, 'no photos on the lock screen')
      const stillReadable = await page.evaluate(
        (u) =>
          new Promise<boolean>((done) => {
            const img = new Image()
            img.onload = () => done(true)
            img.onerror = () => done(false)
            img.src = u
          }),
        blob,
      )
      assert.equal(stillReadable, false, 'photos held by the tab are forgotten on lock')
      const t = await textOf(page)
      assert.doesNotMatch(t, /typed in tab one|fixture|from elsewhere|synthetic note|synthetic work|synthetic stretch/)
      assert.equal(await page.$$eval('textarea', (x) => x.length), 0)
      assert.equal(await page.title(), 'duckbook')
      const status = await page.evaluate(async () => (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).status)
      assert.equal(status, 401)
      await page.reload()
      await page.waitForSelector('.lock-shell .pin-dots')
      assert.doesNotMatch(await textOf(page), /typed in tab one/, 'still locked after reload')
    })

    await step('wrong PIN is refused; right PIN opens the notebook', async () => {
      await enterPin(page, '111111')
      await page.waitForFunction(() => document.querySelector('.lock-error')!.textContent!.includes('Wrong PIN'))
      await enterPin(page, '246810')
      await page.waitForSelector('.day-page')
      assert.equal(await valueOf(page, '.day-page .line textarea'), 'typed in tab one')
    })

    await step('after a restore the old browser copy is no longer called "safe"; re-move, then remove', async () => {
      await page.waitForSelector('.banner')
      await openSettings(page, 'Data')
      assert.equal((await page.$$('xpath/.//button[contains(., "Remove old copy")]')).length, 0, 'no remove offer while the database differs')
      // The Data tab loads its backup list after it opens, and that list pushes this button down.
      await page.waitForSelector('.backup-list li')
      const [move] = await page.$$('xpath/.//button[contains(., "Move them in")]')
      await move.click()
      await page.waitForSelector('.confirm-box')
      const [replace] = await page.$$('xpath/.//button[contains(., "Replace with browser copy")]')
      await replace.click()
      await page.waitForFunction(() => document.querySelector('.settings')!.textContent!.includes('Moved and verified'))
      const rm = await page.waitForSelector('xpath/.//button[contains(., "Remove old copy")]')
      await rm!.click()
      await page.waitForSelector('.confirm-box')
      const [yes] = await page.$$('xpath/.//div[contains(@class,"confirm-box")]//button[normalize-space(.)="Remove"]')
      await yes.click()
      assert.equal(await page.evaluate(() => localStorage.getItem('duckbook:v1')), null)
      await closeSettings(page)
      assert.equal(await valueOf(page, '.day-page .line textarea'), 'fixture gratitude', 'browser copy content now in the database')
    })

    assert.deepEqual(errors, [], 'no console errors (including CSP)')
    console.log(`\n${results.length} browser checks passed`)
  } finally {
    await browser.close()
    await stopServer()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
}

main().catch(async (e) => {
  console.error('FAILED:', e)
  try {
    server?.kill()
  } catch {}
  process.exit(1)
})
