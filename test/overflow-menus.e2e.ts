// The add-on “…” menu and the page “…” menus, in a real browser against a throwaway server.
// Synthetic data only. Run: npm run build && node test/overflow-menus.e2e.ts
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import puppeteer, { type Page } from 'puppeteer-core'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-overflow-'))
const shots = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'duckbook-overflow-shots')
fs.mkdirSync(shots, { recursive: true })
const reservation = net.createServer()
await new Promise<void>((resolve) => reservation.listen(0, '127.0.0.1', resolve))
const port = (reservation.address() as net.AddressInfo).port
await new Promise<void>((resolve, reject) => reservation.close((e) => (e ? reject(e) : resolve())))
assert.ok(![5317, 5481].includes(port), 'never use the real notebook ports')
const base = `http://localhost:${port}`
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_PORT: String(port), DUCKBOOK_DATA_DIR: dir }, stdio: 'ignore' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const browserPath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p))
if (!browserPath) throw new Error('No Chrome/Edge found for browser checks.')
const browser = await puppeteer.launch({ executablePath: browserPath, headless: true })

const step = async (name: string, fn: () => Promise<void>) => {
  await fn()
  console.log(`ok - ${name}`)
}
const shot = async (page: Page, name: string) => {
  await sleep(250)
  await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` })
}
const visit = async (page: Page, view: string, date = '2026-11-09') => {
  await page.goto(`${base}/#/${view}/${date}`)
  await page.waitForSelector('.tabs')
  await sleep(250)
}
const openSettings = async (page: Page) => {
  await page.click('button[aria-label="Settings"]')
  await page.waitForSelector('.settings')
  await (await page.waitForSelector('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Add-ons"]'))!.click()
  await page.waitForSelector('input[aria-label="Focus"]')
}
const closeSettings = async (page: Page) => {
  await page.click('.sd-close')
  await page.waitForSelector('.settings', { hidden: true })
}
const tabLabels = (page: Page) => page.$$eval('.tabs .tab', (els) => els.map((e) => e.lastChild?.textContent?.trim() ?? ''))
const menuTrigger = 'button[aria-label^="Add-ons"]'
const openAddOnMenu = async (page: Page) => {
  await page.click(menuTrigger)
  await page.waitForSelector('.tab-menu-pop')
}
const closeMenu = async (page: Page) => {
  await page.keyboard.press('Escape')
  await page.waitForSelector('.tab-menu-pop', { hidden: true })
}
const saved = async (page: Page) => {
  await sleep(50)
  await page.waitForSelector('[data-save="saved"]', { timeout: 5000 })
}
const docs = (page: Page) =>
  page.evaluate(async () => ((await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()) as { docs: { key: string; value: any }[] }).docs)
const boxOf = (page: Page, sel: string) =>
  page.$eval(sel, (e) => {
    const r = e.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  })
const pageMenuItem = async (page: Page, label: RegExp) => {
  for (const item of await page.$$('.page-menu-item')) {
    if (label.test(await item.evaluate((e) => e.textContent ?? ''))) return item
  }
  throw new Error(`No page menu item matches ${label}`)
}

