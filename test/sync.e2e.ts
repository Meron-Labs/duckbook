// Browser check of Google Drive sync: two throwaway servers (ports 5397/5398, temp data dirs,
// synthetic text) and a fake Google. Run: npm run build && node test/sync.e2e.ts

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { API_LEVEL } from '../src/lib/schema.ts'
import { startFakeGoogle } from './fake-google.ts'

const shots = process.env.E2E_SHOTS ?? ''
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function server(port: number, env: Record<string, string>) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-sync-e2e-'))
  const proc: ChildProcess = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, ...env, DUCKBOOK_DATA_DIR: dataDir, DUCKBOOK_PORT: String(port) }, stdio: 'ignore' })
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
    } catch {}
    await sleep(100)
  }
  return { base: `http://localhost:${port}`, dataDir, stop: () => (proc.kill(), sleep(300)) }
}

const shot = async (page: Page, name: string) => shots && (await page.screenshot({ path: path.join(shots, `${name}.png`) }))
const ACCOUNT_LINE = 'Connected as Fixture Person (fixture.person@example.com).'
/** The Settings row for the Google account, found by its title. */
const accountRow = (page: Page) => page.waitForSelector('xpath/.//div[@class="sd-row" and .//div[@class="sd-row-title" and .="Google account"]]', { timeout: 10_000 })
const accountHelp = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.sd-row')].find((r) => r.querySelector('.sd-row-title')?.textContent === 'Google account')?.querySelector('.sd-row-help')?.textContent ?? null)
const button = async (page: Page, text: string) => {
  const b = await page.waitForSelector(`xpath/.//button[contains(., "${text}")]`)
  await b!.click()
}
async function openData(page: Page) {
  if (!(await page.$('.settings'))) await page.click('button[aria-label="Settings"]')
  const tab = await page.waitForSelector('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Data"]')
  await tab!.click()
  await page.waitForSelector('.sync-setting')
}
async function syncNow(page: Page) {
  await openData(page)
  await page.waitForFunction(() => {
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="Sync now"]')
    return !!button && !button.disabled
  }, { timeout: 15_000 })
  const response = page.waitForResponse((r) => r.url().endsWith('/api/sync/now') && r.request().method() === 'POST', { timeout: 20_000 })
  await page.click('button[aria-label="Sync now"]')
  const result = await (await response).json() as { synced?: boolean; error?: string }
  assert.equal(result.synced, true, JSON.stringify(result))
}
async function lockMenuItem(page: Page, label: 'Lock page' | 'Unlock page') {
  if (!(await page.$('.page-menu-pop'))) await page.click('button[aria-label="Page actions"]')
  await page.waitForFunction((want) => [...document.querySelectorAll('.page-menu-pop [role="menuitemcheckbox"]')].some((e) => e.textContent?.includes(want)), {}, label)
  const items = await page.$$('.page-menu-pop [role="menuitemcheckbox"]')
  for (const item of items) if ((await item.evaluate((e) => e.textContent ?? '')).includes(label)) return item
  assert.fail(`missing ${label} page action`)
}
async function assertPageLockAction(page: Page, label: 'Lock page' | 'Unlock page', checked: boolean) {
  const item = await lockMenuItem(page, label)
  assert.equal(await item.evaluate((e) => e.getAttribute('aria-checked') === 'true'), checked)
  await page.keyboard.press('Escape')
}
async function serverDoc(base: string, key: string) {
  const response = await fetch(`${base}/api/data`, { headers: { 'X-Duckbook': '1' } })
  const data = await response.json() as { docs: { key: string; rev: number; value: any }[] }
  return data.docs.find((d) => d.key === key)
}
async function staleDeviceEdit(base: string, key: string, suffix: string) {
  const doc = await serverDoc(base, key)
  assert.ok(doc)
  assert.equal(doc.value.locked, undefined, 'the stale device has not received the lock')
  const value = { ...doc.value, grateful: `${doc.value.grateful}${suffix}` }
  const response = await fetch(`${base}/api/docs`, {
    method: 'PUT',
    headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes: [{ key, baseRev: doc.rev, value }] }),
  })
  assert.equal(response.status, 200, await response.text())
  return value
}

