// Page-lock browser checks use a throwaway local server, a temporary data directory and synthetic pages only.
// Run after `npm run build`; E2E_SHOTS may name a folder for screenshots.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { addDays, monthKeyOf, todayKey, weekStart } from '../src/lib/date.ts'
import { API_LEVEL } from '../src/lib/schema.ts'

const browserPath = process.env.CHROME_PATH ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-page-lock-e2e-'))
const shots = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'duckbook-page-lock-shots')
fs.mkdirSync(shots, { recursive: true })
const reservation = net.createServer()
await new Promise<void>((resolve) => reservation.listen(0, '127.0.0.1', resolve))
const port = (reservation.address() as net.AddressInfo).port
await new Promise<void>((resolve, reject) => reservation.close((e) => e ? reject(e) : resolve()))
assert.ok(![5317, 5481].includes(port))
const base = `http://localhost:${port}`
const headers = { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }
const server: ChildProcess = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_PORT: String(port), DUCKBOOK_DATA_DIR: dataDir }, stdio: 'ignore' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1440, height: 960 } })
const today = todayKey()
const currentWeek = weekStart(today)
const previousWeek = addDays(currentWeek, -7)
const yesterday = addDays(today, -1)
const twoDaysAgo = addDays(today, -2)
const previousMonthDate = addDays(`${monthKeyOf(today)}-01`, -1)
const previousMonth = monthKeyOf(previousMonthDate)
const noteWithColumns = 'Synthetic notes above.\n\n||| block rows=3 at=45\nLeft column note.\n|||\nRight column note.\n||| end\nSynthetic notes below.'
const fixture = (photo: string) => ({
  version: 1,
  settings: { ink: 'serif', focusMin: 1, breakMin: 5, modules: { focusMap: true, contacts: false, holidays: true, disc: false }, autoLockPast: false },
  focus: { ideas: [{ id: 'synthetic-idea', text: 'Synthetic planned idea', x: null, y: null, status: 'idea', date: null, createdAt: '2026-01-01T00:00:00.000Z' }] },
  days: {
    [today]: { grateful: 'Synthetic gratitude', tasks: [{ id: 'today-task', text: 'Synthetic day task', estimate: 2, pomos: 1, done: false, weekTaskId: 'week-task' }], notes: noteWithColumns, sentence: 'Synthetic day sentence', starred: true, photos: [{ full: photo, thumb: photo, w: 8, h: 6 }] },
    [yesterday]: { grateful: '', tasks: [{ id: 'yesterday-task', text: 'Synthetic pencil task', estimate: 1, pomos: 0, done: false }], notes: '', sentence: '' },
    [twoDaysAgo]: { grateful: 'Synthetic past day without an override', tasks: [], notes: '', sentence: '' },
  },
  weeks: {
    [currentWeek]: { goal: 'Synthetic weekly goal', notes: 'Synthetic weekly notes', selfCare: '', tasks: [{ id: 'week-task', text: 'Synthetic weekly task', q: 'A', done: false, ideaId: 'synthetic-idea' }], habits: [{ id: 'habit-1', name: 'Synthetic habit', days: [false, false, false, false, false, false, false] }], reflection: { checkin: 'Synthetic reflection', success: '', lesson: '', future: '', more: 'Synthetic more reflection', reviewed: false } },
    [previousWeek]: { goal: '', notes: '', selfCare: 'Synthetic prior self-care', tasks: [{ id: 'prior-task', text: 'Synthetic prior task', q: 'B', done: false }], habits: [], reflection: { checkin: '', success: '', lesson: '', future: '', more: '', reviewed: false } },
  },
  months: {
    [monthKeyOf(today)]: { theme: 'Synthetic monthly theme', goals: [{ text: 'Synthetic monthly goal', done: false }], cells: { [today]: 'Synthetic calendar note' }, moods: {}, notes: 'Synthetic month notes' },
    [previousMonth]: { theme: '', goals: [], cells: {}, moods: {}, notes: '' },
  },
  spans: { spans: [{ id: 'synthetic-span', start: today, end: addDays(today, 2), text: 'Synthetic span note', at: today }] },
})

