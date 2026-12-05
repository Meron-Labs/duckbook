// Moves operations between this device and the shared folder: push this device's new operations as
// one file, pull other devices' files, and copy day photos both ways. Local saving never waits for it.

import { createHash } from 'node:crypto'
import { parseDocKey, photoRefs } from '../../src/lib/schema.ts'
import type { Store } from '../db.ts'
import type { Op } from './engine.ts'
import { KnownError } from '../errors.ts'
import { GoogleError, SignInChangedError } from './google.ts'
import type { Remote, RemoteFile } from './remote.ts'

const NOTEBOOK = 'notebook.json'
const OPS_FILE = /^ops-([0-9a-f]{16})-(\d{12})\.json$/
const PHOTO_FILE = /^photo-([0-9a-f]{64})\.jpg$/
const TS = /^\d{13}\.\d{6}\.[0-9a-f]{16}$/
const FIELD = /^(?:[A-Za-z@][A-Za-z0-9_-]{0,40}|\d{4}-\d{2}-\d{2})$/
const MAX_OPS_FILE = 50 * 1024 * 1024
/**
 * The format of the files this build writes. 2 = pages may hold fields an older build drops
 * (photo title/description, autoCopyWeek/autoCopiedWeek), so a build that only knows 1 must stop
 * syncing and ask for an update rather than silently lose them. 3 adds year review documents.
 * 4 adds day and photo stars and pinned add-ons: a format 3 device would drop them on save and then
 * delete them from the other devices. 5 = a device keeps fields it does not know and never sends their
 * removal, so a later build can add a field to a page without a new format. A new page kind still
 * needs one: changes to a kind this build does not know are refused, as is any newer file.
 * Files of any older format are read.
 */
const SYNC_FORMAT_VERSION = 5
/**
 * New files are found by modification time as Drive records it (never this computer's clock),
 * re-listing this far back for uploads still finishing when the last listing ran.
 */
const OVERLAP_MS = 10 * 60_000

export interface SyncConfig { notebookId: string; joinedAt: string }
/**
 * `stopping`: sync was turned off or signed out while a sync was under way; it ends before its next
 * transfer. `wrongDrive`: the connected Drive does not hold this notebook, so nothing is sent there.
 * `pendingSince`: the oldest change made here that is not in Drive yet (only while sync is on).
 */
export interface SyncState { lastSync: string | null; error: string | null; warning: string | null; running: boolean; stopping: boolean; wrongDrive: boolean; pendingSince: string | null }
export type JoinMode = 'start' | 'replace' | 'merge'
/** What the person was shown before choosing how to join (see inspect). */
export interface JoinExpect { drive: string; notebookId: string | null }
/** Setting up: `stop` is set by Pause, Sign out or Forget; `done` settles when setting up has ended. */
interface Onboarding { stop: boolean; done: Promise<void> }
/** `resumed`: the Drive notebook is the one this computer had paused, so it carried on with it instead. */
export interface JoinResult { backup: string | null; resumed: boolean; syncError: string | null }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A sync problem described for the person, in words written here (never quoting page or file text). */
export class SyncError extends KnownError {
  name = 'SyncError'
}

/** Sync was turned off (or signed out) during a sync: it ends quietly before its next transfer. */
class Stopped extends Error {
  name = 'Stopped'
}

/** Files from a newer duckbook: nothing may be sent to a notebook this build cannot fully read. */
class NewerFormatError extends SyncError {
  name = 'NewerFormatError'
}

export const WRONG_DRIVE = 'This Google account’s Drive doesn’t have the notebook this computer syncs with, so nothing was sent to it.'
const NEWER_NOTEBOOK = 'The notebook in Drive was made by a newer duckbook. Update this app first.'
const NEWER_DEVICE = 'Another device runs a newer duckbook. Update this app to keep syncing.'
const DRIVE_CHANGED = 'The Drive changed since you looked at it (another Google account, or another notebook there). Nothing was set up. Look at the Drive again.'
const STARTED_TWICE = 'Another computer started a notebook in this Drive at the same moment, so this computer did not join it. Nothing here changed. Look at the Drive again and choose how to continue.'

