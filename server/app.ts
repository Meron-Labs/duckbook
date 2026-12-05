// HTTP layer: serves the built notebook and a small JSON API, for this machine only.
//
// Browser-side protections (the server itself only listens on loopback):
//  - Host must be localhost/127.0.0.1/[::1] on our port: blocks DNS-rebinding pages.
//  - API calls need the custom X-Duckbook header and a same-origin Origin/Sec-Fetch-Site when present:
//    other websites can't send it without a CORS preflight, which we never approve.
//  - The PIN session cookie is HttpOnly and SameSite=Strict.

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { API_LEVEL, SCHEMA_VERSION, SYNC_API_LEVEL, SchemaError, docsToState, normalizeState, parseDocKey, summarize } from '../src/lib/schema.ts'
import { codeFingerprint } from './version.ts'
import { ConflictError, RestoreError, type Change, type Store } from './db.ts'
import type { Auth } from './auth.ts'
import { importWeb, readWeb, webIsRunning } from './web-import.ts'
import { GoogleError, type GoogleDrive } from './sync/google.ts'
import type { JoinMode, SyncRunner } from './sync/runner.ts'
import { SyncError } from './sync/runner.ts'

const MAX_BODY = 20 * 1024 * 1024
const MAX_PHOTO = 15 * 1024 * 1024
const PHOTO_ROUTE = /^GET \/api\/photos\/([0-9a-f]{64})$/

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ')

/** The kind of an unexpected error, without its message. */
const errorName = (e: unknown) => (e instanceof Error ? e.name : typeof e)

class HttpError extends Error {
  status: number
  body: Record<string, unknown>
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.body = { error: message, ...extra }
  }
}

export interface AppOptions { store: Store; auth: Auth; port: number; distDir: string; log?: (msg: string) => void; token?: string; webDataDir?: string; webPort?: number; sync?: { runner: SyncRunner; google: GoogleDrive } }

