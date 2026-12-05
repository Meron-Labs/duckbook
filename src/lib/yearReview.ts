import type { DayPhoto, State, YearReview, YearReviewDefaults } from './schema.ts'
import { BLOCK_LINE, parseNote } from './format.ts'

export const YEAR_QUESTIONS = [
  'Những thành công, những điều thật sự có ý nghĩa với bạn.',
  'Những thất bại, những trăn trở, lời hứa với chính mình vẫn chưa làm được.',
  'Những bài học (điều nào nên làm mà mình đã không làm? Điều nào không được làm mà mình đã lỡ làm?)',
  'Một vài trải nghiệm thú vị và mới mẻ của bản thân trong năm vừa rồi.',
  'Nếu được làm lại, bạn sẽ muốn làm gì?',
  'Bạn HIỂU được thêm gì về mình thông qua năm vừa rồi?',
  'Một vài điều mà mình băn khoăn về cuộc sống xung quanh.',
  'Bạn cảm thấy như thế nào với những kết quả đã có trong năm vừa qua?',
  'Một, hai sự trưởng thành bạn muốn rèn luyện trong năm tới là gì?',
] as const

export const reviewKeyOf = (date: string) => `${date.slice(0, 4)}-${Number(date.slice(5, 7)) <= 6 ? '06' : '12'}`

export function seedYearReview(key: string, defaults: YearReviewDefaults): YearReview {
  const mid = key.endsWith('-06')
  const questions = defaults.questions ?? YEAR_QUESTIONS.map((text, i) => ({
    id: `year-q${i + 1}`,
    text: mid ? text.replaceAll('năm vừa rồi', 'nửa năm vừa rồi').replaceAll('năm vừa qua', 'nửa năm vừa qua').replaceAll('năm tới', 'nửa năm còn lại') : text,
  }))
  return { questions: questions.map((q) => ({ ...q, notes: '', removed: false })) }
}

/** Weeks belong to their Monday's month, including weeks that cross the review boundary. */
export function yearSources(s: Pick<State, 'months' | 'weeks'>, key: string) {
  const year = key.slice(0, 4)
  return Array.from({ length: Number(key.slice(5)) }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    const data = s.months[month]
    const weeks = Object.entries(s.weeks)
      .filter(([monday, w]) => monday.startsWith(`${month}-`) && (w.reflection.success.trim() || w.reflection.lesson.trim()))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([monday, w]) => ({ monday, success: w.reflection.success, lesson: w.reflection.lesson }))
    return { month, theme: data?.theme ?? '', goals: data?.goals.filter((g) => g.text.trim()) ?? [], weeks }
  }).filter((m) => m.theme.trim() || m.goals.length || m.weeks.length)
}

/** The period a review covers, as YYYY-MM: its year up to and including June or December. */
const periodEnd = (key: string) => `${key.slice(0, 4)}-${key.slice(5)}`
const inPeriod = (key: string, date: string) => date.startsWith(`${key.slice(0, 4)}-`) && date.slice(0, 7) <= periodEnd(key)

/** The first line of a note with words in it, as plain text: marks, rule lines and column markers left out. */
export function firstLine(text: string) {
  const raw = text.split('\n')
  const parsed = parseNote(text)
  for (let i = 0; i < parsed.length; i++) {
    const line = parsed[i]
    if (line.rule || BLOCK_LINE.test(raw[i])) continue
    const words = line.pieces.filter((p) => !p.mark).map((p) => p.text).join('').trim()
    if (words) return words
  }
  return ''
}

/** Starred days in the review's period, in date order: the day's one sentence, or else the first line of its notes. */
export function starredDays(s: Pick<State, 'days'>, key: string) {
  return Object.entries(s.days)
    .filter(([date, d]) => d.starred && inPeriod(key, date))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({ date, line: firstLine(d.sentence) || firstLine(d.notes) }))
}

/** Groups items that are already in date order by their YYYY-MM month, keeping that order. */
export function byMonth<T>(items: T[], dateOf: (item: T) => string): { month: string; items: T[] }[] {
  const groups: { month: string; items: T[] }[] = []
  for (const item of items) {
    const month = dateOf(item).slice(0, 7)
    const last = groups[groups.length - 1]
    if (last?.month === month) last.items.push(item)
    else groups.push({ month, items: [item] })
  }
  return groups
}

/** Starred photos in the review's period, in date order and then in the order kept that day. */
export function starredPhotos(s: Pick<State, 'days'>, key: string): { day: string; photo: DayPhoto }[] {
  return Object.entries(s.days)
    .filter(([date]) => inPeriod(key, date))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([day, d]) => (d.photos ?? []).filter((photo) => photo.starred).map((photo) => ({ day, photo })))
}
