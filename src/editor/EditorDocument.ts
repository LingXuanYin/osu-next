// Shared editor state contract. The editor shell (timeline/transport/undo-redo/save-load) and
// the per-mode object-placement tools both operate on this — neither owns the other, so they can
// be built in parallel against this fixed shape.

import type { Beatmap, HitObject, TimingPoint } from '../beatmap/types'
import type { AudioClock } from '../engine/AudioClock'

/**
 * Hit objects don't carry a stable id in the beatmap format (array position is transient — it's
 * re-sorted by time after edits). The editor assigns a synthetic, session-local id to each object
 * on load/creation so selection/undo-redo can reference objects safely across re-sorts and array
 * mutations. This id is NEVER serialized — beatmap/serializer.ts only ever sees plain HitObject.
 */
export type EditorObjectId = number

export interface EditorHitObject {
  id: EditorObjectId
  object: HitObject
}

export interface EditorState {
  beatmap: Beatmap
  objects: EditorHitObject[] // kept sorted by object.time; the editor's working copy, not beatmap.hitObjects directly
  timingPoints: TimingPoint[] // kept sorted by time; editor's working copy
  selectedIds: Set<EditorObjectId>
  beatDivisor: number
}

/** A reversible change to EditorState. Every mutation the editor makes goes through this so
 *  undo/redo (src/editor/history.ts) has a single choke point — mode-specific placement tools
 *  must not mutate EditorState fields directly. */
export interface EditorCommand {
  label: string
  apply(state: EditorState): EditorState
  invert(before: EditorState, after: EditorState): EditorCommand
}

export interface EditorContext {
  clock: AudioClock
  nextObjectId(): EditorObjectId
}

/** Rebuild a serializable Beatmap from the editor's working copy (strips synthetic ids, re-sorts). */
export function toBeatmap(state: EditorState): Beatmap {
  return {
    ...state.beatmap,
    timingPoints: [...state.timingPoints].sort((a, b) => a.time - b.time),
    hitObjects: state.objects.map((o) => o.object).sort((a, b) => a.time - b.time),
  }
}

export function fromBeatmap(beatmap: Beatmap, context: EditorContext): EditorState {
  return {
    beatmap,
    objects: [...beatmap.hitObjects]
      .sort((a, b) => a.time - b.time)
      .map((object) => ({ id: context.nextObjectId(), object })),
    timingPoints: [...beatmap.timingPoints].sort((a, b) => a.time - b.time),
    selectedIds: new Set(),
    beatDivisor: beatmap.editor.beatDivisor || 4,
  }
}
