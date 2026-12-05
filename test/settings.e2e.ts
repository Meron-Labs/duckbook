// Settings in Chrome, using an isolated synthetic notebook and a stub desktop bridge.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import puppeteer, { type Page } from 'puppeteer-core'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-settings-'))
const shots = process.env.E2E_SHOTS ?? path.join(os.tmpdir(), 'duckbook-settings-shots')
fs.mkdirSync(shots, { recursive: true })
const reservation = net.createServer()
await new Promise<void>((resolve) => reservation.listen(0, '127.0.0.1', resolve))
const port = (reservation.address() as net.AddressInfo).port
await new Promise<void>((resolve, reject) => reservation.close((e) => e ? reject(e) : resolve()))
assert.ok(![5317, 5481].includes(port))
const base = `http://localhost:${port}`
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, DUCKBOOK_PORT: String(port), DUCKBOOK_DATA_DIR: dir }, stdio: 'ignore' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const select = async (page: Page, label: string) => {
  await (await page.waitForSelector(`xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="${label}"]`))!.click()
  await sleep(120)
}
const button = async (page: Page, label: string) => (await page.waitForSelector(`xpath/.//section[contains(@class,"settings")]//button[normalize-space(.)="${label}"]`))!.click()
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${base}/api/health`, { headers: { 'X-Duckbook': '1' } })).ok) break } catch {}
    if (i > 50 || server.exitCode !== null) throw new Error('Synthetic server did not start')
    await sleep(100)
  }
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('duckbook:tour', JSON.stringify(['month', 'week', 'day', 'reflect', 'focus', 'contacts']))
  })
  await page.setViewport({ width: 1280, height: 800 })
  await page.goto(`${base}/#/day/2026-11-09`)
  await page.waitForSelector('button[aria-label="Settings"]')
  await page.type('.day-page .line textarea', 'Synthetic Settings check')
  await page.waitForSelector('[data-save="saved"]')
  await page.click('button[aria-label="Settings"]')
  assert.equal(await page.$('xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Updates"]'), null)
  const sections = ['Look & feel', 'Planning', 'Focus timer', 'Shortcuts', 'Privacy', 'Data', 'Add-ons']
  for (const section of sections) {
    await select(page, section)
    if (section === 'Add-ons') {
      await page.click('input[aria-label="Contacts"]')
    }
    for (const trigger of await page.$$('.sd-more')) {
      await trigger.focus()
      await page.keyboard.press('Enter')
      assert.equal(await trigger.evaluate((e) => {
        const panel = document.getElementById(e.getAttribute('aria-controls')!)
        return e.getAttribute('aria-expanded') === 'true' && panel?.closest('.sd-row') === e.closest('.sd-row') && !panel?.hidden
      }), true, `${section}: details expand inside their row`)
      await page.keyboard.press('Enter')
      assert.equal(await trigger.evaluate((e) => e.getAttribute('aria-expanded')), 'false')
    }
    assert.equal(await page.$$eval('.sd-body details', (els) => els.every((el) => !!el.closest('.sd-row'))), true, 'no floating disclosure lines')
    await page.click('.sd-head h2')
    await page.screenshot({ path: path.join(shots, `${sections.indexOf(section)}-${section.replace(/[^a-z]/gi, '-')}.png`) as `${string}.png` })
  }
  if (process.env.SETTINGS_CAPTURE_ONLY) {
    console.log(`Captured baseline sections: ${shots}`)
  } else {
    await select(page, 'Look & feel')
    for (const label of ['Handwritten', 'Serif', 'Small', 'Normal', 'Large', 'Larger', 'Largest', 'White', 'Cream', 'Ink dot', 'Hatched', 'Tick']) await button(page, label)
    assert.equal(await page.$eval('html', (e) => (e as HTMLElement).dataset.ink), 'serif')
    assert.equal(await page.evaluate(() => localStorage.getItem('duckbook:ink-size')), 'largest')
    assert.equal(await page.evaluate(() => localStorage.getItem('duckbook:paper')), 'cream')
    assert.equal(await page.evaluate(() => localStorage.getItem('duckbook:habit-mark')), 'tick')
    await button(page, 'Show the tour again')
    await select(page, 'Planning')
    await page.click('input[role="switch"][aria-label="Copy the plan into each new week"]')
    await select(page, 'Focus timer')
    for (const b of await page.$$('.stepper button')) await b.click()
    await page.click('button[aria-label="More minutes of focus"]')
    await page.click('button[aria-label="More minutes of break"]')
    for (const label of ['Small', 'Full screen', 'Over the page']) await button(page, label)
    await select(page, 'Add-ons')
    for (const label of ['Year', 'Focus', 'DISC colours', 'Blur notes', 'Blur DISC', 'Photos', 'Holidays']) await page.click(`input[aria-label="${label}"]`)
    await page.waitForSelector('[data-save="saved"]')
    const saved = await page.evaluate(async () => {
      const data = await (await fetch('/api/data', { headers: { 'X-Duckbook': '1' } })).json()
      return data.docs.find((d: { key: string }) => d.key === 'settings').value
    })
    assert.equal(saved.ink, 'serif')
    assert.equal(saved.focusMin, 30)
    assert.equal(saved.breakMin, 6)
    assert.equal(saved.autoCopyWeek, true)
    assert.deepEqual(saved.modules, { focusMap: true, contacts: true, holidays: true, disc: true, year: true, photoLibrary: true })
    assert.deepEqual(await page.evaluate(() => ['duckbook:blur-notes', 'duckbook:blur-disc', 'duckbook:timer-view'].map((k) => localStorage.getItem(k))), ['off', 'off', 'overlay'])
    await select(page, 'Privacy')
    await button(page, 'Set a 6-digit PIN')
    const fields = await page.$$('.pin-field input')
    for (const field of fields) await field.type('246810')
    await button(page, 'Save PIN')
    await page.waitForSelector('.pin-form', { hidden: true })
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/lock-settings') && r.request().method() === 'PUT'),
      page.select('select[aria-label="Lock after"]', '30'),
    ])
    await button(page, 'Change PIN')
    const change = await page.$$('.pin-field input')
    await change[0].type('246810')
    await change[1].type('135790')
    await change[2].type('135790')
    await button(page, 'Save PIN')
    await page.waitForSelector('.pin-form', { hidden: true })
    await sleep(300)
    // Rotating a PIN can invalidate an in-flight request made with the previous session.
    if (await page.$('.lock-shell .pin-dots')) {
      await page.keyboard.type('135790')
      await page.waitForSelector('.settings')
    }
    await button(page, 'Turn off')
    await page.type('.pin-field input', '135790')
    await button(page, 'Turn off lock')
    await page.waitForSelector('.pin-form', { hidden: true })
    await select(page, 'Data')
    await button(page, 'Back up now')
    await (await page.waitForSelector('.sd-backups'))!.click()
    await page.waitForSelector('.restore-open')
    await page.click('.restore-open')
    await button(page, 'Cancel')
    for (const summary of await page.$$('.sd-more:not(.sd-backups)')) {
      await summary.focus()
      await page.keyboard.press('Enter')
    }
    await page.click('.sd-head h2')
    await page.screenshot({ path: path.join(shots, 'data-folder-details.png') as `${string}.png` })
    await page.click('button[aria-label="Your pages: More"]')
    await page.screenshot({ path: path.join(shots, 'data-info-details.png') as `${string}.png` })
    const download = await page.createCDPSession()
    await download.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir })
    await button(page, 'Export JSON')
    for (let i = 0; !fs.readdirSync(dir).some((f) => /^duckbook-.*\.json$/.test(f)); i++) {
      if (i > 50) throw new Error('Export did not download')
      await sleep(100)
    }
    const exported = path.join(dir, fs.readdirSync(dir).find((f) => /^duckbook-.*\.json$/.test(f))!)
    await (await page.$('.settings input[type="file"]'))!.uploadFile(exported)
    await page.waitForSelector('.confirm-box')
    await button(page, 'Replace my pages')
    await page.waitForFunction(() => document.querySelector('.settings')?.textContent?.includes('Imported:'))
    for (const width of [760, 540, 360]) {
      await page.setViewport({ width, height: 740 })
      for (const section of sections) {
        await select(page, section)
        assert.equal(await page.$eval('.sd-body', (e) => e.scrollWidth <= e.clientWidth + 1), true, `${section} fits ${width}`)
      }
      await page.screenshot({ path: path.join(shots, `narrow-${width}.png`) as `${string}.png` })
    }
    await page.keyboard.press('Escape')
    await page.waitForSelector('.settings', { hidden: true })
    await page.click('button[aria-label="Settings"]')
    await page.waitForFunction(() => !!document.activeElement?.closest('.settings'))
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.settings')), true, 'focus enters Settings')
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.settings')), true, 'focus stays in Settings')
    }
    for (let i = 0; i < 40; i++) {
      await page.keyboard.down('Shift')
      await page.keyboard.press('Tab')
      await page.keyboard.up('Shift')
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.settings')), true, 'reverse focus stays in Settings')
    }
    await page.keyboard.press('Escape')
    await page.waitForSelector('.settings', { hidden: true })
    assert.equal(await page.$eval('button[aria-label="Settings"]', (e) => e === document.activeElement), true, 'focus returns to opener')
    console.log('ok - Settings controls, PIN lifecycle, sections, narrow windows and keyboard focus')
  }
  // Exercise desktop-only presentation through the same bridge contract, without launching a real profile.
  const desktop = await browser.newPage()
  await desktop.evaluateOnNewDocument(() => {
    const w = window as any
    w.duckbookView = { setTextSize: async (f: number) => { w.testTextSize = f; return true } }
    w.testUpdateActions = []
    w.duckbookUpdates = {
      subscribe: () => () => {},
      run: async (action: string) => {
        w.testUpdateActions.push(action)
        return { status: action === 'check' ? 'available' : action === 'download' ? 'ready' : action === 'install' ? 'installing' : 'none', current: '0.1.2', version: '0.1.3', notes: 'Synthetic release notes.' }
      },
    }
    localStorage.setItem('duckbook:tour', JSON.stringify(['day']))
  })
  await desktop.setViewport({ width: 1100, height: 800 })
  await desktop.goto(`${base}/#/day/2026-11-09`)
  await desktop.waitForSelector('button[aria-label="Settings"]')
  await desktop.click('button[aria-label="Settings"]')
  await select(desktop, 'Look & feel')
  if (!process.env.SETTINGS_CAPTURE_ONLY) {
    for (const factor of ['Small', 'Normal', 'Large', 'Larger']) {
      await (await desktop.waitForSelector(`xpath/.//div[@role="group" and @aria-label="Size"]//button[normalize-space(.)="${factor}"]`))!.click()
    }
    assert.equal(await desktop.evaluate(() => (window as any).testTextSize), 1.3)
  }
  await desktop.screenshot({ path: path.join(shots, 'desktop-look.png') as `${string}.png` })
  await select(desktop, 'Updates')
  await desktop.screenshot({ path: path.join(shots, 'desktop-updates.png') as `${string}.png` })
  await button(desktop, 'Check now')
  if (!process.env.SETTINGS_CAPTURE_ONLY) {
    await button(desktop, 'Download')
    await desktop.screenshot({ path: path.join(shots, 'desktop-update-ready.png') as `${string}.png` })
    await button(desktop, 'Install and restart')
    assert.deepEqual(await desktop.evaluate(() => (window as any).testUpdateActions), ['get', 'check', 'download', 'install'])
  }
  console.log(`Settings screenshots: ${shots}`)
} catch (error) {
  const pages = await browser.pages()
  const failed = pages.at(-1)!
  await failed.screenshot({ path: path.join(shots, 'failure.png') as `${string}.png` })
  console.error(await failed.evaluate(() => document.body.innerText))
  throw error
} finally {
  await browser.close()
  server.kill()
}

