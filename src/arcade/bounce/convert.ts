// #160 Bounce (rhythm brick breaker): the converter. A pure function of the beatmap content (no clock, no settings, no
// `Math.random`); the only randomness is `mulberry32(arcadeSeedOf(beatmap))`, drawn in a fixed order.
//
// Fruits (the falling notes). One fruit per rhythm moment:
//   - tap: one fruit at its time;
//   - span (slider, juice stream, hold note, drum roll): a head fruit, plus a tail fruit at the end when the span lasts at
//     least half a beat (shorter kicks would put two catches on top of each other). Slider tails sit where the path ends
//     (the last point after an odd number of slides, the head after an even one); mania hold tails stay in the column;
//     drum roll tails drift from the head by a seeded amount. Tails of hold notes and drum rolls are silent (as their source
//     modes are); slider and juice stream tails replay the head samples;
//   - spin (spinner, swell, banana shower): one big fruit at its end, the finale of the spin.
//   Fruits closer than `MERGE_MS` merge into one (chords, a slider tail on the next head): the first one's time and
//   samples, the mean x, and the merged fruit is big.
//
// x (0..1 across the play column). osu! and catch sources: `x / 512`. mania: the column centre. taiko has no x, so it is
// seeded: don (normal) falls in the left band, kat (whistle / clap) in the right band, finish anywhere in the middle band.
//
// Reachability (original formula, in the spirit of the catch "can the catcher get there" rule, not its numbers): walking
// forward, each fruit is clamped to within `REACH_SPEED * dt + reach` of the previous one, where `dt` is the time between
// them and `reach` is the catcher's half width. The catcher may stand anywhere within `reach` of a fruit and still catch
// it, so the travel needed between two catches is at most `REACH_SPEED * dt - reach`: the keyboard reaches it at dash speed
// (`BOUNCE_DASH_SPEED`, 1.46x `REACH_SPEED`), a finger at any speed.
//
// Catcher half width (`reach`, normalised): `0.13 - 0.007 * CS`, CS clamped to 0..10 (CS 0 / 4 / 5 / 10 give 0.13 / 0.102 /
// 0.095 / 0.06). mania and taiko sources use CS 4: their CS is a key count / unused, not a size. EZ does not widen it (EZ
// halves the drain and adds lives in every arcade mode, see `core/mods.ts`).
//
// Bricks. Every fruit owns one brick, so a perfect run clears the whole wall. Fruits fill rows of bricks in time order; a
// row's shape comes from the seed (full, offset, centre gap, pairs, arch: 5 to 7 bricks of `BRICK_COLUMNS` columns), its
// colour too (never the colour of the row before). Within a row each fruit takes the free brick nearest its x, so the ball
// mostly flies straight up. The last row only uses the bricks nearest the middle that it needs.
//
// The ball (rhythm lock). A caught fruit fires its ball at the catch time T; the ball hits the brick at T + `flightMs`,
// where `flightMs` is the beat length at the fruit times a power of two, chosen in [`FLIGHT_MIN_MS`, 2 x that): at 120 BPM
// one beat (500 ms), at 180 BPM one beat (333 ms), at 240 BPM two beats (500 ms), at 90 BPM half a beat (333 ms). The
// catch is on the music, so the brick breaks on the beat grid one, two or half a beat later.
//
// Rows resolve (leave the wall) once the last ball of the row has landed: `resolveMs` = the latest `time + flightMs` of its
// fruits, made non-decreasing over the rows. The wall then steps down one row. This only depends on the chart, never on
// how the run goes: missed fruits leave their brick cracked until the row resolves.

import type { HitSample } from '../../beatmap/types.ts'
import { difficultyRange } from '../../difficulty/difficultyRanges.ts'
import { extractRhythm, type RhythmEvent } from '../core/rhythm.ts'
import { arcadeSeedOf, mulberry32 } from '../core/seed.ts'
import type { ArcadeChart, ArcadeConvertInput } from '../core/types.ts'

export const BOUNCE_CONVERTER_VERSION = 1

/** Bricks per full row. */
export const BRICK_COLUMNS = 7
/** Row colours (palette indices, see `BounceRenderer`). */
export const BRICK_HUES = 4
/** Fruits closer than this merge into one. */
export const MERGE_MS = 25
/** Normalised catcher travel per ms the converter plans for (the keyboard dash is faster, a finger unlimited). */
export const REACH_SPEED = 0.0026
/** Keyboard axis speeds (normalised units per ms of track time). Dash is 2x. */
export const BOUNCE_WALK_SPEED = 0.0019
export const BOUNCE_DASH_SPEED = BOUNCE_WALK_SPEED * 2
/** Shortest ball flight; the flight is the beat length times a power of two in [this, 2 x this). */
export const FLIGHT_MIN_MS = 280

