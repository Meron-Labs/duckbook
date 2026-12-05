// Review findings on Drive sync, each reproduced against the code before its fix: the account named in
// Settings, setting up against the Drive that was inspected, stopping during setup, and a running
// device that must notice a changed Drive. Synthetic pages only; fake Google and temp folders.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FolderRemote } from '../server/sync/remote.ts'
import { SyncRunner, WRONG_DRIVE } from '../server/sync/runner.ts'
import { day, device, edit, joinAs, names, pageText, signIn, sleep, until, withGoogle, withGoogle2 } from './sync-kit.ts'

test('a slow account lookup from an earlier sign-in is not saved onto the next sign-in', async () => {
  await withGoogle(async (google, a) => {
    // Signed in as the main account, whose account lookup is still on its way.
    const release = google.holdAbout('main')
    const first = (await a.call('POST', '/api/sync/connect')).json.authUrl
    const approved = google.approve(first, 'main')
    await until(() => google.aboutWaiting() === 1, 'the first account lookup to arrive')

    // Signed in again, as another account, before it answers.
    const second = (await a.call('POST', '/api/sync/connect')).json.authUrl
    assert.equal(await google.approve(second, 'other'), 200)

    release()
    await approved.catch(() => 0)
    await until(() => google.aboutWaiting() === 0, 'the late answer to be delivered')
    await sleep(300)
    await until(async () => !!(await a.call('GET', '/api/sync')).json.google.account, 'an account to show')
    const { google: g } = (await a.call('GET', '/api/sync')).json
    assert.equal(g.connected, true)
    assert.equal(g.account.email, 'other.person@example.com', 'Settings names the account that transfers use')
  })
})

test('the account lookup still fills in after a plain sign-in', async () => {
  await withGoogle(async (google, a) => {
    await signIn(google, a)
    const { google: g } = (await a.call('GET', '/api/sync')).json
    assert.equal(g.account.email, 'fixture.person@example.com')
  })
})

// ───────── a running device checks the Drive on every sync ─────────

/** A joined device with a long-lived runner over a shared folder: the same runner is used throughout. */
async function joined() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-review-drive-'))
  const a = device()
  const runner = new SyncRunner(a.store, async () => new FolderRemote(folder))
  a.save('day:2026-12-01', day({ notes: 'synthetic' }))
  await runner.join('start')
  await runner.syncNow()
  const notebook = path.join(folder, 'notebook.json')
  return {
    a,
    runner,
    folder,
    files: () => fs.readdirSync(folder).sort(),
    rewriteNotebook: (over: Record<string, unknown>) => fs.writeFileSync(notebook, JSON.stringify({ ...JSON.parse(fs.readFileSync(notebook, 'utf8')), ...over })),
    edit: (notes: string) => a.save('day:2026-12-01', day({ notes })),
    done() {
      a.close()
      fs.rmSync(folder, { recursive: true, force: true })
    },
  }
}

test('a running device stops when the Drive notebook becomes a newer format, and sends nothing', async () => {
  const d = await joined()
  try {
    d.rewriteNotebook({ version: 6 })
    const files = d.files()
    d.edit('synthetic, edited after the Drive changed')
    await assert.rejects(d.runner.syncNow(), /newer duckbook/)
    assert.deepEqual(d.files(), files, 'nothing was uploaded')
    assert.ok(d.runner.state().pendingSince, 'the edit is still reported as not in Drive')
    assert.match(d.runner.state().error ?? '', /newer duckbook/)
  } finally {
    d.done()
  }
})

test('a running device stops when the Drive notebook becomes another notebook, and sends nothing', async () => {
  const d = await joined()
  try {
    d.rewriteNotebook({ notebookId: 'ffffffffffffffff' })
    const files = d.files()
    d.edit('synthetic, edited after the Drive changed')
    await assert.rejects(d.runner.syncNow(), new RegExp(WRONG_DRIVE.slice(0, 30)))
    assert.deepEqual(d.files(), files, 'nothing was uploaded')
    assert.equal(d.runner.state().wrongDrive, true)
    assert.ok(d.runner.state().pendingSince)
  } finally {
    d.done()
  }
})

