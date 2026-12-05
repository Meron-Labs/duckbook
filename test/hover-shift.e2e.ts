// npm run build && node test/hover-shift.e2e.ts. Owned ephemeral server, synthetic data only.
// Hovering or focusing a control must not move anything else on the page. The Day step badge keeps one fixed box, and the Day title block (heading, badge, caps word and the line below) stays put at every Writing size and window width.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { start } from '../server/main.ts'
import { API_LEVEL, emptyDay, emptyMonth, emptyState, emptyWeek, type DayPhoto } from '../src/lib/schema.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-hover-shift-'))
const shots = process.env.E2E_SHOTS ?? fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-hover-shift-shots-'))
fs.mkdirSync(shots, { recursive: true })
const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!executablePath) throw new Error('No Chrome/Edge found')
const server = await start({ port: 0, dataDir: dir, quiet: true })
const base = `http://localhost:${server.port}`
const browser = await puppeteer.launch({ executablePath, headless: true })
/** Movement of more than this, in CSS pixels, counts as a shift. */
const TOLERANCE = 0.5
const settle = () => new Promise((r) => setTimeout(r, 60))

try {
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['year', 'month', 'week', 'reflect', 'day'])))
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(`${base}/#/day/2026-02-10`)
  await page.waitForSelector('.day-page')

  // Synthetic pictures, kept through the real photo route.
  const pictures = await page.evaluate(async (level) => {
    const make = async (hue: number, label: string) => {
      const c = document.createElement('canvas')
      c.width = 320; c.height = 240
      const x = c.getContext('2d')!
      x.fillStyle = `hsl(${hue} 45% 70%)`; x.fillRect(0, 0, 320, 240)
      x.fillStyle = '#26346b'; x.font = '40px serif'; x.fillText(label, 24, 130)
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9))
      const r = await fetch('/api/photos', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'image/jpeg' }, body: blob })
      return ((await r.json()) as { id: string }).id
    }
    const out: { full: string; thumb: string }[] = []
    for (let i = 0; i < 2; i++) { const id = await make(40 + i * 90, `Synthetic ${i + 1}`); out.push({ full: id, thumb: id }) }
    return out
  }, API_LEVEL)
  const photo = (i: number, over: Partial<DayPhoto> = {}): DayPhoto => ({ ...pictures[i], w: 320, h: 240, ...over })

  const fixture = emptyState()
  fixture.settings.modules.year = true // the Year add-on is off by default; these tests use it
  fixture.days['2026-02-10'] = {
    ...emptyDay(),
    grateful: 'Synthetic gratitude',
    sentence: 'Synthetic day sentence',
    notes: 'Synthetic note first line\nsecond line',
    tasks: [
      { id: 'task-1', text: 'Synthetic open task', estimate: 2, pomos: 1, done: false },
      { id: 'task-2', text: 'Synthetic done task', estimate: 1, pomos: 1, done: true },
    ],
    starred: true,
    photos: [photo(0, { starred: true, title: 'Synthetic one', description: 'Synthetic caption' }), photo(1)],
  }
  fixture.days['2026-02-11'] = { ...emptyDay(), sentence: 'Synthetic neighbour', notes: 'Synthetic neighbour note' }
  fixture.months['2026-02'] = { ...emptyMonth(), theme: 'Synthetic theme', goals: [{ text: 'Synthetic goal', done: true }, { text: 'Synthetic second goal', done: false }, { text: '', done: false }] }
  fixture.weeks['2026-02-02'] = { ...emptyWeek(), tasks: [{ id: 'pencil-1', text: 'Synthetic pencil task', q: 'A', done: false }] }
  fixture.weeks['2026-02-09'] = {
    ...emptyWeek(),
    goal: 'Synthetic week goal',
    tasks: [{ id: 'week-task-1', text: 'Synthetic week task', q: null, done: false }],
    reflection: { ...emptyWeek().reflection, success: 'Synthetic success', lesson: 'Synthetic lesson' },
  }
  fixture.yearReviews['2026-12'] = { questions: [
    { id: 'q1', text: 'Synthetic first question', notes: 'Synthetic answer', removed: false },
    { id: 'q2', text: 'Synthetic second question', notes: '', removed: false },
    { id: 'q3', text: 'Synthetic removed question', notes: 'Synthetic kept answer', removed: true },
  ] }
  const imported = await page.evaluate(async (data, level) => {
    const r = await fetch('/api/import', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'application/json' }, body: JSON.stringify({ data, replace: true, source: 'file' }) })
    return r.status
  }, fixture, API_LEVEL)
  assert.equal(imported, 200)
  // The app reads its notebook when it loads, so the import shows only after a reload.
  await page.reload()
  await page.waitForSelector('.day-page')

  // Every element of the page, keyed by a stamp that stays with it. Positions are measured from the page's own top edge,
  // so a notice above the page (which moves the whole page) does not count as a shift inside it.
  type Snap = Record<string, { rect: number[]; name: string }>
  const layout = () => page.evaluate(() => {
    const w = window as unknown as { __lid?: number }
    const out: Record<string, { rect: number[]; name: string }> = {}
    const origin = document.querySelector('.desk')!.getBoundingClientRect()
    for (const el of Array.from(document.querySelectorAll('.desk *'))) {
      if (!el.hasAttribute('data-lid')) el.setAttribute('data-lid', String((w.__lid = (w.__lid ?? 0) + 1)))
      const r = el.getBoundingClientRect()
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : ''
      out[el.getAttribute('data-lid')!] = { rect: [r.x, r.y - origin.y, r.width, r.height], name: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${(el.textContent ?? '').trim().slice(0, 24)}"` }
    }
    return out
  }) as Promise<Snap>
  const controls = (pageName: string) => page.evaluate(() => {
    const sel = 'button, a[href], summary, input, textarea, select, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"], li, [class*="task"], [class*="row"], [class*="item"], [class*="polaroid"], [class*="quad"], [class*="habit"], [class*="pencil"], [class*="answer"], [class*="line"], [class*="day-"], [class*="year-day"]'
    return Array.from(document.querySelectorAll(sel)).filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && !el.closest('[inert]') && !(el as HTMLButtonElement).disabled && !el.closest('.viewer')
    }).map((el, i) => {
      el.setAttribute('data-audit', String(i))
      return (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
    })
  }).then((labels) => labels.map((label, i) => ({ i, label, pageName })))

  type Issue = { page: string; control: string; state: 'hover' | 'focus'; moved: string[] }
  const issues: Issue[] = []
  // Elements that appear or go on hover (a popover, a revealed control) are not compared; anything already on the page that moves is.
  const compare = (before: Snap, after: Snap) => {
    const moved: string[] = []
    for (const [lid, b] of Object.entries(before)) {
      const a = after[lid]
      // Nothing visible has a size of zero, so a zero-size element (a hidden input) is not measured.
      if (a && (b.rect[2] > 0 || b.rect[3] > 0) && b.rect.some((v, k) => Math.abs(v - a.rect[k]) > TOLERANCE)) moved.push(`${b.name} [${b.rect.map((v, k) => (v - a.rect[k]).toFixed(1)).join(',')}]`)
    }
    return moved
  }

  const pagesToAudit = [
    ['day', '#/day/2026-02-10'],
    ['week', '#/week/2026-02-09'],
    ['month', '#/month/2026-02-01'],
    ['year', '#/year/2026-12-01'],
  ] as const
  const audited: { page: string; controls: number }[] = []
  for (const [name, hash] of pagesToAudit) {
    await page.goto(`${base}/${hash}`)
    await page.waitForSelector('.app main, .app .desk')
    // The page's arrival animation moves its parts for a moment.
    await new Promise((r) => setTimeout(r, 600))
    await page.mouse.move(0, 0)
    await settle()
    const list = await controls(name)
    const before = await layout()
    audited.push({ page: name, controls: list.length })
    for (const c of list) {
      await page.mouse.move(0, 0)
      const handle = await page.$(`[data-audit="${c.i}"]`)
      if (!handle) continue
      await handle.hover()
      await settle()
      const hovered = compare(before, await layout())
      if (hovered.length) issues.push({ page: name, control: c.label, state: 'hover', moved: hovered.slice(0, 6) })
      await page.mouse.move(0, 0)
      await handle.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
      await settle()
      const focused = compare(before, await layout())
      if (focused.length) issues.push({ page: name, control: c.label, state: 'focus', moved: focused.slice(0, 6) })
      await handle.evaluate((el) => (el as HTMLElement).blur())
      await settle()
    }
  }
  console.log(`audited: ${audited.map((a) => `${a.page} ${a.controls} controls`).join(', ')}`)
  for (const issue of issues) console.log(`shift - ${issue.page}: ${issue.state} on "${issue.control}" moves ${issue.moved.join(' | ')}`)
  assert.deepEqual(errors, [])

  // The Day step badge: one fixed box, and the title and the line below it do not move at rest, hover, focus or starred.
  await page.goto(`${base}/#/day/2026-02-11`)
  await page.waitForSelector('.day-page')
  await new Promise((r) => setTimeout(r, 600))
  const badge = '.day-page .page-title .day-star'
  const measure = () => page.evaluate((sel) => {
    const origin = document.querySelector('.desk')!.getBoundingClientRect()
    const box = (el: Element | null) => { const r = el!.getBoundingClientRect(); return [r.x, r.y - origin.y, r.width, r.height] }
    return {
      badge: box(document.querySelector(sel)),
      title: box(document.querySelector('.day-page .page-title h2')),
      line: box(document.querySelector('.day-page .day-note')),
      grateful: box(document.querySelector('.day-page .line-label, .day-page label, .day-page .line')),
    }
  }, badge)
  await page.mouse.move(0, 0)
  await settle()
  const rest = await measure()
  await page.hover(badge)
  await settle()
  const hover = await measure()
  await page.mouse.move(0, 0)
  await page.focus(badge)
  await settle()
  const focus = await measure()
  await page.mouse.move(0, 0)
  await page.evaluate((sel) => (document.querySelector(sel) as HTMLElement).blur(), badge)
  await page.click(badge)
  await page.waitForSelector(`${badge}[aria-pressed="true"]`)
  await page.mouse.move(0, 0)
  await settle()
  const starred = await measure()
  for (const [state, now] of [['hover', hover], ['focus', focus], ['starred', starred]] as const) {
    for (const key of ['badge', 'title', 'line', 'grateful'] as const) {
      assert.deepEqual(now[key].map((v) => Math.round(v * 100) / 100), rest[key].map((v) => Math.round(v * 100) / 100), `${key} stays put at ${state}`)
    }
  }
  assert.deepEqual(rest.badge.slice(2), [20, 20], 'the badge is one 20px box at rest')
  await page.hover(badge)
  await settle()
  assert.deepEqual((await measure()).badge.slice(2), [20, 20], 'and stays 20px on hover')
  await page.screenshot({ path: path.join(shots, 'badge-hover-page.png') as `${string}.png`, clip: { x: 0, y: 0, width: 1440, height: 260 } })
  console.log(`ok - the Day badge and the lines around it stay put at rest, hover, focus and starred (${JSON.stringify(rest.badge)})`)

  // The title block at every Writing size and at a narrow and a wide window: the badge, its number and star, the heading,
  // the caps word and the italic line below all keep their boxes and display in every state. Starring is undone after each pass.
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 2 })
  const block = () => page.evaluate(() => {
    const origin = document.querySelector('.desk')!.getBoundingClientRect()
    const el = (sel: string) => document.querySelector(sel)!
    const box = (sel: string) => { const r = el(sel).getBoundingClientRect(); return [r.x, r.y - origin.y, r.width, r.height].map((v) => Math.round(v * 100) / 100) }
    const shown = (sel: string) => getComputedStyle(el(sel)).display
    return {
      badge: box('.day-page .page-title .day-star'),
      number: box('.day-page .page-title .step-star-number'),
      mark: box('.day-page .page-title .step-star-mark'),
      title: box('.day-page .page-title h2'),
      caps: box('.day-page .page-title .caps-word'),
      line: box('.day-page .day-note'),
      display: [shown('.day-page .page-title .step-star-number'), shown('.day-page .page-title .step-star-mark')],
    }
  })
  const badgeSel = '.day-page .page-title .day-star'
  let crop = 0
  for (const ink of ['small', 'normal', 'large', 'larger', 'largest']) {
    for (const width of [760, 1440, 1880]) {
      const label = `${ink} writing, ${width}px`
      await page.setViewport({ width, height: 1000, deviceScaleFactor: 2 })
      await page.evaluate((k) => localStorage.setItem('duckbook:ink-size', k), ink)
      // A save still pending would raise the leave-page prompt and hang the reload.
      await page.waitForSelector('[data-save="saved"]')
      await page.reload()
      await page.waitForSelector('.day-page')
      await new Promise((r) => setTimeout(r, 600))
      await page.mouse.move(0, 0)
      await settle()
      if (await page.$eval(badgeSel, (e) => e.getAttribute('aria-pressed')) === 'true') {
        await page.click(badgeSel)
        await page.waitForSelector(`${badgeSel}[aria-pressed="false"]`)
        await page.waitForSelector('[data-save="saved"]')
      }
      const base = await block()
      const states: [string, typeof base][] = []
      const snap = async (name: string) => { await page.mouse.move(0, 0); await settle(); states.push([name, await block()]) }
      await page.hover(badgeSel); await settle(); states.push(['hover', await block()])
      await page.mouse.move(0, 0)
      await page.evaluate((sel) => (document.querySelector(sel) as HTMLElement).blur(), badgeSel)
      // Keyboard focus, the state the badge shows when it is reached with Tab.
      await page.evaluate((sel) => (document.querySelector(sel) as HTMLElement).focus({ focusVisible: true } as FocusOptions), badgeSel); await settle()
      assert.equal(await page.$eval(badgeSel, (e) => e.matches(':focus-visible')), true, `${label}: keyboard-style focus shows on the badge`)
      states.push(['focus', await block()])
      await page.evaluate((sel) => (document.querySelector(sel) as HTMLElement).blur(), badgeSel)
      await page.click(badgeSel)
      await page.waitForSelector(`${badgeSel}[aria-pressed="true"]`)
      await snap('starred')
      await page.hover(badgeSel); await settle(); states.push(['starred+hover', await block()])
      await page.click(badgeSel)
      await page.waitForSelector(`${badgeSel}[aria-pressed="false"]`)
      for (const [state, now] of states) {
        for (const key of ['badge', 'number', 'mark', 'title', 'caps', 'line', 'display'] as const) {
          assert.deepEqual(now[key], base[key], `${label}: ${key} stays put at ${state}`)
        }
      }
      if (ink === 'normal' && width === 1440) {
        const title = await page.$('.day-page .page-title')
        for (const [name, shot] of [['rest', null], ['hover', 'hover'], ['starred', 'starred']] as const) {
          if (shot === 'hover') await page.hover(badgeSel)
          if (shot === 'starred') { await page.click(badgeSel); await page.waitForSelector(`${badgeSel}[aria-pressed="true"]`); await page.mouse.move(0, 0) }
          if (shot === null) await page.mouse.move(0, 0)
          await settle()
          await title!.screenshot({ path: path.join(shots, `day-title-${name}.png`) as `${string}.png` })
          crop++
          if (shot === 'starred') { await page.click(badgeSel); await page.waitForSelector(`${badgeSel}[aria-pressed="false"]`) }
        }
      }
      console.log(`ok - Day title at ${label} stays put at rest, hover, focus, starred and starred+hover`)
    }
  }
  await page.setViewport({ width: 1440, height: 1000 })
  console.log(`screenshots of the Day title: ${crop} at rest, hover and starred`)

  assert.deepEqual(errors, [])
  if (issues.length) throw new Error(`${issues.length} hover or focus shift(s) found`)
  console.log(`ok - hovering and focusing ${audited.reduce((n, a) => n + a.controls, 0)} controls across Day, Week, Month and Year moves nothing else`)
  console.log(`screenshots: ${shots}`)
} finally {
  await browser.close()
  await server.stop()
  fs.rmSync(dir, { recursive: true, force: true })
}
