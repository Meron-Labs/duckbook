// Cross-version checks with the real code of released versions, copied out of git (`git archive`)
// into a temp dir that is removed afterwards. Synthetic data and temp dirs only; no server port.
//  - A backup made by 0.1.1 or 0.1.2 restores here, reports success, and holds what was written.
//  - 0.1.2 refuses this build's database, export and browser-notebook folder instead of dropping
//    what it does not know.
//  - 0.1.2 and the preview before this build (sync format 4) stop syncing with this build's notebook.
// Run: node test/compat.e2e.ts

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Store } from '../server/db.ts'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncRunner } from '../server/sync/runner.ts'
import { start } from '../server/main.ts'
import { readWeb } from '../server/web-import.ts'
import { API_LEVEL, normalizeDoc } from '../src/lib/schema.ts'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-compat-'))
const RELEASES = { '0.1.1': 'v0.1.1', '0.1.2': '16bd113', preview: 'dbfd860' } as const
const links: string[] = []

type OldStore = { putDocs(c: { key: string; baseRev: number; value: unknown }[]): unknown; createBackup(kind: string): { file: string }; allDocs(): { key: string; value: unknown }[]; close(): void }
type OldRunner = { join(mode: string): Promise<unknown>; syncNow(): Promise<void>; stop(): void }
interface Release {
  dir: string
  Store: new (dir: string) => OldStore
  normalizeState: (raw: unknown) => unknown
  readWeb: (dir: string) => unknown
  SyncRunner: new (store: OldStore, remote: () => Promise<unknown>) => OldRunner
  FolderRemote: new (dir: string) => unknown
}