test('a changes file from a newer duckbook stops a sync before this device sends its own edit', async () => {
  const d = await joined()
  try {
    fs.writeFileSync(path.join(d.folder, 'ops-aaaaaaaaaaaaaaaa-000000000001.json'), JSON.stringify({ format: 'duckbook-ops', version: 6, dev: 'aaaaaaaaaaaaaaaa', ops: [] }))
    const files = d.files()
    d.edit('synthetic, edited while a newer device wrote')
    await assert.rejects(d.runner.syncNow(), /newer duckbook/)
    assert.deepEqual(d.files(), files, 'the edit was not uploaded')
    assert.ok(d.runner.state().pendingSince)
  } finally {
    d.done()
  }
})

test('a damaged changes file from another device does not keep this device’s own edit from going up', async () => {
  const d = await joined()
  try {
    fs.writeFileSync(path.join(d.folder, 'ops-bbbbbbbbbbbbbbbb-000000000001.json'), '{not json')
    const before = d.files().length
    d.edit('synthetic, edited while another device’s file was damaged')
    await assert.rejects(d.runner.syncNow(), /damaged/)
    assert.equal(d.files().length, before + 1, 'the edit was uploaded')
    assert.equal(d.runner.state().pendingSince, null)
  } finally {
    d.done()
  }
})

// ───────── Pause and Sign out wait for setting up ─────────

test('Pause during a take from Drive waits for it, and the pages are never replaced nor sync turned on', async () => {
  await withGoogle2(async (google, a, b) => {
    await edit(a, 'day:2026-12-02', { notes: 'from A' })
    await signIn(google, a)
    assert.equal((await joinAs(a, 'start')).status, 200)
    await edit(b, 'day:2026-12-03', { notes: 'only on B' })
    await signIn(google, b)

    const seen = (await b.call('POST', '/api/sync/inspect')).json
    const release = google.holdDownloads()
    const taking = b.call('POST', '/api/sync/join', { mode: 'replace', drive: seen.drive, notebookId: seen.notebookId })
    await until(() => google.downloadsWaiting() === 1, 'the download to arrive')
    assert.equal((await b.call('GET', '/api/sync')).json.running, true, 'setting up counts as running')

    let answered = false
    const pausing = b.call('POST', '/api/sync/pause').then((r) => ((answered = true), r))
    await sleep(150)
    assert.equal(answered, false, 'Pause does not answer while the take is still going')
    release()
    const [took, paused] = await Promise.all([taking, pausing])
    assert.notEqual(took.status, 200, 'the take was stopped')
    assert.equal(paused.status, 200)
    assert.equal(paused.json.running, false)
    assert.equal(paused.json.joined, null)
    assert.equal(paused.json.paused, null, 'nothing was joined, so there is nothing to resume')
    assert.equal(await pageText(b, 'day:2026-12-03'), 'only on B', 'B’s own page is still there')
    assert.equal(await pageText(b, 'day:2026-12-02'), undefined, 'Drive’s page did not arrive')
    await sleep(150)
    assert.equal((await b.call('GET', '/api/sync')).json.joined, null, 'sync did not turn itself on afterwards')
  })
})

// ───────── setting up is bound to the Drive that was looked at ─────────

test('setting up with a Drive that was looked at earlier is refused after another account signed in', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-12-05', { notes: 'synthetic' })
    await signIn(google, a)
    const seen = (await a.call('POST', '/api/sync/inspect')).json
    assert.equal(seen.hasNotebook, false, 'the first Drive is empty')

    // Another tab (or the person) signs in as another account before Start syncing is pressed.
    await signIn(google, a, 'other')
    const r = await a.call('POST', '/api/sync/join', { mode: 'start', drive: seen.drive, notebookId: seen.notebookId })
    assert.notEqual(r.status, 200, JSON.stringify(r.json))
    assert.match(r.json.error, /Drive changed since you looked/)
    assert.deepEqual(names(google.driveOf('other')), [], 'the other account’s Drive received nothing')
    assert.deepEqual(names(google.files), [])
    assert.equal((await a.call('GET', '/api/sync')).json.joined, null)

    // Looking at this Drive first is what lets it go ahead.
    assert.equal((await joinAs(a, 'start')).status, 200)
    assert.ok(names(google.driveOf('other')).includes('notebook.json'))
  })
})

test('setting up without saying which Drive was looked at is refused', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-12-06', { notes: 'synthetic' })
    await signIn(google, a)
    const r = await a.call('POST', '/api/sync/join', { mode: 'start' })
    assert.equal(r.status, 400, JSON.stringify(r.json))
    assert.match(r.json.error, /Reload this tab/, 'an older tab is told to reload')
    assert.equal((await a.call('GET', '/api/sync')).json.joined, null)
    assert.equal((await a.call('GET', '/api/sync')).json.syncApi, 3, 'the server reports the sync level that has these checks')
    assert.deepEqual(names(google.files), [])
  })
})

