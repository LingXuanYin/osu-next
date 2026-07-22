// EditorCommand implementations for hit-object add/remove/move/replace and selection.
// EditorHitObject.id is stable for the object's whole lifetime (EditorDocument.ts docstring),
// so these commands target objects by id and can reconstruct their inverse from the `before`
// state handed to invert() — no need to snapshot data inside the command itself beyond what a
// given operation already needs to apply.
//
// TimingPoint (beatmap/types.ts) carries no such id (that's EditorDocument.ts's shape, not mine
// to change), so timing-point edits use a different, whole-array-snapshot strategy — see
// timingCommands.ts's file header for why.

import type { HitObject, Slider } from '../../beatmap/types'
import type { EditorCommand, EditorHitObject, EditorObjectId, EditorState } from '../EditorDocument'

function sortedByTime(objects: EditorHitObject[]): EditorHitObject[] {
  return [...objects].sort((a, b) => a.object.time - b.object.time)
}

/** Translate a hit object's position by (dx, dy). Sliders carry their own copy of the head
 *  position as controlPoints[0] (see beatmap/parser.ts) — both must move together or the path
 *  desyncs from the object's nominal x/y. */
export function translateHitObject(object: HitObject, dx: number, dy: number): HitObject {
  const moved = { ...object, x: object.x + dx, y: object.y + dy }
  if (moved.kind === 'slider') {
    const slider = moved as Slider
    return { ...slider, controlPoints: slider.controlPoints.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
  }
  return moved
}

export class AddObjectsCommand implements EditorCommand {
  readonly label = 'Add object'
  constructor(private readonly entries: EditorHitObject[]) {}

  apply(state: EditorState): EditorState {
    return { ...state, objects: sortedByTime([...state.objects, ...this.entries]) }
  }

  invert(): EditorCommand {
    return new RemoveObjectsCommand(new Set(this.entries.map((e) => e.id)))
  }
}

export class RemoveObjectsCommand implements EditorCommand {
  readonly label = 'Delete object'
  // `restoreSelectedIds` is only used by PasteObjectsCommand.invert() below: undoing a paste must
  // both remove the pasted objects AND put the selection back to whatever it was *before* the
  // paste (which isn't derivable from `ids` alone) — every other caller omits it and gets the
  // original "drop removed ids out of whatever's currently selected" behaviour.
  constructor(private readonly ids: Set<EditorObjectId>, private readonly restoreSelectedIds?: Set<EditorObjectId>) {}

  apply(state: EditorState): EditorState {
    const selectedIds = this.restoreSelectedIds
      ? new Set(this.restoreSelectedIds)
      : new Set([...state.selectedIds].filter((id) => !this.ids.has(id)))
    return { ...state, objects: state.objects.filter((o) => !this.ids.has(o.id)), selectedIds }
  }

  invert(before: EditorState): EditorCommand {
    return new AddObjectsCommand(before.objects.filter((o) => this.ids.has(o.id)))
  }
}

/** Batched wholesale-replace: like SetObjectCommand but for N objects in one undo step — the
 *  selection transforms (flip/rotate/scale/reverse, selectionTransforms.ts) each touch every
 *  selected object's data at once and must undo as a single action, not N separate SetObjectCommands. */
export class ReplaceObjectsCommand implements EditorCommand {
  readonly label: string
  constructor(private readonly entries: Array<{ id: EditorObjectId; object: HitObject }>, label = 'Transform selection') {
    this.label = label
  }

  apply(state: EditorState): EditorState {
    const next = new Map(this.entries.map((e) => [e.id, e.object]))
    return {
      ...state,
      objects: sortedByTime(state.objects.map((o) => (next.has(o.id) ? { id: o.id, object: next.get(o.id)! } : o))),
      // Explicit fresh Set, not just inherited via the `...state` spread above: this command
      // never changes *which* ids are selected (flip/rotate/scale/reverse all preserve every
      // entry's id — see selectionTransforms.ts), so in principle the spread alone is enough.
      // Made explicit anyway so a selection-after-transform bug can never hide behind "did the
      // spread carry the old Set reference forward correctly" — this guarantees a same-membership,
      // freshly-constructed Set every time, independent of how EditorState's `selectedIds` prop
      // happens to be aliased/proxied by whatever reactive store wraps EditorState.
      selectedIds: new Set(state.selectedIds),
    }
  }

  invert(before: EditorState): EditorCommand {
    const ids = new Set(this.entries.map((e) => e.id))
    const originals = before.objects.filter((o) => ids.has(o.id)).map((o) => ({ id: o.id, object: o.object }))
    return new ReplaceObjectsCommand(originals, this.label)
  }
}

/** Paste: adds new objects AND selects them as one atomic step (matches ComposeScreen.Paste(),
 *  which wraps Add+Select in a single BeginChange/EndChange transaction) — undoing a paste must
 *  remove the objects *and* restore whatever was selected beforehand, which is why its inverse is
 *  RemoveObjectsCommand's `restoreSelectedIds` path rather than the plain one AddObjectsCommand's
 *  own invert() uses. */
export class PasteObjectsCommand implements EditorCommand {
  readonly label = 'Paste'
  constructor(private readonly entries: EditorHitObject[]) {}

  apply(state: EditorState): EditorState {
    return {
      ...state,
      objects: sortedByTime([...state.objects, ...this.entries]),
      selectedIds: new Set(this.entries.map((e) => e.id)),
    }
  }

  invert(before: EditorState): EditorCommand {
    return new RemoveObjectsCommand(new Set(this.entries.map((e) => e.id)), new Set(before.selectedIds))
  }
}

export class MoveObjectsCommand implements EditorCommand {
  readonly label = 'Move object'
  constructor(private readonly ids: Set<EditorObjectId>, private readonly dx: number, private readonly dy: number) {}

  apply(state: EditorState): EditorState {
    if (this.dx === 0 && this.dy === 0) return state
    return {
      ...state,
      objects: state.objects.map((o) => (this.ids.has(o.id) ? { id: o.id, object: translateHitObject(o.object, this.dx, this.dy) } : o)),
    }
  }

  invert(): EditorCommand {
    return new MoveObjectsCommand(this.ids, -this.dx, -this.dy)
  }
}

/** Wholesale-replaces one object's data (used by the properties panel: time/position/hitSound
 *  edits). Re-sorts since a time edit can change ordering. */
export class SetObjectCommand implements EditorCommand {
  readonly label = 'Edit object'
  constructor(private readonly id: EditorObjectId, private readonly next: HitObject) {}

  apply(state: EditorState): EditorState {
    return { ...state, objects: sortedByTime(state.objects.map((o) => (o.id === this.id ? { id: o.id, object: this.next } : o))) }
  }

  invert(before: EditorState): EditorCommand {
    const original = before.objects.find((o) => o.id === this.id)
    if (!original) throw new Error(`SetObjectCommand.invert: object ${this.id} not found in before-state`)
    return new SetObjectCommand(this.id, original.object)
  }
}

export class SelectCommand implements EditorCommand {
  readonly label = 'Select'
  constructor(private readonly ids: Set<EditorObjectId>) {}

  apply(state: EditorState): EditorState {
    return { ...state, selectedIds: new Set(this.ids) }
  }

  invert(before: EditorState): EditorCommand {
    return new SelectCommand(new Set(before.selectedIds))
  }
}
