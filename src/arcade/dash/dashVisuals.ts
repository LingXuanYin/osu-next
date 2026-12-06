// #160 Dash: what both presentations share. The original palette, the cached unit shapes (every pooled sprite draws one
// of these `GraphicsContext`s, built once per view; a frame only changes position, scale, rotation, alpha and tint), the
// pool, the easing curves, and the snapshot a view draws from (read from `DashRuleset`, never written).
//
// Palette: a dusk-violet night (sky and road), an ember lane (0) and a mint lane (1), hot-coral obstacles with a
// sodium-yellow top light, a warm-white "great" flash and a red miss. No colour is taken from the official game.

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { LaneObjectState } from '../core/laneJudge.ts'
import type { DashLane, DashObject } from './convert.ts'
import type { DashBeat, DashLaneTarget, DashRuleset, ObstacleState, RunnerState } from './DashRuleset.ts'

export const PALETTE = {
  void: 0x07040f,
  skyTop: 0x0d0820,
  skyLow: 0x2a1048,
  horizon: 0xff4f8b,
  ground: 0x110a22,
  grid: 0x6b3fb8,
  road: 0x171030,
  roadEdge: 0xf3e8ff,
  lane: [0xff8a3d, 0x4ef2a6] as const,
  laneCore: [0xffe0c2, 0xd6ffec] as const,
  obstacle: 0xff2e63,
  obstacleDark: 0x8a0f35,
  obstacleLight: 0xffd23f,
  hazard: 0xfff1f5,
  great: 0xfff4c2,
  miss: 0xff3355,
  dodge: 0xd9c8ff,
  runnerBody: 0xf7f2ff,
  runnerTrim: 0xb98cff,
  flame: 0xffc94a,
  missedTint: 0x6a6078,
} as const

// ---- timing of the feedback ----------------------------------------------------------------------------------------

export const HIT_BURST_MS = 260
export const MISS_MARK_MS = 380
export const DODGE_MS = 320
export const CRASH_MS = 420
/** Missed notes keep moving past the runner while fading for this long. */
export const MISSED_FADE_MS = 220
/** Lane change: the runner slides over this long. */
export const LANE_SWITCH_MS = 110
/** An object stays on the live list this long after it is finished (longest feedback above). */
export const LIVE_TAIL_MS = 450

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

export function easeOutCubic(p: number): number {
  const q = 1 - clamp01(p)
  return 1 - q * q * q
}

export function easeOutQuad(p: number): number {
  const q = 1 - clamp01(p)
  return 1 - q * q
}

/** 0..1 position of the runner between lane 0 and lane 1, and its lean (-1..1, towards the move). */
export function runnerPose(runner: RunnerState, trackTimeMs: number): { readonly position: number; readonly lean: number } {
  if (runner.changedAtMs === null) return { position: runner.lane, lean: 0 }
  const p = clamp01((trackTimeMs - runner.changedAtMs) / LANE_SWITCH_MS)
  const eased = easeOutCubic(p)
  const position = runner.fromLane + (runner.lane - runner.fromLane) * eased
  const direction = runner.lane > runner.fromLane ? 1 : -1
  return { position, lean: direction * Math.sin(Math.PI * p) }
}

/** Pulse of the latest beat at or before `t`: 1 on the beat, decaying; downbeats count double. */
export function beatPulse(beats: readonly DashBeat[], cursor: { index: number }, trackTimeMs: number): number {
  if (beats.length === 0) return 0
  let i = Math.min(cursor.index, beats.length - 1)
  while (i > 0 && beats[i]!.time > trackTimeMs) i--
  while (i + 1 < beats.length && beats[i + 1]!.time <= trackTimeMs) i++
  cursor.index = i
  const beat = beats[i]!
  if (beat.time > trackTimeMs) return 0
  const decay = Math.exp(-(trackTimeMs - beat.time) / 140)
  return beat.downbeat ? decay : decay * 0.55
}

// ---- snapshot ------------------------------------------------------------------------------------------------------

