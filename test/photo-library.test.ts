// Photo Library: reading every kept photo in one order, filtering stars, searching, and grouping by month.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterLibrary, libraryGroups, libraryKeys, libraryPhotos, searchLibrary } from '../src/lib/photoLibrary.ts'
import { defaultSettings, normalizeDoc, normalizeState, type DayData, type DayPhoto, type Settings } from '../src/lib/schema.ts'

const hash = (c: string) => c.repeat(64)
const photo = (over: Partial<DayPhoto> = {}): DayPhoto => ({ full: hash('a'), thumb: hash('b'), w: 300, h: 200, ...over })
const day = (photos: DayPhoto[]): DayData => ({ grateful: '', tasks: [], notes: '', sentence: '', photos })

test('every kept photo, newest day first, in the order each day kept them', () => {
  const days: Record<string, DayData> = {
    '2026-10-19': day([photo({ full: hash('c') }), photo({ full: hash('d') })]),
    '2026-12-02': day([photo({ full: hash('e') })]),
    '2026-11-11': day([photo({ full: hash('f') }), photo({ full: hash('a') })]),
    '2026-10-20': day([]),
  }
  assert.deepEqual(
    libraryPhotos(days).map((item) => [item.day, item.photo.full]),
    [
      ['2026-12-02', hash('e')],
      ['2026-11-11', hash('f')],
      ['2026-11-11', hash('a')],
      ['2026-10-19', hash('c')],
      ['2026-10-19', hash('d')],
    ],
  )
  assert.deepEqual(libraryPhotos({}), [])
})

test('the starred filter keeps only starred photos, in the same order', () => {
  const items = [
    { day: '2026-12-02', photo: photo({ full: hash('a'), starred: true }) },
    { day: '2026-11-11', photo: photo({ full: hash('b') }) },
    { day: '2026-11-02', photo: photo({ full: hash('c'), starred: true }) },
  ]
  assert.deepEqual(filterLibrary(items, 'all'), items)
  assert.deepEqual(
    filterLibrary(items, 'starred').map((item) => item.photo.full),
    [hash('a'), hash('c')],
  )
  assert.deepEqual(filterLibrary([], 'starred'), [])
})

test('photos group by month in order, across years', () => {
  const items = [
    { day: '2026-12-02', photo: photo() },
    { day: '2026-11-11', photo: photo() },
    { day: '2026-11-02', photo: photo() },
    { day: '2025-12-31', photo: photo() },
  ]
  assert.deepEqual(
    libraryGroups(items).map((group) => [group.month, group.items.length]),
    [
      ['2026-12', 1],
      ['2026-11', 2],
      ['2025-12', 1],
    ],
  )
  assert.deepEqual(libraryGroups([]), [])
})

test('the viewer steps through the library order and filter', () => {
  const items = [
    { day: '2026-12-02', photo: photo({ full: hash('a') }) },
    { day: '2026-11-11', photo: photo({ full: hash('b') }) },
  ]
  assert.deepEqual(libraryKeys(items), [
    { day: '2026-12-02', full: hash('a') },
    { day: '2026-11-11', full: hash('b') },
  ])
})

test('search finds titles, captions and date text in either language', () => {
  const items = [
    { day: '2026-06-15', photo: photo({ full: hash('a'), title: 'Harbour walk', description: 'A synthetic afternoon.' }) },
    { day: '2026-07-01', photo: photo({ full: hash('b'), title: 'Synthetic print 2' }) },
    { day: '2025-06-03', photo: photo({ full: hash('c'), description: 'Bến cảng buổi sáng.' }) },
  ]
  const found = (query: string) => searchLibrary(items, query).map((item) => item.photo.full)
  assert.deepEqual(found('harbour'), [hash('a')])
  assert.deepEqual(found('afternoon'), [hash('a')])
  assert.deepEqual(found('June'), [hash('a'), hash('c')])
  assert.deepEqual(found('2026-06'), [hash('a')])
  assert.deepEqual(found('2026-6'), [hash('a')])
  assert.deepEqual(found('June 2026'), [hash('a')])
  assert.deepEqual(found('tháng 6'), [hash('a'), hash('c')])
  assert.deepEqual(found('thang 6'), [hash('a'), hash('c')])
  assert.deepEqual(found('ben cang'), [hash('c')], 'diacritics are folded')
  assert.deepEqual(found('zzz'), [])
  assert.deepEqual(found('   '), [hash('a'), hash('b'), hash('c')])
})

test('the Photo Library flag is off by default, saved with settings, and read off from older settings', () => {
  assert.equal(defaultSettings().modules.photoLibrary, false)

  const on = normalizeDoc('settings', { ...defaultSettings(), modules: { ...defaultSettings().modules, photoLibrary: true } }) as Settings
  assert.equal(on.modules.photoLibrary, true)

  // Settings saved before the add-on existed read with it off.
  const old = normalizeDoc('settings', { ink: 'serif', focusMin: 25, breakMin: 5, modules: { focusMap: true } }) as Settings
  assert.equal(old.modules.photoLibrary, false)

  const imported = normalizeState({ version: 1, days: {}, settings: { ink: 'hand', modules: { photoLibrary: true } } })
  assert.equal(imported.state.settings.modules.photoLibrary, true)
})
