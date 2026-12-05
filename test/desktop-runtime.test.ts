// The desktop notebook runtime (desktop/runtime.ts) reports a startup failure to the app, which shows
// it in a native dialog. A damaged page must reach that dialog by its key, never by its text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../server/db.ts'

const SECRET = 'synthetic private journal line'

test('a startup failure reaches the desktop app without page text', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-runtime-'))
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-dist-'))
  try {
    const store = new Store(dataDir)
    store.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: { grateful: '', tasks: [], notes: 'fine', sentence: '' } }])
    store.close()
    // A damaged entry in the sync op-log, read when the store reconciles it with the pages at start.
    const db = new DatabaseSync(path.join(dataDir, 'duckbook.sqlite'))
    db.prepare("UPDATE sync_leaves SET value = ? WHERE key = ? AND path LIKE '%notes%'").run(`{"notes": ${SECRET}`, 'day:2026-10-19')
    db.prepare("UPDATE meta SET value = '0' WHERE key = 'sync_data_version'").run()
    db.close()

    // Electron's utility process gives the runtime a parent port; this stands in for it.
    const posted: { type: string; error?: string }[] = []
    const parent = Object.assign(new EventEmitter(), { postMessage: (m: { type: string; error?: string }) => void posted.push(m) })
    Object.defineProperty(process, 'parentPort', { value: parent, configurable: true })
    // By URL: it is Electron-side code, outside the server's type check.
    await import(new URL('../desktop/runtime.ts', import.meta.url).href)
    parent.emit('message', { data: { type: 'start', options: { port: 0, dataDir, distDir, quiet: true } } })
    for (let i = 0; i < 100 && !posted.length; i++) await new Promise((r) => setTimeout(r, 20))
    const said = posted[0]?.error ?? ''
    assert.equal(posted[0]?.type, 'error')
    assert.ok(!said.includes(SECRET), said)
    assert.match(said, /SyntaxError/)
  } finally {
    process.exitCode = 0
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(distDir, { recursive: true, force: true })
  }
})
