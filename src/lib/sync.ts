// Google Drive sync as the page sees it. The server does the syncing; the page shows its state,
// asks for a sync when the person comes back to the window, and picks up pages that changed.

import { useEffect, useSyncExternalStore } from 'react'
import { api, ApiError } from './api'
import { SYNC_API_LEVEL } from './schema'
import { refresh } from './store'

/** Duckbook's public pages: homepage, privacy policy and terms for Google sign-in. */
export const SITE = 'https://apps.meronlabs.com/duckbook'

export interface SyncNotebook { notebookId: string; joinedAt: string }

export interface SyncStatus {
  /** What the sync routes mean on this server (SYNC_API_LEVEL); absent on servers from before pausing. */
  syncApi?: number
  google: {
    configured: boolean
    connected: boolean
    needsReconnect: boolean
    account: { email: string | null; name: string | null } | null
    connecting: boolean
    connectError: string | null
    /** How the last sign-out on this computer went, until the next sign-in. */
    signedOut?: { revoked: boolean } | null
  }
  /** The notebook this computer syncs with, while sync is on. */
  joined: SyncNotebook | null
  /** The notebook this computer belongs to while sync is turned off here. */
  paused?: SyncNotebook | null
  lastSync: string | null
  error: string | null
  warning: string | null
  running: boolean
  /** Turned off during a sync: the transfer under way is finishing, and nothing starts after it. */
  stopping?: boolean
  /** The connected Drive doesn't hold this notebook, so nothing is sent to it. */
  wrongDrive?: boolean
  /** The oldest change made here that is not in Drive yet. */
  pendingSince?: string | null
  dataVersion: number
  /** Only from asking for a sync now: a joined notebook just finished one without error. */
  synced?: boolean
}

/** What joining reported: a failed first sync after it does not undo the join. */
export interface JoinResult { backup: string | null; resumed: boolean; syncError: string | null }

/** What the Drive held when Settings looked: joining carries `drive` and `notebookId` back to the server. */
export interface SyncInspection { hasNotebook: boolean; localPages: number; drive: string; notebookId: string | null }

/**
 * Whether the server behind this page speaks the sync this page knows. A server still running an
 * older build (no `syncApi`) does not check the Drive before sending, so the page must not start a
 * sync, sign-in or setup against it: restarting the server comes first.
 */
export const syncCompatible = (s: SyncStatus | null) => !!s && s.syncApi === SYNC_API_LEVEL

export const SYNC_RESTART = 'duckbook was updated, but its background server still runs the old sync. Open Duckbook again (desktop shortcut or Duckbook.cmd) to restart it; sync settings come back then.'

let status: SyncStatus | null = null
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

function take(next: SyncStatus) {
  const changed = status && next.dataVersion !== status.dataVersion
  status = next
  listeners.forEach((l) => l())
  // Pages arrived from another device: take them (unsaved edits here are kept and merged on save).
  if (changed) void refresh()
  return next
}

export const loadSync = async () => take(await api<SyncStatus>('GET', '/api/sync'))
/** Looks at what the server says now, and refuses (with the restart note) if it is not the sync this page knows. */
async function requireCompatible() {
  if (!syncCompatible(await loadSync())) throw new Error(SYNC_RESTART)
}
/** Asks for a sync now. A failed one still brings back its status, which shows the error. */
export const syncNow = async () => {
  await requireCompatible()
  return take(
    await api<SyncStatus>('POST', '/api/sync/now').catch((e) => {
      if (e instanceof ApiError && e.status === 503) return e.body as unknown as SyncStatus
      throw e
    }),
  )
}
export const useSync = () => useSyncExternalStore(subscribe, () => status)

export async function syncAction<T = Record<string, unknown>>(path: string, body: unknown = {}) {
  const r = await api<T>('POST', path, body)
  if (typeof (r as { dataVersion?: unknown }).dataVersion === 'number') take(r as unknown as SyncStatus)
  else await loadSync()
  return r
}

/** Opens Google's sign-in page in the browser; the server waits for the answer. */
export async function connectGoogle() {
  await requireCompatible()
  const { authUrl } = await api<{ authUrl: string }>('POST', '/api/sync/connect')
  window.open(authUrl, '_blank', 'noopener')
  await loadSync()
}

/** While unlocked: check every 20 s, and sync when the window comes back into view. */
export function useSyncWatch(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let lastNow = 0
    const check = () => void loadSync().catch(() => {})
    const back = () => {
      if (document.visibilityState !== 'visible' || !status?.joined || !syncCompatible(status) || Date.now() - lastNow < 30_000) return check()
      lastNow = Date.now()
      void syncNow().catch(() => {})
    }
    check()
    const t = window.setInterval(() => document.visibilityState === 'visible' && check(), 20_000)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.clearInterval(t)
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [enabled])
}
