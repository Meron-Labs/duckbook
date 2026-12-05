// Sync safety review findings, each reproduced first: the wrong Google account after reconnecting,
// turning sync off and on, an interrupted take from Drive, and what Off and Sign out really do.
// Synthetic pages only; fake Google and temp folders.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../server/db.ts'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncRunner } from '../server/sync/runner.ts'
import { GoogleError } from '../server/sync/google.ts'
import { API_LEVEL } from '../src/lib/schema.ts'
import { startTestServer } from './helpers.ts'
import { startFakeGoogle } from './fake-google.ts'

const day = (over: Record<string, unknown> = {}) => ({ grateful: '', tasks: [], notes: '', sentence: '', ...over })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await sleep(25)
  }
  assert.fail(`timed out waiting for ${what}`)
}

type Server = Awaited<ReturnType<typeof startTestServer>>
type Google = Awaited<ReturnType<typeof startFakeGoogle>>

async function withGoogle(fn: (google: Google, a: Server) => Promise<void>) {
  const google = await startFakeGoogle()
  const saved = { ...process.env }
  Object.assign(process.env, google.env)
  const a = await startTestServer()
  try {
    await fn(google, a)
  } finally {
    await a.cleanup()
    await google.stop()
    process.env = saved
  }
}

async function signIn(google: Google, s: Server, who = 'main') {
  const { authUrl } = (await s.call('POST', '/api/sync/connect')).json
  assert.equal(await google.approve(authUrl, who), 200)
  assert.equal((await s.call('GET', '/api/sync')).json.google.connected, true)
}

async function edit(s: Server, key: string, over: Record<string, unknown>) {
  const cur = (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === key)
  const r = await s.call('PUT', '/api/docs', { changes: [{ key, baseRev: cur?.rev ?? 0, value: { ...(cur?.value ?? day()), ...over } }] })
  assert.equal(r.status, 200, JSON.stringify(r.json))
}

const names = (drive: Map<string, { name: string }>) => [...drive.values()].map((f) => f.name).sort()

test('reconnecting with a different Google account sends nothing there until the person chooses', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-02', { notes: 'synthetic first line' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    const mainBefore = names(google.files)

    // The sign-in ends; an edit waits; the person signs in again, but with another (empty) account.
    google.expire()
    assert.equal((await a.call('POST', '/api/sync/now')).status, 503)
    assert.equal((await a.call('GET', '/api/sync')).json.google.needsReconnect, true)
    await edit(a, 'day:2026-11-02', { notes: 'synthetic first line, edited while signed out' })
    await signIn(google, a, 'other')

    let r = await a.call('POST', '/api/sync/now')
    assert.equal(r.status, 503)
    assert.equal(r.json.synced, false)
    assert.equal(r.json.wrongDrive, true)
    assert.match(r.json.error, /doesn’t have the notebook this computer syncs with/)
    assert.deepEqual(names(google.driveOf('other')), [], 'nothing at all was created in the other Drive')
    assert.deepEqual(names(google.files), mainBefore, 'nor in the notebook’s Drive')
    assert.ok(r.json.joined, 'still part of the notebook')
    assert.ok(r.json.pendingSince, 'the edit is reported as not in Drive yet')

    // Switching back to the account that holds the notebook: the waiting edit goes there.
    await signIn(google, a, 'main')
    r = await a.call('POST', '/api/sync/now')
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.synced, true)
    assert.equal(r.json.wrongDrive, false)
    assert.equal(r.json.pendingSince, null)
    assert.ok(names(google.files).length > mainBefore.length, 'the edit reached the notebook’s Drive')
    assert.deepEqual(names(google.driveOf('other')), [])
  })
})

