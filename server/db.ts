// SQLite storage for the planner: one row per page, global monotonically increasing revisions,
// verified backups, and verified restore/import. Node's built-in node:sqlite, synchronous API:
// every function here runs to completion without interleaving with other requests.

import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Sync, type Op } from './sync/engine.ts'
import { KnownError, safeMessage } from './errors.ts'
import { rebaseDoc } from '../src/lib/tree.ts'
import { NewerPageError, PHOTO_ID, SCHEMA_VERSION, carryUnknown, docsToState, guardListCounts, normalizeDoc, otherPageKey, parseDocKey, photoRefs, readableFormat, repairDoc, stateToDocs, summarize, unknownCount, type Doc, type Quarantined, type State } from '../src/lib/schema.ts'

export interface StoredDoc { key: string; rev: number; value: unknown }
export interface Change { key: string; baseRev: number; value: unknown }
export interface BackupInfo { file: string; kind: string; createdAt: string; docs: number; bytes: number; verified: boolean }

export class ConflictError extends Error {
  conflicts: StoredDoc[]
  constructor(conflicts: StoredDoc[]) {
    super('Some pages were changed in another tab.')
    this.conflicts = conflicts
  }
}

export class RestoreError extends KnownError {
  name = 'RestoreError'
}

/** A problem with the notebook's own files, described for the person. */
export class StoreError extends KnownError {
  name = 'StoreError'
}

const BACKUP_FILE = /^duckbook-\d{8}-\d{6}-\d{3}-[a-z-]+\.sqlite$/
const DAY = 86_400_000

export class Store {
  readonly db: DatabaseSync
  readonly dataDir: string
  readonly backupDir: string
  readonly photoDir: string
  readonly sync: Sync

  constructor(dataDir: string) {
    this.dataDir = dataDir
    this.backupDir = path.join(dataDir, 'backups')
    this.photoDir = path.join(dataDir, 'photos')
    fs.mkdirSync(this.backupDir, { recursive: true })
    fs.mkdirSync(this.photoDir, { recursive: true })
    this.db = new DatabaseSync(path.join(dataDir, 'duckbook.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, value TEXT NOT NULL, rev INTEGER NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS backups (file TEXT PRIMARY KEY, kind TEXT NOT NULL, created_at TEXT NOT NULL,
        docs INTEGER NOT NULL, bytes INTEGER NOT NULL, verified INTEGER NOT NULL, content_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS quarantine (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, source TEXT NOT NULL,
        path TEXT NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS doc_revs (key TEXT NOT NULL, rev INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY (key, rev));
    `)
    const v = this.getMeta<number>('schema_version')
    try {
      if (v === undefined) {
        this.setMeta('schema_version', SCHEMA_VERSION)
        this.setMeta('created_at', new Date().toISOString())
      } else if (typeof v === 'number' && v > SCHEMA_VERSION) {
        throw new StoreError(`The database was created by a newer duckbook (schema ${v}). Refusing to open it.`)
      } else if (!readableFormat(v)) {
        throw new StoreError(`The database was written by a build of duckbook this one can't read (schema ${String(v)}). Refusing to open it.`)
      } else if (v !== SCHEMA_VERSION) this.stampFormat()
      this.sync = new Sync(this.db)
      // Pages saved before the op-log existed, or by an older duckbook since, become operations now.
      if ((this.getMeta<number>('data_version') ?? 0) !== (this.getMeta<number>('sync_data_version') ?? 0)) this.tx(() => this.reconcile())
    } catch (e) {
      this.db.close()
      throw e
    }
  }

  close() {
    this.db.close()
  }

  /**
   * Mark a database an older version wrote with this version's format, so that version refuses it
   * from now on instead of opening it and dropping what it does not know. A verified backup of the
   * database as it was is taken first (kept for good); if that fails, nothing is marked.
   */
  private stampFormat() {
    try {
      if (this.docCount()) this.createBackup('pre-upgrade')
    } catch (e) {
      throw new StoreError(`The notebook could not be backed up before this version marks it as its own, so it was left as it was. The backup failed with ${safeMessage(e)}`)
    }
    this.setMeta('schema_version', SCHEMA_VERSION)
  }

  getMeta<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
    return row ? (JSON.parse(row.value) as T) : undefined
  }