export interface DashSnapshot {
  readonly notes: readonly LaneObjectState[]
  readonly obstacles: readonly ObstacleState[]
  readonly runner: RunnerState
  readonly held: readonly [boolean, boolean]
  readonly beats: readonly DashBeat[]
  /** Time of a crash (`LargeTickMiss` on an obstacle) within the last `CRASH_MS`, for the shake and the flash. */
  readonly lastCrashMs: number | null
}

export function dashObjectOf(state: LaneObjectState): DashObject {
  return (state.target as DashLaneTarget).object
}

export function snapshotOf(ruleset: DashRuleset, trackTimeMs: number): DashSnapshot {
  const obstacles = ruleset.obstacleStates
  // Latest crash within the crash feedback window: binary search the last obstacle at or before now, walk back.
  let lo = 0
  let hi = obstacles.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (obstacles[mid]!.object.time <= trackTimeMs) lo = mid + 1
    else hi = mid
  }
  let lastCrash: number | null = null
  for (let i = lo - 1; i >= 0; i--) {
    const o = obstacles[i]!
    if (trackTimeMs - o.object.time > CRASH_MS) break
    if (o.result === HitResult.LargeTickMiss && o.resultMs !== null) {
      lastCrash = o.resultMs
      break
    }
  }
  return {
    notes: ruleset.laneObjects,
    obstacles,
    runner: ruleset.runner(),
    held: [ruleset.isHeld(0), ruleset.isHeld(1)],
    beats: ruleset.beats,
    lastCrashMs: lastCrash,
  }
}

/** Time a note is completely done (head of a tap, tail of a hold), or `null`. */
export function finishedAtMs(o: LaneObjectState): number | null {
  return o.target.hold ? o.tailResultMs : o.headResultMs
}

export function isHeadHit(o: LaneObjectState): boolean {
  return o.headResult !== null && isHit(o.headResult)
}

/** Advances `cursor` over notes finished more than `LIVE_TAIL_MS` ago; restarts on a time jump back or a new list. */
export class LiveCursor<T> {
  private readonly doneAt: (item: T) => number | null
  private list: readonly T[] | null = null
  private lastTime = Number.NEGATIVE_INFINITY
  index = 0

  constructor(doneAt: (item: T) => number | null) {
    this.doneAt = doneAt
  }

  advance(list: readonly T[], trackTimeMs: number): number {
    if (list !== this.list || trackTimeMs < this.lastTime) this.index = 0
    this.list = list
    this.lastTime = trackTimeMs
    while (this.index < list.length) {
      const done = this.doneAt(list[this.index]!)
      if (done === null || trackTimeMs - done <= LIVE_TAIL_MS) break
      this.index++
    }
    return this.index
  }
}

// ---- pooled sprites ------------------------------------------------------------------------------------------------

/** Sprites sharing one cached context. `begin()` each frame, `next()` per drawn item, `end()` hides the rest. */
export class SpritePool {
  private readonly items: Graphics[] = []
  private readonly layer: Container
  private readonly context: GraphicsContext
  private used = 0

  constructor(layer: Container, context: GraphicsContext) {
    this.layer = layer
    this.context = context
  }

  begin(): void {
    this.used = 0
  }

  next(): Graphics {
    let g = this.items[this.used]
    if (g === undefined) {
      g = new Graphics(this.context)
      this.items.push(g)
      this.layer.addChild(g)
    }
    this.used++
    g.visible = true
    g.alpha = 1
    g.tint = 0xffffff
    g.rotation = 0
    return g
  }

  end(): void {
    for (let i = this.used; i < this.items.length; i++) this.items[i]!.visible = false
  }

  get size(): number {
    return this.items.length
  }

  destroy(): void {
    for (const g of this.items) g.destroy()
    this.items.length = 0
  }
}

// ---- unit shapes ---------------------------------------------------------------------------------------------------
// Every shape is drawn at unit size around its anchor; views scale it uniformly to pixels.

/** Flat hexagonal gem, width 1, height `GEM_ASPECT`, centred. */
export const GEM_ASPECT = 0.3

