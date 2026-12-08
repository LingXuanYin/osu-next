// #160 Scanline: the playfield geometry shared by the converter, the judge, the renderer and autoplay.
//
// Playfield coordinates are normalised to a fixed 2:1 box (`PLAYFIELD_ASPECT`): x and y in 0..1. The judge measures
// distances in box heights (`dx * PLAYFIELD_ASPECT`, `dy`), so a judgement never depends on the screen size: the same
// replay judges the same on a phone and on a desktop. The renderer letterboxes the box into the canvas (in portrait
// the whole box is a landscape frame in the middle of the screen, see `fitPlayfield`).

/** Width / height of the playfield box. */
export const PLAYFIELD_ASPECT = 2
/** The line sweeps between these x (box width fractions): objects never sit on the box edge. */
export const LINE_MIN_X = 0.06
export const LINE_MAX_X = 0.94
/** Objects sit between these y (box height fractions): the top keeps clear of the score / combo HUD. */
export const BAND_MIN_Y = 0.2
export const BAND_MAX_Y = 0.88

/** Playfield x of the line at sweep progress `p` (0..1, `lineProgressAt`). */
export function lineXOf(progress: number): number {
  return LINE_MIN_X + (LINE_MAX_X - LINE_MIN_X) * progress
}

/** Playfield y of a 0..1 band position. */
export function bandY(v: number): number {
  return BAND_MIN_Y + (BAND_MAX_Y - BAND_MIN_Y) * Math.min(1, Math.max(0, v))
}

/** Distance between two playfield points in box heights. */
export function playfieldDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot((ax - bx) * PLAYFIELD_ASPECT, ay - by)
}

export interface PlayfieldBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The largest 2:1 box centred in the canvas. */
export function fitPlayfield(canvasWidth: number, canvasHeight: number): PlayfieldBox {
  const width = Math.max(1, Math.min(canvasWidth, canvasHeight * PLAYFIELD_ASPECT))
  const height = width / PLAYFIELD_ASPECT
  return { x: (canvasWidth - width) / 2, y: (canvasHeight - height) / 2, width, height }
}
