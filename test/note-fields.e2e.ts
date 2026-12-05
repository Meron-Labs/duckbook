// Rich notes across Week, Reflect, Month and Contacts. Synthetic data and isolated runtime only.
// Run: npm run build && node test/note-fields.e2e.ts (E2E_SHOTS saves screenshots).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer, { type Page } from 'puppeteer-core'
import { API_LEVEL } from '../src/lib/schema.ts'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-note-fields-e2e-'))
const shots = process.env.E2E_SHOTS ?? ''
if (shots) fs.mkdirSync(shots, { recursive: true })
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')

const probe = (await import('node:net')).createServer()
await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
const PORT = (probe.address() as import('node:net').AddressInfo).port
await new Promise<void>((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()))
const BASE = `http://localhost:${PORT}`

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_DATA_DIR: dataDir, DUCKBOOK_PORT: String(PORT) }, stdio: 'ignore' })
for (let i = 0; ; i++) {
  if (server.exitCode !== null) throw new Error('test runtime exited before becoming healthy')
  try {
    if ((await fetch(`${BASE}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
  } catch {}
  if (i > 50) throw new Error('test server did not start')
  await sleep(100)
}
const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1500, height: 1000 } })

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

const docs = async (page: Page) => (await call(page, 'GET', '/api/data')).json.docs as { key: string; rev: number; value: any }[]
const doc = async (page: Page, key: string) => (await docs(page)).find((d) => d.key === key)!
const ctrl = async (page: Page, key: string) => {
  await page.keyboard.down('Control')
  await page.keyboard.press(key as never)
  await page.keyboard.up('Control')
  await sleep(40)
}
const waitStored = async (page: Page, key: string, read: (v: any) => string, want: string) => {
  let got = ''
  for (let t = 0; t < 8000; t += 100) {
    got = read((await doc(page, key)).value)
    if (got === want) return
    await sleep(100)
  }
  assert.equal(got, want)
}
const fields = [
  { view: 'week', label: 'Weekly notes', key: `week:${WEEK}`, path: ['notes'], other: ['goal'] },
  ...[
    ['checkin', 'How did I feel this week?'], ['success', 'What am I proud of?'],
    ['lesson', 'What did I learn?'], ['future', 'How can I improve next week?'], ['more', 'More reflection'],
  ].map(([field, label]) => ({ view: 'reflect', label, key: `week:${WEEK}`, path: ['reflection', field], other: ['reflection', field === 'checkin' ? 'success' : 'checkin'] })),
  { view: 'month', label: 'Month notes', key: `month:${MONTH}`, path: ['notes'], other: ['theme'] },
  { view: 'contacts', label: 'Notes', key: 'contacts', path: ['people', '0', 'notes'], other: ['people', '1', 'notes'] },
]
const readAt = (v: any, keys: string[]): string => keys.reduce((x, k) => x[k], v)
const setAt = (v: any, keys: string[], text: string) => { keys.slice(0, -1).reduce((x, k) => x[k], v)[keys.at(-1)!] = text }
const URL = 'https://example.test/x//y/__z__'
const FILE = String.raw`C:\Users\synthetic\__tmp__\file.txt`
const NOTE = `**bold** //italic// __under__\n---\nhttps://example.test/x//y ${URL} ${FILE}\ntiếng việt`
try {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts'])))
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${BASE}/#/day/${DAY}`)
  fixture.contacts.people.push({ ...fixture.contacts.people[0], id: 'p2', name: 'Synthetic second', notes: 'Other contact' })
  assert.equal((await call(page, 'POST', '/api/import', { data: fixture, source: 'file', replace: true })).status, 200)
  await page.reload()
  const open = async (view: string, sel: string) => {
    await page.goto(`${BASE}/#/${view}/${DAY}`)
    if (view === 'contacts') {
      await page.waitForSelector('.contact-row')
      await page.click('.contact-row')
      await page.waitForSelector('.contact-notes.ProseMirror')
      if (await page.$('.contact-notes-label button[aria-label="Show notes"]')) await page.click('.contact-notes-label button[aria-label="Show notes"]')
    }
    await page.waitForSelector(sel)
  }
  for (const f of fields) {
    const sel = `.note-editor.ProseMirror[aria-label="${f.label}"]`
    const read = (v: any) => readAt(v, f.path)
    await open(f.view, sel)
    await page.click(sel)
    await ctrl(page, 'a')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('**bold** ')
    await ctrl(page, 'i')
    await page.keyboard.type('italic')
    await ctrl(page, 'i')
    await page.keyboard.type(' ')
    await ctrl(page, 'u')
    await page.keyboard.type('under')
    await ctrl(page, 'u')
    await page.keyboard.press('Enter')
    await page.keyboard.type('---')
    await page.keyboard.press('Enter')
    await page.keyboard.type('https://example.test/x//y ')
    await page.$eval(sel, (ed, text) => {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, `${URL} ${FILE}`)
    await page.keyboard.press('Enter')
    await page.keyboard.type('tiếng ')
    const cdp = await page.createCDPSession()
    for (const text of ['v', 'vi', 'việ', 'việt']) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
      await sleep(30)
    }
    await cdp.send('Input.insertText', { text: 'việt' })
    await waitStored(page, f.key, read, NOTE)
    await page.reload()
    await open(f.view, sel)
    assert.deepEqual(await page.$eval(sel, (e) => [e.querySelector('strong')?.textContent, e.querySelector('em')?.textContent, e.querySelector('u')?.textContent, e.querySelectorAll('hr').length]), ['bold', 'italic', 'under', 1])
    assert.ok(await page.$eval(sel, (e, url, file) => e.textContent!.includes(url) && e.textContent!.includes(file), URL, FILE))

    // A remote edit to another field in the same document must not replace this editor or its caret.
    await page.click(sel)
    await ctrl(page, 'End')
    await page.keyboard.type(' local')
    const d = await doc(page, f.key)
    setAt(d.value, f.other, 'Remote other field')
    assert.equal((await call(page, 'PUT', '/api/docs', { changes: [{ key: d.key, baseRev: d.rev, value: d.value }] })).status, 200)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await waitStored(page, f.key, (v) => readAt(v, f.other), 'Remote other field')
    await sleep(500)
    assert.equal(await page.evaluate((sel) => document.activeElement === document.querySelector(sel), sel), true)
    await page.keyboard.type('!')
    await waitStored(page, f.key, read, NOTE + ' local!')

    // A remote splice in this field waits for a Vietnamese composition to finish.
    await cdp.send('Input.imeSetComposition', { text: 'vi', selectionStart: 2, selectionEnd: 2 })
    const e = await doc(page, f.key)
    setAt(e.value, f.path, read(e.value).replace('**bold**', '**remote**'))
    assert.equal((await call(page, 'PUT', '/api/docs', { changes: [{ key: e.key, baseRev: e.rev, value: e.value }] })).status, 200)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await sleep(500)
    assert.equal(await page.$eval(sel, (e) => e.querySelector('strong')!.textContent), 'bold')
    await cdp.send('Input.insertText', { text: 'việt' })
    await page.waitForFunction((sel) => document.querySelector(sel)?.querySelector('strong')?.textContent === 'remote', {}, sel)
    await page.keyboard.type('?')
    await waitStored(page, f.key, read, NOTE.replace('**bold**', '**remote**') + ' local!việt?')
    await cdp.detach()
    if (shots) await page.screenshot({ path: path.join(shots, `${f.view}-${f.path.at(-1)}.png`) as `${string}.png`, fullPage: true })
    console.log(`ok - ${f.view}: ${f.label}, formatting, reload, literal paths/URLs, IME and remote edits`)
  }
  // Search follows the displayed text, including a phrase spanning a formatting boundary.
  await page.click('.contact-notes')
  await ctrl(page, 'a')
  await page.keyboard.type('**Synthetic** searchable phrase')
  await waitStored(page, 'contacts', (v) => v.people[0].notes, '**Synthetic** searchable phrase')
  await page.type('input[aria-label="Find someone"]', 'Synthetic searchable')
  await page.waitForFunction(() => document.querySelectorAll('.contact-row').length === 1)
  assert.equal(await page.$$eval('.contact-row', (es) => es.length), 1)
  assert.deepEqual(errors, [])
  console.log('note fields: all checks passed')
} finally {
  await browser.close()
  server.kill()
  await sleep(300)
  fs.rmSync(dataDir, { recursive: true, force: true })
}
