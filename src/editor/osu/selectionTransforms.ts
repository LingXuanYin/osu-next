// Editor multi-select transforms (阶段8 编辑器 #17): flip / rotate / scale / reverse. Pure
// functions ported from osu.Game.Rulesets.Osu/Edit/OsuSelectionHandler.cs,
// OsuSelectionRotationHandler.cs and OsuSelectionScaleHandler.cs — see the task spec's
// officialSourceCitations for exact symbols.
//
// The one deliberate, documented simplification: lazer stores a slider's path control points
// *relative* to the object's own Position, so flipping/rotating/scaling a selection means
// transforming each object's Position and then re-deriving relative offsets. This repo stores
// controlPoints as absolute osu!px coordinates (parser.ts confirms controlPoints[0] === {x, y}),
// and because flip/rotate/scale are all linear (rotate/flip) or affine-around-a-point (scale)
// transforms, transforming every absolute point independently under the *same* origin is exactly
// equivalent to lazer's "transform Position, then transform relative offsets" — linear transforms
// distribute over vector addition. So there is no separate "head vs. relative offsets" bookkeeping
// here: every function below just maps the same transform over every absolute point of every
// selected object (head x/y, and for sliders every controlPoints[i]).

import type { Beatmap, HitObject, Slider, SliderControlPoint } from '../../beatmap/types'
import type { EditorHitObject } from '../EditorDocument'
import { translateHitObject } from './commands'
import { governingTiming } from './distanceSnap'

export interface Vec2 { x: number; y: number }

/** osu!'s playfield is 512x384 (engine/PixiApp.ts's PLAYFIELD_WIDTH/HEIGHT) — duplicated as plain
 *  constants rather than imported, so this stays a pure, engine-free module (importing PixiApp.ts
 *  would pull pixi.js into what should be trivially unit-testable arithmetic). */
const PLAYFIELD_WIDTH = 512
const PLAYFIELD_HEIGHT = 384

export const PLAYFIELD_CENTER: Vec2 = { x: PLAYFIELD_WIDTH / 2, y: PLAYFIELD_HEIGHT / 2 }

function round(p: Vec2): Vec2 {
  return { x: Math.round(p.x), y: Math.round(p.y) }
}

/** Maps `fn` over an object's head position and (for sliders) every control point, keeping the
 *  "slider.x/y === controlPoints[0]" invariant commands.ts's translateHitObject also maintains. */
function mapPoints(object: HitObject, fn: (p: Vec2) => Vec2): HitObject {
  const head = round(fn({ x: object.x, y: object.y }))
  if (object.kind !== 'slider') return { ...object, x: head.x, y: head.y }
  const controlPoints: SliderControlPoint[] = object.controlPoints.map((p) => round(fn(p)))
  return { ...object, x: controlPoints[0].x, y: controlPoints[0].y, controlPoints }
}

/** AABB over every point relevant to a selection (object heads + slider control points). Falls
 *  back to the playfield centre for an empty selection so callers never divide by nothing. */
export function selectionCenter(objects: EditorHitObject[]): Vec2 {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const { object } of objects) {
    const points: Vec2[] = object.kind === 'slider' ? object.controlPoints : [{ x: object.x, y: object.y }]
    for (const p of points) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return { ...PLAYFIELD_CENTER }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}

/**
 * OsuSelectionHandler.cs / OsuSelectionScaleHandler.cs's shared `moveSelectionInBounds`: after a
 * transform, if the selection's AABB now sits outside [0,512]x[0,384], translate the *whole*
 * selection rigidly by the minimal (dx, dy) that pulls it back in — never re-clamps individual
 * points (that would distort shapes), and never re-scales (that's a different operation).
 */
