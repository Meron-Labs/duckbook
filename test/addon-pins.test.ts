import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SchemaError, defaultSettings, docsToState, emptyState, normalizeDoc, normalizeState, repairDoc, stateToDocs } from '../src/lib/schema.ts'

test('every enabled add-on starts pinned; only unpinned ones are stored', () => {
  assert.deepEqual(defaultSettings().unpinnedAddOns, {})
  const plain = normalizeDoc('settings', defaultSettings()) as Record<string, unknown>
  assert.deepEqual(plain.unpinnedAddOns, {})
  const one = normalizeDoc('settings', { ...defaultSettings(), unpinnedAddOns: ['contacts'] }) as Record<string, unknown>
  assert.deepEqual(one.unpinnedAddOns, { contacts: true })
})

test('settings from before the pin choice keep every enabled add-on pinned', () => {
  const old = {
    ink: 'serif',
    focusMin: 25,
    breakMin: 5,
    modules: { focusMap: true, contacts: true, holidays: false, disc: false },
    monthSize: 15,
    autoCopyWeek: false,
    autoCopiedWeek: null,
  }
  assert.deepEqual((normalizeDoc('settings', old) as Record<string, unknown>).unpinnedAddOns, {})
  assert.deepEqual(docsToState([{ key: 'settings', value: old }]).settings.unpinnedAddOns, {})
})

test('repeated add-on ids collapse; an id this version does not know is kept for when it returns', () => {
  const settings = normalizeDoc('settings', { ...defaultSettings(), unpinnedAddOns: ['contacts', 'contacts', 'disc', 'retiredAddOn'] }) as Record<string, unknown>
  assert.deepEqual(settings.unpinnedAddOns, { contacts: true, disc: true, retiredAddOn: true })
  // Not an id at all: refused on save, set aside (not dropped) when repairing.
  assert.throws(() => normalizeDoc('settings', { ...defaultSettings(), unpinnedAddOns: ['contacts', 4] }), SchemaError)
  const repaired = repairDoc('settings', { ...defaultSettings(), unpinnedAddOns: ['retiredAddOn', 'focusMap', 4] })
  assert.deepEqual((repaired.value as Record<string, unknown>).unpinnedAddOns, { retiredAddOn: true, focusMap: true })
  assert.deepEqual(repaired.quarantine, [{ path: 'settings.unpinnedAddOns', value: 4 }])
})

test('the pin choice survives a page round trip and an import', () => {
  const state = emptyState()
  state.settings.unpinnedAddOns = { focusMap: true }
  const docs = stateToDocs(state)
  const back = docsToState(docs.map((d) => ({ key: d.key, value: normalizeDoc(d.key, d.value) })))
  assert.deepEqual(back.settings.unpinnedAddOns, { focusMap: true })
  const imported = normalizeState(JSON.parse(JSON.stringify({ version: 1, days: {}, settings: state.settings }))).state
  assert.deepEqual(imported.settings.unpinnedAddOns, { focusMap: true })
})
