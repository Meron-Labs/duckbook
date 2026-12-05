// Loads the browser store (src/lib/store.ts) in Node against a test server, with the few browser
// globals it touches at load. One store per process: node --test runs each test file in its own.
import { registerHooks } from 'node:module'
import type { DayData, IdeaStatus, MonthData, State } from '../src/lib/schema.ts'

/** The part of the browser store tests use. Loaded by URL: it is browser code, outside the server's type check. */
export interface StoreApi {
  boot(): Promise<void>
  refresh(): Promise<void>
  flush(): Promise<boolean>
  editDay(key: string, fn: (d: DayData) => void): void
  editWork(ideaId: string, patch: Partial<{ text: string; status: IdeaStatus; date: string | null }>): string | null
  editMonth(key: string, fn: (m: MonthData) => void): void
  resolveConflict(choice: 'theirs' | 'mine'): Promise<void>
  takeSavedVersion(): Promise<void>
  reloadAll(): Promise<void>
  getSaveStatus(): { kind: string; newer?: string[]; message?: string }
  getState(): State
  getSession(): { phase: string }
}

const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

export async function loadBrowserStore(base: string): Promise<{ store: StoreApi; restore: () => void }> {
  // Vite resolves src/'s extensionless imports; Node needs the .ts spelled out.
  registerHooks({
    resolve(specifier, context, next) {
      if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/i.test(specifier) && context.parentURL?.includes('/src/')) return next(`${specifier}.ts`, context)
      return next(specifier, context)
    },
  })
  const memory = new Map<string, string>()
  // The store's save and retry timers must not keep the test process alive after a failure.
  const unrefTimeout = (fn: () => void, ms?: number) => setTimeout(fn, ms).unref()
  define('window', Object.assign(new EventTarget(), { setTimeout: unrefTimeout, clearTimeout }))
  define('document', Object.assign(new EventTarget(), { title: '' }))
  define('localStorage', { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) })
  define('BroadcastChannel', undefined)
  const realFetch = globalThis.fetch
  define('fetch', (url: string, init: RequestInit = {}) => realFetch(url.startsWith('/') ? base + url : url, { method: init.method, headers: init.headers, body: init.body }))
  const store = (await import(new URL('../src/lib/store.ts', import.meta.url).href)) as StoreApi
  return { store, restore: () => define('fetch', realFetch) }
}