const loaded = new Map<string, Release>()
async function release(name: keyof typeof RELEASES): Promise<Release> {
  if (loaded.has(name)) return loaded.get(name)!
  const wt = path.join(tmp, name)
  fs.mkdirSync(wt)
  // A plain copy of the release's files in the temp dir: no worktree, branch or ref is added to the
  // repo, so a run that fails or is stopped leaves nothing behind there.
  const files = execFileSync('git', ['archive', '--format=tar', RELEASES[name], 'package.json', 'server', 'src/lib'], { cwd: repo, maxBuffer: 256 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-f', '-', '-C', wt], { input: files })
  // The copy has no packages of its own; the old server needs yjs.
  links.push(path.join(wt, 'node_modules'))
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(wt, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  const load = (file: string) => (fs.existsSync(path.join(wt, file)) ? import(pathToFileURL(path.join(wt, file)).href) : Promise.resolve({}))
  const [db, schema, web, runner, remote] = await Promise.all(['server/db.ts', 'src/lib/schema.ts', 'server/web-import.ts', 'server/sync/runner.ts', 'server/sync/remote.ts'].map(load))
  const out = { dir: wt, Store: db.Store, normalizeState: schema.normalizeState, readWeb: web.readWeb, SyncRunner: runner.SyncRunner, FolderRemote: remote.FolderRemote }
  loaded.set(name, out)
  return out
}

const day = { grateful: 'synthetic gratitude', tasks: [{ id: 't1', text: 'synthetic task', estimate: 2, pomos: 0, done: false }], notes: 'synthetic notes', sentence: 'synthetic sentence' }
const dir = () => fs.mkdtempSync(path.join(tmp, 'data-'))

async function main() {
  for (const name of ['0.1.1', '0.1.2'] as const) {
    const old = await release(name)
    const data = dir()
    const before = new old.Store(data)
    before.putDocs([
      { key: 'day:2026-10-19', baseRev: 0, value: day },
      { key: 'settings', baseRev: 0, value: { ink: 'hand', focusMin: 30, breakMin: 5, modules: { focusMap: true, contacts: false, holidays: false, disc: false } } },
    ])
    const { file } = before.createBackup('manual')
    const written = before.allDocs()
    before.putDocs([{ key: 'day:2026-10-19', baseRev: (before.allDocs().find((d) => d.key === 'day:2026-10-19') as unknown as { rev: number }).rev, value: { ...day, notes: 'after the backup' } }])
    before.close()

    // The desktop app brings over a browser notebook this older version wrote.
    const brought = readWeb(data)!
    assert.equal(brought.state.days['2026-10-19'].notes, 'after the backup')
    if (name === '0.1.2') console.log('ok - a browser notebook written by 0.1.2 can be brought over here')

    const store = new Store(data)
    try {
      assert.equal(store.getMeta('schema_version'), 3)
      assert.ok(store.listBackups().some((b) => b.kind === 'pre-upgrade'), 'the notebook as the older version left it is backed up')
      const out = store.restoreBackup(file)
      assert.equal(out.summary.days, 1)
      const expected = written.map((d) => ({ key: d.key, value: normalizeDoc(d.key, d.value) }))
      assert.deepEqual(store.allDocs().map((d) => ({ key: d.key, value: d.value })), expected)
      assert.equal((store.allDocs().find((d) => d.key === 'day:2026-10-19')!.value as typeof day).notes, 'synthetic notes')
    } finally {
      store.close()
    }
    console.log(`ok - a backup made by ${name} restores here and reports success`)

    if (name !== '0.1.2') continue
    // This build's notebook, with what 0.1.2 does not know: a year review, stars, a page lock, newer settings.
    const dataDir = dir()
    const distDir = dir()
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>duckbook test</title>')
    const srv = await start({ port: 0, dataDir, distDir, quiet: true })
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(`http://localhost:${srv.port}${url}`, { method, headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      return { status: r.status, json: await r.json() }
    }
    let stopped = false
    try {
      const put = await call('PUT', '/api/docs', { changes: [
        { key: 'day:2026-10-19', baseRev: 0, value: { ...day, starred: true, locked: true } },
        { key: 'yearReview:2026-12', baseRev: 0, value: { questions: [{ id: 'q1', text: 'synthetic question', notes: 'synthetic answer', removed: false }] } },
        { key: 'settings', baseRev: 0, value: { ink: 'serif', autoLockPast: true, modules: { year: true } } },
      ] })
      assert.equal(put.status, 200, JSON.stringify(put.json))
      const exported = (await call('GET', '/api/export')).json
      assert.throws(() => old.normalizeState(exported), /newer version/, '0.1.2 refuses this build\'s export')
      assert.throws(() => old.normalizeState(exported.state), /newer version/, '0.1.2 refuses the state inside it too')
      await srv.stop()
      stopped = true
      assert.throws(() => old.readWeb(dataDir), /not supported/, '0.1.2 desktop refuses to bring over this build\'s browser notebook')
      // 0.1.2 leaves the database open when it refuses it, so open it in a process of its own.
      const open = `import { Store } from ${JSON.stringify(pathToFileURL(path.join(old.dir, 'server', 'db.ts')).href)}; try { new Store(${JSON.stringify(dataDir)}); console.log('opened') } catch (e) { console.log(e.message) }`
      const said = execFileSync(process.execPath, ['--input-type=module', '-e', open], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      assert.match(said, /newer duckbook/, '0.1.2 refuses to open this build\'s database')
      const again = new Store(dataDir)
      assert.equal((again.allDocs().find((d) => d.key === 'day:2026-10-19')!.value as { starred?: boolean }).starred, true, 'nothing was dropped')
      again.close()
    } finally {
      if (!stopped) await srv.stop()
    }
    console.log('ok - 0.1.2 refuses this build\'s database, export and browser notebook')
  }

  // Sync: this build writes format 5. 0.1.2 (format 2) and the preview before it (format 4) would strip
  // fields they do not know, so they must stop instead: on joining this build's notebook, and when this
  // build's changes reach a notebook they already sync.
  for (const name of ['0.1.2', 'preview'] as const) {
    const old = await release(name)
    const theirs = new old.Store(dir())
    const ours = new Store(dir())
    const drive = dir()
    const theirRunner = new old.SyncRunner(theirs, async () => new old.FolderRemote(drive))
    const ourRunner = new SyncRunner(ours, async () => new FolderRemote(drive))
    try {
      theirs.putDocs([{ key: 'day:2026-10-18', baseRev: 0, value: day }])
      await theirRunner.join('start')
      ours.putDocs([{ key: 'day:2026-10-19', baseRev: 0, value: { ...day, laterField: { synthetic: true } } }])
      await ourRunner.join('merge')
      assert.ok(ours.allDocs().some((d) => d.key === 'day:2026-10-18'), 'this build reads their notebook')
      await assert.rejects(theirRunner.syncNow(), /newer duckbook/, `${name} stops when this build's changes arrive`)
      assert.ok(!theirs.allDocs().some((d) => d.key === 'day:2026-10-19'), 'and applies none of them')

      const fresh = dir()
      const starter = new Store(dir())
      try {
        await new SyncRunner(starter, async () => new FolderRemote(fresh)).join('start')
        const joiner = new old.Store(dir())
        try {
          await assert.rejects(new old.SyncRunner(joiner, async () => new old.FolderRemote(fresh)).join('replace'), /newer duckbook/, `${name} refuses to join this build's notebook`)
        } finally {
          joiner.close()
        }
      } finally {
        starter.close()
      }
    } finally {
      theirRunner.stop()
      ourRunner.stop()
      theirs.close()
      ours.close()
    }
    console.log(`ok - ${name} stops syncing with this build instead of dropping what it does not know`)
  }
}

try {
  await main()
} catch (e) {
  console.error('FAILED:', e)
  process.exitCode = 1
} finally {
  // The links first, each on its own, so removing the temp dir can never reach into node_modules.
  for (const link of links) {
    try {
      if (process.platform === 'win32') fs.rmdirSync(link)
      else fs.unlinkSync(link)
    } catch (e) {
      console.error(`could not remove the link ${link}: ${(e as Error).message}`)
      process.exitCode = 1
    }
  }
  if (links.every((l) => !fs.existsSync(l))) fs.rmSync(tmp, { recursive: true, force: true })
  else console.error(`left ${tmp} in place because a link into node_modules is still there`)
}