async function main() {
  const google = await startFakeGoogle()
  const a = await server(5397, google.env)
  const b = await server(5398, google.env)
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true })
  const errors: string[] = []
  try {
    const open = async (base: string) => {
      const page = await browser.newPage()
      await page.evaluateOnNewDocument(() => {
        localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus']))
        // Google's page would open in a new window; the test approves it instead.
        window.open = ((url: string) => void ((window as unknown as { authUrl: string }).authUrl = url)) as unknown as typeof window.open
      })
      await page.setViewport({ width: 1440, height: 900 })
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto(`${base}/#/day/2026-10-28`)
      await page.waitForSelector('.day-page')
      return page
    }
    const connect = async (page: Page) => {
      await openData(page)
      await shot(page, `sync-00-${page.url().includes('5397') ? 'a' : 'b'}-off`)
      const links = await page.$$eval('.sync-links a', (as) => as.map((a) => [a.textContent, (a as HTMLAnchorElement).href, (a as HTMLAnchorElement).target]))
      assert.deepEqual(links, [['Privacy policy', 'https://apps.meronlabs.com/duckbook/privacy', '_blank'], ['Terms', 'https://apps.meronlabs.com/duckbook/terms', '_blank']])
      await button(page, 'Connect')
      const url = await page.waitForFunction(() => (window as unknown as { authUrl?: string }).authUrl).then((h) => h.jsonValue() as Promise<string>)
      await page.waitForSelector('xpath/.//p[contains(., "Finish signing in")]')
      await shot(page, 'sync-01-waiting')
      assert.equal(await google.approve(url), 200)
      await page.waitForSelector('xpath/.//div[@class="sd-row-title" and .="Google account"]', { timeout: 10_000 })
      await page.waitForFunction((want: string) => [...document.querySelectorAll('.sd-row')].some((r) => r.querySelector('.sd-row-title')?.textContent === 'Google account' && r.querySelector('.sd-row-help')?.textContent === want), { timeout: 10_000 }, ACCOUNT_LINE)
      if (shots) await (await accountRow(page))!.screenshot({ path: path.join(shots, `sync-02-row-${page.url().includes('5397') ? 'a' : 'b'}.png`) })
    }

    const pa = await open(a.base)
    await pa.click('.day-page .line textarea', { count: 3 })
    await pa.keyboard.type('synthetic gratitude from A')
    await pa.waitForSelector('[data-save="saved"]')
    await connect(pa)
    await shot(pa, 'sync-02-connected')
    await button(pa, 'Start syncing')
    await pa.waitForSelector('xpath/.//p[contains(., "Synced")]', { timeout: 10_000 })
    assert.equal(await accountHelp(pa), `${ACCOUNT_LINE} Pauses sync here; keeps both copies.`)
    await shot(pa, 'sync-03-on')
    console.log('ok - A connects Google and starts syncing')

    const pb = await open(b.base)
    await pb.click('.day-page .page-foot textarea')
    await pb.keyboard.type('synthetic sentence only on B')
    await pb.waitForSelector('[data-save="saved"]')
    await connect(pb)
    await shot(pb, 'sync-04-drive-has-notebook')
    await button(pb, 'Combine both instead')
    await shot(pb, 'sync-05-merge')
    await button(pb, 'Cancel')
    await button(pb, 'Use Drive’s notebook')
    await pb.waitForSelector('xpath/.//p[contains(., "Synced")]', { timeout: 10_000 })
    await pb.click('button[aria-label="Close settings"]')
    await pb.waitForFunction(() => (document.querySelector('.day-page .line textarea') as HTMLTextAreaElement)?.value === 'synthetic gratitude from A')
    console.log('ok - B takes the notebook from Drive and shows A’s page')

    await pb.click('.day-page .line textarea')
    await pb.keyboard.press('End')
    await pb.keyboard.type(', and B')
    await pb.waitForSelector('[data-save="saved"]')
    await sleep(6000) // B pushes a few seconds after saving
    await pa.bringToFront()
    await pa.click('button[aria-label="Close settings"]')
    // Coming back to A's window asks for a sync; A then picks up the page.
    await pa.evaluate(() => window.dispatchEvent(new Event('focus')))
    await pa.waitForFunction(() => (document.querySelector('.day-page .line textarea') as HTMLTextAreaElement)?.value === 'synthetic gratitude from A, and B', { timeout: 30_000 })
    await shot(pa, 'sync-06-from-b')
    console.log('ok - an edit on B reaches A’s open page')

    // A uploads a page lock while B remains stale. B edits locally, then its sync merges the
    // remote lock with the local text; A must take that remote text while its page stays locked.
    const lockAction = await lockMenuItem(pa, 'Lock page')
    await lockAction.click()
    console.log('ok - A locks the page locally')
    await pa.waitForFunction(async () => {
      const r = await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })
      const d = await r.json() as { docs: { key: string; value: any }[] }
      return d.docs.find((x) => x.key === 'day:2026-10-28')?.value.locked === true
    })
    await syncNow(pa)
    console.log('ok - A syncs its lock to Drive')
    assert.equal((await serverDoc(b.base, 'day:2026-10-28'))?.value.locked, undefined, 'B has not received A’s lock yet')
    const stale = await staleDeviceEdit(b.base, 'day:2026-10-28', ', edited on stale B')
    assert.match(stale.grateful, /edited on stale B/)
    console.log('ok - B saves text against its stale unlocked copy')
    await pb.bringToFront()
    await syncNow(pb)
    console.log('ok - B syncs the concurrent page and lock edits')
    const merged = (await serverDoc(b.base, 'day:2026-10-28'))!.value
    assert.equal(merged.locked, true)
    assert.match(merged.grateful, /edited on stale B/)
    await pb.click('button[aria-label="Close settings"]')
    await assertPageLockAction(pb, 'Unlock page', true)
    await pa.bringToFront()
    await syncNow(pa)
    console.log('ok - A pulls B’s text while its page is locked')
    await pa.click('button[aria-label="Close settings"]')
    await assertPageLockAction(pa, 'Unlock page', true)
    await pa.waitForFunction(() => (document.querySelector('.day-page .line textarea') as HTMLTextAreaElement)?.value.includes('edited on stale B'))
    assert.equal((await serverDoc(a.base, 'day:2026-10-28'))?.value.locked, true)
    await shot(pa, 'sync-07-locked-page-receives-remote-edit')
    console.log('ok - remote text reaches a locked page while the lock remains synced')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    await a.stop()
    await b.stop()
    await google.stop()
    for (const d of [a.dataDir, b.dataDir]) fs.rmSync(d, { recursive: true, force: true })
  }
}

main().catch((e) => {
  console.error('FAILED:', e)
  process.exit(1)
})