/** JSON.parse's own error quotes the text around the fault; this one names only the file. */
function parseFile(raw: Buffer, name: string): unknown {
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw new SyncError(`${name} in Drive is damaged or incomplete.`)
  }
}

/** A notebook file this build can sync with: not another kind of file, and not from a newer duckbook. */
function readableNotebook(meta: Record<string, unknown>) {
  if (meta.format !== 'duckbook-sync') throw new SyncError('The notebook file in Drive is not one duckbook can read.')
  if (typeof meta.version !== 'number' || meta.version > SYNC_FORMAT_VERSION) throw new NewerFormatError(NEWER_NOTEBOOK)
}

/**
 * The notebook file of a folder. Drive allows several files of one name, and two computers starting
 * at the same moment each make one: all of them take the oldest (then the lowest id) as the notebook.
 */
const manifestOf = (files: RemoteFile[]): RemoteFile | undefined =>
  files.filter((f) => f.name === NOTEBOOK).sort((a, b) => (a.modifiedTime ?? '').localeCompare(b.modifiedTime ?? '') || a.id.localeCompare(b.id))[0]

const validSeg = (s: unknown) =>
  typeof s === 'string' ? FIELD.test(s) : typeof s === 'number' ? Number.isInteger(s) && s >= 0 && s < 1000 : isObj(s) && Object.keys(s).length === 1 && typeof s.id === 'string' && s.id.length > 0 && s.id.length <= 100

/** A leaf value the page shapes can hold at this path: markers where structure goes, plain values elsewhere. */
function validValue(path: unknown[], v: unknown) {
  // A list emptied of its last entry retires its order.
  if (path[path.length - 1] === '@order') return (isObj(v) && v.$ === 'del' && Object.keys(v).length === 1) || (Array.isArray(v) && v.length <= 1000 && v.every((x) => typeof x === 'string' && x.length <= 100))
  if (isObj(v)) {
    const keys = Object.keys(v).length
    if (v.$ === 'arr') return keys === 2 && Number.isInteger(v.n) && (v.n as number) >= 0 && (v.n as number) <= 1000 && path.length > 0
    return keys === 1 && (v.$ === 'obj' || v.$ === 'del' || (v.$ === 'keyed' && path.length > 0))
  }
  if (!path.length) return false
  return v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 200_000)
}

function validOp(o: unknown): o is Op {
  if (!isObj(o) || typeof o.id !== 'string' || o.id.length > 64 || typeof o.dev !== 'string' || !/^[0-9a-f]{16}$/.test(o.dev)) return false
  if (typeof o.ts !== 'string' || !TS.test(o.ts) || typeof o.key !== 'string' || !parseDocKey(o.key) || typeof o.path !== 'string') return false
  let path: unknown
  try {
    path = JSON.parse(o.path)
  } catch {
    return false
  }
  if (!Array.isArray(path) || path.length > 8 || !path.every(validSeg)) return false
  if (o.kind === 'set') return validValue(path, o.value)
  return o.kind === 'text' && typeof o.upd === 'string' && o.upd.length <= 2_000_000 && path.length > 0
}

export class SyncRunner {
  readonly store: Store
  private remote: () => Promise<Remote | null>
  private log: (msg: string) => void
  private running: Promise<void> | null = null
  /** Setting up under way (see join): Pause, Sign out and Forget wait for it. */
  private onboarding: Onboarding | null = null
  private again = false
  private error: string | null = null
  private warning: string | null = null
  private wrongDrive = false
  private timer: NodeJS.Timeout | null = null
  private nudgeTimer: NodeJS.Timeout | null = null

  constructor(store: Store, remote: () => Promise<Remote | null>, log: (msg: string) => void = () => {}) {
    this.store = store
    this.remote = remote
    this.log = log
    store.db.exec('CREATE TABLE IF NOT EXISTS sync_files (name TEXT PRIMARY KEY, at TEXT NOT NULL)')
  }

  /** The notebook this computer syncs with, while sync is on. */
  config() {
    return this.store.getMeta<SyncConfig>('sync_config') ?? null
  }

