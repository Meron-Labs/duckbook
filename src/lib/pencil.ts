/**
 * Every copy has an id of its own: `<origin>~<random>`. Sync merges list items by id, field by field,
 * so two devices sharing an id would let the later copy undo ticks, boxes and renames made on the
 * earlier one. The cost, accepted, is a second line when two devices copy before they have synced.
 * The origin lets a copy be recognised on later presses even once renamed or moved, and it lasts
 * from copy to copy. Sync refuses ids over 100 characters, hence the limit.
 */
export const origin = (id: string) => id.split('~')[0].slice(0, 60)
export const newCopyId = (from: string) => `${origin(from)}~${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`

export const sameWords = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
