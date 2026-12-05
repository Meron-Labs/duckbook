import { view } from '../lib/columns'
import { fmtLong, fmtShort } from '../lib/date'
import { useDay } from '../lib/store'
import { NoteText } from './NoteText'
import { Thumb } from './Photos'
import { StarMark } from './Star'

/**
 * A day as its page holds it, read only: the gratitude line, the tasks, the notes with their columns, the photos
 * and the sentence. Nothing here takes input or edits; the Day page stays the place to write.
 */
export function DayPaper({ date }: { date: string }) {
  const day = useDay(date)
  const photos = day.photos ?? []
  const notes = day.notes.trim() ? view(day.notes) : []
  const empty = !day.grateful.trim() && !day.sentence.trim() && !day.tasks.length && !photos.length && !notes.length

  return (
    <article className="read-day">
      <header className="read-head">
        {day.starred && (
          <span className="read-star" role="img" aria-label="Starred day" title="Starred">
            <StarMark />
          </span>
        )}
        <h3>{fmtLong(date)}</h3>
      </header>

      {empty && <p className="read-empty">Nothing written on this day.</p>}

      {day.grateful.trim() && (
        <div className="line read-line">
          <span className="line-label">Today I am grateful for:</span>
          <span className="read-value ink">{day.grateful}</span>
        </div>
      )}

      {day.tasks.length > 0 && (
        <section className="read-tasks" aria-label="Tasks of the day">
          <div className="label">Tasks of the day</div>
          {day.tasks.map((t) => (
            <div key={t.id} className={`read-task ${t.done ? 'is-done' : ''}`}>
              <span className={`check ${t.done ? 'is-on' : ''}`} role="img" aria-label={t.done ? 'Done' : 'Not done'}>
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="M3.5 8.5 L7 12 L13.5 3.5" />
                </svg>
              </span>
              <span className="read-task-text ink">{t.text || 'Untitled task'}</span>
              <span className="read-task-pomos">
                {t.pomos} of {t.estimate} pomodoros
              </span>
            </div>
          ))}
        </section>
      )}

      {notes.length > 0 && (
        <section className="read-notes dotgrid ink-note" aria-label="Notes">
          {notes.map((it) =>
            it.kind === 'text' ? (
              <NoteText key={it.top} text={it.value} className="read-lines" />
            ) : (
              <div key={it.top} className="note-block read-block" style={{ minHeight: `calc(${it.height} * var(--dot))` }}>
                <div className="note-cols">
                  {it.block.cols.map((c, j) => {
                    const bounds = [0, ...it.block.at, 100]
                    return (
                      <div key={j} className="note-col" style={{ flex: `0 0 ${bounds[j + 1] - bounds[j]}%` }}>
                        <NoteText text={c.join('\n')} className="read-lines" />
                      </div>
                    )
                  })}
                </div>
              </div>
            ),
          )}
        </section>
      )}

      {photos.length > 0 && (
        <section className="read-photos" aria-label="Photos of the day">
          {photos.map((p, i) => (
            <figure key={p.full} className="read-photo">
              <div className="read-photo-img">
                <Thumb photo={p} alt={`Photo ${i + 1} from ${fmtShort(date)}`} />
              </div>
              {p.starred && (
                <span className="read-star read-photo-star" role="img" aria-label="Starred photo" title="Starred">
                  <StarMark />
                </span>
              )}
              {p.title && <figcaption className="read-photo-title">{p.title}</figcaption>}
              {p.description && <p className="read-photo-text">{p.description}</p>}
            </figure>
          ))}
        </section>
      )}

      {day.sentence.trim() && (
        <div className="line read-line">
          <span className="line-label">My day in one sentence:</span>
          <span className="read-value ink">{day.sentence}</span>
        </div>
      )}
    </article>
  )
}