test('a different Drive can be set up deliberately as the new place to sync', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-03', { notes: 'synthetic page' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    await signIn(google, a, 'other')
    assert.equal((await a.call('POST', '/api/sync/now')).json.wrongDrive, true)

    let r = await a.call('POST', '/api/sync/forget')
    assert.equal(r.status, 200)
    assert.equal(r.json.joined, null)
    assert.equal(r.json.paused, null)
    assert.equal(r.json.wrongDrive, false)
    assert.deepEqual((await a.call('POST', '/api/sync/inspect')).json, { hasNotebook: false, localPages: 1 })
    r = await a.call('POST', '/api/sync/join', { mode: 'start' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.ok(names(google.driveOf('other')).includes('notebook.json'))
    assert.ok(names(google.driveOf('other')).some((n) => n.startsWith('ops-')))
  })
})

test('a sign-in that changes while a sync is sending stops that sync before it sends to the new account', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-04', { notes: 'synthetic page' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    // A photo goes up first, then the changes file: two uploads in one sync.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('synthetic photo'), Buffer.from([0xff, 0xd9])])
    const res = await fetch(`${a.base}/api/photos`, { method: 'POST', headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'image/jpeg' }, body: new Uint8Array(jpeg) })
    const { id } = (await res.json()) as { id: string }
    await edit(a, 'day:2026-11-04', { notes: 'synthetic page, edited', photos: [{ full: id, thumb: id, w: 10, h: 10 }] })
    const release = google.holdUploads()
    const pass = a.call('POST', '/api/sync/now')
    await until(() => google.uploadsWaiting() === 1, 'the photo upload to arrive')
    await signIn(google, a, 'other')
    release()
    const r = await pass
    assert.equal(r.json.synced, false)
    assert.ok(names(google.files).some((n) => n.startsWith('photo-')), 'the upload already under way finished in the first account')
    assert.deepEqual(names(google.driveOf('other')), [], 'nothing went to the account signed in meanwhile')
  })
})

/** A shared folder whose listing can be held, or made to fail, by the test. */
class TestRemote extends FolderRemote {
  hold: Promise<void> | null = null
  listing = 0
  failAfter = Infinity
  calls = 0
  async list(since?: string) {
    if (++this.calls > this.failAfter) throw new GoogleError(502, 'Google Drive answered 503.')
    if (this.hold) {
      this.listing++
      await this.hold
      this.listing--
    }
    return super.list(since)
  }
}

function device() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-safety-'))
  const store = new Store(dir)
  return {
    store,
    get: (key: string) => store.allDocs().find((d) => d.key === key),
    save(key: string, value: unknown) {
      store.putDocs([{ key, baseRev: this.get(key)?.rev ?? 0, value }])
    },
    close() {
      store.close()
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('turning sync off and on again continues the same notebook: no doubled text, nothing combined', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))
  const remote = new FolderRemote(folder)
  const [a, b] = [device(), device()]
  const [ra, rb] = [new SyncRunner(a.store, async () => remote), new SyncRunner(b.store, async () => remote)]
  try {
    a.save('day:2026-11-06', day({ notes: 'seed' }))
    await ra.join('start')
    await rb.join('replace')
    b.save('day:2026-11-06', day({ notes: 'seed-and-edit' }))
    await rb.syncNow()
    await ra.syncNow()

    await rb.pause()
    assert.equal(rb.config(), null)
    assert.ok(rb.paused(), 'paused, still a member')
    b.save('day:2026-11-07', day({ notes: 'written while paused' }))
    const files = fs.readdirSync(folder).length
    await rb.syncNow()
    assert.equal(fs.readdirSync(folder).length, files, 'nothing is sent while paused')

    const out = await rb.resume()
    assert.equal(out.syncError, null)
    await ra.syncNow()
    assert.equal((b.get('day:2026-11-06')!.value as any).notes, 'seed-and-edit')
    assert.equal((a.get('day:2026-11-06')!.value as any).notes, 'seed-and-edit')
    assert.equal((a.get('day:2026-11-07')!.value as any).notes, 'written while paused')

    // An older Settings tab, after the switch: off, then "Merge both". It is the same notebook, so it resumes.
    await rb.pause()
    const r = await rb.join('merge')
    assert.equal(r.resumed, true)
    assert.equal(r.backup, null)
    await rb.syncNow()
    await ra.syncNow()
    for (const d of [a, b]) assert.equal((d.get('day:2026-11-06')!.value as any).notes, 'seed-and-edit')
  } finally {
    a.close()
    b.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('the Settings switch pauses through the API, and an old tab’s off-and-merge does not double text', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-08', { notes: 'seed' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    await edit(a, 'day:2026-11-08', { notes: 'seed-and-edit' })
    assert.equal((await a.call('POST', '/api/sync/now')).json.synced, true)

    // The switch in an older tab: leave without signing out now pauses.
    let r = await a.call('POST', '/api/sync/leave', { signOut: false })
    assert.equal(r.status, 200)
    assert.equal(r.json.joined, null)
    assert.ok(r.json.paused)
    r = await a.call('POST', '/api/sync/join', { mode: 'merge' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.resumed, true)
    const note = (await a.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === 'day:2026-11-08').value.notes
    assert.equal(note, 'seed-and-edit')

    // The switch in this version.
    r = await a.call('POST', '/api/sync/pause')
    assert.equal(r.json.joined, null)
    assert.ok(r.json.paused)
    r = await a.call('POST', '/api/sync/resume')
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.ok(r.json.joined)
    assert.equal(r.json.paused, null)
    assert.equal(r.json.syncError, null)
  })
})

