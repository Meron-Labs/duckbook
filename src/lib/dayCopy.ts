import type { DayData, DayTask, State } from './schema.ts'
import { newCopyId, origin, sameWords } from './pencil.ts'

export interface DaySuggestion extends DayTask { key: string }

/** Only yesterday's unfinished work; viewing older pages never offers new work there. */
export function daySuggestions(s: State, date: string, previous: string, today: string, dropped: readonly string[] = []): DaySuggestion[] {
  if (date < today) return []
  const into = s.days[date]?.tasks ?? []
  const origins = new Set(into.map((t) => origin(t.id)))
  const words = new Set(into.map((t) => sameWords(t.text)))
  const links = new Set(into.map((t) => t.weekTaskId).filter(Boolean))
  const out: DaySuggestion[] = []
  for (const t of s.days[previous]?.tasks ?? []) {
    const linked = t.weekTaskId ? Object.values(s.weeks).flatMap((w) => w.tasks).find((w) => w.id === t.weekTaskId) : undefined
    const idea = linked?.ideaId ? s.focus.ideas.find((i) => i.id === linked.ideaId) : undefined
    if (t.done || !t.text.trim() || linked?.done || idea?.status === 'done' || dropped.includes(t.id)) continue
    if (origins.has(origin(t.id)) || words.has(sameWords(t.text)) || (t.weekTaskId && links.has(t.weekTaskId))) continue
    origins.add(origin(t.id))
    words.add(sameWords(t.text))
    if (t.weekTaskId) links.add(t.weekTaskId)
    out.push({ ...t, key: t.id })
  }
  return out
}

/** Copies have independent sync identities; time already spent belongs to the source day. */
export function keepDaySuggestions(s: State, date: string, previous: string, today: string, keys: ReadonlySet<string>, blank: () => DayData): string[] {
  const pick = daySuggestions(s, date, previous, today).filter((t) => keys.has(t.key))
  if (!pick.length) return []
  const into = (s.days[date] ??= blank())
  into.tasks.push(...pick.map((t) => ({ id: newCopyId(t.id), text: t.text, estimate: t.estimate, pomos: 0, done: false, ...(t.weekTaskId ? { weekTaskId: t.weekTaskId } : {}) })))
  return pick.map((t) => t.key)
}
