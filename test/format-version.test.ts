import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../server/db.ts'
import { readWeb } from '../server/web-import.ts'
import { SCHEMA_VERSION, SchemaError, emptyState, normalizeState } from '../src/lib/schema.ts'
import { startTestServer } from './helpers.ts'

const day = { grateful: 'synthetic', tasks: [], notes: '', sentence: '' }
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-format-'))
const metaOf = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value)
  } finally {
    db.close()
  }
}

/** A notebook as a format 1 version leaves it (pages, and its meta saying 1). */
function formatOneNotebook(dir: string, pages = true) {
  const store = new Store(dir)
  if (pages) store.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: day }])
  store.setMeta('schema_version', 1)
  store.close()
}

test('this build writes format 3, never 2 (the scrapbook branch used it)', () => {
  assert.equal(SCHEMA_VERSION, 3)
  assert.equal(emptyState().version, 3)
  const dir = tempDir()
  try {
    new Store(dir).close()
    assert.equal(metaOf(path.join(dir, 'duckbook.sqlite')), 3)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a format 1 notebook is backed up, verified and kept for good, then marked 3', () => {
  const dir = tempDir()
  try {
    formatOneNotebook(dir)
    const store = new Store(dir)
    try {
      assert.equal(store.getMeta('schema_version'), 3)
      const [backup, ...others] = store.listBackups()
      assert.equal(others.length, 0)
      assert.equal(backup.kind, 'pre-upgrade')
      assert.equal(backup.verified, true)
      const file = path.join(store.backupDir, backup.file)
      assert.equal(metaOf(file), 1, 'the backup is the notebook as the older version left it')
      const copy = new DatabaseSync(file, { readOnly: true })
      try {
        assert.deepEqual(store.allDocs(copy), store.allDocs())
      } finally {
        copy.close()
      }
      for (let i = 0; i < 22; i++) store.createBackup('pre-import')
      assert.ok(store.listBackups().some((b) => b.file === backup.file), 'not pruned with the import and restore backups')
    } finally {
      store.close()
    }
    const again = new Store(dir)
    assert.equal(again.listBackups().filter((b) => b.kind === 'pre-upgrade').length, 1, 'marked once')
    again.close()

    const empty = tempDir()
    formatOneNotebook(empty, false)
    const store2 = new Store(empty)
    assert.equal(store2.getMeta('schema_version'), 3)
    assert.equal(store2.listBackups().length, 0, 'no pages, nothing to back up')
    store2.close()
    fs.rmSync(empty, { recursive: true, force: true })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a notebook marked 2 or newer than 3 is refused and left as it was', () => {
  for (const [v, why] of [[2, /can't read \(schema 2\)/], [4, /newer duckbook \(schema 4\)/]] as const) {
    const dir = tempDir()
    try {
      formatOneNotebook(dir)
      const db = new DatabaseSync(path.join(dir, 'duckbook.sqlite'))
      db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(v))
      db.close()
      assert.throws(() => new Store(dir), why)
      assert.equal(metaOf(path.join(dir, 'duckbook.sqlite')), v)
      assert.deepEqual(fs.readdirSync(path.join(dir, 'backups')), [])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('imports read format 1 and 3 and refuse 2 and anything newer, in the state and the export envelope', () => {
  const data = (version?: unknown) => ({ ...(version === undefined ? {} : { version }), days: { '2026-10-19': day } })
  for (const v of [undefined, 1, 3]) assert.deepEqual(normalizeState(data(v)).state.days['2026-10-19'], day)
  assert.throws(() => normalizeState(data(2)), /can't read \(data version 2\)/)
  assert.throws(() => normalizeState(data(4)), /newer version of duckbook \(data version 4\)/)
  assert.throws(() => normalizeState(data('3')), SchemaError)
  const envelope = (formatVersion: unknown, version = 3) => ({ format: 'duckbook-export', formatVersion, state: data(version) })
  for (const f of [1, 3]) assert.ok(normalizeState(envelope(f)).state.days['2026-10-19'])
  assert.throws(() => normalizeState(envelope(2)), SchemaError)
  assert.throws(() => normalizeState(envelope(4)), /newer version/)
  assert.throws(() => normalizeState(envelope(3, 2)), SchemaError, 'a format 2 state inside is refused too')
})

test('an export says format 3 and imports back here', async () => {
  const s = await startTestServer()
  try {
    assert.equal((await s.call('PUT', '/api/docs', { changes: [{ key: 'day:2026-10-19', baseRev: 0, value: day }] })).status, 200)
    const exported = (await s.call('GET', '/api/export')).json
    assert.equal(exported.formatVersion, 3)
    assert.equal(exported.state.version, 3)
    const back = await s.call('POST', '/api/import', { data: exported, source: 'file', replace: true })
    assert.equal(back.status, 200, JSON.stringify(back.json))
  } finally {
    await s.cleanup()
  }
})

test('the browser-notebook copy reads format 1 and 3 folders and refuses 2 and newer', () => {
  for (const [v, ok] of [[1, true], [3, true], [2, false], [4, false]] as const) {
    const dir = tempDir()
    try {
      const store = new Store(dir)
      store.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: day }])
      store.setMeta('schema_version', v)
      store.close()
      if (ok) assert.deepEqual(readWeb(dir)!.state.days['2026-10-19'], day)
      else assert.throws(() => readWeb(dir), v === 4 ? /newer duckbook/ : /not supported/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})