test('combining two different notebooks takes a verified backup first', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))
  const remote = new FolderRemote(folder)
  const [a, b] = [device(), device()]
  try {
    a.save('day:2026-11-09', day({ notes: 'A' }))
    b.save('day:2026-11-10', day({ notes: 'B' }))
    await new SyncRunner(a.store, async () => remote).join('start')
    const r = await new SyncRunner(b.store, async () => remote).join('merge')
    assert.equal(r.resumed, false)
    assert.ok(r.backup)
    const backup = b.store.listBackups().find((x) => x.file === r.backup)
    assert.equal(backup?.kind, 'pre-combine')
    assert.equal(backup?.verified, true)
    assert.equal(backup?.docs, 1)
  } finally {
    a.close()
    b.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('taking Drive’s notebook, interrupted after the pages were replaced, reports each part', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))
  const [a, b] = [device(), device()]
  const remote = new TestRemote(folder)
  try {
    a.save('day:2026-11-11', day({ notes: 'from Drive' }))
    await new SyncRunner(a.store, async () => new FolderRemote(folder)).join('start')
    b.save('day:2026-11-12', day({ notes: 'only on B' }))
    const rb = new SyncRunner(b.store, async () => remote)
    // The join lists once; the sync after it is the next listing.
    remote.calls = 0
    remote.failAfter = 1
    const r = await rb.join('replace')
    assert.ok(r.backup, 'B’s pages were backed up')
    assert.ok(b.store.listBackups().some((x) => x.file === r.backup && x.kind === 'pre-sync' && x.verified))
    assert.equal(r.syncError, 'Google Drive answered 503.')
    assert.ok(rb.config(), 'joined')
    assert.equal((b.get('day:2026-11-11')!.value as any).notes, 'from Drive', 'Drive’s pages are here')
    assert.equal(b.get('day:2026-11-12'), undefined)
  } finally {
    a.close()
    b.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('turning sync off waits for the transfer in progress; nothing starts or continues after', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))
  const remote = new TestRemote(folder)
  const a = device()
  const ra = new SyncRunner(a.store, async () => remote)
  try {
    a.save('day:2026-11-13', day({ notes: 'synthetic' }))
    await ra.join('start')
    a.save('day:2026-11-13', day({ notes: 'synthetic, edited' }))
    let release!: () => void
    remote.hold = new Promise((r) => (release = r))
    const pass = ra.syncNow()
    await until(() => remote.listing === 1, 'the listing to start')
    let off = false
    const pausing = ra.pause().then(() => (off = true))
    await sleep(100)
    assert.equal(off, false, 'still stopping while a transfer is under way')
    assert.equal(ra.state().stopping, true)
    const files = fs.readdirSync(folder).sort()
    release()
    await pausing
    await pass
    assert.equal(ra.state().stopping, false)
    assert.equal(ra.state().running, false)
    assert.equal(ra.state().error, null, 'stopping is not an error')
    await sleep(100)
    assert.deepEqual(fs.readdirSync(folder).sort(), files, 'no changes file after switching off')
  } finally {
    remote.hold = null
    a.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('the switch answers only once the upload in progress has finished, and nothing follows it', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-14', { notes: 'synthetic' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    await edit(a, 'day:2026-11-14', { notes: 'synthetic, edited' })
    const release = google.holdUploads()
    const pass = a.call('POST', '/api/sync/now')
    await until(() => google.uploadsWaiting() === 1, 'the upload to arrive')
    let answered = false
    const off = a.call('POST', '/api/sync/leave', { signOut: false }).then((r) => ((answered = true), r))
    await sleep(150)
    assert.equal(answered, false, 'no answer while the upload is still in progress')
    assert.equal((await a.call('GET', '/api/sync')).json.stopping, true)
    release()
    const r = await off
    assert.equal(r.status, 200)
    assert.equal(r.json.stopping, false)
    assert.equal(r.json.running, false)
    const after = names(google.files)
    await pass
    await sleep(150)
    assert.deepEqual(names(google.files), after)
  })
})

