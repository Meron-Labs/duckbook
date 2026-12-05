import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { PageTitle } from '../components/ui'
import { LibraryRail, type RailMark } from '../components/LibraryRail'
import { PhotoViewer, Thumb, type Shown } from '../components/Photos'
import { StarMark } from '../components/Star'
import { MONTHS, fmtLong, todayKey } from '../lib/date'
import { href } from '../lib/router'
import { useStore } from '../lib/store'
import { filterLibrary, libraryGroups, libraryKeys, libraryPhotos, searchLibrary, type LibraryFilter, type LibraryPhoto } from '../lib/photoLibrary'

// A thumbnail is fetched only when its print comes near the window. One observer is shared by
// every print, so a library of a thousand photos stays cheap.
const waiting = new Map<Element, () => void>()
let observer: IntersectionObserver | null = null

function watchNear(el: Element, show: () => void) {
  if (typeof IntersectionObserver === 'undefined') {
    show()
    return () => {}
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const show = waiting.get(entry.target)
        waiting.delete(entry.target)
        observer?.unobserve(entry.target)
        show?.()
      }
    },
    { rootMargin: '900px 0px' },
  )
  waiting.set(el, show)
  observer.observe(el)
  return () => {
    waiting.delete(el)
    observer?.unobserve(el)
  }
}

/** One print in the grid: only the picture at its own shape, with a small star when it is starred. */
function Print({ item, onOpen }: { item: LibraryPhoto; onOpen: () => void }) {
  const [near, setNear] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    return watchNear(el, () => setNear(true))
  }, [near])
  const { photo, day } = item
  return (
    <div className="library-cell">
      <figure className="library-print" data-day={day} data-full={photo.full} style={{ '--ar': photo.w / photo.h } as CSSProperties}>
        <button
          ref={ref}
          className="library-print-img"
          style={{ aspectRatio: `${photo.w} / ${photo.h}` }}
          onClick={onOpen}
          aria-label={`Open photo${photo.title ? ` “${photo.title}”` : ''} from ${fmtLong(day)}`}
        >
          {near ? <Thumb photo={photo} alt="" /> : <span className="library-print-wait" aria-hidden />}
        </button>
        {photo.starred && (
          <span className="library-print-star" role="img" aria-label="Starred photo" title="Starred">
            <StarMark />
          </span>
        )}
      </figure>
    </div>
  )
}

/**
 * Every photo kept on a Day page, grouped by month, newest first. The grid is read-only; a print
 * opens the existing viewer, which keeps the library's order and filter and can open the photo's Day.
 */
export function LibraryView() {
  const days = useStore((s) => s.days)
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [query, setQuery] = useState('')
  const [viewer, setViewer] = useState<{ keys: { day: string; full: string }[]; start: number } | null>(null)
  const [marks, setMarks] = useState<RailMark[]>([])
  const grid = useRef<HTMLDivElement>(null)
  const photos = useMemo(() => libraryPhotos(days), [days])
  const filtered = useMemo(() => filterLibrary(photos, filter), [photos, filter])
  const shown = useMemo(() => searchLibrary(filtered, query), [filtered, query])
  const groups = useMemo(() => libraryGroups(shown), [shown])
  // The viewer keeps the photos it opened with, so starring one does not shift the rest.
  const album: Shown[] | undefined = viewer?.keys.flatMap((key) => {
    const photo = days[key.day]?.photos?.find((p) => p.full === key.full)
    return photo ? [{ day: key.day, photo }] : []
  })

  const open = (item: LibraryPhoto) => {
    const keys = libraryKeys(shown)
    setViewer({ keys, start: shown.findIndex((p) => p.day === item.day && p.photo.full === item.photo.full) })
  }

  const chooseFilter = (next: LibraryFilter) => {
    setFilter(next)
    window.scrollTo(0, 0)
  }

  const jumpToMonth = (month: string) => {
    document.getElementById(`library-month-${month}`)?.scrollIntoView({ block: 'start' })
  }

  // Where each month heading starts in the scroll content, for the timeline rail. Measured again
  // when the grid changes, the window resizes, or a font arrives and moves the headings.
  useLayoutEffect(() => {
    const el = grid.current
    if (!el) return
    let live = true
    const measure = () => {
      if (!live) return
      const total = Math.max(1, document.documentElement.scrollHeight)
      const next = [...el.querySelectorAll<HTMLElement>('.library-month')]
        .map((head) => ({ month: head.dataset.month ?? '', fraction: Math.min(1, Math.max(0, (head.getBoundingClientRect().top + window.scrollY) / total)) }))
        .filter((mark) => mark.month)
      setMarks(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    window.addEventListener('resize', measure)
    void document.fonts?.ready.then(measure)
    return () => {
      live = false
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [groups])

  const count = shown.length
  const countText = filter === 'starred' && !query ? `${count} starred` : `${count} ${count === 1 ? 'photo' : 'photos'}`
  return (
    <section className="sheet library-sheet">
      <header className="library-head">
        <PageTitle caps="PHOTOS" italic="library" />
        <div className="library-bar">
          <label className="library-search">
            <svg viewBox="0 0 16 16" aria-hidden>
              <circle cx="7" cy="7" r="4.2" />
              <path d="M10.2 10.2 14 14" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search photos…"
              aria-label="Search photos by title, caption or date"
              spellCheck={false}
            />
            {query && (
              <button type="button" className="library-search-x" aria-label="Clear search" title="Clear search" onClick={() => setQuery('')}>
                ×
              </button>
            )}
          </label>
          <div className="seg" role="group" aria-label="Show photos">
            <button aria-pressed={filter === 'all'} className={filter === 'all' ? 'is-on' : ''} onClick={() => chooseFilter('all')}>
              All
            </button>
            <button aria-pressed={filter === 'starred'} className={filter === 'starred' ? 'is-on' : ''} onClick={() => chooseFilter('starred')}>
              Starred
            </button>
          </div>
          <span className="library-count" role="status">
            {countText}
          </span>
        </div>
      </header>

      {!photos.length ? (
        <div className="library-empty">
          <p className="library-empty-title">No photos yet.</p>
          <p className="muted">Keep a photo on a Day page and it will gather here.</p>
          <a className="text-btn" href={href('day', todayKey())}>
            Open today
          </a>
        </div>
      ) : !shown.length ? (
        <div className="library-empty">
          <p className="library-empty-line">{query ? `No photos match “${query.trim()}”.` : 'No starred photos yet.'}</p>
        </div>
      ) : (
        <div className="library-grid" ref={grid}>
          {groups.map((group) => (
            <Fragment key={group.month}>
              <h3 className="library-month" id={`library-month-${group.month}`} data-month={group.month} tabIndex={-1}>
                <span className="library-month-name">{MONTHS[Number(group.month.slice(5, 7)) - 1]}</span>
                <span className="library-month-year">{group.month.slice(0, 4)}</span>
                <span className="library-month-count">
                  {group.items.length} {group.items.length === 1 ? 'photo' : 'photos'}
                </span>
              </h3>
              {group.items.map((item, i) => (
                <Print key={`${item.day}-${item.photo.full}-${i}`} item={item} onOpen={() => open(item)} />
              ))}
            </Fragment>
          ))}
        </div>
      )}

      {groups.length > 0 && <LibraryRail marks={marks} onJump={jumpToMonth} />}

      {viewer && album && album.length > 0 && (
        <PhotoViewer items={album} start={Math.min(viewer.start, album.length - 1)} onClose={() => setViewer(null)} showDayLink />
      )}
    </section>
  )
}