async function api<T = any>(route: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const response = await fetch(`${base}${route}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const json = await response.json()
  assert.equal(response.ok, true, `${method} ${route}: ${JSON.stringify(json)}`)
  return json as T
}
async function doc(key: string) {
  const data = await api<{ docs: { key: string; value: any }[] }>('/api/data')
  return data.docs.find((x) => x.key === key)?.value
}
async function waitForDoc(key: string, match: (value: any) => boolean) {
  let last: unknown
  for (let i = 0; i < 80; i++) {
    const value = await doc(key)
    last = value
    if (value && match(value)) return value
    await sleep(100)
  }
  assert.fail(`Timed out waiting for ${key}; last value: ${JSON.stringify(last)}`)
}
async function visit(page: Page, view: string, date = today) {
  await page.goto(`${base}/#/${view}/${date}`)
  await page.waitForSelector(view === 'day' ? '.day-page' : view === 'week' ? '.week-plan' : view === 'reflect' ? '.reflect' : view === 'month' ? '.month-left' : '.focus-sheet')
  await sleep(100)
}
async function lockMenuItem(page: Page) {
  if (!(await page.$('.page-menu-pop'))) await page.click('button[aria-label="Page actions"]')
  await page.waitForSelector('.page-menu-pop .page-menu-item')
  const items = await page.$$('.page-menu-pop .page-menu-item[role="menuitemcheckbox"]')
  for (const item of items) {
    const text = await item.evaluate((e) => e.textContent ?? '')
    if (text.includes('Lock page') || text.includes('Unlock page')) return item
  }
  assert.fail('page actions menu does not contain the page lock action')
}
async function assertLockState(page: Page, locked: boolean, message: string) {
  const item = await lockMenuItem(page)
  assert.equal(await item.evaluate((e) => e.getAttribute('aria-checked') === 'true'), locked, message)
  await page.keyboard.press('Escape')
}
function lockDocKey(page: Page) {
  const [view, date] = new URL(page.url()).hash.slice(2).split('/')
  if (view === 'day') return `day:${date}`
  if (view === 'week' || view === 'reflect') return `week:${weekStart(date)}`
  return `month:${monthKeyOf(date)}`
}
async function setLocked(page: Page, locked: boolean) {
  await page.evaluate(() => window.scrollTo(0, 0))
  await sleep(80)
  const item = await lockMenuItem(page)
  const before = await item.evaluate((e) => e.getAttribute('aria-checked') === 'true')
  if (before !== locked) {
    await item.click()
    await waitForDoc(lockDocKey(page), (d) => d.locked === locked)
  } else await page.keyboard.press('Escape')
  if (locked) await page.waitForSelector('.page-lock-indicator[aria-label="This page is locked"]')
}
async function shot(page: Page, name: string) {
  await sleep(180)
  await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` })
}
/** Picks a day in the open date picker, paging forward as a person would when it is past the month shown. */
async function pickDay(page: Page, date: string) {
  await page.waitForSelector('.dp')
  for (let i = 0; i < 2 && !(await page.$(`.dp-day[data-date="${date}"]`)); i++) {
    const shown = await page.$eval('.dp', (e) => (e as HTMLElement).dataset.month)
    await page.click('.dp-nav[aria-label="Next month"]')
    await page.waitForFunction((m) => (document.querySelector('.dp') as HTMLElement | null)?.dataset.month !== m, {}, shown)
  }
  await page.click(`.dp-day[data-date="${date}"]`)
}
async function setAutoLock(page: Page, on: boolean) {
  await page.click('button[aria-label="Settings"]')
  await page.waitForSelector('.settings')
  await page.click('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Planning"]')
  const selector = 'input[aria-label="Lock past days, weeks and months"]'
  if (await page.$eval(selector, (x) => (x as HTMLInputElement).checked) !== on) await page.click(selector)
  await page.waitForFunction((want) => (document.querySelector('input[aria-label="Lock past days, weeks and months"]') as HTMLInputElement)?.checked === want, { timeout: 3000 }, on)
  await waitForDoc('settings', (s) => s.autoLockPast === on)
  await shot(page, on ? 'settings-auto-lock-on' : 'settings-auto-lock-off')
  await page.click('button[aria-label="Close settings"]')
}

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
    } catch {}
    if (server.exitCode !== null) throw new Error('Synthetic server exited before becoming ready')
    if (i === 59) throw new Error('Synthetic server did not start')
    await sleep(100)
  }
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus'])))
  await visit(page, 'day')
  const photo = await page.evaluate(async (apiLevel) => {
    const canvas = new OffscreenCanvas(8, 6)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#c7d7d1'
    ctx.fillRect(0, 0, 8, 6)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
    const response = await fetch('/api/photos', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(apiLevel), 'Content-Type': 'image/jpeg' }, body: blob })
    if (!response.ok) throw new Error(`photo fixture upload failed: ${response.status}`)
    return ((await response.json()) as { id: string }).id
  }, API_LEVEL)
  const imported = await api('/api/import', { data: fixture(photo), source: 'file', replace: true })
  assert.ok(imported)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
  await visit(page, 'day')

  assert.equal(await page.$('.page-lock-control'), null, 'the page header has no standalone lock button')
  await page.click('button[aria-label="Page actions"]')
  const menuLock = await lockMenuItem(page)
  assert.equal(await menuLock.evaluate((e) => e.textContent?.includes('Lock page')), true)
  assert.equal(await menuLock.evaluate((e) => e.getAttribute('aria-checked')), 'false')
  await shot(page, 'day-menu-lock-action')
  await page.keyboard.press('Escape')
  console.log('ok - the Day page menu shows a checked lock action, with no standalone header button')

  // Auto-lock follows each unit boundary, leaves the current units open, and an explicit unlock wins.
  const defaultSetting = await doc('settings')
  assert.equal(defaultSetting.autoLockPast, false)
  await setAutoLock(page, true)
  for (const [view, date] of [['day', today], ['week', today], ['month', today]] as const) {
    await visit(page, view, date)
    await assertLockState(page, false, `${view} current page stays open`)
  }
  await visit(page, 'day', yesterday)
  await setLocked(page, true)
  await setLocked(page, false)
  assert.equal((await waitForDoc(`day:${yesterday}`, (d) => d.locked === false)).locked, false)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
  await page.waitForSelector('.day-page')
  await page.waitForSelector('.note-area .note-editor.ProseMirror')
  await assertLockState(page, false, 'manual unlock persists through reload while automatic lock is on')
  await visit(page, 'week', previousWeek)
  await assertLockState(page, true, 'an ended week auto-locks')
  await visit(page, 'reflect', previousWeek)
  await assertLockState(page, true, 'Reflect shares its week lock')
  await visit(page, 'month', previousMonthDate)
  await assertLockState(page, true, 'a previous month auto-locks')
  await visit(page, 'day', today)
  await setAutoLock(page, false)
  for (const [view, date] of [['day', twoDaysAgo], ['week', previousWeek], ['month', previousMonthDate]] as const) {
    await visit(page, view, date)
    await assertLockState(page, false, `${view} automatic lock turns off`)
  }
  console.log('ok - automatic day, week and month boundaries, off/on, and persistent manual unlock')

  // A page mounted before midnight must use the new local date as soon as auto-lock is enabled.
  const midnightPage = await browser.newPage()
  midnightPage.on('pageerror', (e) => errors.push(String(e)))
  const [clockYear, clockMonth, clockDay] = today.split('-').map(Number)
  await midnightPage.evaluateOnNewDocument((dateParts) => {
    const NativeDate = Date
    let now = new NativeDate(dateParts[0], dateParts[1] - 1, dateParts[2], 23, 59, 30).getTime()
    const FakeDate = new Proxy(NativeDate, {
      construct(target, args) { return Reflect.construct(target, args.length ? args : [now], target) },
      apply() { return new NativeDate(now).toString() },
      get(target, key) { return key === 'now' ? () => now : Reflect.get(target, key, target) },
    })
    Object.defineProperty(window, 'Date', { value: FakeDate })
    ;(window as any).__advanceDuckbookDate = () => { now = new NativeDate(dateParts[0], dateParts[1] - 1, dateParts[2] + 1, 0, 10).getTime() }
  }, [clockYear, clockMonth, clockDay])
  await visit(midnightPage, 'day', today)
  const beforeMidnightEdit = await doc(`day:${today}`)
  await midnightPage.evaluate(() => (window as any).__advanceDuckbookDate())
  await setAutoLock(midnightPage, true)
  await midnightPage.waitForSelector('.page-lock-indicator[aria-label="This page is locked"]')
  assert.equal(await midnightPage.$eval('[aria-label="Today I am grateful for:"]', (x) => (x as HTMLTextAreaElement).readOnly), true, 'the stale Day view locks immediately when auto-lock turns on after midnight')
  await midnightPage.focus('[aria-label="Today I am grateful for:"]')
  await midnightPage.keyboard.type('must remain blocked')
  assert.deepEqual(await doc(`day:${today}`), beforeMidnightEdit, 'the displayed control and store both refuse the post-midnight edit')
  await setAutoLock(midnightPage, false)
  await midnightPage.close()
  console.log('ok - an open Day view rechecks today when auto-lock is enabled across midnight')

  // Date changes and Focus Map moves cannot empty a locked source week or leave the idea date ahead.
  const moveDate = addDays(currentWeek, 14)
  await visit(page, 'week')
  await setLocked(page, true)
  await visit(page, 'day')
  await page.click('.task-row .work-meta .date-chip')
  await pickDay(page, moveDate)
  await page.waitForSelector('.work-meta-error[role="alert"]')
  assert.match(await page.$eval('.work-meta-error', (x) => x.textContent ?? ''), /current planned week is locked/i)
  const focusBeforeMove = await doc('focus')
  assert.equal(focusBeforeMove.ideas.find((i: any) => i.id === 'synthetic-idea').date, null, 'rejected date change keeps the idea date aligned')
  assert.ok((await doc(`week:${currentWeek}`)).tasks.some((t: any) => t.id === 'week-task'), 'the locked source task stays in its week')
  assert.equal((await doc(`day:${today}`)).tasks.find((t: any) => t.id === 'today-task').weekTaskId, 'week-task', 'the linked Day task stays attached')
  await visit(page, 'focus', moveDate)
  const moveAction = await page.$$eval('[data-note="synthetic-idea"] .note-bar button.note-act', (items) => {
    const x = items.find((e) => (e.textContent ?? '').startsWith('Move to')) as HTMLButtonElement
    return { disabled: x.disabled, title: x.getAttribute('title') }
  })
  assert.equal(moveAction.disabled, true)
  assert.match(moveAction.title ?? '', /current planned week is locked/i, 'Move to Wk shows why it is blocked')
  await visit(page, 'week')
  await setLocked(page, false)
  await visit(page, 'week', moveDate)
  await setLocked(page, true)
  await visit(page, 'day')
  await page.click('.task-row .work-meta .date-chip')
  await pickDay(page, moveDate)
  await page.waitForSelector('.work-meta-error[role="alert"]')
  assert.match(await page.$eval('.work-meta-error', (x) => x.textContent ?? ''), /target week is locked/i)
  assert.equal((await doc('focus')).ideas.find((i: any) => i.id === 'synthetic-idea').date, null, 'a date in a locked target week is refused')
  await visit(page, 'focus', moveDate)
  const targetMoveAction = await page.$$eval('[data-note="synthetic-idea"] .note-bar button.note-act', (items) => {
    const x = items.find((e) => (e.textContent ?? '').startsWith('Move to')) as HTMLButtonElement
    return { disabled: x.disabled, title: x.getAttribute('title') }
  })
  assert.equal(targetMoveAction.disabled, true)
  assert.match(targetMoveAction.title ?? '', /target week is locked/i)
  await visit(page, 'week', moveDate)
  await setLocked(page, false)
  console.log('ok - locked source weeks block date-chip and Focus Map moves with a visible reason')

  // Completing the editable copy must update its linked copy even when that other page is locked.
  await visit(page, 'day')
  await setLocked(page, true)
  await visit(page, 'week')
  await page.click('.wtask button[role="checkbox"][aria-label*="Synthetic weekly task"]')
  await waitForDoc(`week:${currentWeek}`, (w) => w.tasks.find((t: any) => t.id === 'week-task')?.done === true)
  assert.equal((await doc(`day:${today}`)).tasks.find((t: any) => t.id === 'today-task').done, true, 'a locked Day still receives the linked completion')
  await visit(page, 'day')
  await setLocked(page, false)
  await visit(page, 'week')
  await setLocked(page, true)
  await visit(page, 'day')
  await page.click('.task-row button[role="checkbox"][aria-label*="Synthetic day task"]')
  await waitForDoc(`day:${today}`, (d) => d.tasks.find((t: any) => t.id === 'today-task')?.done === false)
  assert.equal((await doc(`week:${currentWeek}`)).tasks.find((t: any) => t.id === 'week-task').done, false, 'a locked Week still receives the linked completion')
  await visit(page, 'week')
  await setLocked(page, false)
  console.log('ok - linked task completion updates locked counterpart pages in either direction')

  // Timer completion is a consistency update, so it credits the task even if the Day was locked while it ran.
  await visit(page, 'day')
  const pomosBefore = (await doc(`day:${today}`)).tasks.find((t: any) => t.id === 'today-task').pomos
  await page.click('.task-row button[aria-label="Start a pomodoro"]')
  await page.waitForSelector('.focus-timer[role="dialog"]')
  await page.click('button[title="Make it small (Esc)"]')
  await setLocked(page, true)
  await page.evaluate(() => {
    const w = window as any
    w.__realDateNow = Date.now
    Date.now = () => w.__realDateNow() + 61_000
  })
  await waitForDoc(`day:${today}`, (d) => d.tasks.find((t: any) => t.id === 'today-task').pomos === pomosBefore + 1)
  await page.evaluate(() => { Date.now = (window as any).__realDateNow })
  await page.click('.focus-timer .ft-mini-main')
  await page.click('.focus-timer .pomo-btn.ghost-dark')
  await page.waitForSelector('.focus-timer[role="dialog"]')
  await page.click('.focus-timer .pomo-btn.ghost-dark')
  await setLocked(page, false)
  console.log('ok - a running pomodoro credits its task after the Day is locked')

  // Hold photo decoding, lock the page while it is in flight, and verify the skipped photo is reported.
  await page.evaluate(() => {
    const w = window as any
    w.__originalCreateImageBitmap = window.createImageBitmap.bind(window)
    w.__bitmapStarted = false
    w.__bitmapGate = new Promise<void>((resolve) => { w.__releaseBitmap = resolve })
    window.createImageBitmap = (async (...args: Parameters<typeof createImageBitmap>) => {
      w.__bitmapStarted = true
      await w.__bitmapGate
      return w.__originalCreateImageBitmap(...args)
    }) as typeof createImageBitmap
  })
  const raceImage = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 8; canvas.height = 6
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/png'))
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  })
  await page.evaluate((bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], 'synthetic-race.png', { type: 'image/png' }))
    const input = document.querySelector('.day-photos input[type="file"]') as HTMLInputElement
    Object.defineProperty(input, 'files', { value: transfer.files, configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, raceImage)
  await page.waitForFunction(() => (window as any).__bitmapStarted === true)
  await setLocked(page, true)
  await page.evaluate(() => (window as any).__releaseBitmap())
  await page.waitForSelector('.photo-error[role="alert"]')
  assert.match(await page.$eval('.photo-error', (e) => e.textContent ?? ''), /became locked while the photo was being added/i)
  assert.equal((await doc(`day:${today}`)).photos.length, 1, 'the late upload did not attach to the locked page')
  await page.evaluate(() => { const w = window as any; window.createImageBitmap = w.__originalCreateImageBitmap })
  await setLocked(page, false)
  console.log('ok - a photo upload that finishes after a lock reports that it was not attached')

  // Day: every editing surface is read-only, but photo viewing and copying still work.
  await visit(page, 'day')
  await setLocked(page, true)
  await page.click('button[aria-label="Page actions"]')
  const starAction = await page.$$eval('.page-menu-item', (items) => {
    const item = items.find((e) => e.textContent?.includes('Star this day')) as HTMLButtonElement | undefined
    return item ? { disabled: item.disabled, title: item.title } : null
  })
  assert.deepEqual(starAction, { disabled: true, title: '' }, 'the Day star action is visibly disabled while locked')
  await page.keyboard.press('Escape')
  await shot(page, 'day-locked')
  await waitForDoc(`day:${today}`, (d) => d.locked === true)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
  await page.waitForSelector('.day-page')
  await assertLockState(page, true, 'manual Day lock persists through reload')
  await page.waitForSelector('.note-area .note-editor.ProseMirror')
  const dayBefore = await doc(`day:${today}`)
  const dayState = await page.evaluate(() => ({
    grateful: (document.querySelector('[aria-label="Today I am grateful for:"]') as HTMLTextAreaElement).readOnly,
    sentence: (document.querySelector('[aria-label="My day in one sentence:"]') as HTMLTextAreaElement).readOnly,
    editor: document.querySelector('.note-area .note-editor')?.getAttribute('contenteditable'),
    dividerDisabled: (document.querySelector('.note-area .note-line') as HTMLButtonElement)?.disabled,
    checkDisabled: (document.querySelector('.task-row [role="checkbox"]') as HTMLButtonElement)?.disabled,
    estimates: [...document.querySelectorAll('.task-row .est button')].every((b) => (b as HTMLButtonElement).disabled),
    pomos: [...document.querySelectorAll('.task-row .pomo')].every((b) => (b as HTMLButtonElement).disabled),
    taskAdd: (document.querySelector('.task-add textarea') as HTMLTextAreaElement).readOnly,
    star: (document.querySelector('.day-star') as HTMLButtonElement).disabled,
    pencil: [...document.querySelectorAll('.day-pencil button')].every((b) => (b as HTMLButtonElement).disabled),
    companionHabit: (document.querySelector('.habits-today button') as HTMLButtonElement)?.disabled,
    companionWeekGoal: (document.querySelector('[aria-label="Biggest goal of the week:"]') as HTMLTextAreaElement).readOnly,
    noteText: document.querySelector('.note-area')?.textContent,
  }))
  assert.deepEqual({ ...dayState, noteText: undefined }, { grateful: true, sentence: true, editor: 'false', dividerDisabled: true, checkDisabled: true, estimates: true, pomos: true, taskAdd: true, star: true, pencil: true, companionHabit: true, companionWeekGoal: true, noteText: undefined })
  assert.match(dayState.noteText ?? '', /Left column note\.[\s\S]*Right column note\./, 'column notes remain readable')
  await page.click('.day-photos .polaroid-img')
  await page.waitForSelector('.viewer')
  assert.equal(await page.$eval('.viewer-pencil', (b) => (b as HTMLButtonElement).disabled), true)
  assert.equal(await page.$eval('.viewer-star', (b) => (b as HTMLButtonElement).disabled), true)
  await page.click('.viewer-close')
  assert.equal(await page.$('.day-photos .is-add'), null, 'photo add control is absent while locked')
  assert.equal(await page.$eval('.day-photos .polaroid-x', (b) => (b as HTMLButtonElement).disabled), true)
  await page.click('.day-photos .polaroid-title')
  assert.equal(await page.$('.day-photos input.polaroid-title'), null, 'photo title cannot enter edit mode')
  await page.focus('[aria-label="Today I am grateful for:"]')
  await page.keyboard.down('Control')
  await page.keyboard.press('a')
  await page.keyboard.up('Control')
  await page.keyboard.type('blocked synthetic replacement')
  await page.keyboard.press('Enter')
  assert.deepEqual(await doc(`day:${today}`), dayBefore, 'typing and Enter do not change the locked day')
  await page.evaluate(() => {
    const file = new File(['synthetic image'], 'synthetic.png', { type: 'image/png' })
    const data = new DataTransfer()
    data.items.add(file)
    const photos = document.querySelector('.day-photos')!
    photos.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await sleep(200)
  assert.deepEqual(await doc(`day:${today}`), dayBefore, 'photo drop and paste do not change a locked day')
  const copyStillWorks = await page.evaluate(() => {
    const input = document.querySelector('[aria-label="Today I am grateful for:"]') as HTMLTextAreaElement
    input.focus()
    input.select()
    const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true })
    input.dispatchEvent(event)
    return !event.defaultPrevented && input.value.slice(input.selectionStart, input.selectionEnd) === input.value
  })
  assert.equal(copyStillWorks, true, 'text stays selectable and copying is not blocked')
  await setLocked(page, false)
  assert.equal((await waitForDoc(`day:${today}`, (d) => d.locked === false)).locked, false)
  console.log('ok - locked Day blocks text, columns, tasks, stars, pencil actions and photo edits while reading/copying remains available')

  // Week and Reflect share one page document and one lock.
  await visit(page, 'week')
  await setLocked(page, true)
  await shot(page, 'week-locked')
  await waitForDoc(`week:${currentWeek}`, (w) => w.locked === true)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
  await page.waitForSelector('.week-plan')
  await page.waitForSelector('.week-free.note-editor.ProseMirror')
  await assertLockState(page, true, 'manual Week lock persists through reload')
  const weekBefore = await doc(`week:${currentWeek}`)
  assert.equal(await page.$eval('.week-notes textarea', (x) => (x as HTMLTextAreaElement).readOnly), true)
  assert.equal(await page.$eval('.week-free.note-editor', (x) => x.getAttribute('contenteditable')), 'false')
  assert.equal(await page.$eval('.wtask [role="checkbox"]', (x) => (x as HTMLButtonElement).disabled), true)
  assert.equal(await page.$eval('.grip', (x) => (x as HTMLElement).draggable), false)
  assert.equal(await page.$eval('.add-task textarea', (x) => (x as HTMLTextAreaElement).readOnly), true)
  assert.equal(await page.$eval('.habit-row .habit-dot', (x) => (x as HTMLButtonElement).disabled), true)
  assert.equal(await page.$eval('.pencil-task .pencil-keep', (x) => (x as HTMLButtonElement).disabled), true)
  await visit(page, 'focus', addDays(currentWeek, 14))
  const blockedMove = await page.$$eval('[data-note="synthetic-idea"] .note-bar button.note-act', (items) => {
    const x = items.find((e) => (e.textContent ?? '').startsWith('Move to')) as HTMLButtonElement
    return { disabled: x.disabled, title: x.title }
  })
  assert.equal(blockedMove.disabled, true, 'Focus Map cannot move work out of a locked week')
  assert.match(blockedMove.title, /current planned week is locked/i)
  await visit(page, 'reflect')
  await page.waitForSelector('.reflect .note-editor.ProseMirror')
  assert.equal(await page.$eval('.reflect .note-editor', (x) => x.getAttribute('contenteditable')), 'false')
  assert.equal(await page.$eval('.review-check [role="checkbox"]', (x) => (x as HTMLButtonElement).disabled), true)
  await shot(page, 'reflect-locked')
  await setLocked(page, false)
  assert.equal((await waitForDoc(`week:${currentWeek}`, (w) => w.locked === false)).locked, false)
  await visit(page, 'week')
  await assertLockState(page, false, 'unlocking from Reflect unlocks the Week page')
  assert.deepEqual(await doc(`week:${currentWeek}`), { ...weekBefore, locked: false }, 'week and Reflect controls cannot mutate their document while locked')
  console.log('ok - Week and Reflect share lock state; notes, tasks, drags, habits, pencil and plan picks are blocked')

  // Month: cells, notes, goals, keyboard sizing, span edits, occasions and month photo controls.
  await visit(page, 'month')
  await setLocked(page, true)
  await shot(page, 'month-locked')
  await waitForDoc(`month:${monthKeyOf(today)}`, (m) => m.locked === true)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
  await page.waitForSelector('.month-left')
  await page.waitForSelector('.month-notes.note-editor.ProseMirror')
  await assertLockState(page, true, 'manual Month lock persists through reload')
  const monthBefore = await doc(`month:${monthKeyOf(today)}`)
  assert.equal(await page.$eval('.theme-input', (x) => (x as HTMLTextAreaElement).readOnly), true)
  assert.equal(await page.$eval('.month-notes.note-editor', (x) => x.getAttribute('contenteditable')), 'false')
  assert.equal(await page.$eval('.cal-cell textarea', (x) => (x as HTMLTextAreaElement).readOnly), true)
  assert.equal(await page.$eval('.goals [role="checkbox"]', (x) => (x as HTMLButtonElement).disabled), true)
  assert.equal(await page.$eval('.month-foot button', (x) => (x as HTMLButtonElement).disabled), true)
  const cellSize = await page.$eval('.cal-cell textarea', (x) => getComputedStyle(x).fontSize)
  await page.focus('.cal-cell textarea')
  await page.keyboard.down('Control')
  await page.keyboard.press('BracketLeft')
  await page.keyboard.up('Control')
  assert.equal(await page.$eval('.cal-cell textarea', (x) => getComputedStyle(x).fontSize), cellSize, 'Ctrl+[ cannot resize a locked cell')
  await page.focus('.cal-cell textarea')
  await page.keyboard.type('blocked month edit')
  assert.deepEqual(await doc(`month:${monthKeyOf(today)}`), monthBefore, 'typing cannot change a locked calendar cell')
  await page.evaluate(() => {
    const cells = [...document.querySelectorAll<HTMLElement>('.cal-cell[data-day]')]
    const from = cells[0].querySelector('.cal-num')!
    const to = cells[1].querySelector('.cal-num')!
    const a = from.getBoundingClientRect()
    const b = to.getBoundingClientRect()
    from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 19, clientX: a.x + a.width / 2, clientY: a.y + a.height / 2 }))
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 19, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 }))
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 19, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 }))
  })
  assert.deepEqual(await doc(`month:${monthKeyOf(today)}`), monthBefore, 'dragging calendar dates cannot create a span on a locked Month')
  assert.notEqual(await page.$(`.cal-cell[data-day="${today}"] textarea`), null)
  await page.click(`.cal-cell[data-day="${today}"] .photo-mark`)
  await page.waitForSelector('.viewer')
  assert.equal(await page.$eval('.viewer-pencil', (x) => (x as HTMLButtonElement).disabled), true, 'Month lock also disables photo caption edits')
  assert.equal(await page.$eval('.viewer-star', (x) => (x as HTMLButtonElement).disabled), true, 'Month lock also disables photo stars')
  await page.click('.viewer-close')
  await page.click('.span-label:not(.is-echo)')
  await page.waitForSelector('.span-pop')
  assert.equal(await page.$eval('.span-text', (x) => (x as HTMLTextAreaElement).readOnly), true)
  assert.equal(await page.$eval('.span-date', (x) => (x as HTMLButtonElement).disabled), true)
  assert.equal(await page.$eval('.span-x', (x) => (x as HTMLButtonElement).disabled), true)
  await page.click('.span-pop .span-x').catch(() => {})
  await page.keyboard.press('Escape')
  await page.click('.cal-day-add')
  await page.waitForSelector('.day-card')
  assert.equal(await page.$eval('.day-card-add', (x) => (x as HTMLInputElement).disabled), true)
  await page.click('.day-card-add').catch(() => {})
  assert.match(await page.evaluate(() => location.hash), /^#\/month\//, 'the disabled reminder field cannot trigger page shortcuts')
  assert.deepEqual(await doc(`month:${monthKeyOf(today)}`), monthBefore, 'locked Month resists all attempted edits')
  assert.equal(await page.$eval('.month-spread', (x) => x.classList.contains('is-page-locked')), true)
  await setLocked(page, false)
  assert.equal((await waitForDoc(`month:${monthKeyOf(today)}`, (m) => m.locked === false)).locked, false)
  console.log('ok - Month blocks cell typing, date drags, keyboard resize, spans, occasions and goal edits')

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
  await page.waitForSelector('.month-left')
  await assertLockState(page, false, 'unlocked Month state persists after reload')
  assert.deepEqual(errors, [], `page errors: ${errors.join('\n')}`)
  console.log(`all page-lock browser checks passed; screenshots in ${shots}`)
} finally {
  await browser.close()
  server.kill()
  await sleep(300)
  fs.rmSync(dataDir, { recursive: true, force: true })
}