  setMeta(key: string, value: unknown) {
    if (value === undefined || value === null) this.db.prepare('DELETE FROM meta WHERE key = ?').run(key)
    else this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  /** Every write gets a revision never used before, so stale tabs can't match after an import or restore. */
  private nextRev() {
    const r = (this.getMeta<number>('rev_counter') ?? 0) + 1
    this.setMeta('rev_counter', r)
    return r
  }

  private touch() {
    const v = (this.getMeta<number>('data_version') ?? 0) + 1
    this.setMeta('data_version', v)
    this.setMeta('sync_data_version', v)
  }

  /** Record as local operations whatever differs between the pages and the op-log. Pages of a kind this version does not know never sync. */
  private reconcile() {
    const docs = new Map(this.allDocs().filter((d) => parseDocKey(d.key)).map((d) => [d.key, d.value]))
    const known = (this.db.prepare('SELECT DISTINCT key FROM sync_leaves').all() as { key: string }[]).map((r) => r.key)
    for (const key of new Set([...docs.keys(), ...known])) {
      const merged = this.sync.materialize(key)
      const before = merged === undefined ? undefined : repairDoc(key, merged).value
      if (JSON.stringify(before) !== JSON.stringify(docs.get(key))) this.sync.recordLocal(key, before, docs.get(key))
    }
    this.setMeta('sync_data_version', this.getMeta<number>('data_version') ?? 0)
  }

  docCount() {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM docs').get() as { n: number }).n
  }

  allDocs(db: DatabaseSync = this.db): StoredDoc[] {
    const rows = db.prepare('SELECT key, value, rev FROM docs ORDER BY key').all() as { key: string; value: string; rev: number }[]
    return rows.map((r) => {
      try {
        return { key: r.key, rev: r.rev, value: JSON.parse(r.value) }
      } catch {
        // JSON.parse's own message would quote the page; this names only the page.
        throw new StoreError(`The page ${r.key} is damaged in the database.`)
      }
    })
  }

  /**
   * Compare-and-swap save of changed pages. All or nothing. A page that moved on since the tab read
   * it (another tab, or sync) is merged when its base version is still known; the merged pages are
   * returned so the tab can show them. Otherwise it is a conflict.
   */
  putDocs(changes: Change[], force = false): { revs: Record<string, number>; merged: Record<string, unknown>; refused: string[] } {
    const clean = changes.map((c) => ({ key: c.key, baseRev: c.baseRev, value: normalizeDoc(c.key, c.value), sent: c.value }))
    return this.tx(() => {
      const get = this.db.prepare('SELECT key, value, rev FROM docs WHERE key = ?')
      const getOld = this.db.prepare('SELECT value FROM doc_revs WHERE key = ? AND rev = ?')
      const conflicts: StoredDoc[] = []
      const merged: Record<string, unknown> = {}
      // A page a newer build changed in a way this version cannot save over is left as it is; the
      // rest of the save goes through, and the tab is told which pages were refused.
      const refused = new Set<string>()
      // Fields this version does not know, on the copy the tab started from, go back into its save:
      // it could not have removed what it cannot see. See carryUnknown.
      const carry = (c: (typeof clean)[number], from: string) => {
        try {
          return carryUnknown(c.key, JSON.parse(from), c.value, c.sent).value
        } catch (e) {
          if (!(e instanceof NewerPageError)) throw e
          refused.add(c.key)
          return c.value
        }
      }
      for (const c of clean) {
        const cur = get.get(c.key) as { key: string; value: string; rev: number } | undefined
        if ((cur?.rev ?? 0) === c.baseRev || force) {
          if (cur) {
            const sent = c.value
            c.value = carry(c, cur.value)
            if (!refused.has(c.key) && JSON.stringify(sent) !== JSON.stringify(c.value)) merged[c.key] = c.value
          }
          continue
        }
        const base = cur && c.baseRev ? (getOld.get(c.key, c.baseRev) as { value: string } | undefined) : undefined
        if (cur && base) {
          const mine = carry(c, base.value)
          // The current page may hold fields the tab's copy did not; the tab must keep its own number
          // of goals for positions to keep naming the same goals (see guardListCounts).
          try {
            guardListCounts(c.key, JSON.parse(base.value), JSON.parse(cur.value), c.sent)
          } catch (e) {
            if (!(e instanceof NewerPageError)) throw e
            refused.add(c.key)
          }
          if (refused.has(c.key)) continue
          c.value = repairDoc(c.key, rebaseDoc(JSON.parse(base.value), mine, JSON.parse(cur.value))).value
          merged[c.key] = c.value
        } else conflicts.push(cur ? { key: cur.key, rev: cur.rev, value: JSON.parse(cur.value) } : { key: c.key, rev: 0, value: null })
      }
      if (conflicts.length) throw new ConflictError(conflicts)
      const now = new Date().toISOString()
      const revs: Record<string, number> = {}
      for (const c of clean) {
        if (refused.has(c.key)) continue
        const cur = get.get(c.key) as { value: string } | undefined
        // Diff against the stored page as this version reads it: fields an older version did not
        // write are already at their defaults, not edits made now (which would override another
        // device's real change to them).
        this.sync.recordLocal(c.key, cur ? repairDoc(c.key, JSON.parse(cur.value)).value : undefined, c.value)
        revs[c.key] = this.writeDoc(c.key, c.value, now)
      }
      if (Object.keys(revs).length) this.touch()
      return { revs, merged, refused: [...refused] }
    })
  }

  /** Set values aside where Settings counts them and the export carries them. */
  private keepAside(items: Quarantined[], source: string, now: string) {
    const q = this.db.prepare('INSERT INTO quarantine (at, source, path, value) VALUES (?, ?, ?, ?)')
    for (const item of items) q.run(now, source, item.path, JSON.stringify(item.value) ?? 'null')
  }

  /** Write one page with a new revision, keeping recent versions so a tab's late save can be merged. */
  private writeDoc(key: string, value: unknown, now: string) {
    const rev = this.nextRev()
    const text = JSON.stringify(value)
    this.db
      .prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, rev = excluded.rev, updated_at = excluded.updated_at')
      .run(key, text, rev, now)
    this.db.prepare('INSERT INTO doc_revs (key, rev, value) VALUES (?, ?, ?)').run(key, rev, text)
    this.db.prepare('DELETE FROM doc_revs WHERE key = ? AND rev NOT IN (SELECT rev FROM doc_revs WHERE key = ? ORDER BY rev DESC LIMIT 20)').run(key, key)
    return rev
  }

  /**
   * Apply operations from another device and rewrite the pages they touch. Values that don't fit
   * after a merge go to quarantine, never lost. Returns the keys whose pages changed.
   */
  applyRemote(ops: Op[]): string[] {
    return this.tx(() => this.applyOps(ops))
  }

  private applyOps(ops: Op[]): string[] {
    const keys = new Set<string>()
    for (const op of ops) if (op.dev !== this.sync.device && parseDocKey(op.key) && this.sync.apply(op)) keys.add(op.key)
    const changed: string[] = []
    const get = this.db.prepare('SELECT value FROM docs WHERE key = ?')
    const now = new Date().toISOString()
    for (const key of keys) {
      const merged = this.sync.materialize(key)
      const cur = get.get(key) as { value: string } | undefined
      // Not a page at all: refuse the whole batch (it rolls back) rather than show a blank page.
      if (merged !== undefined && (typeof merged !== 'object' || merged === null || Array.isArray(merged))) throw new RestoreError(`Changes from another device would make ${key} unreadable; none were applied.`)
      if (merged === undefined) {
        if (cur) this.db.prepare('DELETE FROM docs WHERE key = ?').run(key)
        if (cur) changed.push(key)
        continue
      }
      const { value, quarantine } = repairDoc(key, merged)
      const text = JSON.stringify(value)
      if (cur?.value === text) continue
      this.writeDoc(key, value, now)
      const q = this.db.prepare('INSERT INTO quarantine (at, source, path, value) VALUES (?, ?, ?, ?)')
      for (const item of quarantine) q.run(now, 'sync', item.path, JSON.stringify(item.value) ?? 'null')
      changed.push(key)
    }
    if (changed.length) this.touch()
    return changed
  }

  /**
   * Replace this device's pages with a notebook from other devices, given all its operations.
   * A verified backup is taken first; everything happens in one transaction.
   */
  takeRemote(ops: Op[]) {
    const backup = this.docCount() ? this.createBackup('pre-sync') : null
    this.withNewDevice(() => {
      // Pages of a kind this version does not know never sync, so the Drive notebook has no say over them.
      for (const d of this.allDocs()) if (parseDocKey(d.key)) this.db.prepare('DELETE FROM docs WHERE key = ?').run(d.key)
      this.db.exec('DELETE FROM doc_revs')
      this.applyOps(ops)
      this.touch()
    })
    return { backup: backup?.file ?? null }
  }

  /**
   * Start the op-log again from the pages as they are, as a new device, so this device's operations
   * alone describe every page (before it starts a notebook in Drive or merges into one).
   */
  restartOpLog() {
    this.withNewDevice(() => {
      for (const d of this.allDocs()) if (parseDocKey(d.key)) this.sync.recordLocal(d.key, undefined, d.value)
      this.setMeta('sync_data_version', this.getMeta<number>('data_version') ?? 0)
    })
  }

  private withNewDevice(fn: () => void) {
    try {
      this.tx(() => {
        this.sync.reset()
        fn()
      })
    } finally {
      this.sync.reloadDevice()
    }
  }

  contentHash(db: DatabaseSync = this.db) {
    const h = createHash('sha256')
    for (const d of this.allDocs(db)) h.update(d.key).update('\0').update(JSON.stringify(d.value)).update('\0')
    return h.digest('hex')
  }

  /**
   * Replace every page with `state` (import, migration, restore). Takes a verified backup first,
   * writes in one transaction, then reads everything back and compares before reporting success.
   * Pages of a kind this version does not know are kept as they are: written when the input has
   * them, and never removed when it does not. `kept` counts them and the fields this version cannot show.
   */
  replaceAll(input: State | Doc[], opts: { reason: 'pre-import' | 'pre-migration' | 'pre-restore'; quarantine?: Quarantined[]; source: string; extraPages?: Doc[] }) {
    const given = [...(Array.isArray(input) ? input : stateToDocs(input)), ...(opts.extraPages ?? [])]
    const docs = given.map((d) => ({ key: d.key, value: otherPageKey(d.key) ? d.value : normalizeDoc(d.key, d.value) }))
    const backup = this.docCount() ? this.createBackup(opts.reason) : null
    let all: Doc[] = []
    this.tx(() => {
      const current = this.allDocs()
      const incoming = new Set(docs.map((d) => d.key))
      const keptOther = current.filter((d) => !parseDocKey(d.key) && !incoming.has(d.key)).map((d) => ({ key: d.key, value: d.value }))
      all = [...docs, ...keptOther]
      // Only pages this version knows sync.
      const old = new Map(current.filter((d) => parseDocKey(d.key)).map((d) => [d.key, d.value]))
      const next = new Map(docs.filter((d) => parseDocKey(d.key)).map((d) => [d.key, d.value]))
      for (const key of new Set([...old.keys(), ...next.keys()])) this.sync.recordLocal(key, old.get(key), next.get(key))
      this.db.exec('DELETE FROM docs')
      const now = new Date().toISOString()
      for (const d of all) this.writeDoc(d.key, d.value, now)
      this.keepAside(opts.quarantine ?? [], opts.source, now)
      this.touch()
      // Compared in SQLite's order (code units), not the locale's, so equal pages always compare equal.
      const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
      const expected = JSON.stringify([...all].sort(byKey))
      const actual = JSON.stringify(this.allDocs().map((d) => ({ key: d.key, value: d.value })))
      if (expected !== actual) throw new RestoreError('Pages read back after writing did not match. Nothing was replaced; your previous pages are also in the backup taken just before.')
    })
    return { backup: backup?.file ?? null, summary: summarize(docsToState(docs)), kept: unknownCount(all), setAside: opts.quarantine?.length ?? 0 }
  }

  // ───────── backups ─────────

  createBackup(kind: string): BackupInfo {
    const now = new Date()
    const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').replace(/\.(\d{3})Z$/, '-$1')
    const file = `duckbook-${stamp}-${kind}.sqlite`
    const full = path.join(this.backupDir, file)
    this.db.prepare('VACUUM INTO ?').run(full)
    const hash = this.contentHash()
    const docs = this.docCount()
    let verified = false
    const copy = new DatabaseSync(full, { readOnly: true })
    try {
      const ok = (copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check === 'ok'
      verified = ok && this.contentHash(copy) === hash
    } finally {
      copy.close()
    }
    if (!verified) {
      fs.rmSync(full, { force: true })
      throw new StoreError('Backup failed its verification check and was discarded.')
    }
    const bytes = fs.statSync(full).size
    this.db
      .prepare('INSERT INTO backups (file, kind, created_at, docs, bytes, verified, content_hash) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(file, kind, now.toISOString(), docs, bytes, hash)
    this.setMeta('last_backup', { at: now.toISOString(), dataVersion: this.getMeta<number>('data_version') ?? 0 })
    this.pruneBackups()
    return { file, kind, createdAt: now.toISOString(), docs, bytes, verified }
  }

  /** Take an automatic backup if pages changed since the last one and it's been at least `minHours`. */
  autoBackup(minHours: number): BackupInfo | null {
    const last = this.getMeta<{ at: string; dataVersion: number }>('last_backup')
    const version = this.getMeta<number>('data_version') ?? 0
    if (!this.docCount() || (last && last.dataVersion === version)) return null
    if (last && Date.now() - Date.parse(last.at) < minHours * 3600_000) return null
    return this.createBackup('auto')
  }

  listBackups(): BackupInfo[] {
    const rows = this.db.prepare('SELECT file, kind, created_at, docs, bytes, verified FROM backups ORDER BY created_at DESC').all() as {
      file: string
      kind: string
      created_at: string
      docs: number
      bytes: number
      verified: number
    }[]
    return rows
      .filter((r) => fs.existsSync(path.join(this.backupDir, r.file)))
      .map((r) => ({ file: r.file, kind: r.kind, createdAt: r.created_at, docs: r.docs, bytes: r.bytes, verified: r.verified === 1 }))
  }

  /**
   * Retention: automatic backups are all kept for 2 days, then one per day for 30 days, then one per
   * week for 26 weeks. The 30 newest manual and 20 newest pre-import/restore backups are kept.
   * The backups taken before moving browser pages and before a database was first opened by a
   * version with a newer format are never pruned.
   */
  private pruneBackups(now = Date.now()) {
    const forever = ['pre-migration', 'pre-upgrade']
    const all = this.listBackups() // newest first
    const keep = new Set<string>()
    const seen = new Set<string>()
    for (const b of all.filter((x) => x.kind === 'auto')) {
      const age = now - Date.parse(b.createdAt)
      const d = new Date(b.createdAt)
      const bucket = age < 2 * DAY ? b.file : age < 30 * DAY ? `d${d.toISOString().slice(0, 10)}` : age < 182 * DAY ? `w${Math.floor(d.getTime() / (7 * DAY))}` : null
      if (bucket && !seen.has(bucket)) {
        seen.add(bucket)
        keep.add(b.file)
      }
    }
    all.filter((x) => x.kind === 'manual').slice(0, 30).forEach((b) => keep.add(b.file))
    all.filter((x) => forever.includes(x.kind)).forEach((b) => keep.add(b.file))
    all.filter((x) => !['auto', 'manual', ...forever].includes(x.kind)).slice(0, 20).forEach((b) => keep.add(b.file))
    for (const b of all.filter((x) => !keep.has(x.file))) {
      fs.rmSync(path.join(this.backupDir, b.file), { force: true })
      this.db.prepare('DELETE FROM backups WHERE file = ?').run(b.file)
    }
  }

  // ───────── photos: JPEG files named by the sha256 of their bytes, shared by the pages and every backup ─────────

  /** Store a photo and return its name. The same bytes always get the same name and are kept once. */
  savePhoto(bytes: Buffer): string {
    const id = createHash('sha256').update(bytes).digest('hex')
    const file = path.join(this.photoDir, `${id}.jpg`)
    if (fs.existsSync(file) && fs.statSync(file).size === bytes.length) return id
    const tmp = `${file}.${process.pid}.tmp`
    const fd = fs.openSync(tmp, 'w')
    try {
      fs.writeSync(fd, bytes)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, file)
    return id
  }

  readPhoto(id: string): Buffer | null {
    if (!PHOTO_ID.test(id)) return null
    const file = path.join(this.photoDir, `${id}.jpg`)
    return fs.existsSync(file) ? fs.readFileSync(file) : null
  }

  /**
   * Delete photo files that neither the pages nor any kept backup refer to, so restoring any backup
   * always finds its photos. Files younger than `graceMs` are kept: a photo is uploaded a moment
   * before the page that refers to it is saved.
   */
  cleanPhotos(graceMs = DAY): number {
    const keep = this.heldPhotos(this.db)
    for (const b of this.listBackups()) {
      const copy = new DatabaseSync(path.join(this.backupDir, b.file), { readOnly: true })
      try {
        for (const id of this.heldPhotos(copy)) keep.add(id)
      } finally {
        copy.close()
      }
    }
    let removed = 0
    for (const name of fs.readdirSync(this.photoDir)) {
      const file = path.join(this.photoDir, name)
      const id = name.replace(/\.jpg$/, '')
      const stale = Date.now() - fs.statSync(file).mtimeMs > graceMs
      if (stale && (name.endsWith('.tmp') || (name.endsWith('.jpg') && !keep.has(id)))) {
        fs.rmSync(file, { force: true })
        removed++
      }
    }
    return removed
  }

  /** Photo files a database's pages refer to, and any a value set aside there names, so quarantine keeps its photos too. */
  private heldPhotos(db: DatabaseSync): Set<string> {
    const out = photoRefs(this.allDocs(db))
    const rows = db.prepare('SELECT value FROM quarantine').all() as { value: string }[]
    for (const r of rows) for (const id of r.value.match(/[0-9a-f]{64}/g) ?? []) out.add(id)
    return out
  }

  quarantined(): { at: string; source: string; path: string; value: unknown }[] {
    const rows = this.db.prepare('SELECT at, source, path, value FROM quarantine ORDER BY id').all() as { at: string; source: string; path: string; value: string }[]
    return rows.map((r) => ({ at: r.at, source: r.source, path: r.path, value: JSON.parse(r.value) }))
  }

  /**
   * Restore pages from a backup file. The current pages are backed up first; lock settings are kept.
   * The backup must match the hash recorded when it was taken. Its pages are then read as this
   * version reads them (a backup from an older version gains the newer defaults), and replaceAll
   * checks, before committing, that exactly those pages were written.
   */
  restoreBackup(file: string) {
    if (!BACKUP_FILE.test(file)) throw new RestoreError('Unknown backup.')
    const row = this.db.prepare('SELECT content_hash FROM backups WHERE file = ?').get(file) as { content_hash: string } | undefined
    const full = path.join(this.backupDir, file)
    if (!row || !fs.existsSync(full)) throw new RestoreError('That backup file is missing.')
    const copy = new DatabaseSync(full, { readOnly: true })
    let docs: StoredDoc[]
    try {
      const ok = (copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check === 'ok'
      if (!ok || this.contentHash(copy) !== row.content_hash) throw new RestoreError('That backup is damaged; nothing was changed.')
      docs = this.allDocs(copy)
    } finally {
      copy.close()
    }
    // Read as an import reads: what this version cannot keep in place is set aside, not a failed recovery.
    const quarantine: Quarantined[] = []
    const pages = docs.map((d) => {
      if (!parseDocKey(d.key)) return { key: d.key, value: d.value }
      const r = repairDoc(d.key, d.value)
      quarantine.push(...r.quarantine)
      return { key: d.key, value: r.value }
    })
    return this.replaceAll(pages, { reason: 'pre-restore', source: `restore:${file}`, quarantine })
  }
}
