import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RestoreError, Store } from '../server/db.ts'
import { defaultSettings } from '../src/lib/schema.ts'

const day = { grateful: 'synthetic', tasks: [], notes: '', sentence: '' }

function withStore(fn: (store: Store) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-restore-'))
  const store = new Store(dir)
  try {
    fn(store)
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Pages as an older build stored them: settings from before stars, page locks and add-on tabs. */
function writeOlderPages(store: Store) {
  const now = new Date().toISOString()
  const put = store.db.prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, ?, ?)')
  put.run('settings', JSON.stringify({ ink: 'hand', focusMin: 30, breakMin: 5, modules: { focusMap: true, contacts: false, holidays: false, disc: false }, monthSize: 15, autoCopyWeek: false, autoCopiedWeek: null }), 1, now)
  put.run('day:2026-10-19', JSON.stringify(day), 2, now)
}

test('a backup an older build made restores, reports success, and reads with this build\'s defaults', () => {
  withStore((store) => {
    writeOlderPages(store)
    const backup = store.createBackup('manual')
    store.putDocs([{ key: 'day:2026-10-19', baseRev: 2, value: { ...day, grateful: 'changed after the backup' } }])
    const out = store.restoreBackup(backup.file)
    assert.equal(out.summary.days, 1)
    const docs = new Map(store.allDocs().map((d) => [d.key, d.value]))
    assert.deepEqual(docs.get('day:2026-10-19'), day)
    assert.deepEqual(docs.get('settings'), { ...defaultSettings(), ink: 'hand', focusMin: 30, modules: { ...defaultSettings().modules, focusMap: true } })
  })
})

test('a restore whose written pages do not read back as the backup is refused and changes nothing', () => {
  withStore((store) => {
    store.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: day }])
    const backup = store.createBackup('manual')
    store.putDocs([{ key: 'day:2026-10-19', baseRev: store.allDocs()[0].rev, value: { ...day, grateful: 'current' } }])
    const before = store.allDocs()
    // A write that lands differently from what was asked (a failing disk, a bug in a later change).
    const target = store as unknown as { writeDoc: (key: string, value: unknown, now: string) => number }
    const real = target.writeDoc.bind(store)
    target.writeDoc = (key, value, now) => real(key, { ...(value as object), grateful: 'damaged' }, now)
    assert.throws(() => store.restoreBackup(backup.file), RestoreError)
    target.writeDoc = real
    assert.deepEqual(store.allDocs(), before, 'the pages from before the restore are untouched')
  })
})
