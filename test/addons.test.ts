// The add-on registry: one entry per settings switch, tabs that can't collide, and the on/off gate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultSettings } from '../src/lib/schema.ts'
import { ADD_ONS, ADD_ON_LIST, ADD_ON_TABS, addOnOn, addOnTabOf, viewOpen, type AddOnId } from '../src/lib/addons.ts'

const withOn = (...ids: AddOnId[]) => {
  const s = defaultSettings()
  for (const id of ids) s.modules[id] = true
  return s
}

test('every settings switch has one registry entry, with a label and help', () => {
  assert.deepEqual(Object.keys(ADD_ONS).sort(), Object.keys(defaultSettings().modules).sort())
  for (const a of ADD_ON_LIST) assert.ok(a.label && a.help, a.id)
  assert.equal(new Set(ADD_ON_LIST.map((a) => a.label)).size, ADD_ON_LIST.length, 'labels are distinct')
})

test('add-on pages have their own route and shortcut, clear of the core pages', () => {
  const core = ['month', 'week', 'day', 'reflect', 'settings']
  const views = ADD_ON_TABS.map((t) => t.view)
  assert.deepEqual(views, ['year', 'focus', 'contacts', 'library'])
  assert.ok(views.every((v) => !core.includes(v)))
  const keys = ADD_ON_TABS.map((t) => t.key)
  assert.equal(new Set(keys).size, keys.length)
  // M W D R are the core tabs, T is today and L locks.
  assert.ok(keys.every((k) => !'MWDRTL'.includes(k) && /^[A-Z]$/.test(k)), keys.join())
  assert.equal(addOnTabOf('library')?.id, 'photoLibrary')
  assert.equal(addOnTabOf('day'), undefined)
})

test('an add-on within another is off while that one is off', () => {
  assert.equal(ADD_ONS.disc.within, 'contacts')
  assert.equal(addOnOn(withOn('disc'), 'disc'), false)
  assert.equal(addOnOn(withOn('disc', 'contacts'), 'disc'), true)
  assert.equal(addOnOn(withOn('contacts'), 'disc'), false)
  for (const a of ADD_ON_LIST) if (a.within) assert.ok(ADD_ONS[a.within] && !('within' in ADD_ONS[a.within]), a.id)
})

test('core pages are always open; an add-on page only while it is on', () => {
  const off = defaultSettings()
  for (const v of ['month', 'week', 'day', 'reflect']) assert.equal(viewOpen(off, v), true, v)
  for (const t of ADD_ON_TABS) {
    assert.equal(viewOpen(off, t.view), false, t.view)
    assert.equal(viewOpen(withOn(t.id), t.view), true, t.view)
  }
})
