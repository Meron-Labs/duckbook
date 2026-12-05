import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../server/db.ts'
import { SchemaError, docsToState, normalizeDoc, photoRefs, repairDoc, unhandledKind, type DocKind } from '../src/lib/schema.ts'

const hex = (c: string) => c.repeat(64)
const day = { grateful: '', tasks: [], notes: 'synthetic', sentence: '' }

test('a page kind without its own case is a type error and a run-time error, never settings', () => {
  // Type level: leaving a kind out of a switch makes the `never` argument fail to compile.
  const onlyDays = (kind: DocKind) => {
    switch (kind) {
      case 'day': return 'day'
      // @ts-expect-error every other kind reaches unhandledKind
      default: return unhandledKind(kind)
    }
  }
  assert.equal(onlyDays('day'), 'day')
  assert.throws(() => onlyDays('settings'), /No handling for page kind "settings"/)
  assert.throws(() => unhandledKind('scrapbook' as never), /No handling for page kind "scrapbook"/)

  // Unknown keys are refused by validation and left out of State; nothing lands in settings.
  for (const key of ['scrapbook:2026-10-19', 'inventory', 'settings:x']) {
    assert.throws(() => normalizeDoc(key, { ink: 'hand' }), SchemaError)
    assert.throws(() => repairDoc(key, { ink: 'hand' }), SchemaError)
  }
  const s = docsToState([{ key: 'inventory', value: { ink: 'hand', focusMin: 50 } }, { key: 'scrapbook:2026-10-19', value: { ink: 'hand' } }])
  assert.equal(s.settings.ink, 'serif')
  assert.equal(s.settings.focusMin, 25)
})

test('media references: day photos by their fields, a page kind this build cannot read by any photo name in it', () => {
  const refs = photoRefs([
    { key: 'day:2026-10-19', value: { ...day, photos: [{ full: hex('a'), thumb: hex('b'), w: 4, h: 3 }] } },
    // Text that only looks like a name is not a reference on a known page.
    { key: 'week:2026-10-19', value: { goal: hex('c') } },
    { key: 'scrapbook:2026-10-19', value: { items: [{ picture: { file: hex('d') } }, 'not a photo'] } },
    { key: 'day:0002-10-22', value: { photos: [{ full: hex('e'), thumb: hex('e') }] } },
  ])
  assert.deepEqual([...refs].sort(), [hex('a'), hex('b'), hex('d'), hex('e')])
})

test('photo cleanup keeps files that only a backup of a page kind this build cannot read refers to', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-kinds-'))
  const store = new Store(dir)
  try {
    const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n])
    const [kept, onDay, loose] = [1, 2, 3].map((n) => store.savePhoto(jpeg(n)))
    store.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: { ...day, photos: [{ full: onDay, thumb: onDay, w: 1, h: 1 }] } }])
    // As a newer build would leave it: a page of a kind this build does not know, naming a photo.
    store.db.prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, ?, ?)').run('scrapbook:2026-10-19', JSON.stringify({ items: [{ picture: kept }] }), 999, new Date().toISOString())
    store.createBackup('manual')
    store.db.prepare('DELETE FROM docs WHERE key = ?').run('scrapbook:2026-10-19')
    const old = new Date(Date.now() - 3 * 86_400_000)
    for (const id of [kept, onDay, loose]) fs.utimesSync(path.join(store.photoDir, `${id}.jpg`), old, old)
    assert.equal(store.cleanPhotos(), 1)
    const left = new Set(fs.readdirSync(store.photoDir).map((f) => f.slice(0, 64)))
    assert.deepEqual([kept, onDay, loose].map((id) => left.has(id)), [true, true, false])
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