export interface BounceFruit {
  readonly time: number
  /** 0..1 across the play column, four decimals. */
  readonly x: number
  /** Drawn larger (finish / strong hits, spins, merged chords). Judged like every other fruit. */
  readonly big: boolean
  readonly samples: readonly HitSample[]
  /** Row of its brick (0 = the first row to be broken). */
  readonly row: number
  /** Centre of its brick across the column, 0..1. */
  readonly brickX: number
  /** Ball flight from the catch to the brick. */
  readonly flightMs: number
}

export interface BounceRow {
  /** Brick centres across the column, 0..1, ascending. */
  readonly bricks: readonly number[]
  /** Palette index, 0..BRICK_HUES-1. */
  readonly hue: number
  /** When the row leaves the wall (non-decreasing over the rows). */
  readonly resolveMs: number
  /** Indices of the fruits owning its bricks, in time order. */
  readonly fruits: readonly number[]
}

export interface BounceChart extends ArcadeChart<BounceFruit> {
  /** Catcher half width, normalised (a fruit within it of the catcher centre is caught). */
  readonly reach: number
  /** How long a fruit falls before it reaches the catcher. */
  readonly preemptMs: number
  readonly rows: readonly BounceRow[]
}

/** Catcher half width for a circle size (see the header). */
export function catcherReach(circleSize: number): number {
  const cs = Math.min(10, Math.max(0, circleSize))
  return round4(0.13 - 0.007 * cs)
}

/** Fall time from the approach rate: 1600 / 1100 / 600 ms at AR 0 / 5 / 10 (original numbers, official piecewise shape). */
export function fallPreemptMs(approachRate: number): number {
  return difficultyRange(Math.min(10, Math.max(0, approachRate)), 1600, 1100, 600)
}

/** Ball flight for a beat length: beat length x 2^k in [FLIGHT_MIN_MS, 2 x FLIGHT_MIN_MS). */
export function flightMsFor(beatLength: number): number {
  let flight = Number.isFinite(beatLength) && beatLength > 0 ? beatLength : 500
  while (flight >= FLIGHT_MIN_MS * 2) flight /= 2
  while (flight < FLIGHT_MIN_MS) flight *= 2
  return round4(flight)
}

/** The widest a fruit may sit from the previous one `dtMs` earlier. */
export function maxStep(dtMs: number, reach: number): number {
  return REACH_SPEED * Math.max(0, dtMs) + reach
}

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4 + 0
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

interface RawFruit {
  readonly time: number
  readonly x: number
  readonly big: boolean
  readonly samples: readonly HitSample[]
  readonly beatLength: number
}

/** Seeded taiko x: don left, kat right, finish in the middle. */
function taikoX(e: RhythmEvent, rng: () => number): number {
  const r = rng()
  if (e.accent === 'finish') return 0.3 + r * 0.4
  if (e.accent === 'whistle' || e.accent === 'clap') return 0.54 + r * 0.38
  return 0.08 + r * 0.38
}

function rawFruits(events: readonly RhythmEvent[], rng: () => number): RawFruit[] {
  const out: RawFruit[] = []
  for (const e of events) {
    const taiko = e.source === 'taiko'
    const headX = taiko ? taikoX(e, rng) : clamp01(e.x / 512)
    if (e.kind === 'spin') {
      out.push({ time: e.endTime, x: headX, big: true, samples: e.samples, beatLength: e.beatLength })
      continue
    }
    out.push({ time: e.time, x: headX, big: e.accent === 'finish', samples: e.samples, beatLength: e.beatLength })
    if (e.kind !== 'span' || e.endTime - e.time < e.beatLength / 2) continue
    let tailX = headX
    let tailSamples: readonly HitSample[] = []
    if (taiko) {
      tailX = clamp01(headX + (rng() * 2 - 1) * 0.25)
    } else if (e.path !== null && e.path.length > 0) {
      const end = e.spanCount % 2 === 1 ? e.path[e.path.length - 1]! : e.path[0]!
      tailX = clamp01(end.x / 512)
      tailSamples = e.samples
    } else if (e.source !== 'mania') {
      tailSamples = e.samples
    }
    out.push({ time: e.endTime, x: tailX, big: false, samples: tailSamples, beatLength: e.beatLength })
  }
  // Tails and spin finales can land after later heads: stable sort by time keeps the event order for ties.
  return out.map((f, i) => ({ f, i })).sort((a, b) => a.f.time - b.f.time || a.i - b.i).map((e) => e.f)
}

function mergeClose(fruits: readonly RawFruit[]): RawFruit[] {
  const out: RawFruit[] = []
  let i = 0
  while (i < fruits.length) {
    const first = fruits[i]!
    let j = i + 1
    let sumX = first.x
    while (j < fruits.length && fruits[j]!.time - first.time < MERGE_MS) sumX += fruits[j++]!.x
    const count = j - i
    out.push(count === 1 ? first : { ...first, x: sumX / count, big: true })
    i = j
  }
  return out
}

