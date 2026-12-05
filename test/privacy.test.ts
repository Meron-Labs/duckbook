import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { RestoreError, Store } from '../server/db.ts'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncRunner } from '../server/sync/runner.ts'
import { readWeb } from '../server/web-import.ts'

const SECRET = 'synthetic private journal line'
const day = (notes: string) => ({ grateful: '', tasks: [], notes, sentence: '', })
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-privacy-'))

test('damaged Drive files are reported by name, never by quoting their text', async () => {
  const dir = temp()
  const folder = path.join(dir, 'drive')
  const store = new Store(path.join(dir, 'notebook'))
  const logs: string[] = []
  const runner = new SyncRunner(store, async () => new FolderRemote(folder), (m) => logs.push(m))
  try {
    // A truncated notebook file stops joining.
    fs.mkdirSync(folder)
    fs.writeFileSync(path.join(folder, 'notebook.json'), `{"format": ${SECRET}`)
    await assert.rejects(runner.join('replace'), (e: Error) => !e.message.includes(SECRET) && /notebook\.json/.test(e.message))
    fs.rmSync(path.join(folder, 'notebook.json'))

    // A truncated changes file from another device stops the sync, with the same care in the log and status.
    await runner.join('start')
    fs.writeFileSync(path.join(folder, 'ops-0123456789abcdef-000000000001.json'), `{"format":"duckbook-ops","ops":[{"text": ${SECRET}`)
    await assert.rejects(runner.syncNow())
    const error = runner.state().error ?? ''
    assert.match(error, /ops-0123456789abcdef-000000000001\.json/)
    assert.ok(!error.includes(SECRET), error)
    assert.ok(logs.length && logs.every((m) => !m.includes(SECRET)), logs.join('\n'))
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a damaged browser notebook page is refused without quoting its text', () => {
  const dir = temp()
  try {
    const web = new Store(dir)
    web.putDocs([{ key: 'day:2026-10-01', baseRev: 0, value: day('fine') }])
    web.close()
    const db = new DatabaseSync(path.join(dir, 'duckbook.sqlite'))
    db.prepare('UPDATE docs SET value = ? WHERE key = ?').run(`{"notes": ${SECRET}`, 'day:2026-10-01')
    db.close()
    assert.throws(() => readWeb(dir), (e: Error) => e instanceof RestoreError && !e.message.includes(SECRET) && e.message.includes('day:2026-10-01'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