test('taking a notebook is refused if the Drive’s notebook is another one by then', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-review-drive-'))
  const [a, b] = [device(), device()]
  try {
    a.save('day:2026-12-07', day({ notes: 'from A' }))
    b.save('day:2026-12-08', day({ notes: 'only on B' }))
    await new SyncRunner(a.store, async () => new FolderRemote(folder)).join('start')
    const rb = new SyncRunner(b.store, async () => new FolderRemote(folder))
    const seen = await rb.inspect()
    assert.equal(seen.hasNotebook, true)
    const file = path.join(folder, 'notebook.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), notebookId: 'eeeeeeeeeeeeeeee' }))
    await assert.rejects(rb.join('replace', { drive: seen.drive, notebookId: seen.notebookId }), /Drive changed since you looked/)
    assert.equal((b.get('day:2026-12-08')!.value as any).notes, 'only on B')
    assert.equal(b.get('day:2026-12-07'), undefined)
    assert.equal(b.store.listBackups().length, 0)
    assert.equal(rb.config(), null)
  } finally {
    a.close()
    b.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

// ───────── starting a notebook in a folder that already holds one ─────────

test('two computers starting different notebooks in the same Drive at the same moment: only one joins, the other stops visibly', async () => {
  await withGoogle2(async (google, a, b) => {
    await edit(a, 'day:2026-12-09', { notes: 'only on A' })
    await edit(b, 'day:2026-12-10', { notes: 'only on B' })
    await signIn(google, a)
    await signIn(google, b)
    // Both looked at the Drive while it was still empty.
    const [seenA, seenB] = [(await a.call('POST', '/api/sync/inspect')).json, (await b.call('POST', '/api/sync/inspect')).json]
    assert.equal(seenA.hasNotebook || seenB.hasNotebook, false)

    // A's notebook file upload is held while B starts and finishes.
    const release = google.holdNextUpload()
    const startingA = a.call('POST', '/api/sync/join', { mode: 'start', drive: seenA.drive, notebookId: null })
    await until(() => google.uploadsWaiting() === 1, 'A’s notebook file upload to arrive')
    const joinedB = await b.call('POST', '/api/sync/join', { mode: 'start', drive: seenB.drive, notebookId: null })
    assert.equal(joinedB.status, 200, JSON.stringify(joinedB.json))
    assert.equal(joinedB.json.syncError, null)
    release()
    const joinedA = await startingA

    assert.notEqual(joinedA.status, 200, 'A did not report success')
    assert.match(joinedA.json.error, /same moment/)
    assert.equal((await a.call('GET', '/api/sync')).json.joined, null, 'A is not syncing with a notebook of its own')
    assert.equal(await pageText(a, 'day:2026-12-09'), 'only on A', 'A’s pages are untouched')
    assert.equal(names(google.files).filter((n) => n === 'notebook.json').length, 2, 'Drive does hold both files')

    // B carries on with the oldest notebook file, and nothing of A's reaches it.
    const synced = await b.call('POST', '/api/sync/now')
    assert.equal(synced.status, 200, JSON.stringify(synced.json))
    assert.equal(synced.json.synced, true)
    assert.equal(await pageText(b, 'day:2026-12-09'), undefined)

    // A can look again: the Drive now has a notebook, so it is offered the ways to join it.
    const again = (await a.call('POST', '/api/sync/inspect')).json
    assert.equal(again.hasNotebook, true)
    assert.equal(again.notebookId, (await b.call('GET', '/api/sync')).json.joined.notebookId)
  })
})

test('a folder with changes files but no notebook file is not empty: starting is refused, taking or combining keeps a backup', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-review-drive-'))
  const [a, c, d] = [device(), device(), device()]
  try {
    a.save('day:2026-12-11', day({ notes: 'from the old notebook' }))
    const ra = new SyncRunner(a.store, async () => new FolderRemote(folder))
    await ra.join('start')
    a.save('day:2026-12-11', day({ notes: 'from the old notebook, edited' }))
    await ra.syncNow()
    fs.rmSync(path.join(folder, 'notebook.json'))
    const files = fs.readdirSync(folder).sort()

    // A computer with pages of its own.
    c.save('day:2026-12-12', day({ notes: 'only on C' }))
    const rc = new SyncRunner(c.store, async () => new FolderRemote(folder))
    const seen = await rc.inspect()
    assert.equal(seen.hasNotebook, true, 'not offered as an empty Drive')
    assert.equal(seen.notebookId, null)
    await assert.rejects(rc.join('start', { drive: seen.drive, notebookId: null }), /already has a duckbook notebook/)
    assert.deepEqual(fs.readdirSync(folder).sort(), files, 'no notebook file was made')
    assert.equal(c.get('day:2026-11-11'), undefined)
    assert.equal(rc.config(), null)
    assert.equal(c.store.listBackups().length, 0)

    // Combining: its own pages and the old ones, with a verified backup first.
    const merged = await rc.join('merge', { drive: seen.drive, notebookId: null })
    assert.ok(merged.backup, 'backed up first')
    assert.equal(c.store.listBackups().find((x) => x.file === merged.backup)?.verified, true)
    assert.equal(merged.syncError, null)
    assert.equal((c.get('day:2026-12-11')!.value as any).notes, 'from the old notebook, edited')
    assert.equal((c.get('day:2026-12-12')!.value as any).notes, 'only on C')
    assert.ok(fs.existsSync(path.join(folder, 'notebook.json')), 'the notebook file is made, once the person chose')

    // The computer that sent those files before sees that this Drive's notebook is not its own.
    await assert.rejects(ra.syncNow(), /doesn’t have the notebook/)

    // Taking it, on a computer with pages of its own: backed up first, nothing doubled.
    fs.rmSync(path.join(folder, 'notebook.json'))
    d.save('day:2026-12-13', day({ notes: 'only on D' }))
    const rd = new SyncRunner(d.store, async () => new FolderRemote(folder))
    const seenD = await rd.inspect()
    const taken = await rd.join('replace', { drive: seenD.drive, notebookId: null })
    assert.ok(taken.backup)
    assert.equal(d.get('day:2026-12-13'), undefined)
    assert.equal((d.get('day:2026-12-11')!.value as any).notes, 'from the old notebook, edited')
  } finally {
    for (const x of [a, c, d]) x.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('a computer that sent into a folder whose notebook file is missing is not offered a combine that would double its text', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-review-drive-'))
  const a = device()
  try {
    a.save('day:2026-12-14', day({ notes: 'synthetic' }))
    const ra = new SyncRunner(a.store, async () => new FolderRemote(folder))
    await ra.join('start')
    await ra.syncNow()
    await ra.leave()
    fs.rmSync(path.join(folder, 'notebook.json'))
    const seen = await ra.inspect()
    assert.equal(seen.hasNotebook, true)
    await assert.rejects(ra.join('merge', { drive: seen.drive, notebookId: null }), /can’t be combined safely/)
    assert.equal(a.store.listBackups().length, 0)
    const taken = await ra.join('replace', { drive: seen.drive, notebookId: null })
    assert.ok(taken.backup)
    assert.equal((a.get('day:2026-12-14')!.value as any).notes, 'synthetic', 'its own page came back from the folder, once')
  } finally {
    a.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('Sign out during the first upload of a new notebook waits for it and leaves this computer paused', async () => {
  await withGoogle(async (google, a) => {
    await edit(a, 'day:2026-12-04', { notes: 'synthetic' })
    await signIn(google, a)
    const seen = (await a.call('POST', '/api/sync/inspect')).json
    const release = google.holdUploads()
    const starting = a.call('POST', '/api/sync/join', { mode: 'start', drive: seen.drive, notebookId: seen.notebookId })
    await until(() => google.uploadsWaiting() === 1, 'the notebook file upload to arrive')

    let answered = false
    const signingOut = a.call('POST', '/api/sync/signout').then((r) => ((answered = true), r))
    await sleep(150)
    assert.equal(answered, false, 'Sign out does not answer while the upload is going')
    release()
    const [started, out] = await Promise.all([starting, signingOut])
    assert.equal(started.status, 200, JSON.stringify(started.json))
    assert.equal(out.status, 200)
    assert.equal(out.json.signedOut, true)
    assert.equal(out.json.joined, null, 'sync is not on')
    assert.ok(out.json.paused, 'this computer is a paused member of the notebook it started')
    assert.equal(out.json.google.connected, false)
    assert.deepEqual(names(google.files).filter((n) => n !== 'Duckbook Sync'), ['notebook.json'], 'nothing else was sent after Sign out')
    await sleep(150)
    assert.equal((await a.call('GET', '/api/sync')).json.joined, null)
  })
})
