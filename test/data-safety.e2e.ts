// Settings > Data in a browser: a backup from an older version restores and the pages on screen follow;
// "Back up now" and "Export JSON" refuse while an edit is unsaved, like restore and import do.
// Synthetic data, a temp data dir and a free port only.
// Run: npx vite build && node test/data-safety.e2e.ts
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { Store } from '../server/db.ts'
import { API_LEVEL } from '../src/lib/schema.ts'

const DAY = '2026-10-19'
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-data-safety-e2e-'))
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// A backup holding pages as an older version wrote them: settings from before page locks, stars and add-on tabs.
{
  const store = new Store(dataDir)
  const now = new Date().toISOString()
  const put = store.db.prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, ?, ?)')
  put.run('settings', JSON.stringify({ ink: 'serif', focusMin: 25, breakMin: 5, modules: { focusMap: false, contacts: false, holidays: false, disc: false }, monthSize: 15 }), 1, now)
  put.run(`day:${DAY}`, JSON.stringify({ grateful: '', tasks: [], notes: '', sentence: 'synthetic words from the older backup', laterField: { synthetic: true }, 'day-map': { '2026-10': 1 } }), 2, now)
  store.setMeta('rev_counter', 2)
  store.createBackup('manual')
  store.putDocs([{ key: `day:${DAY}`, baseRev: 2, value: { grateful: '', tasks: [], notes: '', sentence: 'synthetic words typed after it' } }])
  store.close()
}