test('sign out says whether Google revoked access, keeps this computer’s place in the notebook, and pauses', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-15', { notes: 'synthetic' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    const tokenFile = path.join(a.dataDir, 'sync-google.json')

    // Google refuses the revocation: signed out here, and the answer says access was not revoked.
    google.setRevokeStatus(500)
    let r = await a.call('POST', '/api/sync/signout')
    assert.equal(r.status, 200)
    assert.equal(r.json.signedOut, true)
    assert.equal(r.json.revoked, false)
    assert.deepEqual(r.json.google.signedOut, { revoked: false })
    assert.equal(r.json.google.connected, false)
    assert.equal(r.json.joined, null)
    assert.ok(r.json.paused, 'paused, not forgotten')
    assert.ok(!fs.existsSync(tokenFile))
    assert.deepEqual(google.revoked(), [])

    // Signing in again clears the note; resuming continues the notebook.
    await signIn(google, a)
    assert.equal((await a.call('GET', '/api/sync')).json.google.signedOut, null)
    r = await a.call('POST', '/api/sync/resume')
    assert.equal(r.json.syncError, null)

    // An older tab's Sign out: the same, and this time Google confirms.
    google.setRevokeStatus(200)
    r = await a.call('POST', '/api/sync/leave', { signOut: true })
    assert.equal(r.json.signedOut, true)
    assert.equal(r.json.revoked, true)
    assert.deepEqual(r.json.google.signedOut, { revoked: true })
    assert.deepEqual(google.revoked(), ['rt-fixture'])
    assert.ok(r.json.paused)
  })
})

test('the status says when this computer has changes Drive does not have yet', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-16', { notes: 'synthetic' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    let r = await a.call('GET', '/api/sync')
    assert.equal(r.json.pendingSince, null)
    google.setDown(true)
    await edit(a, 'day:2026-11-16', { notes: 'synthetic, edited offline' })
    r = await a.call('POST', '/api/sync/now')
    assert.equal(r.status, 503)
    assert.ok(Date.now() - Date.parse(r.json.pendingSince) < 60_000)
    google.setDown(false)
    r = await a.call('POST', '/api/sync/now')
    assert.equal(r.json.pendingSince, null)
    // Paused: nothing is waiting to go, as far as the header is concerned.
    await edit(a, 'day:2026-11-16', { notes: 'synthetic, edited while paused' })
    r = await a.call('POST', '/api/sync/pause')
    assert.equal(r.json.pendingSince, null)
  })
})

// ───────── second review (seat 2), each reproduced first ─────────