export function createHandler({ store, auth, port, distDir, token, webDataDir, webPort, sync, log = () => {} }: AppOptions) {
  const code = codeFingerprint()
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`])
  const cookieName = `duckbook_sid_${port}`

  const send = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
    res.end(JSON.stringify(body))
  }

  const readJson = (req: http.IncomingMessage) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return reject(new HttpError(415, 'Expected JSON.'))
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) {
          reject(new HttpError(413, 'Too large.'))
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => {
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error()
          resolve(v as Record<string, unknown>)
        } catch {
          reject(new HttpError(400, 'Malformed JSON.'))
        }
      })
      req.on('error', reject)
    })

  const readJpeg = (req: http.IncomingMessage) =>
    new Promise<Buffer>((resolve, reject) => {
      if (req.headers['content-type'] !== 'image/jpeg') return reject(new HttpError(415, 'Expected a JPEG photo.'))
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_PHOTO) {
          reject(new HttpError(413, 'That photo is too large.'))
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => {
        const b = Buffer.concat(chunks)
        if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) reject(new HttpError(415, 'Expected a JPEG photo.'))
        else resolve(b)
      })
      req.on('error', reject)
    })

  const sessionToken = (req: http.IncomingMessage) => {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const [k, v] = part.trim().split('=')
      if (k === cookieName) return v
    }
    return undefined
  }

  const sessionCookie = (token: string | null) =>
    token ? `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/` : `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`

  const requireUnlocked = (req: http.IncomingMessage) => {
    if (!auth.allows(sessionToken(req))) throw new HttpError(401, 'Locked.', { locked: true })
  }

  const statusBody = (req: http.IncomingMessage) => {
    const unlocked = auth.allows(sessionToken(req))
    const base = { app: 'duckbook', apiLevel: API_LEVEL, pinEnabled: auth.enabled, autoLockMin: auth.autoLockMin, locked: !unlocked, retryAfterMs: auth.retryAfterMs(), ...(token ? { desktop: { webImport: !!webDataDir } } : {}) }
    if (!unlocked) return base
    return { ...base, docCount: store.docCount(), quarantineCount: store.quarantined().length, migration: store.getMeta('migration') ?? null, dataDir: store.dataDir, lastBackup: store.getMeta('last_backup') ?? null }
  }

  const syncStatus = () => ({
    syncApi: SYNC_API_LEVEL,
    google: sync!.google.status(),
    joined: sync!.runner.config(),
    paused: sync!.runner.paused(),
    ...sync!.runner.state(),
    dataVersion: store.getMeta<number>('data_version') ?? 0,
  })

  /**
   * Sign out keeps this computer's place in the notebook (paused), so signing in again carries on.
   * The sign-in it revokes is the one of the moment Sign out was pressed.
   */
  const signOut = () => sync!.google.disconnect(() => sync!.runner.pause())

  /** Google Drive sync. Errors from Google or the folder are shown to the person as they are. */
  async function syncApi(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
    if (!sync) throw new HttpError(404, 'Sync is not available here.')
    const { runner, google } = sync
    try {
      if (route === 'GET /api/sync') return send(res, 200, syncStatus())
      if (route === 'POST /api/sync/connect') return send(res, 200, await google.connect())
      if (route === 'POST /api/sync/cancel') {
        google.cancel()
        return send(res, 200, syncStatus())
      }
      if (route === 'POST /api/sync/inspect') return send(res, 200, await runner.inspect())
      if (route === 'POST /api/sync/join') {
        const body = await readJson(req)
        const { mode } = body
        if (mode !== 'start' && mode !== 'replace' && mode !== 'merge') throw new HttpError(400, 'Unknown way to join.')
        // Joining is only for the Drive and notebook the person was shown (see inspect).
        if (typeof body.drive !== 'string' || !(body.notebookId === null || typeof body.notebookId === 'string')) throw new HttpError(400, 'This page doesn’t say which Drive it looked at. Reload this tab and look at the Drive again.')
        const out = await runner.join(mode as JoinMode, { drive: body.drive, notebookId: body.notebookId })
        runner.start()
        return send(res, 200, { ...out, ...syncStatus() })
      }
      if (route === 'POST /api/sync/now') {
        // The answer carries the sync status either way, so the Settings line can show what went wrong.
        // `synced` is true only when a joined notebook has just finished a sync without error; a failed
        // sync is 503, so nothing that waits for a sync can take it for success.
        try {
          await runner.syncNow()
        } catch {
          return send(res, 503, { ...syncStatus(), synced: false })
        }
        return send(res, 200, { ...syncStatus(), synced: !!runner.config() })
      }
      if (route === 'POST /api/sync/pause') {
        await runner.pause()
        return send(res, 200, syncStatus())
      }
      if (route === 'POST /api/sync/resume') {
        const out = await runner.resume()
        runner.start()
        return send(res, 200, { ...out, ...syncStatus() })
      }
      // Set this computer up with another Drive: it forgets the notebook it synced with.
      if (route === 'POST /api/sync/forget') {
        await runner.leave()
        return send(res, 200, syncStatus())
      }
      if (route === 'POST /api/sync/signout') return send(res, 200, { ...(await signOut()), ...syncStatus() })
      // Settings tabs from before pausing: their switch now pauses, and their Sign out is the one above.
      if (route === 'POST /api/sync/leave') {
        const out = (await readJson(req)).signOut === true ? await signOut() : (await runner.pause(), {})
        return send(res, 200, { ...out, ...syncStatus() })
      }
    } catch (e) {
      if (e instanceof GoogleError) throw new HttpError(e.status, e.message)
      if (e instanceof SyncError) throw new HttpError(502, e.message)
      if (e instanceof HttpError || e instanceof RestoreError) throw e
      log(`error: ${route} ${errorName(e)}`)
      throw new HttpError(502, 'Sync hit an unexpected error and this request did not complete.')
    }
    throw new HttpError(404, 'Not found.')
  }

  async function api(req: http.IncomingMessage, res: http.ServerResponse, route: string) {
    const method = req.method ?? 'GET'

    if (route === 'GET /api/health') return send(res, 200, { app: 'duckbook', version: 1, apiLevel: API_LEVEL, code, pid: process.pid })
    if (route === 'GET /api/status') return send(res, 200, statusBody(req))

    if (route === 'POST /api/unlock') {
      const body = await readJson(req)
      if (!auth.enabled) return send(res, 200, { ok: true })
      const r = auth.unlock(body.pin)
      if (!r.ok) {
        log('unlock: wrong PIN or waiting')
        return send(res, r.retryAfterMs ? 429 : 403, { error: r.retryAfterMs ? 'Too many tries.' : 'Wrong PIN.', retryAfterMs: r.retryAfterMs })
      }
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(r.token) })
    }

    if (route === 'POST /api/lock') {
      auth.lockAll()
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(null) })
    }

    // Everything below touches private data.
    requireUnlocked(req)

    // A tab left open across an update would write the old shape; make it reload instead.
    if (method !== 'GET' && route !== 'POST /api/ping' && req.headers['x-duckbook-api'] !== String(API_LEVEL)) {
      throw new HttpError(409, 'duckbook was updated. Reload this tab to keep saving.', { outdated: true })
    }

    if (route === 'POST /api/ping') return send(res, 200, { ok: true })

    if (webDataDir && (route === 'GET /api/import/web/preview' || route === 'POST /api/import/web')) {
      const running = await webIsRunning(webDataDir, webPort ?? 5317)
      if (route === 'POST /api/import/web') {
        const body = await readJson(req)
        if (running) throw new HttpError(409, 'Close the browser notebook server before importing.', { webServerRunning: true })
        if (store.docCount() && body.replace !== true) throw new HttpError(409, 'There are already pages here.', { needsReplace: true })
        const source = readWeb(webDataDir)
        if (!source) throw new HttpError(404, 'No browser notebook was found.')
        const out = importWeb(store, source)
        sync?.runner.nudge()
        return send(res, 200, out)
      }
      // Never open a source database while its writer is running.
      const source = running ? null : readWeb(webDataDir)
      return send(res, 200, { found: fs.existsSync(path.join(webDataDir, 'duckbook.sqlite')), summary: source ? summarize(source.state) : null,
        issues: source?.issues.slice(0, 20) ?? [], issueCount: source?.issues.length ?? 0, photos: source ? source.photos.size + source.missingPhotos : 0,
        missingPhotos: source?.missingPhotos ?? 0, webServerRunning: running, existingPages: store.docCount() })
    }

    if (route === 'GET /api/data') return send(res, 200, { docs: store.allDocs() })

    if (route === 'POST /api/photos') return send(res, 200, { id: store.savePhoto(await readJpeg(req)) })

    const photo = PHOTO_ROUTE.exec(route)
    if (photo) {
      const bytes = store.readPhoto(photo[1])
      if (!bytes) throw new HttpError(404, 'That photo is not on this computer.')
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' })
      return res.end(bytes)
    }

    if (route === 'PUT /api/docs') {
      const body = await readJson(req)
      if (!Array.isArray(body.changes) || body.changes.length > 5000) throw new HttpError(400, 'Expected a list of changes.')
      const changes = body.changes.map((c: unknown) => {
        const x = c as Change
        if (typeof x?.key !== 'string' || typeof x.baseRev !== 'number') throw new HttpError(400, 'Malformed change.')
        return { key: x.key, baseRev: x.baseRev, value: x.value }
      })
      const out = store.putDocs(changes, body.force === true)
      sync?.runner.nudge()
      return send(res, 200, out)
    }

    if (route === 'GET /api/sync' || route.startsWith('POST /api/sync/')) return syncApi(req, res, route)

    if (route === 'POST /api/import/preview') {
      const body = await readJson(req)
      const r = normalizeState(body.data)
      return send(res, 200, { summary: summarize(r.state), issues: r.issues.slice(0, 20), issueCount: r.issues.length, existingPages: store.docCount() })
    }

    if (route === 'POST /api/import') {
      const body = await readJson(req)
      const r = normalizeState(body.data)
      const source = body.source === 'legacy' ? 'legacy' : 'file'
      if (store.docCount() && body.replace !== true) throw new HttpError(409, 'There are already pages here.', { needsReplace: true })
      const out = store.replaceAll(r.state, { reason: source === 'legacy' ? 'pre-migration' : 'pre-import', quarantine: r.quarantine, source, extraPages: r.extraPages })
      // The "browser copy is safely in the database" marker only holds right after a legacy move.
      if (source === 'legacy') {
        const hash = typeof body.sourceHash === 'string' ? body.sourceHash : null
        store.setMeta('migration', { at: new Date().toISOString(), sourceHash: hash, summary: out.summary })
      } else store.setMeta('migration', null)
      log(`import (${source}): ${out.summary.days} days, ${out.summary.weeks} weeks, ${out.summary.months} months; ${r.issues.length} issues`)
      sync?.runner.nudge()
      return send(res, 200, { ...out, issueCount: r.issues.length, docs: store.allDocs() })
    }

    if (route === 'GET /api/export') {
      const docs = store.allDocs()
      const state = docsToState(docs)
      // Pages of a kind this version does not know travel beside the state, as they are.
      const extraPages = docs.filter((d) => !parseDocKey(d.key)).map((d) => ({ key: d.key, value: d.value }))
      return send(res, 200, { format: 'duckbook-export', formatVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), state, ...(extraPages.length ? { extraPages } : {}), quarantine: store.quarantined() })
    }

    if (route === 'GET /api/backups') return send(res, 200, { backups: store.listBackups(), dir: store.backupDir })

    if (route === 'POST /api/backups') {
      const b = store.createBackup('manual')
      log(`backup: ${b.file}`)
      return send(res, 200, { backup: b })
    }

    if (route === 'POST /api/backups/restore') {
      const body = await readJson(req)
      if (typeof body.file !== 'string') throw new HttpError(400, 'Which backup?')
      const out = store.restoreBackup(body.file)
      store.setMeta('migration', null)
      log(`restore: ${body.file}`)
      sync?.runner.nudge()
      return send(res, 200, { ...out, docs: store.allDocs() })
    }

    if (route === 'PUT /api/lock-settings') {
      const body = await readJson(req)
      let headers: Record<string, string> = {}
      if (body.pin !== undefined) {
        if (body.pin !== null && typeof body.pin !== 'string') throw new HttpError(400, 'PIN must be 6 digits.')
        const r = auth.setPin(body.currentPin, body.pin as string | null)
        if (!r.ok) return send(res, r.retryAfterMs ? 429 : 403, { error: r.error, retryAfterMs: r.retryAfterMs })
        headers = { 'Set-Cookie': sessionCookie(r.token) }
        log(body.pin === null ? 'PIN removed' : 'PIN set')
      }
      if (typeof body.autoLockMin === 'number') auth.setAutoLock(body.autoLockMin)
      return send(res, 200, statusBody(req), headers)
    }

    throw new HttpError(method === 'GET' ? 404 : 405, 'Not found.')
  }

  function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' })
    let rel: string
    try {
      rel = decodeURIComponent(pathname)
    } catch {
      return send(res, 400, { error: 'Bad path.' })
    }
    if (rel === '/' || !path.extname(rel)) rel = '/index.html'
    const file = path.normalize(path.join(distDir, rel))
    if (!file.startsWith(path.normalize(distDir + path.sep)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      if (rel === '/index.html') {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
        return res.end('duckbook is not built yet. Run the launcher again.')
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('Not found')
    }
    const hashed = rel.startsWith('/assets/')
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(file).pipe(res)
  }

  return async function handler(req: http.IncomingMessage, res: http.ServerResponse) {
    res.setHeader('Content-Security-Policy', CSP)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')

    if (!hosts.has(req.headers.host ?? '')) return send(res, 421, { error: 'Wrong host.' })

    const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname)
    if (token && req.headers['x-duckbook-token'] !== token) return send(res, 403, { error: 'Desktop app access required.' })

    const origin = req.headers.origin
    const site = req.headers['sec-fetch-site']
    if (req.headers['x-duckbook'] !== '1') return send(res, 403, { error: 'Missing app header.' })
    if (origin !== undefined && !hosts.has(origin.replace(/^http:\/\//, ''))) return send(res, 403, { error: 'Cross-origin request refused.' })
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return send(res, 403, { error: 'Cross-site request refused.' })

    try {
      await api(req, res, `${req.method} ${url.pathname}`)
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, e.body)
      if (e instanceof SchemaError) return send(res, 400, { error: e.message })
      if (e instanceof ConflictError) return send(res, 409, { error: e.message, conflicts: e.conflicts })
      if (e instanceof RestoreError) return send(res, 422, { error: e.message })
      // An unexpected error's message may quote page text (JSON.parse does): log only where and what kind.
      log(`error: ${req.method} ${url.pathname} ${errorName(e)}`)
      return send(res, 500, { error: 'The duckbook server hit an error and this request did not complete.' })
    }
  }
}
