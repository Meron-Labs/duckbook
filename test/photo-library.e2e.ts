// Photo Library in Chrome: the empty page, a few hundred synthetic photos across many months,
// order and grouping, lazy thumbnails, the All/Starred filter, the month jump, the existing viewer,
// narrow windows, Writing size and the add-on switch.
// Synthetic data only; throwaway server on a spare port with a fresh temp data dir.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import puppeteer, { type Page } from 'puppeteer-core'
import { API_LEVEL } from '../src/lib/schema.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-library-'))
const shots = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'duckbook-library-shots')
fs.mkdirSync(shots, { recursive: true })
const reservation = net.createServer()
await new Promise<void>((resolve) => reservation.listen(0, '127.0.0.1', resolve))
const port = (reservation.address() as net.AddressInfo).port
await new Promise<void>((resolve, reject) => reservation.close((e) => (e ? reject(e) : resolve())))
assert.ok(![5317, 5481].includes(port))
const origin = `http://localhost:${port}`
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_PORT: String(port), DUCKBOOK_DATA_DIR: dir }, stdio: 'ignore' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] })

const step = async (name: string, fn: () => Promise<void>) => {
  await fn()
  console.log(`ok - ${name}`)
}
const shot = async (page: Page, name: string) => {
  await page.screenshot({ path: path.join(shots, `${name}.png`) })
}
const apiDocs = (page: Page) =>
  page.evaluate(async () => ((await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; rev: number; value: any }[] }).docs)
const waitSaved = (page: Page) => page.waitForSelector('[data-save="saved"]', { timeout: 10000 })
const openSettings = async (page: Page, section: string) => {
  await page.click('button[aria-label="Settings"]')
  await page.waitForSelector('.settings')
  await (await page.waitForSelector(`xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="${section}"]`))!.click()
  await page.waitForFunction((s) => document.querySelector('.sd-tab.is-on')?.textContent === s, {}, section)
}
const closeSettings = async (page: Page) => {
  await page.click('button[aria-label="Close settings"]')
  await page.waitForFunction(() => !document.querySelector('.settings'))
}
const tabLabels = (page: Page) => page.$$eval('.tab', (els) => els.map((e) => e.textContent ?? ''))
const libraryCount = (page: Page) => page.$eval('.library-count', (e) => e.textContent ?? '')
const printCount = (page: Page) => page.$$eval('.library-print', (x) => x.length)
const loadedThumbs = (page: Page) => page.$$eval('.library-print img', (x) => x.length)
const waitStarred = (page: Page, full: string) =>
  page.waitForFunction(
    async (id) => {
      const data = (await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; value: any }[] }
      return data.docs.some((d) => d.key.startsWith('day:') && (d.value.photos ?? []).some((p: { full: string; starred?: boolean }) => p.full === id && p.starred === true))
    },
    { timeout: 8000 },
    full,
  )
/** The newest synthetic photo that has both a title and a caption, for the viewer checks. */
const photoWithText = async (page: Page) => {
  const docs = await apiDocs(page)
  const found = docs
    .filter((d) => d.key.startsWith('day:'))
    .sort((a, b) => b.key.localeCompare(a.key))
    .flatMap((d) => (d.value.photos ?? []).filter((p: any) => p.title && p.description).map((p: any) => ({ day: d.key.slice(4), full: p.full, title: p.title })))
  return found[0] ?? null
}
/** The rail line, years and dots that must stay out of the book; the transient tip may float over photos. */
const railOverlaps = (page: Page) =>
  page.evaluate(() => {
    const railEls = [...document.querySelectorAll('.library-rail, .library-rail-year, .library-rail-dot')]
    const content = [...document.querySelectorAll('.library-print, .library-month')]
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    return railEls.flatMap((el) => {
      const r = el.getBoundingClientRect()
      return content.filter((c) => hit(r, c.getBoundingClientRect())).map((c) => `${el.className} / ${c.className}`)
    })
  })
/** True when the rail's strip sits inside the book's rect. */
const railInsideBook = (page: Page) =>
  page.evaluate(() => {
    const rail = document.querySelector('.library-rail')!.getBoundingClientRect()
    const book = document.querySelector('.library-sheet')!.getBoundingClientRect()
    return rail.left >= book.left - 1 && rail.right <= book.right + 1 && rail.top >= book.top - 1 && rail.bottom <= book.bottom + 1
  })