try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break
    } catch {}
    if (i > 50 || server.exitCode !== null) throw new Error('Synthetic server did not start')
    await sleep(100)
  }
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && !/401|409|Failed to load resource/.test(m.text()) && errors.push(m.text()))
  await page.evaluateOnNewDocument(() => localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts', 'year'])))
  await page.setViewport({ width: 1440, height: 900 })
  await visit(page, 'day')

  await step('enabled add-ons keep their tabs; the “…” lists them, pinned', async () => {
    await openSettings(page)
    for (const label of ['Year', 'Focus', 'Contacts']) {
      const on = await page.$eval(`input[role="switch"][aria-label="${label}"]`, (e) => (e as HTMLInputElement).checked)
      if (!on) await page.click(`input[role="switch"][aria-label="${label}"]`)
    }
    await saved(page)
    await closeSettings(page)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Focus', 'Contacts'])
    await openAddOnMenu(page)
    assert.deepEqual(await page.$$eval('.tab-menu-item', (els) => els.map((e) => e.querySelectorAll('span')[1]?.textContent)), ['Year', 'Focus', 'Contacts'])
    assert.deepEqual(await page.$$eval('.tab-pin', (els) => els.map((e) => e.getAttribute('aria-checked'))), ['true', 'true', 'true'])
    const top = await page.evaluate(() => {
      const more = document.querySelector('button[aria-label^="Add-ons"]')!.getBoundingClientRect()
      const settings = document.querySelector('button[aria-label="Settings"]')!.getBoundingClientRect()
      return { moreRight: more.right, settingsLeft: settings.left }
    })
    assert.ok(top.moreRight <= top.settingsLeft, 'the add-on menu stays in the tab row, clear of the cog')
    await shot(page, '01-topbar-menu')
  })

  await step('unpinning moves a tab into the menu; its shortcut still works and the “…” shows the open page', async () => {
    await page.click('button[aria-label="Unpin Contacts tab"]')
    await sleep(150)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Focus'])
    assert.deepEqual(await page.$$eval('.tab-pin', (els) => els.map((e) => e.getAttribute('aria-checked'))), ['true', 'true', 'false'])
    await shot(page, '02-topbar-unpinned')
    await closeMenu(page)
    assert.equal(await page.$eval(menuTrigger, (e) => e === document.activeElement), true, 'focus returns to the “…” button')
    await page.keyboard.press('c')
    await page.waitForFunction(() => location.hash.startsWith('#/contacts/'))
    await page.waitForFunction(() => document.querySelector('button[aria-label^="Add-ons"]')?.classList.contains('is-active'))
    assert.equal(await page.$$eval('.tabs .tab', (els) => els.some((e) => e.textContent?.includes('Contacts'))), false)
    const active = await page.$eval(menuTrigger, (e) => ({ cls: e.className, label: e.getAttribute('aria-label') }))
    assert.match(active.cls, /is-active/)
    assert.match(active.label ?? '', /Contacts is open/)
    await shot(page, '03-topbar-active-unpinned')
  })

  await step('pinning from the menu brings the tab back', async () => {
    await openAddOnMenu(page)
    assert.equal(await page.$eval('.tab-menu-item.is-current', (e) => e.textContent?.includes('Contacts')), true)
    await page.click('button[aria-label="Pin Contacts tab"]')
    await sleep(150)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Focus', 'Contacts'])
    await closeMenu(page)
    assert.equal(await page.$eval('.tab.is-active', (e) => e.textContent?.includes('Contacts')), true)
    assert.equal(await page.$eval(menuTrigger, (e) => e.classList.contains('is-active')), false)
  })

  await step('the pin choice is saved and survives a reload', async () => {
    await openAddOnMenu(page)
    await page.click('button[aria-label="Unpin Focus tab"]')
    await sleep(150)
    await saved(page)
    await closeMenu(page)
    await page.reload()
    await page.waitForSelector('.tabs')
    await sleep(250)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Contacts'])
    await openAddOnMenu(page)
    assert.deepEqual(await page.$$eval('.tab-pin', (els) => els.map((e) => e.getAttribute('aria-checked'))), ['true', 'false', 'true'])
    await closeMenu(page)
    await page.keyboard.press('f')
    await page.waitForFunction(() => location.hash.startsWith('#/focus/'))
    await page.waitForFunction(() => document.querySelector('button[aria-label^="Add-ons"]')?.getAttribute('aria-label')?.includes('Focus is open'))
    assert.match(await page.$eval(menuTrigger, (e) => e.getAttribute('aria-label') ?? ''), /Focus is open/)
    await openAddOnMenu(page)
    await page.click('button[aria-label="Pin Focus tab"]')
    await sleep(150)
    await closeMenu(page)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Focus', 'Contacts'])
  })

  await step('Settings → Add-ons pins and unpins too', async () => {
    await openSettings(page)
    await page.click('.settings button[aria-label="Unpin Contacts tab"]')
    await sleep(150)
    await saved(page)
    await closeSettings(page)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Focus'])
    await openSettings(page)
    await page.click('.settings button[aria-label="Pin Contacts tab"]')
    await sleep(150)
    await saved(page)
    await closeSettings(page)
    assert.deepEqual(await tabLabels(page), ['Month', 'Week', 'Day', 'Reflect', 'Year', 'Focus', 'Contacts'])
  })

  await step('Day: the page “…” stars the day, and the (4) badge star stays', async () => {
    await visit(page, 'day')
    assert.equal(await page.$$eval('.page-menu-btn', (x) => x.length), 1)
    assert.ok(await page.$('.day-star'))
    await page.click('.page-menu-btn')
    await page.waitForSelector('.page-menu-pop')
    assert.equal((await page.$$('.page-menu-item')).length, 2, 'Day menu has star and lock actions')
    const item = await pageMenuItem(page, /Star this day/)
    assert.equal(await item.evaluate((e) => e.getAttribute('role')), 'menuitemcheckbox')
    assert.equal(await item.evaluate((e) => e.getAttribute('aria-checked')), 'false')
    assert.match((await item.evaluate((e) => e.textContent ?? '')) as string, /Star this day/)
    await shot(page, '04-page-menu-day')
    await item.click()
    await page.waitForSelector('.page-menu-pop', { hidden: true })
    await page.waitForSelector('.day-star.is-on')
    await saved(page)
    let day = (await docs(page)).find((d) => d.key === 'day:2026-11-09')!.value
    assert.equal(day.starred, true)
    await page.click('.page-menu-btn')
    await page.waitForSelector('.page-menu-pop')
    const starItem = await pageMenuItem(page, /Star this day/)
    assert.equal(await starItem.evaluate((e) => e.getAttribute('aria-checked')), 'true')
    await starItem.click()
    await page.waitForSelector('.day-star:not(.is-on)')
    await saved(page)
    day = (await docs(page)).find((d) => d.key === 'day:2026-11-09')!.value
    assert.equal('starred' in day, false)
  })

  await step('menus work from the keyboard', async () => {
    await page.focus('.page-menu-btn')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.page-menu-pop')
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('page-menu-item')), true)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.page-menu-pop', { hidden: true })
    assert.equal(await page.$eval('.page-menu-btn', (e) => e === document.activeElement), true)
    await page.focus(menuTrigger)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.tab-menu-pop')
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'menuitem')
    await page.keyboard.press('ArrowDown')
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'menuitemcheckbox')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.tab-menu-pop', { hidden: true })
    assert.equal(await page.$eval(menuTrigger, (e) => e === document.activeElement), true)
  })

  await step('page menus appear only where a page has actions', async () => {
    const pages = [
      ['day', '2026-11-09'],
      ['week', '2026-11-09'],
      ['reflect', '2026-11-09'],
      ['month', '2026-11-09'],
      ['year', '2026-06-01'],
      ['contacts', '2026-11-09'],
    ] as const
    for (const [view, date] of pages) {
      await visit(page, view, date)
      const menus = await page.$$eval('.page-menu-btn', (x) => x.length)
      const hasActions = ['day', 'week', 'reflect', 'month'].includes(view)
      if (!hasActions) {
        assert.equal(menus, 0, `${view}: no actions, no “…”`)
        assert.equal(await page.$('.menu-empty'), null, `${view}: no empty page menu`)
        continue
      }
      assert.equal(menus, 1, `${view}: page actions are available`)
      const place = await page.evaluate(() => {
        const el = document.querySelector('.page-menu-btn')!
        const btn = el.getBoundingClientRect()
        const paper = el.closest('.page')!.getBoundingClientRect()
        const stepper = document.querySelector('.date-stepper')?.getBoundingClientRect() ?? null
        return { btn: { left: btn.left, right: btn.right, top: btn.top, bottom: btn.bottom }, paper: { left: paper.left, right: paper.right }, stepper: stepper ? { top: stepper.top, bottom: stepper.bottom } : null }
      })
      assert.ok(place.btn.left >= place.paper.left && place.btn.right <= place.paper.right + 1, 'the menu sits on the paper')
      if (place.stepper) assert.ok(Math.abs((place.btn.top + place.btn.bottom) / 2 - (place.stepper.top + place.stepper.bottom) / 2) < 30, 'the menu sits by the date controls')
      await page.click('.page-menu-btn')
      await page.waitForSelector('.page-menu-pop')
      assert.ok(await page.$('.page-menu-item'), 'the menu has an action')
      assert.equal(await page.$('.menu-empty'), null, 'no empty page menu')
      await page.keyboard.press('Escape')
      await page.waitForSelector('.page-menu-pop', { hidden: true })
    }
    await visit(page, 'year')
    await shot(page, '06-no-page-menu')
  })

  await step('narrow windows and the desktop minimum: the row scrolls, the “…” stays, and both menus fit', async () => {
    for (const [width, height] of [
      [900, 650],
      [760, 800],
    ]) {
      await page.setViewport({ width, height })
      await visit(page, 'day')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true, `${width}: no sideways overflow`)
      const trigger = await boxOf(page, menuTrigger)
      assert.ok(trigger.left >= 0 && trigger.right <= width, `${width}: the “…” stays in view`)
      await openAddOnMenu(page)
      const menu = await boxOf(page, '.tab-menu-pop')
      assert.ok(menu.left >= 0 && menu.right <= width && menu.top >= 0 && menu.bottom <= height, `${width}: the add-on menu fits`)
      if (width === 760) await shot(page, '05-narrow-topbar-menu')
      await closeMenu(page)
      await page.click('.page-menu-btn')
      await page.waitForSelector('.page-menu-pop')
      const pageMenu = await boxOf(page, '.page-menu-pop')
      assert.ok(pageMenu.left >= 0 && pageMenu.right <= width && pageMenu.top >= 0 && pageMenu.bottom <= height, `${width}: the page menu fits`)
      if (width === 760) await shot(page, '06-narrow-page-menu')
      await closeMenu(page)
    }
    await page.setViewport({ width: 1440, height: 900 })
  })

  assert.deepEqual(errors, [], 'no console errors')
  console.log(`screenshots: ${shots}`)
} catch (e) {
  console.log(`FAIL: ${(e as Error).message}`)
  process.exitCode = 1
} finally {
  await browser.close()
  server.kill()
  await sleep(300)
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
