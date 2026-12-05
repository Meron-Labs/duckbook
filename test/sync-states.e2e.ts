// Browser check of the sync states a person can meet: signing in again with another Google account,
// pausing while a transfer is under way, an interrupted take from Drive, Sign out with and without
// Google's confirmation, and the header line when changes are not in Drive yet.
// Two throwaway servers (ports 5381/5382, plus 5383 for a computer that never joins, 5384 for one
// that combines and 5385 for a proxy that answers as an older sync level; temp data dirs,
// synthetic text) and a fake Google.
// Run: npm run build && node test/sync-states.e2e.ts   (E2E_SHOTS=<dir> saves screenshots)

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { API_LEVEL } from '../src/lib/schema.ts'
import { startFakeGoogle } from './fake-google.ts'
import { closeSettings, openDataTab, settledClick } from './settle.ts'

const shots = process.env.E2E_SHOTS ?? ''
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')
const brief = (seen: { hasNotebook: boolean; localPages: number }) => ({ hasNotebook: seen.hasNotebook, localPages: seen.localPages })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function server(port: number, env: Record<string, string>) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-sync-states-'))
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
const button = async (page: Page, text: string) => settledClick(page, `xpath/.//button[normalize-space(.)="${text}"]`)
const openData = openDataTab
/** The help line of the "Sync with Google Drive" row. */
const syncHelp = (page: Page) => page.$eval('.sync-setting .sd-row-help', (e) => e.textContent ?? '')
async function helpIs(page: Page, want: string | RegExp, timeout = 15_000) {
  const until = Date.now() + timeout
  let last = ''
  while (Date.now() < until) {
    last = await syncHelp(page).catch(() => '')
    if (typeof want === 'string' ? last === want : want.test(last)) return last
    await sleep(100)
  }
  assert.fail(`sync help was ${JSON.stringify(last)}, wanted ${want}`)
}
const msgLines = (page: Page) => page.$$eval('.sync-setting .sync-msg p', (ps) => ps.map((p) => p.textContent ?? ''))
const toggleSync = (page: Page) => page.$eval('.sync-setting input[role="switch"]', (e) => (e as HTMLInputElement).click())
async function syncNowButton(page: Page) {
  await page.waitForFunction(() => {
    const b = document.querySelector<HTMLButtonElement>('button[aria-label="Sync now"]')
    return !!b && !b.disabled
  }, { timeout: 15_000 })
  await settledClick(page, 'button[aria-label="Sync now"]')
}
/**
 * The header's sync line, nudging the page to check the status (as coming back to the window does).
 * With `text`, waits for that line too: the status can lag a moment behind a save that just finished.
 */
async function headerSync(page: Page, kind: string | null, text?: string, timeout = 30_000) {
  const until = Date.now() + timeout
  let last = ''
  while (Date.now() < until) {
    const now = await page.$eval('.topbar .sync-status', (e) => e.getAttribute('data-sync')).catch(() => null)
    last = now ? await page.$eval('.topbar .sync-status', (e) => e.textContent ?? '').catch(() => '') : ''
    if (now === kind && (text === undefined || last === text)) return last
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await sleep(500)
  }
  assert.fail(`header sync line never became ${kind}${text === undefined ? '' : ` “${text}”`}; it was “${last}”`)
}
const WRONG = 'This Google account’s Drive doesn’t have the notebook this computer syncs with, so nothing was sent to it.'
const PAUSED = 'Paused on this computer. Changes made here go to Drive when you turn sync back on.'

/**
 * A server that answers as the given sync level: a proxy to a running server that rewrites `syncApi` in
 * the sync answers and records every sync request that reaches it.
 */