  /**
   * The notebook this computer belongs to while sync is turned off. What it sent and received is kept,
   * so turning sync on again carries on with the same notebook. (Builds before pausing see sync as off.)
   */
  paused() {
    return this.store.getMeta<SyncConfig>('sync_paused') ?? null
  }

  state(): SyncState {
    const on = !!this.config()
    return {
      lastSync: this.store.getMeta<string>('sync_last') ?? null,
      error: this.error,
      warning: this.warning,
      running: !!this.running || !!this.onboarding,
      stopping: (!!this.running && !on) || !!this.onboarding?.stop,
      wrongDrive: this.wrongDrive,
      pendingSince: on ? this.pendingSince() : null,
    }
  }

  private pendingSince() {
    const after = this.store.getMeta<number>('sync_pushed') ?? 0
    const row = this.store.db.prepare('SELECT ts FROM sync_ops WHERE dev = ? AND seq > ? ORDER BY seq LIMIT 1').get(this.store.sync.device, after) as { ts: string } | undefined
    return row ? new Date(Number(row.ts.slice(0, 13))).toISOString() : null
  }

  /** Sync every `everyMs` while joined, and shortly after local saves (see nudge). */
  start(everyMs = 60_000) {
    this.stop()
    this.timer = setInterval(() => void this.syncNow().catch(() => {}), everyMs)
    this.timer.unref()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer)
    this.timer = this.nudgeTimer = null
  }

  /** A page was saved here: push it soon, batching quick successive saves into one file. */
  nudge(delayMs = 5000) {
    if (!this.config()) return
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer)
    this.nudgeTimer = setTimeout(() => void this.syncNow().catch(() => {}), delayMs)
    this.nudgeTimer.unref()
  }

  /**
   * What the folder holds, to decide how to join. `drive` and `notebookId` say which Drive and notebook
   * this is: joining carries them back and is refused if either is different by then.
   * Changes files without a notebook file count as a notebook: that folder is not empty.
   */
  async inspect() {
    const remote = await this.need()
    const files = await remote.list()
    const manifest = manifestOf(files)
    return {
      hasNotebook: !!manifest || files.some((f) => OPS_FILE.test(f.name)),
      localPages: this.store.docCount(),
      drive: remote.id,
      notebookId: manifest ? await this.peekId(remote, manifest) : null,
    }
  }

  /** The notebook ID in a notebook file, or null if the file can't be read (joining reports why). */
  private async peekId(remote: Remote, file: RemoteFile) {
    try {
      const meta = parseFile(await remote.read(file), NOTEBOOK)
      return isObj(meta) && typeof meta.notebookId === 'string' ? meta.notebookId : null
    } catch (e) {
      if (e instanceof SyncError) return null
      throw e
    }
  }

  /**
   * Join the folder's notebook. 'start': the folder is empty, this notebook becomes the shared one.
   * 'replace': take the folder's notebook (a verified backup of this one first). 'merge': combine two
   * different notebooks (a verified backup first). Once this computer has joined, a failed first sync
   * does not undo it: it is reported in `syncError`, and sync carries on trying. `expect` is what
   * `inspect` showed the person: joining only goes ahead against that same Drive and notebook.
   */
  async join(mode: JoinMode, expect?: JoinExpect): Promise<JoinResult> {
    if (this.config()) throw new SyncError('Sync is already on.')
    if (this.onboarding) throw new SyncError('Sync is already being set up.')
    // Pause, Sign out and Forget wait for this to end; it ends at its next checkpoint (see setUp).
    const onboarding: Onboarding = { stop: false, done: Promise.resolve() }
    this.onboarding = onboarding
    const run = this.setUp(mode, expect, onboarding)
    onboarding.done = run.then(
      () => undefined,
      () => undefined,
    )
    try {
      return await run
    } finally {
      this.onboarding = null
    }
  }

  /**
   * Setting up checks at each step whether Pause, Sign out or Forget was pressed meanwhile. Until this
   * computer's own pages change it stops without a trace; after that it finishes, as a paused member of
   * the notebook instead of a syncing one, so that sync does not turn itself on behind the person's back.
   */
  private async setUp(mode: JoinMode, expect: JoinExpect | undefined, onboarding: Onboarding): Promise<JoinResult> {
    const ready = () => {
      if (onboarding.stop) throw new SyncError('Setting up sync was stopped before anything changed on this computer.')
    }
    const remote = await this.need()
    if (expect && remote.id !== expect.drive) throw new SyncError(DRIVE_CHANGED)
    const files = await remote.list()
    ready()
    const manifest = manifestOf(files)
    // Changes files with no notebook file: a notebook whose file is missing, never an empty Drive.
    const orphan = !manifest && files.some((f) => OPS_FILE.test(f.name))
    if (expect && (manifest ? await this.peekId(remote, manifest) : null) !== expect.notebookId) throw new SyncError(DRIVE_CHANGED)
    let notebookId: string
    if (mode === 'start') {
      if (manifest || orphan) throw new SyncError('This Drive already has a duckbook notebook. Take it, or merge with it.')
      notebookId = await this.publish(remote)
    } else if (manifest) {
      const meta = parseFile(await remote.read(manifest), NOTEBOOK)
      if (!isObj(meta) || typeof meta.notebookId !== 'string') throw new SyncError('The notebook file in Drive is not one duckbook can read.')
      readableNotebook(meta)
      notebookId = meta.notebookId
      ready()
    } else if (orphan) {
      if (mode === 'merge' && (await this.hasHistoryIn(remote, files))) throw new SyncError('This Drive has this notebook’s changes but not its notebook file, so it can’t be combined safely. Use Drive’s notebook instead: your pages are backed up first.')
      ready()
      notebookId = await this.publish(remote)
    } else {
      throw new SyncError('There is no duckbook notebook in this Drive yet.')
    }
    // Combining a notebook with itself would add its text a second time. This computer may already
    // belong to it: paused here, or left in a build from before pausing (which forgot the notebook but
    // kept its history). Then it carries on with it instead.
    if (mode === 'merge' && (this.paused()?.notebookId === notebookId || (await this.hasHistoryIn(remote, files)))) {
      ready()
      const own = files.map((f) => OPS_FILE.exec(f.name)).filter((m) => m && m[1] === this.store.sync.device)
      if (this.paused()?.notebookId !== notebookId) {
        // What this computer sent before is in Drive under its own name; the rest goes now.
        this.store.setMeta('sync_pushed', Math.max(0, ...own.map((m) => Number(m![2]))))
        this.store.setMeta('sync_listed', null)
      }
      this.commit(this.paused()?.notebookId === notebookId ? this.paused()! : { notebookId, joinedAt: new Date().toISOString() }, onboarding)
      this.log('sync: resumed (the Drive notebook is one this computer belongs to)')
      return { backup: null, resumed: true, syncError: onboarding.stop ? null : await this.firstSync() }
    }
    // A notebook started just now is already in Drive: it finishes (as a paused member) rather than stop.
    if (mode !== 'start') ready()
    let backup: string | null = null
    if (mode === 'merge' && this.store.docCount()) backup = this.store.createBackup('pre-combine').file
    // This device's own operations must describe every page (some may have come from a notebook
    // it synced with before), so a new or merged notebook in Drive gets all of them.
    if (mode !== 'replace') this.store.restartOpLog()
    const names: string[] = []
    if (mode === 'replace') {
      // Download everything first; only then replace, in one transaction.
      const all: Op[] = []
      for (const f of files.filter((f) => OPS_FILE.test(f.name)).sort((a, b) => a.name.localeCompare(b.name))) {
        all.push(...(await this.readOps(remote, f)))
        names.push(f.name)
        ready()
      }
      ready()
      backup = this.store.takeRemote(all).backup
    }
    // Files of any notebook this computer belonged to before say nothing about this one.
    this.store.db.exec('DELETE FROM sync_files')
    this.markApplied(names)
    this.store.setMeta('sync_pushed', mode === 'replace' ? this.store.sync.lastSeq() : 0)
    this.store.setMeta('sync_listed', null)
    this.commit({ notebookId, joinedAt: new Date().toISOString() }, onboarding)
    this.log(`sync: joined (${mode})`)
    return { backup, resumed: false, syncError: onboarding.stop ? null : await this.firstSync() }
  }

  /**
   * Put a new notebook file in the folder. Two computers starting at the same moment each make one, and
   * Drive keeps both; every computer takes the oldest, so afterwards each looks again and the one whose
   * file is not the oldest stops here, visibly, instead of syncing into a notebook of its own.
   * (This can't see a file that Drive has not listed yet; see "Limits" in the README.)
   */
  private async publish(remote: Remote) {
    const notebookId = createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 16)
    await remote.create(NOTEBOOK, Buffer.from(JSON.stringify({ format: 'duckbook-sync', version: SYNC_FORMAT_VERSION, notebookId, createdAt: new Date().toISOString() })), 'application/json')
    const oldest = manifestOf(await remote.find(NOTEBOOK))
    if (oldest) {
      const meta = parseFile(await remote.read(oldest), NOTEBOOK)
      if (!isObj(meta) || meta.notebookId !== notebookId) throw new SyncError(STARTED_TWICE)
    }
    return notebookId
  }

  /** Sync turns on for the notebook, or, if it was stopped meanwhile, this computer stays a paused member. */
  private commit(config: SyncConfig, onboarding: Onboarding) {
    this.store.setMeta(onboarding.stop ? 'sync_paused' : 'sync_config', config)
    this.store.setMeta(onboarding.stop ? 'sync_config' : 'sync_paused', null)
    this.error = null
    this.wrongDrive = false
  }

  private firstSync() {
    return this.syncNow().then(
      () => null,
      () => this.error ?? 'Sync did not finish.',
    )
  }

  /**
   * Turn sync off on this computer and keep its place in the notebook, so turning it on again simply
   * carries on. Resolves once no transfer can start or continue. Pages stay; nothing in Drive changes.
   */
  async pause() {
    const on = this.config()
    if (on) {
      this.store.setMeta('sync_paused', on)
      this.store.setMeta('sync_config', null)
      this.log('sync: paused')
    }
    await this.halt()
  }

  /** Turn sync on again for the paused notebook. The first sync checks that this Drive holds it. */
  async resume(): Promise<{ syncError: string | null }> {
    const paused = this.paused()
    if (!paused && !this.config()) throw new SyncError('This computer isn’t part of a Drive notebook yet.')
    if (paused) {
      this.store.setMeta('sync_config', paused)
      this.store.setMeta('sync_paused', null)
      this.log('sync: resumed')
    }
    return { syncError: await this.firstSync() }
  }

  /**
   * Leave the notebook on this computer: forget which one it synced with and what it sent, so it can
   * be set up with another Drive. Pages stay; nothing in Drive changes.
   */
  async leave() {
    this.store.setMeta('sync_config', null)
    await this.halt()
    this.store.setMeta('sync_paused', null)
    this.store.setMeta('sync_pushed', null)
    this.store.setMeta('sync_listed', null)
    this.store.db.exec('DELETE FROM sync_files')
  }

  /** No more timed syncs; setting up and a sync under way end at their next step (sync is off by now). */
  private async halt() {
    this.stop()
    if (this.onboarding) {
      this.onboarding.stop = true
      await this.onboarding.done
    }
    if (this.running) await this.running.catch(() => {})
    this.error = null
    this.warning = null
    this.wrongDrive = false
  }

  /** One sync at a time; a call during a sync runs another one right after it. */
  syncNow(): Promise<void> {
    if (!this.config()) return Promise.resolve()
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      let signIns = 0
      do {
        this.again = false
        try {
          await this.once()
          this.error = null
          this.store.setMeta('sync_last', new Date().toISOString())
        } catch (e) {
          if (e instanceof Stopped) continue
          // Another sign-in: sync again at once, which first checks that account's Drive.
          if (e instanceof SignInChangedError && ++signIns <= 3) {
            this.again = true
            continue
          }
          // Messages written for the person are shown as written; any other may quote page or file
          // text, so only its kind is shown and logged.
          const known = e instanceof KnownError || e instanceof GoogleError
          const kind = e instanceof Error ? e.name : typeof e
          this.error = known ? (e as Error).message : `Sync stopped on an unexpected error (${kind}).`
          this.log(known ? `sync: ${this.error}` : `sync: unexpected ${kind}`)
          throw e
        }
      } while (this.again && this.config())
    })().finally(() => (this.running = null))
    return this.running
  }

  private async need() {
    const remote = await this.remote()
    if (!remote) throw new SyncError('Google Drive is not connected.')
    return remote
  }

  /** The remote for one sync: every transfer first checks that sync is still on for this notebook. */
  private guard(remote: Remote, notebookId: string): Remote {
    const on = () => {
      if (this.config()?.notebookId !== notebookId) throw new Stopped()
    }
    return {
      id: remote.id,
      list: async (since) => {
        on()
        return remote.list(since)
      },
      find: async (name) => {
        on()
        return remote.find(name)
      },
      read: async (file) => {
        on()
        return remote.read(file)
      },
      create: async (name, data, mime) => {
        on()
        return remote.create(name, data, mime)
      },
    }
  }

  /**
   * Nothing goes up until this Drive is known to hold the joined notebook, in a format this build can
   * read. Checked at the start of every sync, not once per sign-in: the notebook file may be replaced
   * or upgraded while this computer is running.
   */
  private async checkDrive(remote: Remote, notebookId: string) {
    const notebook = manifestOf(await remote.find(NOTEBOOK))
    const meta = notebook ? parseFile(await remote.read(notebook), NOTEBOOK) : null
    if (!isObj(meta) || meta.notebookId !== notebookId) {
      this.wrongDrive = true
      throw new SyncError(WRONG_DRIVE)
    }
    this.wrongDrive = false
    readableNotebook(meta)
  }

  /**
   * Whether this computer's history holds this Drive notebook: changes it sent there under its own
   * name, or the oldest changes files there (any computer that ever synced with the notebook since its
   * history last started over has received those).
   */
  private async hasHistoryIn(remote: Remote, files: RemoteFile[]) {
    const ops = files.filter((f) => OPS_FILE.test(f.name))
    if (ops.some((f) => OPS_FILE.exec(f.name)![1] === this.store.sync.device)) return true
    const oldest = ops.sort((a, b) => (a.modifiedTime ?? '').localeCompare(b.modifiedTime ?? '') || a.name.localeCompare(b.name)).slice(0, 3)
    const known = this.store.db.prepare('SELECT 1 FROM sync_ops WHERE id = ?')
    for (const f of oldest) {
      const first = (await this.readOps(remote, f))[0]
      if (first && known.get(first.id)) return true
    }
    return false
  }

  private async once() {
    const config = this.config()
    if (!config) throw new Stopped()
    const remote = this.guard(await this.need(), config.notebookId)
    await this.checkDrive(remote, config.notebookId)
    const listedAt = this.store.getMeta<string>('sync_listed')
    const files = await remote.list(listedAt ? new Date(Date.parse(listedAt) - OVERLAP_MS).toISOString() : undefined)
    // Other devices' changes are read before anything is sent: files from a newer duckbook stop this
    // sync first. A file that is merely damaged does not keep this device's own changes from going up.
    let damaged: unknown = null
    try {
      await this.pull(remote, files)
    } catch (e) {
      if (!(e instanceof SyncError) || e instanceof NewerFormatError) throw e
      damaged = e
    }
    // Photos first, so no other device ever reads a page whose photo isn't in Drive yet.
    const all = await this.sendPhotos(remote)
    await this.push(remote)
    if (damaged) throw damaged
    await this.fetchPhotos(remote, all)
    // Signed in again during this sync: its result says nothing about the account now connected.
    if ((await this.remote())?.id !== remote.id) throw new SignInChangedError()
    const newest = files.reduce((m, f) => (f.modifiedTime && f.modifiedTime > m ? f.modifiedTime : m), listedAt ?? '')
    if (newest) this.store.setMeta('sync_listed', newest)
  }

  private async push(remote: Remote) {
    const sync = this.store.sync
    for (;;) {
      const after = this.store.getMeta<number>('sync_pushed') ?? 0
      const batch = sync.localOps(after)
      if (!batch.length) return
      const last = batch[batch.length - 1].seq
      const body = Buffer.from(JSON.stringify({ format: 'duckbook-ops', version: SYNC_FORMAT_VERSION, dev: sync.device, ops: batch.map((b) => b.op) }))
      await remote.create(`ops-${sync.device}-${String(last).padStart(12, '0')}.json`, body, 'application/json')
      this.store.setMeta('sync_pushed', last)
    }
  }

  private async readOps(remote: Remote, f: RemoteFile): Promise<Op[]> {
    const raw = await remote.read(f)
    if (raw.length > MAX_OPS_FILE) throw new SyncError(`${f.name} is too large.`)
    const body = parseFile(raw, f.name)
    if (!isObj(body) || body.format !== 'duckbook-ops' || !Array.isArray(body.ops)) throw new SyncError(`${f.name} is not a duckbook changes file.`)
    if (typeof body.version !== 'number' || body.version > SYNC_FORMAT_VERSION) throw new NewerFormatError(NEWER_DEVICE)
    const dev = OPS_FILE.exec(f.name)![1]
    if (!body.ops.every((o: unknown) => validOp(o) && o.dev === dev)) throw new SyncError(`${f.name} has changes duckbook can't read.`)
    return body.ops as Op[]
  }

  private markApplied(names: string[]) {
    const ins = this.store.db.prepare('INSERT INTO sync_files (name, at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING')
    const now = new Date().toISOString()
    for (const n of names) ins.run(n, now)
  }

  private async pull(remote: Remote, files: RemoteFile[]) {
    const seen = this.store.db.prepare('SELECT 1 FROM sync_files WHERE name = ?')
    const fresh = files
      .filter((f) => {
        const m = OPS_FILE.exec(f.name)
        return m && m[1] !== this.store.sync.device && !seen.get(f.name)
      })
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const f of fresh) {
      const changed = this.store.applyRemote(await this.readOps(remote, f))
      this.markApplied([f.name])
      if (changed.length) this.log(`sync: ${changed.length} page(s) updated from ${f.name.slice(4, 12)}`)
    }
  }

  /**
   * Photos to send and to fetch, for the pages that sync. A name found only in a field this version
   * does not know may not be a photo: it is sent and fetched where it exists, never reported missing.
   */
  private photoWork() {
    const docs = this.store.allDocs().filter((d) => parseDocKey(d.key))
    const refs = [...photoRefs(docs)]
    const required = photoRefs(docs, true)
    const sent = new Set((this.store.db.prepare('SELECT name FROM sync_files WHERE name LIKE ?').all('photo-%') as { name: string }[]).map((r) => r.name))
    return { toSend: refs.filter((id) => !sent.has(`photo-${id}.jpg`) && this.store.readPhoto(id)), missing: refs.filter((id) => !this.store.readPhoto(id)), required }
  }

  /** Upload this device's photos that Drive doesn't have. Returns the full listing if it needed one. */
  private async sendPhotos(remote: Remote): Promise<RemoteFile[] | null> {
    const { toSend, missing } = this.photoWork()
    if (!toSend.length && !missing.length) return null
    // Photos may predate the last listing, so look at everything when there is photo work.
    const all = await remote.list()
    const there = new Set(all.map((f) => f.name))
    for (const id of toSend) {
      const name = `photo-${id}.jpg`
      if (!there.has(name)) await remote.create(name, this.store.readPhoto(id)!, 'image/jpeg')
      this.markApplied([name])
    }
    return all
  }

  /** Download photos the pages need. Ones Drive doesn't have (yet) or has damaged are reported and retried next time. */
  private async fetchPhotos(remote: Remote, listed: RemoteFile[] | null) {
    const { missing, required } = this.photoWork()
    this.warning = null
    if (!missing.length) return
    const all = listed ?? (await remote.list())
    const there = new Map(all.filter((f) => PHOTO_FILE.test(f.name)).map((f) => [f.name, f]))
    let lacking = 0
    for (const id of missing) {
      const f = there.get(`photo-${id}.jpg`)
      if (!f && !required.has(id)) continue
      const bytes = f ? await remote.read(f) : null
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== id) {
        if (bytes) this.log(`sync: photo ${id.slice(0, 8)} in Drive is damaged`)
        lacking++
        continue
      }
      this.store.savePhoto(bytes)
    }
    if (lacking) this.warning = `${lacking} photo${lacking > 1 ? 's' : ''} not in Drive yet`
  }
}