function moveSelectionInBounds(objects: EditorHitObject[]): EditorHitObject[] {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const { object } of objects) {
    const points: Vec2[] = object.kind === 'slider' ? object.controlPoints : [{ x: object.x, y: object.y }]
    for (const p of points) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    }
  }
  if (!Number.isFinite(minX)) return objects

  let dx = 0
  if (minX < 0) dx = -minX
  else if (maxX > PLAYFIELD_WIDTH) dx = PLAYFIELD_WIDTH - maxX
  let dy = 0
  if (minY < 0) dy = -minY
  else if (maxY > PLAYFIELD_HEIGHT) dy = PLAYFIELD_HEIGHT - maxY

  if (dx === 0 && dy === 0) return objects
  return objects.map(({ id, object }) => ({ id, object: translateHitObject(object, dx, dy) }))
}

/**
 * OsuSelectionHandler.HandleFlip (flipOverOrigin always true — Ctrl+H/Ctrl+J both trigger it that
 * way). `origin` defaults to OsuGridToolboxGroup's own default, (256, 192) == the playfield centre
 * (PLAYFIELD_CENTER), when the caller hasn't moved the grid origin.
 */
export function flipObjects(objects: EditorHitObject[], axis: 'horizontal' | 'vertical', origin: Vec2): EditorHitObject[] {
  const mirror = (p: Vec2): Vec2 =>
    axis === 'horizontal' ? { x: 2 * origin.x - p.x, y: p.y } : { x: p.x, y: 2 * origin.y - p.y }
  const flipped = objects.map(({ id, object }) => ({ id, object: mapPoints(object, mirror) }))
  return moveSelectionInBounds(flipped)
}

/** OsuSelectionRotationHandler: rotates every point by `angleDeg` (clockwise, screen y-down)
 *  around `origin`. Real lazer defaults `origin` to the selection's minimum enclosing circle
 *  (Welzl); this repo approximates that with `selectionCenter`'s AABB centre (documented deviation
 *  — the two only disagree when the selection's shape is irregular). */
export function rotateObjects(objects: EditorHitObject[], angleDeg: number, origin: Vec2): EditorHitObject[] {
  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.cos(rad), sin = Math.sin(rad)
  const rotate = (p: Vec2): Vec2 => ({
    x: origin.x + (p.x - origin.x) * cos - (p.y - origin.y) * sin,
    y: origin.y + (p.x - origin.x) * sin + (p.y - origin.y) * cos,
  })
  const rotated = objects.map(({ id, object }) => ({ id, object: mapPoints(object, rotate) }))
  return moveSelectionInBounds(rotated)
}

/**
 * OsuSelectionScaleHandler: scales every point by `factor` around `origin`, EXCEPT the
 * `scaleSlider` special case — exactly one selected object and it's a Slider: the origin is forced
 * to the slider's own head (so the head never moves, only the tail/curve stretches), and slider's
 * `length` scales by the same `factor` (a uniform scale changes arc length by exactly that ratio).
 * If the scaled result would leave the playfield or collapse to a non-positive length, the whole
 * operation rolls back (returns `objects` — the same reference — unchanged) rather than clamping;
 * callers should treat `result === objects` as "nothing to dispatch". `factor <= 0` is likewise a
 * no-op for every path (UI never offers a non-positive scale).
 */
export function scaleObjects(objects: EditorHitObject[], factor: number, origin: Vec2): EditorHitObject[] {
  if (!(factor > 0)) return objects

  if (objects.length === 1 && objects[0].object.kind === 'slider') {
    const entry = objects[0]
    const slider = entry.object as Slider
    const head: Vec2 = { x: slider.x, y: slider.y }
    const scale = (p: Vec2): Vec2 => ({ x: head.x + (p.x - head.x) * factor, y: head.y + (p.y - head.y) * factor })
    const controlPoints = slider.controlPoints.map((p) => round(scale(p)))
    const newLength = slider.length * factor

    const xs = controlPoints.map((p) => p.x)
    const ys = controlPoints.map((p) => p.y)
    const outOfBounds = Math.min(...xs) < 0 || Math.max(...xs) > PLAYFIELD_WIDTH || Math.min(...ys) < 0 || Math.max(...ys) > PLAYFIELD_HEIGHT
    if (outOfBounds || newLength <= 0) return objects

    const scaled: Slider = { ...slider, x: controlPoints[0].x, y: controlPoints[0].y, controlPoints, length: newLength }
    return [{ id: entry.id, object: scaled }]
  }

  const scale = (p: Vec2): Vec2 => ({ x: origin.x + (p.x - origin.x) * factor, y: origin.y + (p.y - origin.y) * factor })
  const scaled = objects.map(({ id, object }) => {
    const transformed = mapPoints(object, scale)
    if (transformed.kind === 'slider') return { id, object: { ...transformed, length: transformed.length * factor } }
    return { id, object: transformed }
  })
  return moveSelectionInBounds(scaled)
}