async function levelProxy(target: string, level: number) {
  const seen: string[] = []
  const proxy = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const path = req.url ?? '/'
    if (path.startsWith('/api/sync')) seen.push(`${req.method} ${path.split('?')[0]}`)
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) headers[k] = v
    if (headers.origin) headers.origin = target
    if (headers.referer) headers.referer = headers.referer.replace(/^http:\/\/[^/]+/, target)
    const upstream = await fetch(`${target}${path}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined })
    let body: Buffer = Buffer.from(await upstream.arrayBuffer())
    if (path.startsWith('/api/sync') && (upstream.headers.get('content-type') ?? '').includes('json')) {
      const json = JSON.parse(body.toString('utf8'))
      if (json && typeof json === 'object' && 'syncApi' in json) json.syncApi = level
      body = Buffer.from(JSON.stringify(json))
    }
    const out: Record<string, string> = {}
    upstream.headers.forEach((v, k) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) out[k] = v
    })
    res.writeHead(upstream.status, out)
    res.end(body)
  })
  await new Promise<void>((r) => proxy.listen(5385, '127.0.0.1', r))
  return { base: 'http://localhost:5385', seen, stop: () => new Promise<void>((r) => (proxy.close(() => r()), proxy.closeAllConnections())) }
}

async function main() {
  const google = await startFakeGoogle()
  const a = await server(5381, google.env)
  const b = await server(5382, google.env)
  const c = await server(5383, google.env)
  const d = await server(5384, google.env)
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
    /** Approve the Google page the app last opened, as the given synthetic account. */
    const approve = async (page: Page, who = 'main') => {
      const url = await page.waitForFunction(() => (window as unknown as { authUrl?: string }).authUrl).then((h) => h.jsonValue() as Promise<string>)
      await page.evaluate(() => delete (window as unknown as { authUrl?: string }).authUrl)
      assert.equal(await google.approve(url, who), 200)
    }
    const typeInto = async (page: Page, selector: string, text: string) => {
      await page.click(selector)
      await page.keyboard.press('End')
      await page.keyboard.type(text)
      // The save indicator reads "saved" until the typing is noticed, so wait for the text itself to
      // reach the server before trusting it.
      await page.waitForFunction(async (t: string) => ((await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { value: unknown }[] }).docs.some((d) => JSON.stringify(d.value).includes(t)), { timeout: 15_000 }, text)
      await page.waitForSelector('[data-save="saved"]')
    }
    const gratitude = '.day-page .line textarea'

    // ── A starts a notebook; in sync, the header adds nothing.
    const pa = await open(a.base)
    await page0(pa)
    async function page0(page: Page) {
      await page.click(gratitude, { count: 3 })
      await page.keyboard.type('synthetic gratitude from A')
      await page.waitForSelector('[data-save="saved"]')
      await openData(page)
      await button(page, 'Connect')
      await approve(page)
      await button(page, 'Start syncing')
      await helpIs(page, /^Synced/)
      await closeSettings(page)
    }
    assert.equal(await pa.$('.topbar .sync-status'), null, 'nothing extra in the header while in sync')
    console.log('ok - in sync, the header shows nothing extra')

    // ── The sign-in ends, an edit waits: the header says so and offers Reconnect.
    google.expire()
    await typeInto(pa, gratitude, ', edited after the sign-in ended')
    await headerSync(pa, 'reconnect', 'Saved on this computer, not yet in DriveReconnect')
    await shot(pa, 'sync-states-01-header-reconnect')
    console.log('ok - header: saved here, not yet in Drive, with Reconnect')

    // ── Reconnecting with a different (empty) account: nothing is sent; the person chooses.
    await settledClick(pa, '.topbar .sync-status button')
    await approve(pa, 'other')
    await openData(pa)
    await syncNowButton(pa)
    await helpIs(pa, `Couldn’t sync: ${WRONG} · not encrypted`)
    await pa.waitForSelector('[data-sync-choice="wrong-drive"]')
    assert.equal(await pa.$eval('[data-sync-choice="wrong-drive"] p', (e) => e.textContent), 'Sign in with the Google account you synced with before, or set up this Drive as a new place to sync.')
    assert.equal(google.driveOf('other').size, 0, 'nothing at all in the other Drive')
    await shot(pa, 'sync-states-02-wrong-drive')
    await closeSettings(pa)
    await headerSync(pa, 'wrong-drive', 'Saved on this computer, not yet in DriveSync settings')
    await shot(pa, 'sync-states-03-header-wrong-drive')
    console.log('ok - another account’s Drive gets nothing; Settings offers the two ways on')

    // ── Switch account back to the one with the notebook: the waiting edit goes there.
    const mainFiles = google.files.size
    await button(pa, 'Sync settings')
    await pa.waitForSelector('.sync-setting')
    await button(pa, 'Switch account')
    await approve(pa, 'main')
    await syncNowButton(pa)
    await helpIs(pa, /^Synced/)
    assert.equal(await pa.$('[data-sync-choice]'), null)
    assert.ok(google.files.size > mainFiles, 'the edit reached the notebook’s Drive')
    await closeSettings(pa)
    await headerSync(pa, null)
    console.log('ok - Switch account: back on the right Drive, the edit is sent, the header is quiet again')

    // ── Or set up this Drive deliberately. Signing out and in as the other account, then turning sync
    // on again, meets the same check.
    await openData(pa)
    await button(pa, 'Sign out')
    await button(pa, 'Sign in')
    await approve(pa, 'other')
    await helpIs(pa, PAUSED)
    await toggleSync(pa)
    await pa.waitForSelector('[data-sync-choice="wrong-drive"]', { timeout: 15_000 })
    assert.equal(google.driveOf('other').size, 0)
    await button(pa, 'Use this Drive instead')
    await pa.waitForSelector('[data-sync-choice="confirm"]')
    assert.match(await pa.$eval('[data-sync-choice="confirm"] p', (e) => e.textContent ?? ''), /^This computer stops syncing with the notebook in the other Drive\. Nothing there changes/)
    await shot(pa, 'sync-states-04-use-this-drive')
    await button(pa, 'Set up this Drive')
    await helpIs(pa, 'Save to Duckbook Sync in Drive. Not encrypted.')
    assert.equal(google.driveOf('other').size, 0, 'still nothing until the person starts')
    await button(pa, 'Start syncing')
    await helpIs(pa, /^Synced/)
    assert.ok([...google.driveOf('other').values()].some((f) => f.name === 'notebook.json'))
    console.log('ok - Use this Drive instead: forgets the old notebook only after a second step, then starts here')

    // ── Off while a transfer is under way: Stopping… until it has finished, then Paused; nothing after.
    await closeSettings(pa)
    const release = google.holdUploads()
    await typeInto(pa, gratitude, ', and paused')
    await openData(pa)
    for (let i = 0; i < 200 && google.uploadsWaiting() === 0; i++) await sleep(50) // pushed ~5 s after saving
    assert.equal(google.uploadsWaiting(), 1, 'an upload is under way')
    await toggleSync(pa)
    await helpIs(pa, 'Stopping sync… the transfer under way finishes first.')
    await shot(pa, 'sync-states-05-stopping')
    release()
    await helpIs(pa, PAUSED)
    const otherFiles = google.driveOf('other').size
    await shot(pa, 'sync-states-06-paused')
    await sleep(1500)
    assert.equal(google.driveOf('other').size, otherFiles, 'nothing sent after switching off')
    await toggleSync(pa)
    await helpIs(pa, /^Synced/)
    console.log('ok - switching off shows Stopping…, then Paused; on again carries on')

    // ── B takes Drive's notebook; the sync right after fails. Each part is reported; pages reload.
    const pb = await open(b.base)
    await pb.click('.day-page .page-foot textarea')
    await pb.keyboard.type('synthetic sentence only on B')
    await pb.waitForSelector('[data-save="saved"]')
    await openData(pb)
    await button(pb, 'Connect')
    await approve(pb)
    await pb.waitForSelector('xpath/.//button[normalize-space(.)="Use Drive’s notebook"]')
    await settledClick(pb, 'xpath/.//button[normalize-space(.)="Combine both instead"]')
    await helpIs(pb, 'For two different notebooks: keeps the pages of both. Where both have text in the same place, the two are joined into one, which may need tidying. Your pages are backed up first.')
    await button(pb, 'Cancel')
    await pb.waitForSelector('xpath/.//button[normalize-space(.)="Use Drive’s notebook"]')
    google.failListing(2) // the join lists the folder; the sync after it is the next listing
    await button(pb, 'Use Drive’s notebook')
    await pb.waitForSelector('.sync-setting .sync-msg p')
    assert.deepEqual(await msgLines(pb), [
      'Drive’s pages are now on this computer.',
      'Your previous pages were backed up first: “Before taking the Drive notebook” in Backups.',
      'If you restore that backup while this computer syncs with Drive (or is paused), the restore reaches every computer that syncs with this notebook, not just this one.',
      'Sync hasn’t finished yet: Google Drive answered 503. Duckbook keeps trying.',
    ])
    await helpIs(pb, 'Couldn’t sync: Google Drive answered 503. · not encrypted')
    await shot(pb, 'sync-states-07-take-interrupted')
    await syncNowButton(pb)
    await helpIs(pb, /^Synced/)
    await closeSettings(pb)
    await pb.waitForFunction((sel: string) => (document.querySelector(sel) as HTMLTextAreaElement)?.value === 'synthetic gratitude from A, edited after the sign-in ended', {}, gratitude)
    console.log('ok - an interrupted take says what happened, part by part, and shows Drive’s pages')

    // ── D combines its own notebook with Drive's, and the sync right after it fails: Settings says only
    // what is true (Drive's pages are not here yet), and the pages arrive with the next sync.
    const docOf = async (base: string, key: string) => ((await (await fetch(`${base}/api/data`, { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; value: any }[] }).docs.find((x) => x.key === key)
    const pd = await open(d.base)
    await pd.click('.day-page .page-foot textarea')
    await pd.keyboard.type('synthetic sentence only on D')
    await pd.waitForSelector('[data-save="saved"]')
    await openData(pd)
    await button(pd, 'Connect')
    await approve(pd)
    await button(pd, 'Combine both instead')
    google.failListing(2) // the join lists the folder; the sync after it is the next listing
    await button(pd, 'Combine')
    await pd.waitForSelector('.sync-setting .sync-msg p')
    assert.deepEqual(await msgLines(pd), [
      'This computer has joined the Drive notebook. Drive’s pages arrive here, and the two notebooks are combined, once sync finishes.',
      'Your pages were backed up first: “Before combining notebooks” in Backups.',
      'If you restore that backup while this computer syncs with Drive (or is paused), the restore reaches every computer that syncs with this notebook, not just this one.',
      'Sync hasn’t finished yet: Google Drive answered 503. Duckbook keeps trying.',
    ])
    assert.equal((await docOf(d.base, 'day:2026-10-28'))!.value.grateful, '', 'Drive’s page is not on this computer yet')
    await shot(pd, 'sync-states-07b-combine-interrupted')
    await syncNowButton(pd)
    await helpIs(pd, /^Synced/)
    assert.match((await docOf(d.base, 'day:2026-10-28'))!.value.grateful, /^synthetic gratitude from A/, 'after the sync, both notebooks are combined here')
    console.log('ok - an interrupted combine does not claim the notebooks are combined')
    await pd.close()
    await pb.bringToFront()

    // ── Drive is out and an edit waits a while: the header offers Retry, and Retry clears it.
    google.setDown(true)
    await typeInto(pb, gratitude, ', and B offline')
    await headerSync(pb, 'retry', 'Saved on this computer, not yet in DriveRetry')
    await shot(pb, 'sync-states-08-header-retry')
    google.setDown(false)
    await settledClick(pb, '.topbar .sync-status button')
    await headerSync(pb, null)
    console.log('ok - header: Retry while Drive is out, quiet again once synced')

    // ── Sign out, Google refusing to revoke: said plainly, with what to do; sync is paused, not forgotten.
    // An upload is under way when Sign out is pressed: Stopping… shows until it has finished.
    google.setRevokeStatus(500)
    await closeSettings(pb)
    const releaseB = google.holdUploads()
    await typeInto(pb, gratitude, ', and B signing out')
    for (let i = 0; i < 200 && google.uploadsWaiting() === 0; i++) await sleep(50)
    assert.equal(google.uploadsWaiting(), 1, 'an upload is under way')
    await openData(pb)
    await button(pb, 'Sign out')
    await helpIs(pb, 'Stopping sync… the transfer under way finishes first.')
    releaseB()
    await pb.waitForSelector('[data-sync-signout="not-revoked"]')
    assert.equal(await pb.$eval('[data-sync-signout]', (e) => e.textContent), 'Signed out on this computer, but Google didn’t confirm that duckbook’s access was revoked. You can remove it yourself in your Google Account, under Third-party connections (myaccount.google.com/permissions).')
    await helpIs(pb, 'Paused on this computer. Sign in to turn sync back on.')
    await shot(pb, 'sync-states-09-signed-out-not-revoked')
    await button(pb, 'Sign in')
    await approve(pb)
    await helpIs(pb, PAUSED)
    await toggleSync(pb)
    await helpIs(pb, /^Synced/)
    google.setRevokeStatus(200)
    await button(pb, 'Sign out')
    await pb.waitForSelector('[data-sync-signout="revoked"]')
    assert.equal(await pb.$eval('[data-sync-signout]', (e) => e.textContent), 'Signed out on this computer. Google access for duckbook was revoked.')
    await shot(pb, 'sync-states-10-signed-out-revoked')
    console.log('ok - Sign out tells revoked from not revoked, and keeps the notebook paused')

    // ── This page facing a server still running a build from before pausing (no syncApi in its
    // answers): sync says to restart and offers no controls, while pages can still be edited.
    const po = await browser.newPage()
    await po.evaluateOnNewDocument(() => {
      localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus']))
      const real = window.fetch.bind(window)
      const calls: string[] = ((window as unknown as { syncCalls: string[] }).syncCalls = [])
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.includes('/api/sync')) calls.push(`${(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()} ${new URL(url, location.href).pathname}`)
        const res = await real(input, init)
        if (!url.includes('/api/sync')) return res
        const body = await res.clone().json().catch(() => null)
        if (!body || typeof body !== 'object') return res
        delete (body as { syncApi?: number }).syncApi
        return new Response(JSON.stringify(body), { status: res.status, headers: res.headers })
      }
    })
    await po.setViewport({ width: 1440, height: 900 })
    po.on('pageerror', (e) => errors.push(String(e)))
    await po.goto(`${a.base}/#/day/2026-10-29`)
    await po.waitForSelector('.day-page')
    await openData(po)
    await helpIs(po, 'duckbook was updated, but its background server still runs the old sync. Open Duckbook again (desktop shortcut or Duckbook.cmd) to restart it; sync settings come back then. Your pages can still be edited.')
    assert.equal(await po.$('.sync-setting input[role="switch"]'), null, 'no switch')
    assert.equal(await po.$('button[aria-label="Sync now"]'), null, 'no Sync now')
    assert.equal(await po.$('xpath/.//button[normalize-space(.)="Sign out"]'), null, 'no Sign out')
    await shot(po, 'sync-states-11-old-server')
    await closeSettings(po)
    await po.click(gratitude)
    await po.keyboard.type('synthetic, edited facing an old server')
    await po.waitForSelector('[data-save="saved"]')
    console.log('ok - facing an older server, sync asks for a restart and editing still works')

    // ── The header and window focus meet the same server. Its sign-in has ended and an edit waits (as
    // when Reconnect would be offered): the page must not sign in, set up or sync against a server that
    // does not check the Drive before sending. It points at Settings, which says to restart.
    const sentBefore = google.driveOf('other').size
    google.expire('other')
    await po.click(gratitude)
    await po.keyboard.type(' and again, with the sign-in ended')
    await po.waitForSelector('[data-save="saved"]')
    await headerSync(po, 'restart', 'Saved on this computer, not yet in DriveSync settings')
    await shot(po, 'sync-states-12-header-old-server')
    await settledClick(po, '.topbar .sync-status button')
    await po.waitForSelector('.sync-setting')
    await helpIs(po, /^duckbook was updated, but its background server still runs the old sync\./)
    await closeSettings(po)
    for (let i = 0; i < 3; i++) {
      await po.evaluate(() => window.dispatchEvent(new Event('focus')))
      await sleep(300)
    }
    const calls = await po.evaluate(() => (window as unknown as { syncCalls: string[] }).syncCalls)
    assert.deepEqual(calls.filter((c) => c.startsWith('POST') && /\/api\/sync\/(now|connect|join)$/.test(c)), [], 'no sync, sign-in or setup was asked of the older server')
    assert.equal(google.driveOf('other').size, sentBefore, 'nothing was sent to Drive')
    console.log('ok - facing an older server, the header and window focus ask for a restart and send nothing')

    // ── A server that really answers sync level 2 (the build before the Drive checks on every sync):
    // a proxy in front of A that reports level 2 and records what reaches it. The current page must not
    // sign in, set up or sync through it, and says to restart.
    const level2 = await levelProxy(a.base, 2)
    const pl = await open(level2.base)
    await pl.click(gratitude)
    await pl.keyboard.type(' and once more, through a level 2 server')
    await pl.waitForSelector('[data-save="saved"]')
    await headerSync(pl, 'restart', 'Saved on this computer, not yet in DriveSync settings')
    await settledClick(pl, '.topbar .sync-status button')
    await pl.waitForSelector('.sync-setting')
    await helpIs(pl, /^duckbook was updated, but its background server still runs the old sync\./)
    await closeSettings(pl)
    for (let i = 0; i < 3; i++) {
      await pl.evaluate(() => window.dispatchEvent(new Event('focus')))
      await sleep(300)
    }
    assert.ok(level2.seen.some((r) => r === 'GET /api/sync'), 'the page did look at the sync status')
    assert.deepEqual(level2.seen.filter((r) => /^POST \/api\/sync\/(now|connect|join|inspect)$/.test(r)), [], 'no sync, sign-in or setup reached the level 2 server')
    assert.equal(google.driveOf('other').size, sentBefore, 'nothing was sent to Drive')
    await pl.close()
    await level2.stop()
    console.log('ok - facing a server that reports sync level 2, the page asks for a restart and sends nothing')

    // ── The same on a computer that never joined, signed in, with pages of its own and a notebook in
    // Drive: none of the ways to join (Combine among them) is offered, so none can run without its backup.
    const api = (method: string, url: string, body?: unknown) =>
      fetch(`${c.base}${url}`, { method, headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json() as Promise<any>)
    await api('PUT', '/api/docs', { changes: [{ key: 'day:2026-10-30', baseRev: 0, value: { grateful: 'synthetic page only on C', tasks: [], notes: '', sentence: '' } }] })
    assert.equal(await google.approve((await api('POST', '/api/sync/connect')).authUrl), 200)
    assert.deepEqual(brief(await api('POST', '/api/sync/inspect')), { hasNotebook: true, localPages: 1 })
    await po.goto(`${c.base}/#/day/2026-10-30`)
    await po.waitForSelector('.day-page')
    await openData(po)
    await helpIs(po, /^duckbook was updated, but its background server still runs the old sync\./)
    await sleep(500)
    for (const label of ['Combine both instead', 'Combine', 'Use Drive’s notebook', 'Use it here', 'Start syncing', 'Connect', 'Sign out']) assert.equal(await po.$(`xpath/.//button[normalize-space(.)="${label}"]`), null, `no ${label}`)
    assert.equal((await api('GET', '/api/sync')).joined, null, 'C did not join')
    console.log('ok - facing an older server, a computer that never joined gets no way to join or combine')

    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    await a.stop()
    await b.stop()
    await c.stop()
    await d.stop()
    await google.stop()
    for (const x of [a.dataDir, b.dataDir, c.dataDir, d.dataDir]) fs.rmSync(x, { recursive: true, force: true })
  }
}

main().catch((e) => {
  console.error('FAILED:', e)
  process.exit(1)
})
