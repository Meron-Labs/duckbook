// Clicks for the browser checks that wait for their target to be still and attached. Settings redraws
// when the sync status changes, so a handle found a moment ago can be replaced before it is clicked.

import type { ElementHandle, Page } from 'puppeteer-core'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Wait until an element's box has stopped changing, or give up after `budget` ms. */
export async function holdStill(handle: ElementHandle, budget = 2000) {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < budget) {
    const box = await handle.boundingBox().catch(() => null)
    if (!box) return
    const now = [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(',')
    if (now === last) return
    last = now
    await sleep(25)
  }
}

/**
 * Open Settings on its Data tab. Settings can be closing or re-drawing when this is called (it stays in
 * the page a moment after Close), so a tab that never shows, or that is replaced, is looked for again.
 */
export async function openDataTab(page: Page) {
  for (let attempt = 0; ; attempt++) {
    try {
      if (!(await page.$('.settings'))) await settledClick(page, 'button[aria-label="Settings"]')
      await settledClick(page, 'xpath/.//button[contains(@class,"sd-tab") and normalize-space(.)="Data"]', 5000)
      await page.waitForSelector('.sync-setting', { timeout: 5000 })
      return
    } catch (e) {
      if (attempt >= 3) throw e
      await sleep(100)
    }
  }
}

/** Close Settings (if open) and wait until it is gone, so the next step does not meet it half-closed. */
export async function closeSettings(page: Page) {
  if (!(await page.$('.settings'))) return
  await settledClick(page, 'button[aria-label="Close settings"]')
  await page.waitForSelector('.settings', { hidden: true })
}

/**
 * Click the first element matching `selector` (CSS, or 'xpath/…') once it exists and has stopped moving.
 * If the page replaces it between finding and clicking, look again; any other failure is reported.
 */
export async function settledClick(page: Page, selector: string, timeout = 15_000) {
  const until = Date.now() + timeout
  for (;;) {
    try {
      const handle = await page.waitForSelector(selector, { timeout: Math.max(1, until - Date.now()) })
      if (handle) {
        await holdStill(handle)
        await handle.click()
        return
      }
    } catch (e) {
      const replaced = /detached|not clickable|not visible|Execution context|Node is/i.test((e as Error).message)
      if (!replaced || Date.now() > until) throw e
    }
    await sleep(50)
  }
}