function hexagon(w: number, h: number): number[] {
  const c = h / 2
  return [-w / 2, 0, -w / 2 + c, -h / 2, w / 2 - c, -h / 2, w / 2, 0, w / 2 - c, h / 2, -w / 2 + c, h / 2]
}

export function gemContext(lane: DashLane): GraphicsContext {
  const h = GEM_ASPECT
  return new GraphicsContext()
    .poly(hexagon(1.3, h * 1.9))
    .fill({ color: PALETTE.lane[lane], alpha: 0.18 })
    .poly(hexagon(1, h))
    .fill({ color: PALETTE.lane[lane] })
    .poly(hexagon(0.74, h * 0.42))
    .fill({ color: PALETTE.laneCore[lane] })
    .poly(hexagon(1, h))
    .stroke({ width: 0.035, color: 0xffffff, alpha: 0.85 })
}

/** Round gem of the side view: diameter 1, centred. */
export function orbContext(lane: DashLane): GraphicsContext {
  return new GraphicsContext()
    .circle(0, 0, 0.78)
    .fill({ color: PALETTE.lane[lane], alpha: 0.16 })
    .circle(0, 0, 0.5)
    .fill({ color: PALETTE.lane[lane] })
    .circle(0, 0, 0.27)
    .fill({ color: PALETTE.laneCore[lane] })
    .circle(0, 0, 0.5)
    .stroke({ width: 0.06, color: 0xffffff, alpha: 0.85 })
}

/** Horizontal bar, unit width and height, centred (dual links, beat stripes, hold bodies of the side view). */
export function barContext(color: number, alpha = 1): GraphicsContext {
  return new GraphicsContext().rect(-0.5, -0.5, 1, 1).fill({ color, alpha })
}

/** Rectangle from x 0 to 1, centred vertically (side view hold bodies grow from the head). */
export function spanContext(color: number, alpha: number): GraphicsContext {
  return new GraphicsContext().rect(0, -0.5, 1, 1).fill({ color, alpha })
}

/**
 * Barrier: width 1, height `BARRIER_ASPECT`, anchored at the bottom centre. Chevrons on its face point to the safe lane:
 * `towards` +1 points right (or down in the side view after rotation), -1 left.
 */
export const BARRIER_ASPECT = 0.62

export function barrierContext(towards: 1 | -1): GraphicsContext {
  const h = BARRIER_ASPECT
  const ctx = new GraphicsContext()
    // ground glow
    .ellipse(0, 0, 0.62, 0.07)
    .fill({ color: PALETTE.obstacle, alpha: 0.35 })
    // body
    .roundRect(-0.5, -h, 1, h, 0.06)
    .fill({ color: PALETTE.obstacle })
    .roundRect(-0.5, -h * 0.22, 1, h * 0.22, 0.04)
    .fill({ color: PALETTE.obstacleDark })
    // top light
    .roundRect(-0.46, -h - 0.05, 0.92, 0.07, 0.035)
    .fill({ color: PALETTE.obstacleLight })
  // three chevrons across the face
  for (let i = -1; i <= 1; i++) {
    const cx = i * 0.26
    const cy = -h * 0.55
    const s = 0.1
    const d = towards
    ctx.poly([cx - d * s, cy - s * 1.4, cx + d * s * 0.6, cy, cx - d * s, cy + s * 1.4, cx - d * s * 0.2, cy + s * 1.4, cx + d * s * 1.4, cy, cx - d * s * 0.2, cy - s * 1.4]).fill({ color: PALETTE.hazard })
  }
  return ctx.roundRect(-0.5, -h, 1, h, 0.06).stroke({ width: 0.025, color: 0xffffff, alpha: 0.6 })
}

/** Expanding ring, radius 1, centred. */
export function ringContext(): GraphicsContext {
  return new GraphicsContext().circle(0, 0, 1).stroke({ width: 0.12, color: 0xffffff }).circle(0, 0, 0.55).fill({ color: 0xffffff, alpha: 0.25 })
}