/** stacking.ts's private sliderDurationMs, duplicated per this repo's existing convention (see
 *  this file's header / distanceSnap.ts's governingTiming doc). */
function sliderDurationMs(beatmap: Beatmap, slider: Slider): number {
  const { beatLength, sliderVelocityMultiplier } = governingTiming(beatmap, slider.time)
  const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * sliderVelocityMultiplier
  if (pixelsPerBeat <= 0 || !Number.isFinite(beatLength) || beatLength <= 0) return 0
  return ((slider.length * beatLength) / pixelsPerBeat) * slider.slides
}

/** The hit object's own end time — circle: its start time; slider: start + total slide duration;
 *  spinner/maniaHold: their explicit `endTime` field. */
export function getObjectEndTime(beatmap: Beatmap, object: HitObject): number {
  if (object.kind === 'circle') return object.time
  if (object.kind === 'slider') return object.time + sliderDurationMs(beatmap, object)
  return object.endTime
}

/**
 * OsuSelectionHandler.HandleReverse: mirrors the whole selection in time around its own span
 * (each object's new start = spanEnd − (its own end − spanStart), so relative durations/gaps are
 * preserved but the sequence plays backwards). Sliders additionally reverse their control-point
 * order (our absolute-coordinate storage needs no extra re-anchoring beyond that — see this file's
 * header) and their edge hit-sounds/samples (head and tail swap). `newCombo`/`comboColourSkip` are
 * reassigned in the *original* chronological order onto the *reversed* order, so which position in
 * the combo sequence starts a new combo doesn't visually jump (matches OsuSelectionHandler's own
 * newCombo backfill). No-op for an empty selection.
 */
export function reverseObjects(objects: EditorHitObject[], beatmap: Beatmap): EditorHitObject[] {
  if (objects.length === 0) return objects
  const sorted = [...objects].sort((a, b) => a.object.time - b.object.time)
  const spanStart = sorted[0].object.time
  const endTimes = sorted.map((e) => getObjectEndTime(beatmap, e.object))
  const spanEnd = Math.max(...endTimes)
  const originalCombo = sorted.map((e) => ({ newCombo: e.object.newCombo, comboColourSkip: e.object.comboColourSkip }))

  const mirrored = sorted.map((entry, i) => {
    const object = entry.object
    const newStart = spanEnd - (endTimes[i] - spanStart)
    const dt = newStart - object.time
    let next: HitObject = { ...object, time: object.time + dt }

    if (next.kind === 'slider') {
      const reversedPoints = [...next.controlPoints].reverse()
      next = {
        ...next,
        controlPoints: reversedPoints,
        x: reversedPoints[0].x,
        y: reversedPoints[0].y,
        edgeSounds: [...next.edgeSounds].reverse(),
        edgeSamples: [...next.edgeSamples].reverse(),
      }
    } else if (next.kind === 'spinner' || next.kind === 'maniaHold') {
      next = { ...next, endTime: next.endTime + dt }
    }
    return { id: entry.id, object: next }
  })

  const resorted = [...mirrored].sort((a, b) => a.object.time - b.object.time)
  return resorted.map((entry, i) => ({
    id: entry.id,
    object: { ...entry.object, newCombo: originalCombo[i].newCombo, comboColourSkip: originalCombo[i].comboColourSkip },
  }))
}