const probe = net.createServer()
await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
const PORT = (probe.address() as net.AddressInfo).port
await new Promise<void>((resolve, reject) => probe.close((e) => (e ? reject(e) : resolve())))
const BASE = `http://localhost:${PORT}`
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_DATA_DIR: dataDir, DUCKBOOK_PORT: String(PORT) }, stdio: 'ignore' })
for (let i = 0; ; i++) {
  if (server.exitCode !== null) throw new Error('test server exited before becoming healthy')
  try {
    if ((await fetch(`${BASE}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
  } catch {}
  if (i > 50) throw new Error('test server did not start')
  await sleep(100)
}

const api = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(BASE + url, { method, headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json()
}
const backupCount = async () => ((await api('GET', '/api/backups')) as { backups: unknown[] }).backups.length
const sentence = (page: Page) => page.$eval('.page-foot textarea', (e) => (e as HTMLTextAreaElement).value)
const settingsSay = (page: Page, text: string) => page.waitForFunction((t) => document.querySelector('.settings')?.textContent?.includes(t), { timeout: 5000 }, text)
const button = async (page: Page, label: string) => (await page.waitForSelector(`xpath/.//button[normalize-space(.)="${label}"]`))!
async function openData(page: Page) {
  await page.click('button[aria-label="Settings"]')
  await page.waitForSelector('.settings')
  await (await page.waitForSelector('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Data"]'))!.click()
}
async function closeSettings(page: Page) {
  await page.click('button[aria-label="Close settings"]')
  await page.waitForFunction(() => !document.querySelector('.settings'))
}

const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1440, height: 900 } })
const errors: string[] = []
try {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus']))
    // Count downloads the export starts instead of saving files.
    const w = window as unknown as { downloads: number }
    w.downloads = 0
    URL.createObjectURL = () => (w.downloads++, 'blob:counted')
    URL.revokeObjectURL = () => {}
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${BASE}/#/day/${DAY}`)
  await page.waitForSelector('.page-foot textarea')
  assert.equal(await sentence(page), 'synthetic words typed after it')

  // 1. Restore the older version's backup: success is reported and the page on screen is the restored one.
  await openData(page)
  await (await page.waitForSelector('.sd-backups'))!.click()
  await page.click('.backup-list li:last-child .restore-open')
  await (await button(page, 'Restore')).click()
  try {
    await settingsSay(page, 'Restored and verified')
    await settingsSay(page, 'Kept 1 item this version can’t show.')
    await settingsSay(page, 'Set aside 1 value it can’t keep in place; the export includes them.')
  } catch (e) {
    console.log(`  Settings said: ${await page.evaluate(() => document.querySelector('.settings')?.textContent ?? '(closed)')}`)
    throw e
  }
  await closeSettings(page)
  assert.equal(await sentence(page), 'synthetic words from the older backup')
  console.log('ok - a backup from an older version restores, says so and what it kept, and the page shows it')

  // 6. An edit that cannot be saved (the page moved on elsewhere, too far back to merge).
  const cur = ((await api('GET', '/api/data')) as { docs: { key: string; rev: number; value: object }[] }).docs.find((d) => d.key === `day:${DAY}`)!
  let rev = cur.rev
  for (let i = 0; i < 25; i++) rev = ((await api('PUT', '/api/docs', { changes: [{ key: cur.key, baseRev: rev, value: { ...cur.value, notes: `outside edit ${i}` } }] })) as { revs: Record<string, number> }).revs[cur.key]
  await page.click('.page-foot textarea', { count: 3 })
  await page.keyboard.type('unsaved synthetic words')
  await page.waitForSelector('.save-status.is-conflict', { timeout: 5000 })
  const before = await backupCount()
  await openData(page)
  await (await button(page, 'Back up now')).click()
  await settingsSay(page, 'aren’t saved yet')
  assert.equal(await backupCount(), before, 'no backup taken without the unsaved edit')
  assert.ok(!(await page.evaluate(() => document.querySelector('.settings')!.textContent!.includes('Backup saved and verified'))))
  await (await button(page, 'Export JSON')).click()
  await sleep(500)
  assert.equal(await page.evaluate(() => (window as unknown as { downloads: number }).downloads), 0, 'no export without the unsaved edit')
  await closeSettings(page)
  assert.equal(await sentence(page), 'unsaved synthetic words', 'the edit is still on screen')
  console.log('ok - Back up now and Export JSON refuse while an edit is unsaved; the edit stays')

  await (await page.waitForSelector('xpath/.//button[contains(., "Keep this tab")]'))!.click()
  await page.waitForSelector('[data-save="saved"]', { timeout: 5000 })
  await openData(page)
  await (await button(page, 'Back up now')).click()
  await settingsSay(page, 'Backup saved and verified')
  assert.equal(await backupCount(), before + 1)
  await (await button(page, 'Export JSON')).click()
  await page.waitForFunction(() => (window as unknown as { downloads: number }).downloads === 1, { timeout: 5000 })
  console.log('ok - once saved, both work')
  const after = ((await api('GET', '/api/data')) as { docs: { key: string; value: Record<string, unknown> }[] }).docs.find((d) => d.key === `day:${DAY}`)!.value
  assert.equal(after.sentence, 'unsaved synthetic words')
  assert.deepEqual(after.laterField, { synthetic: true }, 'edits made in the browser keep the field it cannot show')
  console.log('ok - typing on the page and keeping this tab\'s version leave the unknown field in place')

  // 7. "Keep this tab's" over a month a newer build grew to four goals, one with a field this version
  // does not know. That month cannot be saved over; the other page in the same save still is, the
  // banner says so plainly, nothing retries in a loop, and "Use the saved version" leads out.
  const MONTH = 'month:2026-10'
  const goal = (text: string) => ({ text, done: false })
  let mrev = ((await api('PUT', '/api/docs', { changes: [{ key: MONTH, baseRev: 0, value: { theme: 'synthetic theme', goals: [goal(''), goal(''), goal('')], cells: {}, moods: {}, notes: '' } }] })) as { revs: Record<string, number> }).revs[MONTH]
  await page.goto(`${BASE}/#/month/${DAY}`)
  await page.waitForSelector('.theme-input')
  for (let i = 0; i < 25; i++) {
    const goals = i < 24 ? [goal(''), goal(''), goal('')] : [goal(''), goal(''), goal(''), { ...goal('a fourth goal'), future: 'from a newer build' }]
    mrev = ((await api('PUT', '/api/docs', { changes: [{ key: MONTH, baseRev: mrev, value: { theme: `outside theme ${i}`, goals, cells: {}, moods: {}, notes: '' } }] })) as { revs: Record<string, number> }).revs[MONTH]
  }
  // Every save the tab sends from here on, with what came back, printed if anything below fails.
  const trace: string[] = []
  const note = (s: string) => trace.push(`${new Date().toISOString().slice(17, 23)} ${s}`)
  page.on('response', async (res) => {
    const req = res.request()
    if (req.method() !== 'PUT' || !req.url().endsWith('/api/docs')) return
    const body = JSON.parse(req.postData() ?? '{}') as { force?: boolean; changes?: { key: string; baseRev: number; value: Record<string, unknown> }[] }
    const sentPages = (body.changes ?? []).map((c) => `${c.key}@${c.baseRev}${c.key.startsWith('day:') ? ` "${String(c.value.sentence)}"` : ''}`).join(', ')
    const got = (await res.json().catch(() => ({}))) as { revs?: Record<string, number>; refused?: string[]; merged?: Record<string, unknown>; error?: string; conflicts?: { key: string }[] }
    note(`PUT force=${!!body.force} [${sentPages}] -> ${res.status()} revs=${JSON.stringify(got.revs ?? {})} merged=${JSON.stringify(Object.keys(got.merged ?? {}))} refused=${JSON.stringify(got.refused ?? [])}${got.conflicts ? ` conflicts=${JSON.stringify(got.conflicts.map((c) => c.key))}` : ''}${got.error ? ` error="${got.error}"` : ''}`)
  })
  const tabState = async (label: string) => note(`${label}: save=${await page.evaluate(() => document.querySelector('[data-save]')?.getAttribute('data-save'))} day field="${await page.$eval('.page-foot textarea', (e) => (e as HTMLTextAreaElement).value).catch(() => '(not shown)')}" banner="${await page.evaluate(() => [...document.querySelectorAll('.banner')].map((b) => b.textContent).join(' | '))}"`)
  await page.click('.theme-input', { count: 3 })
  await page.keyboard.type('theme typed in this tab')
  await page.waitForSelector('.save-status.is-conflict', { timeout: 5000 })
  await page.goto(`${BASE}/#/day/${DAY}`)
  await page.waitForSelector('.page-foot textarea')
  await page.click('.page-foot textarea', { count: 3 })
  await page.keyboard.type('typed while the month waits')
  await tabState('before "Keep this tab\'s"')
  let puts = 0
  page.on('request', (r) => void (r.method() === 'PUT' && r.url().endsWith('/api/docs') && puts++))
  const keep = (await page.waitForSelector('xpath/.//button[contains(., "Keep this tab")]'))!
  // Where the button is, and what a click at its centre would hit, just before clicking.
  const where = async () => {
    const box = await keep.boundingBox()
    const under = box ? await page.evaluate((x, y) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${String(e.className).slice(0, 40)}` : 'outside the window' }, box.x + box.width / 2, box.y + box.height / 2) : 'no box'
    return `button at y=${box ? Math.round(box.y) : '?'} scrollY=${await page.evaluate(() => Math.round(window.scrollY))} under its centre: ${under}`
  }
  note(`before click: ${await where()}`)
  await page.evaluate(() => {
    const w = window as unknown as { clicked: string[] }
    w.clicked = []
    document.addEventListener('click', (e) => w.clicked.push(`${(e.target as Element).tagName}.${String((e.target as Element).className).slice(0, 40)} "${(e.target as Element).textContent?.slice(0, 30)}"`), { capture: true })
  })
  // Typing on the sentence line scrolls the page and the banner off screen. A person scrolls up to it;
  // a click by screen position while the page is still moving can land elsewhere.
  await page.evaluate(() => window.scrollTo(0, 0))
  await keep.click()
  const clicked = await page.evaluate(() => (window as unknown as { clicked: string[] }).clicked)
  note(`clicked: ${JSON.stringify(clicked)}`)
  assert.ok(clicked.some((c) => c.includes('Keep this tab')), `the click reached the button (${await where()})`)
  const banner = () => page.evaluate(() => [...document.querySelectorAll('.banner')].map((b) => b.textContent).join(' | '))
  const storedNow = async () => new Map(((await api('GET', '/api/data')) as { docs: { key: string; value: Record<string, unknown> }[] }).docs.map((d) => [d.key, d.value]))
  try {
    await page.waitForFunction(() => document.body.textContent!.includes('newer version of duckbook'), { timeout: 10_000 })
    for (let t = 0; t < 10_000 && (await storedNow()).get(`day:${DAY}`)!.sentence !== 'typed while the month waits'; t += 200) await sleep(200)
    // Settled: nothing more may be sent on its own (a retry loop would keep sending).
    const settled = puts
    await sleep(4000)
    await tabState('settled')
    const said = await banner()
    const stored = await storedNow()
    note(`stored day sentence="${String(stored.get(`day:${DAY}`)!.sentence)}" month goals=${(stored.get(MONTH)!.goals as unknown[]).length}`)
    console.log(`  after "Keep this tab's": ${puts} save requests; banner: ${said}`)
    assert.equal(stored.get(`day:${DAY}`)!.sentence, 'typed while the month waits', 'the other page in the batch is saved')
    assert.match(said, /changed by a newer version of duckbook/)
    assert.doesNotMatch(said, /goals\.|month:/, 'no internal path')
    assert.equal(puts, settled, 'no retries')
    assert.ok(puts <= 2, `${puts} save requests`)
    assert.equal((stored.get(MONTH)!.goals as unknown[]).length, 4, 'the newer month is untouched')
  } catch (e) {
    await tabState('on failure').catch(() => {})
    console.log(`  trace:\n    ${trace.join('\n    ')}`)
    throw e
  }
  if (process.env.DATA_SAFETY_TRACE) console.log(`  trace:\n    ${trace.join('\n    ')}`)
  // Typed on another day just before choosing the saved version (inside the save delay): that text stays.
  const OTHER = '2026-10-20'
  await page.goto(`${BASE}/#/day/${OTHER}`)
  await page.waitForSelector('.page-foot textarea')
  await page.click('.page-foot textarea', { count: 3 })
  await page.keyboard.type('typed on another day')
  await page.evaluate(() => window.scrollTo(0, 0))
  await (await page.waitForSelector('xpath/.//button[contains(., "Use the saved version")]'))!.click()
  await page.waitForSelector('[data-save="saved"]', { timeout: 5000 })
  assert.doesNotMatch(await banner(), /newer version/)
  assert.equal(await sentence(page), 'typed on another day', 'still on screen')
  const afterUse = await storedNow()
  assert.equal(afterUse.get(`day:${OTHER}`)?.sentence, 'typed on another day', 'and saved')
  assert.equal((afterUse.get(MONTH)!.goals as unknown[]).length, 4, 'the refused month is the saved one')
  await page.goto(`${BASE}/#/month/${DAY}`)
  await page.waitForSelector('.theme-input')
  assert.equal(await page.$eval('.theme-input', (e) => (e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement ? e.value : (e.querySelector('textarea, input') as HTMLTextAreaElement | null)?.value)), 'outside theme 24', 'and the month on screen is the saved one')
  console.log('ok - a month a newer duckbook changed is refused alone and plainly, without a loop, and "Use the saved version" leads out, keeping other pages\' edits')

  // 8. A newer device adds a goal carrying a field it alone knows; this tab, with three goals and a copy
  // one revision behind, types only into the theme. The save merges: the theme is kept, and so is the goal.
  const GROW = 'month:2026-12'
  const growDay = '2026-12-07'
  let grev = ((await api('PUT', '/api/docs', { changes: [{ key: GROW, baseRev: 0, value: { theme: 'december', goals: [goal(''), goal(''), goal('')], cells: {}, moods: {}, notes: '' } }] })) as { revs: Record<string, number> }).revs[GROW]
  await page.goto(`${BASE}/#/month/${growDay}`)
  // Load the month as it is now, so this tab's copy is that revision.
  await page.reload()
  await page.waitForSelector('.theme-input')
  grev = ((await api('PUT', '/api/docs', { changes: [{ key: GROW, baseRev: grev, value: { theme: 'december', goals: [goal(''), goal(''), goal(''), { ...goal('a fourth goal'), future: 'from a newer build' }], cells: {}, moods: {}, notes: '' } }] })) as { revs: Record<string, number> }).revs[GROW]
  await page.click('.theme-input', { count: 3 })
  await page.keyboard.type('december theme typed here')
  let grown: Record<string, unknown> | undefined
  for (let t = 0; t < 10_000; t += 200) {
    grown = (await storedNow()).get(GROW)
    if (grown?.theme === 'december theme typed here') break
    await sleep(200)
  }
  assert.equal(grown?.theme, 'december theme typed here', `the theme is saved (banner: ${await banner()})`)
  assert.deepEqual((grown!.goals as Record<string, unknown>[])[3], { ...goal('a fourth goal'), future: 'from a newer build' }, 'the newer goal and its field stay')
  assert.doesNotMatch(await banner(), /newer version|Not saved/)
  console.log('ok - typing the theme on a month a newer device gave a fourth goal merges, keeping that goal and its field')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.kill()
  await sleep(300)
  fs.rmSync(dataDir, { recursive: true, force: true })
}