/** Miss mark (a cross), half size 1, centred, white (tinted). */
export function crossContext(): GraphicsContext {
  const t = 0.22
  return new GraphicsContext()
    .poly([-1, -1 + t, -1 + t, -1, 0, -t, 1 - t, -1, 1, -1 + t, t, 0, 1, 1 - t, 1 - t, 1, 0, t, -1 + t, 1, -1, 1 - t, -t, 0])
    .fill({ color: 0xffffff })
}

/** Small four-point spark, size 1, centred, white (tinted). */
export function sparkContext(): GraphicsContext {
  return new GraphicsContext().poly([0, -1, 0.22, -0.22, 1, 0, 0.22, 0.22, 0, 1, -0.22, 0.22, -1, 0, -0.22, -0.22]).fill({ color: 0xffffff })
}

/** Speed streak: a thin line from 0 to 1 along x, white (tinted / faded). */
export function streakContext(): GraphicsContext {
  return new GraphicsContext().rect(0, -0.5, 1, 1).fill({ color: 0xffffff })
}

/**
 * The runner: an original hover glider pointing up (-y), nose at y -1, width about 1.2, centred on its body. A swept
 * delta with a cockpit diamond and two fins; the flame is a separate shape so it can flicker.
 */
export function runnerContext(): GraphicsContext {
  return new GraphicsContext()
    .ellipse(0, 0.62, 0.78, 0.2)
    .fill({ color: 0x000000, alpha: 0.35 })
    .poly([0, -1, 0.62, 0.42, 0.24, 0.3, 0, 0.5, -0.24, 0.3, -0.62, 0.42])
    .fill({ color: PALETTE.runnerBody })
    .poly([0, -1, 0.62, 0.42, 0.24, 0.3, 0, 0.5, -0.24, 0.3, -0.62, 0.42])
    .stroke({ width: 0.06, color: PALETTE.runnerTrim })
    .poly([0, -0.55, 0.16, -0.12, 0, 0.12, -0.16, -0.12])
    .fill({ color: PALETTE.runnerTrim })
    .poly([0.62, 0.42, 0.76, 0.58, 0.4, 0.46])
    .fill({ color: PALETTE.lane[1] })
    .poly([-0.62, 0.42, -0.76, 0.58, -0.4, 0.46])
    .fill({ color: PALETTE.lane[0] })
}

/** Exhaust flame below the glider (y 0 to 1), drawn behind it. */
export function flameContext(): GraphicsContext {
  return new GraphicsContext()
    .poly([-0.2, 0, 0.2, 0, 0, 1])
    .fill({ color: PALETTE.flame, alpha: 0.9 })
    .poly([-0.1, 0, 0.1, 0, 0, 0.6])
    .fill({ color: 0xffffff, alpha: 0.9 })
}

export function laneTint(result: HitResult | null): number {
  return result !== null && !isHit(result) ? PALETTE.missedTint : 0xffffff
}

/** Deterministic pseudo-random numbers for decoration (stars, streaks): never the gameplay seed, never `Math.random`. */
export function decorRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0
    state ^= state >>> 12
    return (state >>> 0) / 4294967296
  }
}

export function mixColour(a: number, b: number, t: number): number {
  const k = clamp01(t)
  const r = Math.round(((a >> 16) & 0xff) * (1 - k) + ((b >> 16) & 0xff) * k)
  const g = Math.round(((a >> 8) & 0xff) * (1 - k) + ((b >> 8) & 0xff) * k)
  const bl = Math.round((a & 0xff) * (1 - k) + (b & 0xff) * k)
  return (r << 16) | (g << 8) | bl
}

/** A presentation of the Dash playfield. Both views exist for the whole session; the renderer shows one. */
export interface DashView {
  readonly root: Container
  layout(width: number, height: number): void
  draw(snapshot: DashSnapshot, trackTimeMs: number): void
  /** Canvas pixel to lane action, `null` outside the canvas. */
  actionAt(canvasX: number, canvasY: number): 'lane0' | 'lane1' | null
  /** Object layer opacity during the fail sequence (1 = normal). */
  setObjectAlpha(alpha: number): void
  dispose(): void
}
