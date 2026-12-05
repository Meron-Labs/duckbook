// Day pencil lines in a real browser, isolated synthetic notebook only.
// Run: npm run build && node test/day-copy.e2e.ts (E2E_SHOTS saves screenshots)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { API_LEVEL } from '../src/lib/schema.ts'

const PORT = Number(process.env.DUCKBOOK_TEST_PORT ?? 5441)
const BASE = `http://localhost:${PORT}`
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-daycopy-e2e-'))
const shots = process.env.E2E_SHOTS ?? ''
if (shots) fs.mkdirSync(shots, { recursive: true })
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
if (PORT === 5317) throw new Error('Reserved notebook port')
const net = await import('node:net')
await new Promise<void>((resolve, reject) => {
  const probe = net.createServer()
  probe.once('error', reject)
  probe.listen(PORT, 'localhost', () => probe.close(() => resolve()))
})
const serverLog = fs.openSync(path.join(os.tmpdir(), `duckbook-daycopy-e2e-server-${PORT}.log`), 'w')
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_DATA_DIR: dataDir, DUCKBOOK_PORT: String(PORT) }, stdio: ['ignore', serverLog, serverLog] })
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
  } catch {}
  if (i > 50) throw new Error('test server did not start')
  await sleep(100)
}
const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1500, height: 1000 } })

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
const doc = async (page: Page, key: string) => ((await call(page, 'GET', '/api/data')).json.docs as { key: string; value: any }[]).find((d) => d.key === key)?.value
const pageErrors: string[] = []
const newPage = async () => {
  const page = await browser.newPage()
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()) })
  page.on('response', (r) => { if (r.status() >= 400) void r.text().then((t) => pageErrors.push(`${r.status()} ${r.request().method()} ${r.url()} ${t.slice(0, 200)}`)).catch(() => {}) })
  await page.evaluateOnNewDocument(() => {
    try {
      localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts']))
      const Real = Date
      const now = () => {
        const t = localStorage.getItem('test:today')
        return t ? new Real(`${t}T10:00:00`).getTime() : Real.now()
      }
      window.Date = class extends Real {
        constructor(...a: unknown[]) {
          if (a.length) super(...(a as [number]))
          else super(now())
        }
        static now() {
          return now()
        }
      } as DateConstructor
      const every = window.setInterval
      window.setInterval = ((f: () => void, ms: number) => every(f, ms === 60_000 ? 150 : ms)) as typeof window.setInterval
    } catch {}
  })
  return page
}