test('sign out revokes and forgets only the sign-in it began with; no other sign-in can land meanwhile', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-17', { notes: 'synthetic' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    await edit(a, 'day:2026-11-17', { notes: 'synthetic, edited' })
    const release = google.holdUploads()
    const pass = a.call('POST', '/api/sync/now')
    await until(() => google.uploadsWaiting() === 1, 'the upload to arrive')
    // A sign-in for another account is already open in the browser when Sign out is pressed.
    const { authUrl } = (await a.call('POST', '/api/sync/connect')).json
    const out = a.call('POST', '/api/sync/signout')
    await sleep(100)
    const approved = await google.approve(authUrl, 'other').catch(() => 0)
    const late = await a.call('POST', '/api/sync/connect')
    release()
    const r = await out
    await pass
    assert.notEqual(approved, 200, 'the open sign-in was cancelled')
    assert.equal(late.status, 409, 'no new sign-in while signing out')
    assert.equal(r.json.signedOut, true)
    assert.equal(r.json.revoked, true)
    assert.deepEqual(google.revoked(), ['rt-fixture'], 'only the account that was signed in')
    assert.equal(r.json.google.connected, false)
    assert.ok(!fs.existsSync(path.join(a.dataDir, 'sync-google.json')))
  })
})

test('the sync status says which sync API this server speaks', async () => {
  const s = await startTestServer()
  try {
    const { SYNC_API_LEVEL } = await import('../src/lib/schema.ts')
    assert.equal(typeof SYNC_API_LEVEL, 'number')
    assert.equal((await s.call('GET', '/api/sync')).json.syncApi, SYNC_API_LEVEL)
  } finally {
    await s.cleanup()
  }
})

