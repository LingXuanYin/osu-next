// Shared "what the Compose stage is currently looking at" constants.
//
// Why this exists: before this, OsuEditorCanvas drew *every* hit object of the whole beatmap at
// once, so a 90-object map rendered as one unreadable pile of overlapping circles in the middle of
// the playfield (see the editor screenshot that triggered this pass). A real editor only shows the
// objects around the playhead. Both the playfield canvas and the hit-objects Timeline need to agree
// on that window — the timeline draws it as a highlighted band so you can see which slice of the
// song the canvas is showing — hence one module instead of two copies of the same two numbers.

/** How far *behind* the playhead objects stay visible (fading out as they recede). */
export const WINDOW_BEHIND_MS = 700
/** How far *ahead* of the playhead objects become visible (fading in as they approach). */
export const WINDOW_AHEAD_MS = 2200

/**
 * Combo palette for editor views. Deliberately NOT the gameplay/skin combo colours (and not
 * osu!'s own palette): inside the editor the objects are UI, so they stay inside the app's blue
 * design-system family — electric blue / cyan / violet / light blue cycling per combo — instead of
 * the saturated red-yellow-green-blue clash the previous version inherited from the beatmap file.
 * Kept as parallel hex/number lists so SVG (Timeline) and Pixi (canvas) tint identically.
 */
export const EDITOR_COMBO_HEX = ['#3d9dff', '#22d3ee', '#9d7bff', '#6fc0ff'] as const
export const EDITOR_COMBO_NUM = [0x3d9dff, 0x22d3ee, 0x9d7bff, 0x6fc0ff] as const

/** 1-based position of each object *within its own combo* — what osu! prints inside the circle.
 *  (The editor used to label circles with their global index, so late objects read "84", "85"…) */
export function comboNumbers(objects: Array<{ object: { newCombo: boolean } }>): number[] {
  const out: number[] = []
  let n = 0
  for (let i = 0; i < objects.length; i++) {
    if (i === 0 || objects[i].object.newCombo) n = 1
    else n++
    out.push(n)
  }
  return out
}

/** Combo index per object, in the same order as `objects` (increments on every `newCombo`). */
export function comboIndices(objects: Array<{ object: { newCombo: boolean; comboColourSkip: number } }>): number[] {
  const out: number[] = []
  let index = 0
  for (let i = 0; i < objects.length; i++) {
    const o = objects[i].object
    if (i > 0 && o.newCombo) index += 1 + Math.max(0, o.comboColourSkip)
    out.push(index)
  }
  return out
}