const TODAY = '2026-11-10'
const YESTERDAY = '2026-11-09'
const names = ['click', 'enter', 'space', 'cross', 'hold', 'delete', 'backspace', 'drag', 'reduce', 'linked']
const fixture = () => ({
  version: 1,
  weeks: { [YESTERDAY]: { tasks: [{ id: 'week-link', text: 'synthetic linked', q: 'A', done: false }] } },
  days: { [YESTERDAY]: { tasks: names.map((n) => ({ id: n, text: `synthetic ${n}`, done: false, estimate: 3, pomos: 2, ...(n === 'linked' ? { weekTaskId: 'week-link' } : {}) })).concat([{ id: 'finished', text: 'synthetic finished', done: true, estimate: 1, pomos: 1 }]) } },
})
const line = (n: string) => `.day-pencil .pencil-keep[aria-label^="Suggestion from yesterday: synthetic ${n}."]`
const saved = async (page: Page) => { await sleep(80); await page.waitForSelector('[data-save="saved"]') }
const open = async (page: Page, date = TODAY) => {
  await page.goto(`${BASE}/#/day/${date}`)
  await page.reload()
  await page.waitForSelector('.day-page')
  await page.evaluate(() => document.fonts.ready)
  await sleep(200)
}
const reset = async (page: Page) => {
  await page.goto(`${BASE}/api/health`)
  await page.evaluate((d) => { localStorage.setItem('test:today', d); localStorage.removeItem('duckbook:pencil') }, TODAY)
  assert.equal((await call(page, 'POST', '/api/import', { data: fixture(), source: 'file', replace: true })).status, 200)
  await open(page)
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` }) }
const gone = (page: Page, n: string) => page.waitForFunction((s) => !document.querySelector(s), {}, line(n))
const page = await newPage()
try {
  await reset(page)
  assert.equal(await page.$$eval('.day-pencil .pencil-keep', (els) => els.length), names.length)
  assert.equal(await doc(page, `day:${TODAY}`), undefined, 'offering writes nothing')
  await shot(page, 'day-pencil-offered')
  await page.click(line('click')); await saved(page)
  await page.focus(line('enter')); await page.keyboard.press('Enter'); await saved(page)
  await page.focus(line('space')); await page.keyboard.press('Space'); await saved(page)
  let day = await doc(page, `day:${TODAY}`)
  assert.deepEqual(day.tasks.map((t: any) => t.text), ['synthetic click', 'synthetic enter', 'synthetic space'])
  assert.ok(day.tasks.every((t: any) => t.estimate === 3 && t.pomos === 0 && !t.done))
  assert.equal(await page.$$eval('.day-pencil .pencil-keep', (els) => els.length), 7, 'remaining lines survive writing')
  await page.click('.pencil-drop[aria-label="Drop the suggestion: synthetic cross"]'); await gone(page, 'cross')
  await page.focus(line('delete')); await page.keyboard.press('Delete'); await gone(page, 'delete')
  await page.focus(line('backspace')); await page.keyboard.press('Backspace'); await gone(page, 'backspace')
  const hold = (await (await page.$(line('hold')))!.boundingBox())!
  await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2); await page.mouse.down(); await sleep(650); await page.mouse.up(); await gone(page, 'hold')
  const drag = (await (await page.$(line('drag')))!.boundingBox())!
  await page.mouse.move(drag.x + 8, drag.y + drag.height / 2); await page.mouse.down(); await page.mouse.move(drag.x + 65, drag.y + drag.height / 2, { steps: 5 }); await page.mouse.up(); await gone(page, 'drag')
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.focus(line('reduce')); await page.keyboard.press('Delete'); assert.equal(await page.$(line('reduce')), null)
  await page.emulateMediaFeatures([])
  await open(page)
  assert.equal(await page.$$eval('.day-pencil .pencil-keep', (els) => els.length), 1, 'all drops and keeps persist after reload')
  await page.click('.pencil-all'); await saved(page)
  assert.equal(await page.$('.day-pencil'), null)
  const linked = (await doc(page, `day:${TODAY}`)).tasks.find((t: any) => t.text === 'synthetic linked')
  assert.equal(linked.weekTaskId, 'week-link')
  assert.equal(await page.$eval('.pull-item', (e) => (e as HTMLButtonElement).disabled), true, 'kept link marks plan item on today')
  await shot(page, 'day-pencil-kept')
  await page.click('.task-row .remove'); await saved(page)
  await open(page)
  assert.equal(await page.$('.day-pencil'), null, 'deleting a kept task does not revive the suggestion')
  console.log('ok - keep click/Enter/Space/all; every drop gesture; reduced motion; reload and linked plan')

  await reset(page)
  await page.click('.pull-item'); await saved(page)
  assert.equal(await page.$(line('linked')), null, 'picking the plan suppresses its pencil line')
  assert.equal(await page.$$eval('.day-pencil .pencil-keep', (els) => els.length), 9)
  await open(page, '2026-11-12'); assert.equal(await page.$('.day-pencil'), null, 'no fallback over a missing calendar day')
  await open(page, YESTERDAY); assert.equal(await page.$('.day-pencil'), null, 'past days never offered')
  console.log('ok - plan pick deduplicates; missing and past calendar days')

  await reset(page)
  let refuse = true
  await page.setRequestInterception(true)
  page.on('request', (r) => { if (refuse && r.method() === 'PUT' && r.url().endsWith('/api/docs')) void r.abort('connectionrefused'); else void r.continue() })
  await page.click('.pencil-all'); await page.waitForSelector('.banner.is-warn')
  assert.equal(await doc(page, `day:${TODAY}`), undefined)
  assert.equal(await page.evaluate(() => localStorage.getItem('duckbook:pencil')), null, 'failed save never records kept')
  await shot(page, 'day-pencil-save-failed')
  page.once('dialog', (d) => void d.accept())
  await page.reload(); await page.waitForSelector('.day-page')
  assert.equal(await page.$$eval('.day-pencil .pencil-keep', (els) => els.length), names.length)
  refuse = false
  await page.click('.pencil-all'); await saved(page)
  await page.waitForFunction((d) => JSON.parse(localStorage.getItem('duckbook:pencil') ?? '{}')[`day:${d}`]?.length === 10, {}, TODAY)
  assert.equal((await doc(page, `day:${TODAY}`)).tasks.length, 10)
  console.log('ok - failed save visible, offered after reload, saved on retry')
  console.log('all passed')
} catch (e) {
  console.error(e)
  console.error(pageErrors.slice(-8))
  process.exitCode = 1
} finally {
  await browser.close()
  server.kill()
  await sleep(300)
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