/** Forward pass: each fruit within `maxStep(dt, reach)` of the previous one. */
function clampReach(fruits: readonly RawFruit[], reach: number): RawFruit[] {
  const out: RawFruit[] = []
  let prev: RawFruit | null = null
  for (const f of fruits) {
    let x = round4(f.x)
    if (prev !== null) {
      const step = maxStep(f.time - prev.time, reach)
      // Round towards the previous fruit so the quantised value never exceeds the step.
      if (x > prev.x + step) x = Math.floor((prev.x + step) * 1e4) / 1e4
      else if (x < prev.x - step) x = Math.ceil((prev.x - step) * 1e4) / 1e4
    }
    const next = { ...f, x: clamp01(x) + 0 }
    out.push(next)
    prev = next
  }
  return out
}

interface RowShape {
  readonly weight: number
  readonly bricks: readonly number[]
}

const col = (c: number): number => round4((c + 0.5) / BRICK_COLUMNS)
const offsetCol = (c: number): number => round4((c + 1) / BRICK_COLUMNS)

/** Original row shapes, as brick centres. */
export const ROW_SHAPES: readonly RowShape[] = [
  { weight: 3, bricks: [0, 1, 2, 3, 4, 5, 6].map(col) },
  { weight: 2, bricks: [0, 1, 2, 3, 4, 5].map(offsetCol) },
  { weight: 2, bricks: [0, 1, 2, 4, 5, 6].map(col) },
  { weight: 1, bricks: [0, 1, 3, 5, 6].map(col) },
  { weight: 1, bricks: [1, 2, 3, 4, 5].map(col) },
]

const SHAPE_WEIGHT_TOTAL = ROW_SHAPES.reduce((sum, s) => sum + s.weight, 0)

function pickShape(rng: () => number): readonly number[] {
  let r = rng() * SHAPE_WEIGHT_TOTAL
  for (const shape of ROW_SHAPES) {
    r -= shape.weight
    if (r < 0) return shape.bricks
  }
  return ROW_SHAPES[0]!.bricks
}

interface Placed {
  readonly row: number
  readonly brickX: number
}

function buildRows(fruits: readonly RawFruit[], flights: readonly number[], rng: () => number): { rows: BounceRow[]; placed: Placed[] } {
  const rows: BounceRow[] = []
  const placed: Placed[] = []
  let next = 0
  let hue = -1
  let lastResolve = Number.NEGATIVE_INFINITY
  while (next < fruits.length) {
    let bricks = pickShape(rng)
    hue = hue < 0 ? Math.floor(rng() * BRICK_HUES) : (hue + 1 + Math.floor(rng() * (BRICK_HUES - 1))) % BRICK_HUES
    const remaining = fruits.length - next
    if (remaining < bricks.length) {
      // The last row: the bricks nearest the middle (ties: the left one), back in order.
      bricks = [...bricks]
        .map((x, i) => ({ x, i }))
        .sort((a, b) => Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5) || a.i - b.i)
        .slice(0, remaining)
        .map((e) => e.x)
        .sort((a, b) => a - b)
    }
    const free = bricks.map(() => true)
    const owners: number[] = []
    let resolve = lastResolve
    const rowIndex = rows.length
    for (let k = 0; k < bricks.length; k++) {
      const fi = next + k
      const f = fruits[fi]!
      let best = -1
      for (let b = 0; b < bricks.length; b++) {
        if (!free[b]) continue
        if (best < 0 || Math.abs(bricks[b]! - f.x) < Math.abs(bricks[best]! - f.x)) best = b
      }
      free[best] = false
      placed.push({ row: rowIndex, brickX: bricks[best]! })
      owners.push(fi)
      resolve = Math.max(resolve, f.time + flights[fi]!)
    }
    rows.push({ bricks, hue, resolveMs: resolve, fruits: owners })
    lastResolve = resolve
    next += bricks.length
  }
  return { rows, placed }
}

export function convertBounce(input: ArcadeConvertInput): BounceChart {
  const { beatmap, difficulty } = input
  const rng = mulberry32(arcadeSeedOf(beatmap, difficulty))
  const source = beatmap.general.mode
  const reach = catcherReach(source === 'osu' || source === 'catch' ? difficulty.circleSize : 4)
  const events = extractRhythm(beatmap, { samplePaths: source === 'osu' || source === 'catch' })
  const fruits = clampReach(mergeClose(rawFruits(events, rng)), reach)
  const flights = fruits.map((f) => flightMsFor(f.beatLength))
  const { rows, placed } = buildRows(fruits, flights, rng)
  const objects: BounceFruit[] = fruits.map((f, i) => ({
    time: f.time,
    x: f.x,
    big: f.big,
    samples: f.samples,
    row: placed[i]!.row,
    brickX: placed[i]!.brickX,
    flightMs: flights[i]!,
  }))
  return {
    mode: 'bounce',
    converterVersion: BOUNCE_CONVERTER_VERSION,
    objects,
    breaks: beatmap.breaks,
    reach,
    preemptMs: fallPreemptMs(difficulty.approachRate),
    rows,
  }
}