try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${origin}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
    } catch {}
    if (i > 50 || server.exitCode !== null) throw new Error('Synthetic server did not start')
    await sleep(100)
  }
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts'])))
  await page.setViewport({ width: 1440, height: 900 })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && !/401|409|Failed to load resource/.test(m.text()) && errors.push(m.text()))

  await step('the add-on is off by default; turning it on adds the Photos tab and an empty library', async () => {
    await page.goto(`${origin}/#/day/2026-11-09`)
    await page.waitForSelector('.day-page')
    assert.equal((await tabLabels(page)).some((t) => t.includes('Photos')), false, 'no Photos tab before it is turned on')
    await openSettings(page, 'Add-ons')
    const toggle = (await page.waitForSelector('input[role="switch"][aria-label="Photos"]'))!
    assert.equal(await toggle.evaluate((e) => (e as HTMLInputElement).checked), false, 'off by default')
    await toggle.click()
    await waitSaved(page)
    await closeSettings(page)
    assert.equal((await tabLabels(page)).some((t) => t.includes('Photos')), true, 'the tab appears once on')
    await page.keyboard.press('p')
    await page.waitForFunction(() => location.hash.startsWith('#/library/'))
    await page.waitForSelector('.library-sheet')
    assert.match(await page.$eval('.library-empty-title', (e) => e.textContent ?? ''), /No photos yet/)
    assert.equal(await libraryCount(page), '0 photos')
    assert.equal(await page.$('.library-jump'), null, 'nothing to jump to yet')
    assert.equal(await page.$('.library-sheet input[type=file]'), null, 'the library adds no photos')
    assert.equal(await page.$$eval('.library-sheet .polaroid-x', (x) => x.length), 0, 'the library removes nothing')
    assert.equal(await page.$$eval('.library-sheet .page-menu-btn', (x) => x.length), 0, 'a page with no actions shows no “…”')
    assert.equal(await page.$('.library-sheet .menu-empty'), null, 'no empty page menu')
    assert.ok(await page.$('.library-search input'), 'the header has a search field')
    await shot(page, '00-library-empty')
  })

  await step('the Photos tab is a normal pinnable add-on in the “…” menu', async () => {
    await page.click('button[aria-label^="Add-ons"]')
    await page.waitForSelector('.tab-menu-pop')
    assert.equal(await page.$$eval('.tab-menu-item', (els) => els.some((e) => e.textContent?.includes('Photos'))), true, 'the menu lists Photos')
    assert.deepEqual(await page.$$eval('.tab-pin', (els) => els.map((e) => e.getAttribute('aria-checked'))), ['true'], 'a newly enabled add-on starts pinned')
    await page.click('button[aria-label="Unpin Photos tab"]')
    await waitSaved(page)
    assert.equal((await tabLabels(page)).some((t) => t.includes('Photos')), false, 'unpinning takes the tab out of the row')
    assert.match(await page.$eval('button[aria-label^="Add-ons"]', (e) => e.getAttribute('aria-label') ?? ''), /Photos is open/, 'the “…” marks the open unpinned page')
    await page.click('button[aria-label="Pin Photos tab"]')
    await waitSaved(page)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.tab-menu-pop', { hidden: true })
    assert.equal((await tabLabels(page)).some((t) => t.includes('Photos')), true, 'pinning brings the tab back')
  })

  await step('a few hundred synthetic photos across many months load as a month-grouped library', async () => {
    const seeded = await page.evaluate(async (api: string) => {
      const shapes = [[600, 900], [900, 600], [700, 700], [1200, 300], [500, 1000], [1000, 500]]
      const total = 288
      const perDay = 3
      const daysPerMonth = 4
      const draw = (w: number, h: number, n: number) =>
        new Promise<ArrayBuffer>((resolve, reject) => {
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const g = c.getContext('2d')!
          const hue = (n * 37) % 360
          const grad = g.createLinearGradient(0, 0, w, h)
          grad.addColorStop(0, `hsl(${hue} 45% 74%)`)
          grad.addColorStop(1, `hsl(${(hue + 60) % 360} 42% 40%)`)
          g.fillStyle = grad
          g.fillRect(0, 0, w, h)
          g.fillStyle = 'rgba(255,255,255,0.72)'
          g.beginPath()
          g.arc(w * 0.32, h * 0.36, Math.min(w, h) * 0.17, 0, Math.PI * 2)
          g.fill()
          g.fillStyle = 'rgba(38,52,107,0.6)'
          g.font = `${Math.round(Math.min(w, h) * 0.16)}px serif`
          g.fillText(String(n + 1), w * 0.6, h * 0.72)
          c.toBlob((blob) => (blob ? blob.arrayBuffer().then(resolve) : reject(new Error('no JPEG'))), 'image/jpeg', 0.82)
        })
      const upload = async (bytes: ArrayBuffer) => {
        const r = await fetch('/api/photos', { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': api, 'Content-Type': 'image/jpeg' }, body: bytes })
        if (!r.ok) throw new Error(`photo upload ${r.status}`)
        return ((await r.json()) as { id: string }).id
      }
      const thumbEdge = (w: number, h: number) => {
        const s = Math.min(1, 320 / Math.max(w, h))
        return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))] as const
      }
      const photos: { full: string; thumb: string; w: number; h: number; title?: string; description?: string; starred?: true }[] = new Array(total)
      for (let start = 0; start < total; start += 6) {
        await Promise.all(
          Array.from({ length: Math.min(6, total - start) }, async (_, k) => {
            const n = start + k
            const [w, h] = shapes[n % shapes.length]
            const [tw, th] = thumbEdge(w, h)
            const [full, thumb] = await Promise.all([draw(w, h, n).then(upload), draw(tw, th, n).then(upload)])
            const photo: (typeof photos)[number] = { full, thumb, w, h }
            if (n % 4 === 0) photo.title = `Synthetic print ${n + 1}`
            if (n % 6 === 0) photo.description = `A synthetic afternoon, number ${n + 1}.\nDrawn in the test browser.`
            if (n % 9 === 0) photo.starred = true
            photos[n] = photo
          }),
        )
      }
      const changes: { key: string; baseRev: number; value: unknown }[] = []
      for (let dayIndex = 0; dayIndex < total / perDay; dayIndex++) {
        const monthIndex = Math.floor(dayIndex / daysPerMonth)
        const year = 2025 + Math.floor(monthIndex / 12)
        const month = (monthIndex % 12) + 1
        const day = 3 + (dayIndex % daysPerMonth) * 7
        const key = `day:${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        const kept = photos.slice(dayIndex * perDay, dayIndex * perDay + perDay)
        changes.push({ key, baseRev: 0, value: { grateful: '', tasks: [], notes: '', sentence: '', photos: kept } })
      }
      const r = await fetch('/api/docs', { method: 'PUT', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': api, 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }) })
      if (!r.ok) throw new Error(`docs ${r.status} ${await r.text()}`)
      return { days: changes.length, photos: total, starred: photos.filter((p) => p.starred).length }
    }, String(API_LEVEL))
    assert.deepEqual(seeded, { days: 96, photos: 288, starred: 32 })

    await page.reload()
    await page.waitForSelector('.tabs')
    await page.goto(`${origin}/#/library/2026-12-24`)
    await page.waitForSelector('.library-month')
    const months = await page.$$eval('.library-month', (els) => els.map((e) => e.getAttribute('data-month')))
    assert.equal(months.length, 24)
    assert.equal(months[0], '2026-12', 'the newest month comes first')
    assert.equal(months[months.length - 1], '2025-01')
    assert.equal(await printCount(page), 288)
    assert.equal(await libraryCount(page), '288 photos')
    await page.waitForFunction(() => document.querySelectorAll('.library-print img').length >= 24, { timeout: 15000 })
    await page.waitForSelector('.library-rail')
    assert.equal(await page.$eval('.library-rail', (e) => e.classList.contains('is-awake')), false, 'the rail is invisible at rest')
    await sleep(250)
    await shot(page, '01-library-wide')
  })

  await step('prints keep their own shape within a capped height, and only nearby thumbnails are fetched', async () => {
    await page.waitForFunction(() => document.querySelectorAll('.library-print img').length >= 18, { timeout: 15000 })
    const docs = await apiDocs(page)
    const sizes = new Map<string, number>()
    for (const d of docs) if (d.key.startsWith('day:')) for (const p of d.value.photos ?? []) sizes.set(p.full, p.w / p.h)
    const shown = await page.$$eval('.library-print', (els) =>
      els.slice(0, 18).map((el) => {
        const frame = el as HTMLElement
        const cell = frame.parentElement as HTMLElement
        const box = frame.querySelector('.library-print-img') as HTMLElement
        const img = frame.querySelector('.library-print-img img') as HTMLImageElement | null
        const fr = frame.getBoundingClientRect()
        const cr = cell.getBoundingClientRect()
        return {
          full: frame.dataset.full!,
          w: box.offsetWidth,
          h: box.offsetHeight,
          frameW: frame.offsetWidth,
          frameH: frame.offsetHeight,
          cellW: cell.offsetWidth,
          centred: Math.abs(fr.left - cr.left - (cr.width - fr.width) / 2),
          natural: img ? img.naturalWidth / img.naturalHeight : null,
          fit: img ? getComputedStyle(img).objectFit : null,
        }
      }),
    )
    assert.equal(shown.length, 18)
    for (const item of shown) {
      const expected = sizes.get(item.full)!
      assert.ok(item.natural !== null, `print ${item.full} has its thumbnail`)
      assert.ok(Math.abs(item.natural! - expected) < 0.06, `print ${item.full} shows its own shape (${item.natural} vs ${expected})`)
      assert.equal(item.fit, 'contain', 'a scaled-down print is not cropped')
      assert.ok(item.h <= item.cellW * 1.3 + 1, `print ${item.full} is no taller than 1.3× its column (${item.h} vs ${item.cellW})`)
      assert.ok(Math.abs(item.w - (item.frameW - 14)) <= 1 && Math.abs(item.h - (item.frameH - 14)) <= 1, `print ${item.full} keeps a uniform 6px frame`)
      const capped = item.frameW < item.cellW - 10
      if (capped) {
        assert.ok(item.frameH >= item.cellW * 1.15, `a capped print uses most of the cap (${item.frameH} vs ${item.cellW})`)
        assert.ok(item.centred <= 1.5, `a capped print is centred in its column (${item.centred})`)
      } else {
        assert.ok(item.frameW >= item.cellW - 1, 'an uncapped print fills its column')
      }
    }
    const tall = shown.find((item) => Math.abs(sizes.get(item.full)! - 0.5) < 0.01)
    const panorama = shown.find((item) => Math.abs(sizes.get(item.full)! - 4) < 0.01)
    assert.ok(tall && tall.frameW < tall.cellW - 10, 'a very tall photo shrinks its frame to the picture')
    assert.ok(tall && tall.h <= tall.cellW * 1.3 + 1 && tall.frameH >= tall.cellW * 1.15, 'a very tall photo is scaled down to the cap')
    assert.ok(panorama && Math.abs(panorama.w / panorama.h - 4) < 0.1, 'a panorama keeps its wide shape')
    assert.ok(panorama && panorama.frameW >= panorama.cellW - 1, 'a panorama fills its column')
    assert.ok(new Set(shown.map((item) => Math.round(sizes.get(item.full)! * 10))).size >= 3, 'portrait, landscape, square and panorama all appear')

    const grid = await page.$$eval('.library-print', (els) => ({
      text: els.map((e) => (e as HTMLElement).innerText.trim()).filter(Boolean),
      extras: els.filter((e) => e.querySelector('figcaption, .library-print-title, .library-print-date, .library-print-note')).length,
      straight: els.every((e) => getComputedStyle(e).rotate === 'none' && getComputedStyle(e).transform === 'none'),
    }))
    assert.deepEqual(grid.text, [], 'the grid shows only pictures')
    assert.equal(grid.extras, 0, 'no title, date or caption in the grid')
    assert.equal(grid.straight, true, 'prints are perfectly straight')

    const layout = await page.evaluate(() => {
      const grid = document.querySelector('.library-grid')!.getBoundingClientRect()
      const head = document.querySelector('.library-month')!.getBoundingClientRect()
      const columns = new Set([...document.querySelectorAll('.library-cell')].slice(0, 24).map((e) => Math.round((e as HTMLElement).offsetLeft))).size
      return { grid: Math.round(grid.width), head: Math.round(head.width), columns }
    })
    assert.ok(layout.head >= layout.grid * 0.9, `month headings span the grid (${layout.head} of ${layout.grid})`)
    assert.equal(layout.columns, 6, `the 1440px grid flows into ${layout.columns} columns`)

    await page.setViewport({ width: 1000, height: 800 })
    await sleep(300)
    const mid = await page.$$eval('.library-cell', (els) => new Set(els.slice(0, 24).map((e) => Math.round((e as HTMLElement).offsetLeft))).size)
    assert.ok(mid >= 3 && mid <= 4, `the 1000px grid flows into ${mid} columns`)
    await page.setViewport({ width: 1440, height: 900 })
    await sleep(300)

    const first = await loadedThumbs(page)
    assert.ok(first > 0, 'nearby thumbnails are shown')
    assert.ok(first < 288, `only nearby thumbnails are fetched, not all 288 (${first})`)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForFunction((n) => document.querySelectorAll('.library-print img').length > n, { timeout: 15000 }, first)
    assert.ok((await loadedThumbs(page)) > first, 'scrolling down brings in more thumbnails')
    await page.evaluate(() => window.scrollTo(0, 0))
  })

  await step('All and Starred filter the library, and the timeline rail jumps to a month', async () => {
    await page.click('xpath/.//div[contains(@class,"library-bar")]//button[normalize-space(.)="Starred"]')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '32 starred')
    assert.equal(await printCount(page), 32)
    assert.equal(await page.$$eval('.library-print-star', (x) => x.length), 32, 'every shown print is starred')
    await page.waitForFunction(() => document.querySelectorAll('.library-print img').length > 0, { timeout: 15000 })
    await sleep(250)
    await shot(page, '02-library-starred')
    await page.click('xpath/.//div[contains(@class,"library-bar")]//button[normalize-space(.)="All"]')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '288 photos')
    await page.waitForSelector('.library-rail')
    await page.waitForFunction(() => document.querySelectorAll('.library-rail-dot').length === 24, { timeout: 10000 })

    assert.deepEqual(await page.$$eval('.library-rail-year', (els) => els.map((e) => e.textContent)), ['2026', '2025'])
    const yearTops = await page.$$eval('.library-rail-year', (els) => els.map((e) => e.getBoundingClientRect().top))
    assert.ok(yearTops[0] < yearTops[1], '2026 sits above 2025')
    assert.equal(await page.$eval('.library-rail', (e) => e.getAttribute('aria-valuemin')), '0')
    assert.equal(await page.$eval('.library-rail', (e) => e.getAttribute('aria-valuemax')), '23')
    assert.equal(await page.$eval('.library-rail', (e) => e.classList.contains('is-awake')), false, 'the rail is asleep at rest')
    assert.equal(await page.$eval('.library-rail-line', (e) => getComputedStyle(e).opacity), '0', 'the rail line is invisible at rest')
    assert.equal(await railInsideBook(page), true, 'the rail sits inside the book')
    assert.deepEqual(await railOverlaps(page), [], 'the rail line, years and dots stay out of the book')
    const rail = (await (await page.$('.library-rail'))!.boundingBox())!

    // Hovering the strip shows the month under the pointer.
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height * 0.5)
    await page.waitForFunction(() => document.querySelector('.library-rail')?.classList.contains('is-awake'))
    await page.waitForFunction(() => document.querySelector('.library-rail-tip')?.classList.contains('is-on'))
    await sleep(300)
    assert.equal(await page.$eval('.library-rail-line', (e) => getComputedStyle(e).opacity), '1', 'the rail fades in on hover')
    assert.match(await page.$eval('.library-rail-tip', (e) => e.textContent ?? ''), /^(January|February|March|April|May|June|July|August|September|October|November|December) 202[56]$/)
    assert.deepEqual(await railOverlaps(page), [], 'the rail line, years and dots stay out of the book on hover')
    await shot(page, '07-library-rail-hover')
    await page.mouse.move(700, 400)

    // Scrolling wakes the rail and shows the current month, then both fade when scrolling stops.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.55))
    await page.waitForFunction(() => document.querySelector('.library-rail')?.classList.contains('is-awake'))
    await page.waitForFunction(() => document.querySelector('.library-rail-tip')?.classList.contains('is-on'))
    assert.match(await page.$eval('.library-rail-tip', (e) => e.textContent ?? ''), /202[56]$/)
    assert.deepEqual(await railOverlaps(page), [], 'the rail line, years and dots stay out of the book while scrolling')
    await shot(page, '06-library-scrolling')
    await sleep(1300)
    assert.equal(await page.$eval('.library-rail', (e) => e.classList.contains('is-awake')), false, 'the rail fades out after scrolling stops')
    assert.equal(await page.$eval('.library-rail-tip', (e) => e.classList.contains('is-on')), false, 'the label fades after scrolling stops')

    // A click near the bottom jumps into 2025.
    await page.mouse.click(rail.x + rail.width / 2, rail.y + rail.height * 0.85)
    await sleep(400)
    const nearTop = () =>
      page.evaluate(() => {
        const near = [...document.querySelectorAll<HTMLElement>('.library-month')]
          .map((h) => ({ month: h.dataset.month!, top: h.getBoundingClientRect().top }))
          .filter((h) => h.top >= 0 && h.top < 200)
          .sort((a, b) => Math.abs(a.top - 76) - Math.abs(b.top - 76))[0]
        return near
      })
    assert.match((await nearTop()).month, /^2025-/, 'a click near the bottom jumps into 2025')

    // Dragging scrubs through the months.
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height * 0.2)
    await page.mouse.down()
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height * 0.8, { steps: 10 })
    await page.mouse.up()
    await sleep(400)
    assert.match((await nearTop()).month, /^2025-/, 'dragging to the bottom scrubs into 2025')

    // The arrow keys move the slider too; focus wakes the rail.
    await page.focus('.library-rail')
    await page.waitForFunction(() => document.querySelector('.library-rail')?.classList.contains('is-awake'))
    const before = await page.$eval('.library-rail', (e) => e.getAttribute('aria-valuetext'))
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction((value) => document.querySelector('.library-rail')?.getAttribute('aria-valuetext') !== value, {}, before)
    assert.notEqual(await page.$eval('.library-rail', (e) => e.getAttribute('aria-valuetext')), before)

    // The strip still fits inside the book at 1100px.
    await page.setViewport({ width: 1100, height: 800 })
    await sleep(300)
    assert.notEqual(await page.$eval('.library-rail', (e) => getComputedStyle(e).display), 'none', 'the rail still shows at 1100')
    assert.equal(await railInsideBook(page), true, 'the rail sits inside the book at 1100')
    assert.deepEqual(await railOverlaps(page), [], 'the rail line, years and dots stay out of the book at 1100')
    await page.setViewport({ width: 1440, height: 900 })
    await sleep(300)
    await page.evaluate(() => window.scrollTo(0, 0))
    await sleep(200)
  })

  await step('search filters by title, caption and date text', async () => {
    const search = '.library-search input'
    const months = () => page.$$eval('.library-month', (els) => els.map((e) => e.getAttribute('data-month')))
    const clear = async () => {
      if (await page.$('.library-search-x')) await page.click('.library-search-x')
      await page.waitForFunction(() => (document.querySelector('.library-search input') as HTMLInputElement).value === '')
      await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '288 photos')
      await page.focus(search)
    }
    await page.click(search)
    await page.keyboard.type('June')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '24 photos')
    assert.deepEqual(await months(), ['2026-06', '2025-06'])
    await page.waitForFunction(() => document.querySelectorAll('.library-print img').length > 0, { timeout: 15000 })
    await sleep(250)
    await shot(page, '08-library-search')

    await clear()
    await page.keyboard.type('2026-06')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '12 photos')
    assert.deepEqual(await months(), ['2026-06'])

    await clear()
    await page.keyboard.type('tháng 6')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '24 photos')
    assert.deepEqual(await months(), ['2026-06', '2025-06'])

    await clear()
    await page.keyboard.type('afternoon')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '48 photos')
    assert.equal((await months()).length, 24)

    await clear()
    await page.keyboard.type('zzzz')
    await page.waitForSelector('.library-empty-line')
    assert.match(await page.$eval('.library-empty-line', (e) => e.textContent ?? ''), /No photos match “zzzz”/)
    assert.equal(await page.$$eval('.library-month', (x) => x.length), 0)
    assert.equal(await page.$('.library-rail'), null, 'no rail without results')
    await shot(page, '09-library-search-empty')

    await clear()
    assert.equal((await months()).length, 24)
  })

  await step('the viewer shows the title, date and caption the grid leaves out', async () => {
    const withText = await photoWithText(page)
    assert.ok(withText, 'a synthetic photo with a title and caption')
    await page.click(`[data-full="${withText.full}"] .library-print-img`)
    await page.waitForSelector('.viewer')
    assert.equal(await page.$eval('.viewer-title', (e) => e.textContent), withText.title, 'the title is seen in the viewer')
    assert.match(await page.$eval('.viewer-date', (e) => e.textContent ?? ''), /December/, 'the date is seen in the viewer')
    assert.match(await page.$eval('.viewer-text', (e) => e.textContent ?? ''), /A synthetic afternoon/, 'the caption is seen in the viewer')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
  })

  await step('the viewer steps through the library, stars a photo, and opens its Day', async () => {
    const docs = await apiDocs(page)
    const days = docs.filter((d) => d.key.startsWith('day:') && d.value.photos?.length).sort((a, b) => b.key.localeCompare(a.key))
    const firstDay = days[0].key.slice(4)
    const secondFull = days[0].value.photos[1].full
    await page.click('.library-print-img')
    await page.waitForSelector('.viewer')
    await page.waitForSelector('.viewer-mount img')
    assert.equal(await page.$eval('.viewer-count', (e) => e.textContent), '1 / 288')
    assert.match(await page.$eval('.viewer-date', (e) => e.textContent ?? ''), /December 24/)
    assert.ok(await page.$('.viewer-day'), 'the viewer can open the photo’s Day')
    const firstSrc = await page.$eval('.viewer-mount img', (e) => (e as HTMLImageElement).src)
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.querySelector('.viewer-count')?.textContent === '2 / 288')
    await page.waitForFunction((src) => (document.querySelector('.viewer-mount img') as HTMLImageElement)?.src !== src, {}, firstSrc)
    await shot(page, '03-viewer-open')

    await page.click('.viewer-star')
    await page.waitForSelector('.viewer-star[aria-pressed="true"]')
    await waitStarred(page, secondFull)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
    await page.waitForSelector(`[data-full="${secondFull}"] .library-print-star`)

    // The starred filter now includes the photo starred in the viewer.
    await page.click('xpath/.//div[contains(@class,"library-bar")]//button[normalize-space(.)="Starred"]')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '33 starred')
    assert.ok(await page.$(`[data-full="${secondFull}"]`), 'the newly starred photo appears under Starred')
    await page.click('xpath/.//div[contains(@class,"library-bar")]//button[normalize-space(.)="All"]')
    await page.waitForFunction(() => document.querySelector('.library-count')?.textContent === '288 photos')

    // The day link turns to the photo's Day page.
    await page.click(`[data-full="${secondFull}"] .library-print-img`)
    await page.waitForSelector('.viewer')
    await page.click('.viewer-day')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
    await page.waitForFunction((day) => location.hash === `#/day/${day}`, {}, firstDay)
    await page.waitForSelector('.day-photos .polaroid-img img')
    assert.equal(await page.$$eval('.day-photos .polaroid-img img', (x) => x.length), 3)
    await page.goto(`${origin}/#/library/2026-12-24`)
    await page.waitForSelector('.library-month')
  })

  await step('a print opens with the keyboard, and Escape returns focus to it', async () => {
    await page.focus('.library-print-img')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.viewer')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('library-print-img')), true, 'focus comes back to the print')
  })

  await step('a narrow window keeps the grid and the viewer inside it', async () => {
    await page.setViewport({ width: 420, height: 800 })
    await sleep(300)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no sideways scroll')
    assert.equal(await page.$eval('.library-rail', (e) => getComputedStyle(e).display), 'none', 'the timeline rail is hidden in a narrow window')
    const columns = await page.$$eval('.library-cell', (els) => new Set(els.slice(0, 12).map((e) => Math.round((e as HTMLElement).offsetLeft))).size)
    assert.ok(columns >= 1 && columns <= 2, `the grid closes to ${columns} column(s)`)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForFunction(() => document.querySelectorAll('.library-print img').length > 0, { timeout: 15000 })
    await sleep(250)
    await shot(page, '04-library-narrow')
    await page.click('.library-print-img')
    await page.waitForSelector('.viewer')
    const inside = await page.$$eval('.viewer-mount, .viewer-caption, .viewer-controls', (els) =>
      els.every((e) => {
        const r = e.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
      }),
    )
    assert.equal(inside, true, 'the viewer stays inside a narrow window')
    await shot(page, '05-viewer-narrow')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
    await page.setViewport({ width: 1440, height: 900 })
    await sleep(200)
  })

  await step('Writing size changes the viewer caption', async () => {
    const withText = await photoWithText(page)
    assert.ok(withText, 'a synthetic photo with a caption')
    const open = async () => {
      await page.click(`[data-full="${withText.full}"] .library-print-img`)
      await page.waitForSelector('.viewer-text')
    }
    await open()
    const before = await page.$eval('.viewer-text', (e) => parseFloat(getComputedStyle(e).fontSize))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
    await openSettings(page, 'Look & feel')
    await (await page.waitForSelector('xpath/.//div[@role="group" and @aria-label="Writing size"]//button[normalize-space(.)="Larger"]'))!.click()
    await closeSettings(page)
    await open()
    const after = await page.$eval('.viewer-text', (e) => parseFloat(getComputedStyle(e).fontSize))
    assert.ok(after > before * 1.3, `viewer captions grow with Writing size (${before}px → ${after}px)`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.viewer'))
    await openSettings(page, 'Look & feel')
    await (await page.waitForSelector('xpath/.//div[@role="group" and @aria-label="Writing size"]//button[normalize-space(.)="Normal"]'))!.click()
    await closeSettings(page)
  })

  await step('turning the add-on off from its own page shows Month behind Settings, and keeps every photo on its Day', async () => {
    await page.goto(`${origin}/#/library/2026-12-24`)
    await page.waitForSelector('.library-month')
    await openSettings(page, 'Add-ons')
    const behind = () => page.evaluate(() => ({ view: document.querySelector('main.desk')?.className ?? '', paper: !!document.querySelector('main.desk .page, main.desk .sheet') }))
    await page.click('input[role="switch"][aria-label="Photos"]')
    await waitSaved(page)
    assert.deepEqual(await behind(), { view: 'desk view-month', paper: true }, 'Month, not a blank desk, behind Settings')
    await shot(page, 'off-from-own-page')
    await page.click('input[role="switch"][aria-label="Photos"]')
    await page.waitForSelector('main.desk .library-month')
    assert.equal((await behind()).view, 'desk view-library', 'turned back on, the page you came from is behind again')
    await page.click('input[role="switch"][aria-label="Photos"]')
    await waitSaved(page)
    await closeSettings(page)
    assert.match(await page.evaluate(() => location.hash), /^#\/month\/2026-12-24$/)
    assert.equal((await tabLabels(page)).some((t) => t.includes('Photos')), false)
    await page.goto(`${origin}/#/library/2026-12-24`)
    await page.waitForFunction(() => location.hash.startsWith('#/month/'))
    await openSettings(page, 'Add-ons')
    await page.click('input[role="switch"][aria-label="Photos"]')
    await waitSaved(page)
    await closeSettings(page)
    await page.goto(`${origin}/#/library/2026-12-24`)
    await page.waitForSelector('.library-month')
    assert.equal(await printCount(page), 288, 'the photos were never part of the add-on')
    assert.equal(await libraryCount(page), '288 photos')
  })

  await step('the library viewer disables a photo star when its Day is locked', async () => {
    const docs = await apiDocs(page)
    const day = docs.find((d) => d.key.startsWith('day:') && d.value.photos?.length)!
    const full = day.value.photos[0].full
    const response = await page.evaluate(async ({ d, level }) => {
      const r = await fetch('/api/docs', {
        method: 'PUT',
        headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(level), 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: [{ key: d.key, baseRev: d.rev, value: { ...d.value, locked: true } }] }),
      })
      return r.status
    }, { d: day, level: API_LEVEL })
    assert.equal(response, 200)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.goto(`${origin}/#/library/2026-12-24`)
    await page.waitForSelector(`[data-full="${full}"] .library-print-img`)
    await page.click(`[data-full="${full}"] .library-print-img`)
    await page.waitForSelector('.viewer-star')
    assert.equal(await page.$eval('.viewer-star', (e) => (e as HTMLButtonElement).disabled), true)
    assert.equal(await page.$eval('.viewer-star', (e) => e.getAttribute('title')), 'This day is locked')
    await page.keyboard.press('Escape')
  })

  assert.deepEqual(errors, [], 'no page errors')
  console.log(`all passed; screenshots in ${shots}`)
} catch (e) {
  console.log(`FAIL: ${(e as Error).stack ?? e}`)
  process.exitCode = 1
} finally {
  await browser.close()
  server.kill()
  await sleep(300)
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