test('a sign-out Google did not confirm is still reported after a restart, until the next sign-in', async () => {
  const google = await startFakeGoogle()
  const saved = { ...process.env }
  Object.assign(process.env, google.env)
  const { start } = await import('../server/main.ts')
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-signout-'))
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-dist-'))
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html>')
  const call = async (port: number, method: string, url: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${port}${url}`, { method, headers: { 'X-Duckbook': '1', 'X-Duckbook-Api': String(API_LEVEL), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return (await r.json()) as any
  }
  let srv = null as Awaited<ReturnType<typeof start>> | null
  const restart = async () => {
    await srv?.stop()
    srv = await start({ port: 0, dataDir, distDir, quiet: true })
    return srv.port
  }
  try {
    let port = await restart()
    const { authUrl } = await call(port, 'POST', '/api/sync/connect')
    assert.equal(await google.approve(authUrl), 200)
    google.setRevokeStatus(500)
    assert.equal((await call(port, 'POST', '/api/sync/signout')).revoked, false)
    port = await restart()
    assert.deepEqual((await call(port, 'GET', '/api/sync')).google.signedOut, { revoked: false })
    const again = await call(port, 'POST', '/api/sync/connect')
    assert.equal(await google.approve(again.authUrl), 200)
    assert.equal((await call(port, 'GET', '/api/sync')).google.signedOut, null)
    port = await restart()
    assert.equal((await call(port, 'GET', '/api/sync')).google.signedOut, null)
  } finally {
    await srv?.stop()
    await google.stop()
    process.env = saved
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(distDir, { recursive: true, force: true })
  }
})

/** What leave() did before pausing existed: forget the notebook and what was sent, keep the op-log. */
function oldLeave(store: Store) {
  store.setMeta('sync_config', null)
  store.setMeta('sync_pushed', null)
  store.setMeta('sync_listed', null)
  store.db.exec('DELETE FROM sync_files')
}

test('combining with the notebook this computer left in an older build carries on with it instead', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))
  const remote = new FolderRemote(folder)
  const [a, b] = [device(), device()]
  const [ra, rb] = [new SyncRunner(a.store, async () => remote), new SyncRunner(b.store, async () => remote)]
  try {
    a.save('day:2026-11-18', day({ notes: 'seed' }))
    await ra.join('start')
    await rb.join('replace')
    b.save('day:2026-11-18', day({ notes: 'seed-and-edit' }))
    await rb.syncNow()
    oldLeave(b.store)
    b.save('day:2026-11-19', day({ notes: 'written after leaving' }))
    const r = await rb.join('merge')
    assert.equal(r.resumed, true)
    assert.equal(r.backup, null)
    await ra.syncNow()
    for (const d of [a, b]) assert.equal((d.get('day:2026-11-18')!.value as any).notes, 'seed-and-edit')
    assert.equal((a.get('day:2026-11-19')!.value as any).notes, 'written after leaving')

    // Also when this computer took the notebook and never sent anything of its own.
    const c = device()
    try {
      const rc = new SyncRunner(c.store, async () => remote)
      await rc.join('replace')
      oldLeave(c.store)
      assert.equal((await rc.join('merge')).resumed, true)
      assert.equal((c.get('day:2026-11-18')!.value as any).notes, 'seed-and-edit')
    } finally {
      c.close()
    }
  } finally {
    a.close()
    b.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('back on the first account after “Use this Drive instead”, combining with the old notebook carries on with it', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-11-22', { notes: 'seed' })
    await signIn(google, a)
    assert.equal((await a.call('POST', '/api/sync/join', { mode: 'start' })).status, 200)
    await edit(a, 'day:2026-11-22', { notes: 'seed-and-edit' })
    assert.equal((await a.call('POST', '/api/sync/now')).json.synced, true)

    // Another account, then Use this Drive instead (forget), then back to the first account.
    await signIn(google, a, 'other')
    assert.equal((await a.call('POST', '/api/sync/now')).json.wrongDrive, true)
    assert.equal((await a.call('POST', '/api/sync/forget')).json.joined, null)
    await signIn(google, a, 'main')
    assert.deepEqual((await a.call('POST', '/api/sync/inspect')).json, { hasNotebook: true, localPages: 1 })
    const r = await a.call('POST', '/api/sync/join', { mode: 'merge' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.resumed, true)
    assert.equal(r.json.backup, null)
    assert.equal(r.json.syncError, null)
    const note = (await a.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === 'day:2026-11-22').value.notes
    assert.equal(note, 'seed-and-edit')
  })
})

test('a Drive notebook made by a newer duckbook stops sync before anything is sent, also after a restart', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))
  const a = device()
  try {
    a.save('day:2026-11-20', day({ notes: 'synthetic' }))
    await new SyncRunner(a.store, async () => new FolderRemote(folder)).join('start')
    const file = path.join(folder, 'notebook.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), version: 6 }))
    const files = fs.readdirSync(folder).sort()
    a.save('day:2026-11-20', day({ notes: 'synthetic, edited' }))
    const fresh = new SyncRunner(a.store, async () => new FolderRemote(folder))
    await assert.rejects(fresh.syncNow(), /newer duckbook/)
    assert.deepEqual(fs.readdirSync(folder).sort(), files, 'nothing sent')
  } finally {
    a.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('a sign-in that changes during a sync with nothing to send is not reported as synced', async () => {
  const [f1, f2] = [fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-')), fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-drive-'))]
  const first = new TestRemote(f1)
  const second = new FolderRemote(f2)
  let current: FolderRemote = first
  const a = device()
  const ra = new SyncRunner(a.store, async () => current)
  try {
    a.save('day:2026-11-21', day({ notes: 'synthetic' }))
    await ra.join('start')
    let release!: () => void
    first.hold = new Promise((r) => (release = r))
    const pass = ra.syncNow()
    await until(() => first.listing === 1, 'the listing to start')
    current = second
    release()
    await assert.rejects(pass, /doesn’t have the notebook/)
    assert.equal(ra.state().wrongDrive, true)
  } finally {
    first.hold = null
    a.close()
    for (const f of [f1, f2]) fs.rmSync(f, { recursive: true, force: true })
  }
})
