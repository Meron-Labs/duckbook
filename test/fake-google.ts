// A stand-in for Google's OAuth and Drive endpoints, enough for sync tests. In memory, loopback only.
// Each synthetic account has its own Drive; 'main' is the one tests use unless they name another.

import http from 'node:http'

interface File { id: string; name: string; mimeType: string; parents: string[]; data: Buffer; modifiedTime: string }

export async function startFakeGoogle() {
  const drives = new Map<string, Map<string, File>>()
  const driveOf = (account: string) => {
    if (!drives.has(account)) drives.set(account, new Map())
    return drives.get(account)!
  }
  const files = driveOf('main')
  const refreshOf = (account: string) => (account === 'main' ? 'rt-fixture' : `rt-fixture-${account}`)
  let next = 1
  let tokens = 0
  /** Access token → account. */
  const live = new Map<string, string>()
  /** Refresh tokens Google no longer accepts (expired or revoked). */
  const dead = new Set<string>()
  const revoked: string[] = []
  let revokeStatus = 200
  let requests = 0
  let down = false
  let account: { emailAddress: string; displayName: string } | null = { emailAddress: 'fixture.person@example.com', displayName: 'Fixture Person' }
  let aboutCalls = 0
  let aboutFails = false
  /** Account lookups for these accounts wait (after arriving) until released. */
  const aboutHolds = new Map<string, Promise<void>>()
  let aboutWaiting = 0
  let uploadHold: Promise<void> | null = null
  let uploadsWaiting = 0
  let downloadHold: Promise<void> | null = null
  let downloadsWaiting = 0
  /** The next upload to arrive waits (alone: later ones pass) until released. */
  let nextUploadHold: Promise<void> | null = null
  /** Fail the n-th folder listing from now (0: none). */
  let listingsUntilFail = 0

  const server = http.createServer(async (req, res) => {
    requests++
    if (down) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      return res.end('{}')
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks)
    const json = (status: number, v: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(v))
    }
    const issue = (who: string) => {
      const at = `at${++tokens}`
      live.set(at, who)
      return at
    }
    if (url.pathname === '/token') {
      const p = new URLSearchParams(body.toString())
      const code = /^good-code(?:-([a-z]+))?$/.exec(p.get('code') ?? '')
      if (p.get('grant_type') === 'authorization_code' && code && p.get('code_verifier')) {
        const who = code[1] ?? 'main'
        dead.delete(refreshOf(who))
        return json(200, { access_token: issue(who), refresh_token: refreshOf(who), expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' })
      }
      const rt = p.get('refresh_token') ?? ''
      const who = rt === 'rt-fixture' ? 'main' : rt.startsWith('rt-fixture-') ? rt.slice('rt-fixture-'.length) : null
      if (p.get('grant_type') === 'refresh_token' && who && !dead.has(rt)) return json(200, { access_token: issue(who), expires_in: 3600 })
      return json(400, { error: 'invalid_grant' })
    }
    if (url.pathname === '/revoke') {
      if (revokeStatus !== 200) return json(revokeStatus, { error: 'fixture refusal' })
      const t = new URLSearchParams(body.toString()).get('token') ?? ''
      revoked.push(t)
      dead.add(t)
      return json(200, {})
    }
    const auth = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    const who = live.get(auth)
    if (!who) return json(401, { error: 'unauthenticated' })
    const mine = driveOf(who)

    if (req.method === 'GET' && url.pathname === '/drive/about') {
      aboutCalls++
      const held = aboutHolds.get(who)
      if (held) {
        aboutWaiting++
        await held
        aboutWaiting--
      }
      if (aboutFails) return json(500, {})
      // The real endpoint requires `fields`; this answers the user part, as duckbook asks for it.
      if (!url.searchParams.get('fields')) return json(400, { error: 'fields is required' })
      const user = who === 'main' ? account : { emailAddress: `${who}.person@example.com`, displayName: `Fixture ${who}` }
      return json(200, user ? { user } : {})
    }
    if (req.method === 'GET' && url.pathname === '/drive/files') {
      const q = url.searchParams.get('q') ?? ''
      let list = [...mine.values()]
      const byName = /name = '([^']+)' and mimeType = '([^']+)'/.exec(q)
      if (byName) list = list.filter((f) => f.name === byName[1] && f.mimeType === byName[2])
      const named = /and name = '([^']+)'/.exec(q)
      if (named) list = list.filter((f) => f.name === named[1])
      const parent = /'([^']+)' in parents/.exec(q)
      if (parent && !url.searchParams.get('pageToken') && listingsUntilFail > 0 && --listingsUntilFail === 0) return json(503, {})
      if (parent) list = list.filter((f) => f.parents.includes(parent[1]))
      const since = /modifiedTime > '([^']+)'/.exec(q)
      if (since) list = list.filter((f) => f.modifiedTime > since[1])
      // Two files per page, to exercise paging.
      const start = Number(url.searchParams.get('pageToken') ?? 0)
      const page = list.slice(start, start + 2)
      return json(200, { files: page.map((f) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime })), ...(start + 2 < list.length ? { nextPageToken: String(start + 2) } : {}) })
    }
    if (req.method === 'POST' && url.pathname === '/drive/files') {
      const meta = JSON.parse(body.toString())
      const f: File = { id: `f${next++}`, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], data: Buffer.alloc(0), modifiedTime: new Date().toISOString() }
      mine.set(f.id, f)
      return json(200, { id: f.id })
    }
    const media = /^\/drive\/files\/([^/]+)$/.exec(url.pathname)
    if (req.method === 'GET' && media && url.searchParams.get('alt') === 'media') {
      if (downloadHold) {
        downloadsWaiting++
        await downloadHold
        downloadsWaiting--
      }
      const f = mine.get(decodeURIComponent(media[1]))
      if (!f) return json(404, {})
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      return res.end(f.data)
    }
    if (req.method === 'POST' && url.pathname === '/upload/files' && url.searchParams.get('uploadType') === 'multipart') {
      if (uploadHold) {
        uploadsWaiting++
        await uploadHold
        uploadsWaiting--
      } else if (nextUploadHold) {
        const mine = nextUploadHold
        nextUploadHold = null
        uploadsWaiting++
        await mine
        uploadsWaiting--
      }
      const boundary = /boundary=(\S+)/.exec(req.headers['content-type'] ?? '')![1]
      const text = body.toString('latin1')
      const parts = text.split(`--${boundary}`).slice(1, -1)
      const content = (part: string) => part.slice(part.indexOf('\r\n\r\n') + 4, part.length - 2)
      const meta = JSON.parse(Buffer.from(content(parts[0]), 'latin1').toString('utf8'))
      const f: File = { id: `f${next++}`, name: meta.name, mimeType: 'file', parents: meta.parents ?? [], data: Buffer.from(content(parts[1]), 'latin1'), modifiedTime: new Date().toISOString() }
      mine.set(f.id, f)
      return json(200, { id: f.id })
    }
    json(404, { error: 'not found' })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  return {
    base,
    /** The 'main' account's Drive. */
    files,
    /** Another synthetic account's Drive (created empty on first use). */
    driveOf,
    requests: () => requests,
    /** Every call fails until turned back on, as when the network or Drive is out. */
    setDown: (v: boolean) => void (down = v),
    /** The account Google reports for the 'main' token (synthetic). */
    setAccount: (v: { emailAddress: string; displayName: string } | null) => void (account = v),
    aboutCalls: () => aboutCalls,
    setAboutFails: (v: boolean) => void (aboutFails = v),
    /** The account lookup of this account's token waits until the returned function is called. */
    holdAbout(who = 'main') {
      let release!: () => void
      aboutHolds.set(who, new Promise<void>((r) => (release = r)))
      return () => {
        aboutHolds.delete(who)
        release()
      }
    },
    aboutWaiting: () => aboutWaiting,
    /** The account's sign-in ends at Google (as when it expires): refreshes fail until it signs in again. */
    expire(who = 'main') {
      dead.add(refreshOf(who))
      for (const [at, owner] of live) if (owner === who) live.delete(at)
    },
    /** The status Google's revoke endpoint answers with (200 = revoked). */
    setRevokeStatus: (v: number) => void (revokeStatus = v),
    revoked: () => [...revoked],
    /** Uploads wait (after arriving, before being stored) until the returned function is called. */
    holdUploads() {
      let release!: () => void
      uploadHold = new Promise<void>((r) => (release = r))
      return () => {
        uploadHold = null
        release()
      }
    },
    uploadsWaiting: () => uploadsWaiting,
    /** Only the next upload to arrive waits, until the returned function is called; others go through. */
    holdNextUpload() {
      let release!: () => void
      nextUploadHold = new Promise<void>((r) => (release = r))
      return () => release()
    },
    /** Downloads of file contents wait (after arriving) until the returned function is called. */
    holdDownloads() {
      let release!: () => void
      downloadHold = new Promise<void>((r) => (release = r))
      return () => {
        downloadHold = null
        release()
      }
    },
    downloadsWaiting: () => downloadsWaiting,
    /** The n-th listing of a Drive folder from now answers 503 (1 = the next one). */
    failListing: (n: number) => void (listingsUntilFail = n),
    env: {
      DUCKBOOK_GOOGLE_CLIENT_ID: 'fixture-client',
      DUCKBOOK_GOOGLE_AUTH_URL: `${base}/auth`,
      DUCKBOOK_GOOGLE_TOKEN_URL: `${base}/token`,
      DUCKBOOK_GOOGLE_REVOKE_URL: `${base}/revoke`,
      DUCKBOOK_GOOGLE_DRIVE_URL: `${base}/drive`,
      DUCKBOOK_GOOGLE_UPLOAD_URL: `${base}/upload`,
    },
    /** Act as the person approving access in their browser, as the given synthetic account. */
    async approve(authUrl: string, who = 'main') {
      const u = new URL(authUrl)
      const back = new URL(u.searchParams.get('redirect_uri')!)
      back.searchParams.set('code', who === 'main' ? 'good-code' : `good-code-${who}`)
      back.searchParams.set('state', u.searchParams.get('state')!)
      return (await fetch(back)).status
    },
    stop: () => new Promise((r) => (server.close(r), server.closeAllConnections())),
  }
}
