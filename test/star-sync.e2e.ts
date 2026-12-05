// npm run build && node test/star-sync.e2e.ts.
// Two owned ephemeral servers and fake Google; synthetic data and credentials only.
// A day star and a photo star travel between two devices, and stars removed on each device both reach the other.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { start } from '../server/main.ts'
import { API_LEVEL, emptyDay, emptyState, type DayData } from '../src/lib/schema.ts'
import { startFakeGoogle } from './fake-google.ts'

const DAY = '2026-11-16'
const shots = process.env.E2E_SHOTS ?? fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-star-sync-shots-'))
fs.mkdirSync(shots, { recursive: true })
const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!executablePath) throw new Error('No Chrome/Edge found')
const google = await startFakeGoogle()
Object.assign(process.env, google.env)
const aDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-star-sync-a-'))
const bDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-star-sync-b-'))
const a = await start({ port: 0, dataDir: aDir, quiet: true })
const b = await start({ port: 0, dataDir: bDir, quiet: true })
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: { width: 1280, height: 900 } })
const headers = { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }
const call = (page: Page, method: string, url: string, data?: unknown) =>
  page.evaluate(async (method, url, data, headers) => {
    const r = await fetch(url, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) })
    return { status: r.status, json: await r.json() }
  }, method, url, data, headers)
const docs = async (page: Page) => (await call(page, 'GET', '/api/data')).json.docs as { key: string; value: DayData }[]
const day = async (page: Page) => (await docs(page)).find((d) => d.key === `day:${DAY}`)!.value
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error('Timed out waiting for the star to arrive')
}
const sync = async (page: Page) => {
  const r = await call(page, 'POST', '/api/sync/now', {})
  assert.equal(r.status, 200, JSON.stringify(r.json))
}
const saved = (page: Page) => page.waitForSelector('[data-save="saved"]', { timeout: 10_000 })
/** Puppeteer waits for a page to render before a click, so each device is brought to the front first. */
const front = (page: Page) => page.bringToFront()
try {
  const errors: string[] = []
  const open = async (port: number) => {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(`http://localhost:${port}/#/day/${DAY}`)
    await page.waitForSelector('.day-page')
    return page
  }
  const pa = await open(a.port)
  const pb = await open(b.port)

  // A synthetic photo, made in the page and kept through the real photo route.
  const photo = await pa.evaluate(async (level) => {
    const c = document.createElement('canvas')
    c.width = 320; c.height = 240
    const x = c.getContext('2d')!
    x.fillStyle = 'hsl(200 45% 70%)'; x.fillRect(0, 0, 320, 240)
    x.fillStyle = '#26346b'; x.font = '40px serif'; x.fillText('Synthetic', 24, 130)
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9))
    const r = await fetch('/api/photos', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'image/jpeg' }, body: blob })
    const id = ((await r.json()) as { id: string }).id
    return { full: id, thumb: id, w: 320, h: 240 }
  }, API_LEVEL)
  const fixture = emptyState()
  fixture.days[DAY] = { ...emptyDay(), sentence: 'Synthetic day for sync', photos: [photo] }
  assert.equal((await call(pa, 'POST', '/api/import', { data: fixture, source: 'file', replace: true })).status, 200)

  const join = async (page: Page, mode: 'start' | 'replace') => {
    const connected = await call(page, 'POST', '/api/sync/connect')
    assert.equal(connected.status, 200)
    assert.equal(await google.approve(connected.json.authUrl), 200)
    const seen = (await call(page, 'POST', '/api/sync/inspect')).json
    const joined = await call(page, 'POST', '/api/sync/join', { mode, drive: seen.drive, notebookId: seen.notebookId })
    assert.equal(joined.status, 200, JSON.stringify(joined.json))
    await page.reload()
    await page.waitForSelector('.day-page')
  }
  await join(pa, 'start')
  await join(pb, 'replace')
  assert.deepEqual(await day(pa), await day(pb))
  console.log('ok - both devices share the notebook through fake Drive')

  // B stars the day and the photo; A gets both after a sync.
  await front(pb)
  assert.equal(await pb.$eval('.day-star', (e) => e.getAttribute('aria-pressed')), 'false')
  await pb.click('.day-star')
  await pb.waitForSelector('.day-star[aria-pressed="true"]')
  await pb.click('.day-photos .polaroid-img')
  await pb.waitForSelector('.viewer-star')
  await pb.click('.viewer-star')
  await pb.waitForSelector('.viewer-star[aria-pressed="true"]')
  await pb.keyboard.press('Escape')
  await saved(pb)
  await sync(pb)
  await sync(pa)
  await front(pa)
  await pa.reload()
  await pa.waitForSelector('.day-page')
  assert.equal(await pa.$eval('.day-star', (e) => e.getAttribute('aria-pressed')), 'true', 'the day star reaches A')
  assert.equal(await pa.$$eval('.polaroid-star', (x) => x.length), 1, 'the photo star reaches A')
  assert.equal((await day(pa)).starred, true)
  assert.equal((await day(pa)).photos![0].starred, true)
  await pa.screenshot({ path: path.join(shots, 'star-sync-a-starred.png') as `${string}.png` })
  console.log('ok - a day star and a photo star made on B reach A after a sync')

  // Each device removes one star before syncing: both removals reach both devices.
  await front(pa)
  await pa.click('.day-star')
  await pa.waitForSelector('.day-star[aria-pressed="false"]')
  await saved(pa)
  await front(pb)
  await pb.reload()
  await pb.waitForSelector('.day-page')
  await pb.click('.day-photos .polaroid-img')
  await pb.waitForSelector('.viewer-star[aria-pressed="true"]')
  await pb.click('.viewer-star')
  await pb.waitForSelector('.viewer-star[aria-pressed="false"]')
  await pb.keyboard.press('Escape')
  await saved(pb)
  await sync(pa)
  await sync(pb)
  await sync(pa)
  await until(async () => !('starred' in (await day(pb))) && !('starred' in (await day(pb)).photos![0]))
  for (const page of [pa, pb]) {
    const value = await day(page)
    assert.equal('starred' in value, false, 'the day star removed on A is gone everywhere')
    assert.equal('starred' in value.photos![0], false, 'the photo star removed on B is gone everywhere')
    assert.equal(value.sentence, 'Synthetic day for sync', 'the sentence is untouched')
  }
  await pb.reload()
  await pb.waitForSelector('.day-page')
  assert.equal(await pb.$eval('.day-star', (e) => e.getAttribute('aria-pressed')), 'false')
  assert.equal(await pb.$$eval('.polaroid-star', (x) => x.length), 0)
  console.log('ok - stars removed on either device reach the other; an unstarred photo and day are stored as before')
  assert.deepEqual(errors, [])
  console.log(`screenshots: ${shots}`)
} finally {
  await browser.close()
  await google.stop()
  await Promise.all([a.stop(), b.stop()])
  fs.rmSync(aDir, { recursive: true, force: true })
  fs.rmSync(bDir, { recursive: true, force: true })
}
