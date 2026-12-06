// #160 Bounce: geometry of the play column and the wall's timing. Pure functions (no pixi), shared by the renderer, its
// test hook and the tests.
//
// The column is a portrait strip centred on the canvas: as wide as the canvas, at most `FIELD_ASPECT` x its height (on a
// phone in portrait it fills the width; in landscape and on desktop it is the middle strip). Top to bottom:
//   - the HUD band (score and health bar sit over it),
//   - the wall: `VISIBLE_ROWS` rows of bricks, row 0 of the visible ones at the bottom (the front),
//   - the spawn line where fruits appear, the fall, the catcher rail, and the touch band under it (the finger rests
//     there without covering the catcher).
// Fruit x (0..1) maps into the inner column, inset by the catcher half width so the catcher never leaves the column;
// brick x (0..1) maps across the whole column.

import { BRICK_COLUMNS } from './convert.ts'

/** Widest column relative to its height. */
export const FIELD_ASPECT = 0.66
/** Rows of the wall on screen; the next one fades in above them while the wall steps down. */
export const VISIBLE_ROWS = 5
/** The wall steps down one row over this long when a row resolves. */
export const ROW_SHIFT_MS = 220

const WALL_TOP = 0.12
const ROW_HEIGHT = 0.04
const SPAWN_Y = 0.37
const PLATE_Y = 0.83

export interface BounceLayout {
  readonly width: number
  readonly height: number
  /** The column. */
  readonly fieldX: number
  readonly fieldW: number
  /** Where fruit x 0..1 lands (the catcher centre's range). */
  readonly innerX: number
  readonly innerW: number
  readonly wallTop: number
  readonly wallBottom: number
  readonly rowH: number
  readonly brickW: number
  readonly brickH: number
  /** Fruits appear here and fall to `plateY`. */
  readonly spawnY: number
  /** Catcher top edge: fruits are caught when their centre reaches it. */
  readonly plateY: number
  readonly plateH: number
  /** Catcher half width in pixels (the judge's reach). */
  readonly plateHalfW: number
  readonly fruitR: number
  readonly ballR: number
}

export function bounceLayout(width: number, height: number, reach: number): BounceLayout {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  const fieldW = Math.min(w, h * FIELD_ASPECT)
  const fieldX = (w - fieldW) / 2
  const innerW = fieldW / (1 + 2 * reach)
  const innerX = fieldX + reach * innerW
  const rowH = h * ROW_HEIGHT
  const wallTop = h * WALL_TOP
  const fruitR = Math.max(4, Math.min(innerW * 0.045, h * 0.022))
  return {
    width: w,
    height: h,
    fieldX,
    fieldW,
    innerX,
    innerW,
    wallTop,
    wallBottom: wallTop + VISIBLE_ROWS * rowH,
    rowH,
    brickW: (fieldW / BRICK_COLUMNS) * 0.86,
    brickH: rowH * 0.66,
    spawnY: h * SPAWN_Y,
    plateY: h * PLATE_Y,
    plateH: Math.max(7, h * 0.017),
    plateHalfW: reach * innerW,
    fruitR,
    ballR: Math.max(3, fruitR * 0.5),
  }
}

export function fruitCanvasX(layout: BounceLayout, x: number): number {
  return layout.innerX + x * layout.innerW
}

/** Canvas x to catcher x (0..1, clamped): the inverse of `fruitCanvasX`. */
export function catcherXAt(layout: BounceLayout, canvasX: number): number {
  const x = (canvasX - layout.innerX) / layout.innerW
  return x <= 0 ? 0 : x >= 1 ? 1 : x
}

export function brickCanvasX(layout: BounceLayout, brickX: number): number {
  return layout.fieldX + brickX * layout.fieldW
}

/** Centre y of a brick in wall slot `slot` (0 = the front row; fractional while the wall steps down). */
export function brickCanvasY(layout: BounceLayout, slot: number): number {
  return layout.wallBottom - (slot + 0.5) * layout.rowH
}

/** Fruit centre y at `trackTimeMs` (keeps falling past the catcher after T). */
export function fruitCanvasY(layout: BounceLayout, fruitTimeMs: number, preemptMs: number, trackTimeMs: number): number {
  return layout.plateY - ((fruitTimeMs - trackTimeMs) / preemptMs) * (layout.plateY - layout.spawnY)
}

export function easeOutCubic(p: number): number {
  const q = 1 - (p <= 0 ? 0 : p >= 1 ? 1 : p)
  return 1 - q * q * q
}

/**
 * How many rows the wall has stepped down by `trackTimeMs` (fractional while stepping). `resolves` is every row's
 * `resolveMs`, non-decreasing. Row `g` sits in slot `g - wallOffset(...)`.
 */
export function wallOffset(resolves: readonly number[], trackTimeMs: number): number {
  // Rows fully stepped: resolveMs <= t - ROW_SHIFT_MS.
  const settled = upperBound(resolves, trackTimeMs - ROW_SHIFT_MS)
  let offset = settled
  for (let i = settled; i < resolves.length && resolves[i]! <= trackTimeMs; i++) offset += easeOutCubic((trackTimeMs - resolves[i]!) / ROW_SHIFT_MS)
  return offset
}

/** Index of the first value greater than `t` in an ascending list. */
export function upperBound(values: readonly number[], t: number): number {
  let lo = 0
  let hi = values.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (values[mid]! <= t) lo = mid + 1
    else hi = mid
  }
  return lo
}
