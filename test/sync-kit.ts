// Shared setup for the sync review tests: a fake Google, test servers signed in to it, synthetic pages.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../server/db.ts'
import { startTestServer } from './helpers.ts'
import { startFakeGoogle } from './fake-google.ts'

export const day = (over: Record<string, unknown> = {}) => ({ grateful: '', tasks: [], notes: '', sentence: '', ...over })
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await sleep(25)
  }
  assert.fail(`timed out waiting for ${what}`)
}

export type Server = Awaited<ReturnType<typeof startTestServer>>
export type Google = Awaited<ReturnType<typeof startFakeGoogle>>

/** A fake Google and one test server that uses it. */
export async function withGoogle(fn: (google: Google, a: Server) => Promise<void>) {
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

/** A fake Google and two test servers (two computers) that use it. */
export async function withGoogle2(fn: (google: Google, a: Server, b: Server) => Promise<void>) {
  await withGoogle(async (google, a) => {
    const b = await startTestServer()
    try {
      await fn(google, a, b)
    } finally {
      await b.cleanup()
    }
  })
}

export async function signIn(google: Google, s: Server, who = 'main') {
  const { authUrl } = (await s.call('POST', '/api/sync/connect')).json
  assert.equal(await google.approve(authUrl, who), 200)
  assert.equal((await s.call('GET', '/api/sync')).json.google.connected, true)
}

export async function edit(s: Server, key: string, over: Record<string, unknown>) {
  const cur = (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === key)
  const r = await s.call('PUT', '/api/docs', { changes: [{ key, baseRev: cur?.rev ?? 0, value: { ...(cur?.value ?? day()), ...over } }] })
  assert.equal(r.status, 200, JSON.stringify(r.json))
}

export const pageText = async (s: Server, key: string) => (await s.call('GET', '/api/data')).json.docs.find((d: { key: string }) => d.key === key)?.value.notes as string | undefined

/** The part of an inspection that says what the Drive holds (the rest says which Drive it was). */
export const brief = (seen: { hasNotebook: boolean; localPages: number }) => ({ hasNotebook: seen.hasNotebook, localPages: seen.localPages })

export const names = (drive: Map<string, { name: string }>) => [...drive.values()].map((f) => f.name).sort()

/** Look at the Drive as Settings does, then join the way it asks for (the answer carries what was seen). */
export async function joinAs(s: Server, mode: 'start' | 'replace' | 'merge') {
  const seen = (await s.call('POST', '/api/sync/inspect')).json
  return s.call('POST', '/api/sync/join', { mode, drive: seen.drive, notebookId: seen.notebookId })
}

/** A computer without a server: its own store in a temp folder. */
export function device() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duckbook-review-'))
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
