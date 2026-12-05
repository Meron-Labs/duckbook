import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { start } from '../server/main.ts'
import { Store } from '../server/db.ts'
import { GoogleError } from '../server/sync/google.ts'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncError, SyncRunner } from '../server/sync/runner.ts'
import { API_LEVEL } from '../src/lib/schema.ts'

const SECRET = 'synthetic private journal line'

test('unexpected errors reach the page and the log without their message; deliberate ones keep theirs', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-errors-'))
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-dist-'))
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html>')
  const logged: string[] = []
  const realLog = console.log
  console.log = (...a: unknown[]) => void logged.push(a.join(' '))
  const srv = await start({ port: 0, dataDir, distDir })
  const call = async (method: string, url: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${srv.port}${url}`, { method, headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, json: (await r.json()) as { error: string } }
  }
  try {
    // A JSON.parse failure quotes the text around the fault, which may be page text.
    const parseError = () => JSON.parse(`{"notes": ${SECRET}`)
    const store = srv.store as unknown as Record<string, unknown>
    store.createBackup = parseError
    const backup = await call('POST', '/api/backups')
    assert.equal(backup.status, 500)
    assert.ok(!backup.json.error.includes(SECRET), backup.json.error)

    // The same inside a sync route, which used to answer with the raw message.
    store.setMeta = parseError
    const leave = await call('POST', '/api/sync/forget', {})
    assert.equal(leave.status, 502)
    assert.ok(!leave.json.error.includes(SECRET), leave.json.error)
    delete store.setMeta

    assert.ok(logged.some((m) => m.includes('POST /api/backups') && m.includes('SyntaxError')), logged.join('\n'))
    assert.ok(logged.some((m) => m.includes('POST /api/sync/forget') && m.includes('SyntaxError')), logged.join('\n'))
    assert.ok(logged.every((m) => !m.includes(SECRET)), logged.join('\n'))

    // A message the sync code means for the person still arrives as written.
    srv.store.setMeta('sync_config', { notebookId: '0123456789abcdef', joinedAt: new Date().toISOString() })
    const join = await call('POST', '/api/sync/join', { mode: 'start', drive: 'folder:synthetic', notebookId: null })
    assert.equal(join.json.error, 'Sync is already on.')
  } finally {
    console.log = realLog
    await srv.stop()
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(distDir, { recursive: true, force: true })
  }
})

test('a damaged page never reaches the log or the startup error by its text', async () => {
  const damage = (dir: string, stamp1: boolean) => {
    const store = new Store(dir)
    store.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: { grateful: '', tasks: [], notes: 'fine', sentence: '' } }])
    if (stamp1) store.setMeta('schema_version', 1)
    store.close()
    const db = new DatabaseSync(path.join(dir, 'duckbook.sqlite'))
    db.prepare('UPDATE docs SET value = ? WHERE key = ?').run(`{"notes": ${SECRET}`, 'day:2026-10-19')
    db.close()
  }
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-dist-'))
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html>')
  const logged: string[] = []
  const realLog = console.log
  console.log = (...a: unknown[]) => void logged.push(a.join(' '))
  const dirs: string[] = []
  try {
    // Opened by this version for the first time: the backup before marking it fails on the damaged page.
    const first = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-errors-'))
    dirs.push(first)
    damage(first, true)
    await assert.rejects(start({ port: 0, dataDir: first, distDir }), (e: Error) => !e.message.includes(SECRET) && e.message.includes('day:2026-10-19'))

    // Already this version's: the startup backup and the photo cleanup fail on it, and say so without its text.
    const second = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-errors-'))
    dirs.push(second)
    damage(second, false)
    const srv = await start({ port: 0, dataDir: second, distDir })
    // A request that reads the damaged page: the log names the error's class, never the text.
    const r = await fetch(`http://localhost:${srv.port}/api/data`, { headers: { 'X-Duckbook': '1' } })
    assert.equal(r.status, 500)
    await srv.stop()
    assert.ok(logged.some((m) => m.includes('GET /api/data StoreError')), logged.join('\n'))
    assert.ok(logged.some((m) => m.includes('startup backup failed')), logged.join('\n'))
    assert.ok(logged.some((m) => m.includes('photo cleanup failed')), logged.join('\n'))
    assert.ok(logged.every((m) => !m.includes(SECRET)), logged.join('\n'))
  } finally {
    console.log = realLog
    for (const d of [...dirs, distDir]) fs.rmSync(d, { recursive: true, force: true })
  }
})

test('the sync status and log show messages written for the person, and only the kind of any other error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-errors-'))
  const store = new Store(path.join(dir, 'notebook'))
  const folder = new FolderRemote(path.join(dir, 'drive'))
  let fail: Error | null = null
  const remote = new Proxy(folder, {
    get: (t, k) => (k === 'list' ? async (...a: unknown[]) => {
      if (fail) throw fail
      return (t.list as (...x: unknown[]) => unknown).apply(t, a)
    } : Reflect.get(t, k)),
  })
  const logs: string[] = []
  const runner = new SyncRunner(store, async () => remote, (m) => logs.push(m))
  try {
    fs.mkdirSync(path.join(dir, 'drive'))
    await runner.join('start')

    // Unexpected: its message could quote page text.
    fail = new TypeError(`cannot read ${SECRET}`)
    await assert.rejects(runner.syncNow())
    assert.equal(runner.state().error, 'Sync stopped on an unexpected error (TypeError).')
    assert.ok(logs.some((m) => m === 'sync: unexpected TypeError'), logs.join('\n'))
    assert.ok(logs.every((m) => !m.includes(SECRET)), logs.join('\n'))

    // Written for the person: shown and logged as written.
    for (const known of [new GoogleError(503, 'Google Drive is not reachable (offline?).'), new SyncError('Google Drive is not connected.')]) {
      fail = known
      await assert.rejects(runner.syncNow())
      assert.equal(runner.state().error, known.message)
      assert.equal(logs.at(-1), `sync: ${known.message}`)
    }
    fail = null
    await runner.syncNow()
    assert.equal(runner.state().error, null)
  } finally {
    runner.stop()
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
