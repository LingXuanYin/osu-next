// #160 Bounce renderer. Draws the play column from the chart and the judge's fruit states (`BounceRuleset`); it never
// writes to them. Everything is Pixi `Graphics` on shared `GraphicsContext`s built at layout time (resize or a new chart);
// a frame only moves, scales, rotates, fades and tints pooled sprites. Tinted shapes are drawn achromatic (white and
// greys), so one shape takes any row colour.
//
// What the player sees (top to bottom): the brick wall in row colours, the fruits falling from the spawn line in the colour
// of the brick they own, a landing tick on the rail shortly before each one arrives, the catcher on the rail. A catch
// squashes the fruit into the catcher, flashes it and fires a ball (same colour, short trail) at the fruit's brick; the
// brick flashes and shatters into four shards the moment the ball lands, on the beat grid (`convert.ts`). A miss lets
// the fruit drop through the rail in red with a cross on the rail, the catcher flinches, and the fruit's brick cracks
// (dark, translucent) until its row leaves the wall. When a row's last ball has landed the wall steps down one row and
// the next row fades in at the top.
//
// Feedback uses the live position (`ruleset.positionAt`) as soon as play passes a fruit's time; the judgement lands
// `POSITION_SETTLE_MS` later and then takes over (the two agree unless a late pointer sample changes the past).
//
// Palette (original): an ink-teal night column; row colours lemon, lime, aqua and periwinkle; a cream catcher with a
// lemon glow; a warm red for misses.

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import type { ModeRuleset } from '../../modes/types.ts'
import { failObjectLayerAlpha } from '../../modes/shared/failDrop.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ArcadeRenderer } from '../core/types.ts'
import { catches, type BounceFruitState, type BounceRuleset } from './BounceRuleset.ts'
import { BRICK_COLUMNS, catcherReach, type BounceChart } from './convert.ts'
import {
  bounceLayout,
  brickCanvasX,
  brickCanvasY,
  catcherXAt,
  easeOutCubic,
  fruitCanvasX,
  fruitCanvasY,
  upperBound,
  VISIBLE_ROWS,
  wallOffset,
  type BounceLayout,
} from './layout.ts'

export const PALETTE = {
  void: 0x05080b,
  fieldTop: 0x0c1f27,
  fieldBottom: 0x0b1117,
  guide: 0x7cc6cf,
  rail: 0xd6f2ec,
  hues: [0xffd84a, 0xa6e85a, 0x44e1d4, 0x8c9bff] as const,
  catcher: 0xfff3d4,
  catcherGlow: 0xffd84a,
  core: 0xffffff,
  miss: 0xff5a4f,
  cracked: 0x3c4a54,
} as const

// ---- feedback timing -----------------------------------------------------------------------------------------------

export const FRUIT_FADE_IN_MS = 140
export const CATCH_ABSORB_MS = 90
export const CATCH_FLASH_MS = 170
export const CATCH_RING_MS = 260
export const MISS_FALL_MS = 320
export const MISS_MARK_MS = 420
export const MISS_FLINCH_MS = 220
export const BRICK_FLASH_MS = 110
export const SHATTER_MS = 360
export const CRUMBLE_MS = 280
export const TICK_LEAD_MS = 380
/** The ball's streak covers where it was this long ago. */
const STREAK_MS = 70
/** Longest a fruit matters after its time: the longest flight (< 560 ms) plus the shatter. */
const LIVE_TAIL_MS = 1000

/** Shard flight: x / y in brick widths / row heights, spin in half turns. */
const SHARD_DIRECTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [-1, -0.7, -1.1],
  [1, -0.8, 1.3],
  [-0.35, -1.2, 0.8],
  [0.45, -1.1, -0.7],
  [-0.8, 0.6, 0.9],
  [0.75, 0.7, -1],
]

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

function mix(a: number, b: number, f: number): number {
  const k = clamp01(f)
  const r = Math.round(((a >> 16) & 0xff) * (1 - k) + ((b >> 16) & 0xff) * k)
  const g = Math.round(((a >> 8) & 0xff) * (1 - k) + ((b >> 8) & 0xff) * k)
  const bl = Math.round((a & 0xff) * (1 - k) + (b & 0xff) * k)
  return (r << 16) | (g << 8) | bl
}

/** A list of pooled sprites on one layer sharing one context; `begin` / `next` / `end` once per frame. */
class SpritePool {
  private readonly items: Graphics[] = []
  private used = 0
  private context: GraphicsContext
  private readonly layer: Container
  private readonly additive: boolean

  /** `additive`: the sprites light up what is under them (flashes, rings). */
  constructor(layer: Container, context: GraphicsContext, additive = false) {
    this.layer = layer
    this.context = context
    this.additive = additive
  }

  begin(): void {
    this.used = 0
  }

  next(): Graphics {
    let g = this.items[this.used]
    if (g === undefined) {
      g = new Graphics(this.context)
      if (this.additive) g.blendMode = 'add'
      this.items.push(g)
      this.layer.addChild(g)
    }
    g.visible = true
    g.rotation = 0
    this.used++
    return g
  }

  end(): void {
    for (let i = this.used; i < this.items.length; i++) this.items[i]!.visible = false
  }

  get count(): number {
    return this.used
  }

  setContext(context: GraphicsContext): void {
    this.context = context
    for (const g of this.items) g.context = context
  }

  dispose(): void {
    for (const g of this.items) g.destroy()
    this.items.length = 0
  }
}

interface Shapes {
  brick: GraphicsContext
  flash: GraphicsContext
  shard: GraphicsContext
  fruitRing: GraphicsContext
  fruitCore: GraphicsContext
  halo: GraphicsContext
  ball: GraphicsContext
  streak: GraphicsContext
  wallLight: GraphicsContext
  catcher: GraphicsContext
  catcherGlow: GraphicsContext
  tick: GraphicsContext
  ring: GraphicsContext
  cross: GraphicsContext
}

function buildShapes(L: BounceLayout): Shapes {
  const bw = L.brickW
  const bh = L.brickH
  const r = Math.min(bh * 0.3, 5)
  const brick = new GraphicsContext()
    .roundRect(-bw / 2, -bh / 2, bw, bh, r)
    .fill(0xc4c4c4)
    .roundRect(-bw / 2 + 2, -bh / 2 + 2, bw - 4, Math.max(2, bh * 0.28), r * 0.6)
    .fill(0xffffff)
    .rect(-bw / 2 + r, bh / 2 - Math.max(1.5, bh * 0.12), bw - 2 * r, Math.max(1.5, bh * 0.12))
    .fill(0x8a8a8a)
  const flash = new GraphicsContext().roundRect(-bw / 2, -bh / 2, bw, bh, r).fill(0xffffff)
  const s = Math.max(4, bh * 0.5)
  const shard = new GraphicsContext().poly([-s / 2, -s / 2, s / 2, -s * 0.3, s * 0.2, s / 2, -s / 2, s * 0.25]).fill(0xffffff)
  const fr = L.fruitR
  const fruitRing = new GraphicsContext().circle(0, 0, fr).fill(0xffffff).circle(0, 0, fr * 0.62).fill(0x9a9a9a)
  const fruitCore = new GraphicsContext().circle(0, 0, fr * 0.42).fill(0xffffff)
  const halo = new GraphicsContext().circle(0, 0, fr * 1.45).stroke({ width: Math.max(1.5, fr * 0.14), color: 0xffffff })
  const ball = new GraphicsContext().circle(0, 0, L.ballR).fill(0xffffff)
  // Streak: a tapered wedge from the ball (x = 0) back to x = -1, scaled along the flight and rotated to it.
  const streak = new GraphicsContext().poly([0, -L.ballR * 0.9, 0, L.ballR * 0.9, -1, 0]).fill(0xffffff)
  // Light behind the wall: stacked bands across the column, brightest in the middle of the wall (no filters).
  const wallLight = new GraphicsContext()
  const wallH = L.wallBottom - L.wallTop
  for (let i = 0; i < 6; i++) {
    const k = i / 6
    const top = L.wallTop - L.rowH * 1.2 + k * (wallH / 2 + L.rowH * 1.2)
    const bottom = L.wallBottom + L.rowH * 1.6 - k * (wallH / 2 + L.rowH * 1.6)
    wallLight.rect(L.fieldX, top, L.fieldW, bottom - top).fill({ color: 0xffffff, alpha: 0.022 })
  }
  const hw = L.plateHalfW
  const ph = L.plateH
  const catcher = new GraphicsContext()
    .roundRect(-hw, 0, hw * 2, ph, ph / 2)
    .fill(0xffffff)
    .roundRect(-hw + ph * 0.5, ph * 0.18, hw * 2 - ph, ph * 0.22, ph * 0.11)
    .fill({ color: 0xffffff, alpha: 0.9 })
    .rect(-hw + ph * 0.4, ph * 0.55, hw * 2 - ph * 0.8, ph * 0.25)
    .fill(0xb8b8b8)
  const catcherGlow = new GraphicsContext()
    .roundRect(-hw - ph, -ph * 0.6, hw * 2 + ph * 2, ph * 2.2, ph * 1.1)
    .fill({ color: 0xffffff, alpha: 0.16 })
    .roundRect(-hw - ph * 0.4, -ph * 0.25, hw * 2 + ph * 0.8, ph * 1.5, ph * 0.75)
    .fill({ color: 0xffffff, alpha: 0.2 })
  const tw = Math.max(6, fr * 1.3)
  const tick = new GraphicsContext().roundRect(-tw / 2, -1.5, tw, 3, 1.5).fill(0xffffff)
  const ring = new GraphicsContext().circle(0, 0, fr).stroke({ width: Math.max(1.5, fr * 0.16), color: 0xffffff })
  const c = Math.max(4, fr * 0.55)
  const cross = new GraphicsContext()
    .moveTo(-c, -c)
    .lineTo(c, c)
    .moveTo(c, -c)
    .lineTo(-c, c)
    .stroke({ width: Math.max(2, fr * 0.2), color: 0xffffff, cap: 'round' })
  return { brick, flash, shard, fruitRing, fruitCore, halo, ball, streak, wallLight, catcher, catcherGlow, tick, ring, cross }
}

function destroyShapes(shapes: Shapes): void {
  for (const ctx of Object.values(shapes)) ctx.destroy()
}

/** What the test hook reads (`window.__owBounce()`). Canvas pixels; normalised x where named so. */
export interface BounceSnapshot {
  readonly canvas: { readonly width: number; readonly height: number }
  readonly field: { readonly x: number; readonly width: number }
  /** Fruit / catcher x 0..1 maps to `inner.x + x * inner.width`. */
  readonly inner: { readonly x: number; readonly width: number }
  readonly catcher: { readonly x: number; readonly y: number; readonly halfWidth: number; readonly normalisedX: number }
  readonly trackTimeMs: number
  readonly fruitsOnScreen: number
  readonly ballsInFlight: number
  readonly bricksOnScreen: number
  /** Bricks whose ball has landed (from judged catches) so far. */
  readonly bricksBroken: number
  readonly totalBricks: number
  readonly wallOffset: number
}

type HookWindow = { __owBounce?: () => BounceSnapshot }

function installHook(read: () => BounceSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owBounce = read
  return () => {
    if (w.__owBounce === read) delete w.__owBounce
  }
}

/** Whether a fruit is caught as far as the picture goes at `t`: the judgement once there is one, before it the live
 *  position at the fruit's time (from T on), `null` while it is still falling. */
function caughtAt(ruleset: BounceRuleset, state: BounceFruitState, reach: number, t: number): boolean | null {
  if (state.result !== null) return state.result === HitResult.Great
  if (t < state.fruit.time) return null
  return catches(ruleset.positionAt(state.fruit.time).x, state.fruit.x, reach)
}

export class BounceRenderer implements ArcadeRenderer {
  private readonly root = new Container({ label: 'arcade-bounce' })
  private readonly backdrop = new Graphics()
  private readonly objects = new Container({ label: 'bounce-objects' })
  private readonly wallLight = new Graphics()
  private readonly wallLayer = new Container({ label: 'bounce-wall' })
  private readonly tickLayer = new Container({ label: 'bounce-ticks' })
  private readonly fruitLayer = new Container({ label: 'bounce-fruits' })
  private readonly ballLayer = new Container({ label: 'bounce-balls' })
  private readonly catcherLayer = new Container({ label: 'bounce-catcher' })
  private readonly fxLayer = new Container({ label: 'bounce-fx' })
  private readonly catcherGlow = new Graphics()
  private readonly catcherBody = new Graphics()
  private shapes: Shapes
  private readonly bricks: SpritePool
  private readonly flashes: SpritePool
  private readonly shards: SpritePool
  private readonly ticks: SpritePool
  private readonly halos: SpritePool
  private readonly fruitRings: SpritePool
  private readonly fruitCores: SpritePool
  private readonly trails: SpritePool
  private readonly balls: SpritePool
  private readonly rings: SpritePool
  private readonly crosses: SpritePool
  private layout: BounceLayout
  private reach = catcherReach(4)
  private chart: BounceChart | null = null
  private times: number[] = []
  private resolves: number[] = []
  private failDrop: { failStartTrackMs: number; terminal: boolean } | null = null
  private lastRuleset: BounceRuleset | null = null
  private lastTrackTimeMs = 0
  private lastCounts = { fruits: 0, balls: 0, bricks: 0 }
  private readonly removeHook: () => void

  private constructor(playfieldRoot: Container, width: number, height: number) {
    this.layout = bounceLayout(width, height, this.reach)
    this.shapes = buildShapes(this.layout)
    this.wallLight.context = this.shapes.wallLight
    this.catcherGlow.context = this.shapes.catcherGlow
    this.catcherBody.context = this.shapes.catcher
    const fruitsBack = new Container({ label: 'bounce-fruit-back' })
    this.bricks = new SpritePool(this.wallLayer, this.shapes.brick)
    this.flashes = new SpritePool(this.wallLayer, this.shapes.flash, true)
    this.shards = new SpritePool(this.wallLayer, this.shapes.shard)
    this.ticks = new SpritePool(this.tickLayer, this.shapes.tick)
    this.halos = new SpritePool(fruitsBack, this.shapes.halo)
    this.fruitRings = new SpritePool(this.fruitLayer, this.shapes.fruitRing)
    this.fruitCores = new SpritePool(this.fruitLayer, this.shapes.fruitCore)
    this.trails = new SpritePool(this.ballLayer, this.shapes.streak)
    this.balls = new SpritePool(this.ballLayer, this.shapes.ball)
    this.rings = new SpritePool(this.fxLayer, this.shapes.ring, true)
    this.crosses = new SpritePool(this.fxLayer, this.shapes.cross)
    this.catcherLayer.addChild(this.catcherGlow, this.catcherBody)
    this.objects.addChild(this.wallLight, this.wallLayer, this.tickLayer, fruitsBack, this.fruitLayer, this.ballLayer)
    this.root.addChild(this.backdrop, this.objects, this.catcherLayer, this.fxLayer)
    playfieldRoot.addChild(this.root)
    this.drawBackdrop()
    this.removeHook = __OW_TEST_HOOKS__ ? installHook(() => this.readout()) : () => undefined
  }

  static async create(playfieldRoot: Container, initialWidth: number, initialHeight: number): Promise<BounceRenderer> {
    return new BounceRenderer(playfieldRoot, initialWidth, initialHeight)
  }

  get currentLayout(): BounceLayout {
    return this.layout
  }

  toModelInput(): null {
    return null
  }

  /** A pure position mode: no button actions. */
  actionAt(): null {
    return null
  }

  /** Any point steers the catcher by its x (clamped into the column), so a drag may leave the canvas. */
  positionAt(canvasX: number): { x: number; y: number } {
    return { x: catcherXAt(this.layout, canvasX), y: 0.5 }
  }

  resize(width: number, height: number): void {
    this.relayout(width, height)
  }

  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    this.failDrop = state
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const r = ruleset as BounceRuleset
    const chart = r.bounceChart
    this.lastRuleset = r
    this.lastTrackTimeMs = trackTimeMs
    if (chart !== this.chart) this.bindChart(chart)
    const drop = this.failDrop
    this.objects.alpha = drop === null ? 1 : failObjectLayerAlpha(trackTimeMs, drop.failStartTrackMs, drop.terminal)
    for (const pool of this.pools()) pool.begin()
    const L = this.layout
    const t = trackTimeMs
    const liveX = r.positionAt(t).x
    let lastCatch = Number.NEGATIVE_INFINITY
    let lastMiss = Number.NEGATIVE_INFINITY
    let fruitsOnScreen = 0
    if (chart !== null) {
      const fruits = r.fruits
      const offset = wallOffset(this.resolves, t)
      this.drawWall(r, chart, fruits, offset, t)
      const lo = upperBound(this.times, t - LIVE_TAIL_MS - 1e-6)
      const hi = upperBound(this.times, t + chart.preemptMs)
      for (let i = lo; i < hi && i < fruits.length; i++) {
        const s = fruits[i]!
        const f = s.fruit
        const T = f.time
        const hue = PALETTE.hues[chart.rows[f.row]!.hue]!
        const caught = caughtAt(r, s, chart.reach, t)
        const fx = fruitCanvasX(L, f.x)
        if (caught === null) {
          fruitsOnScreen++
          this.drawFallingFruit(f.big, hue, fx, fruitCanvasY(L, T, chart.preemptMs, t), t - (T - chart.preemptMs))
          if (T - t < TICK_LEAD_MS) {
            const g = this.ticks.next()
            g.position.set(fx, L.plateY + L.plateH * 0.5)
            g.scale.set(f.big ? 1.4 : 1, 1)
            g.tint = hue
            g.alpha = 0.85 * (1 - (T - t) / TICK_LEAD_MS)
          }
          continue
        }
        const age = t - T
        if (caught) {
          lastCatch = Math.max(lastCatch, T)
          const catchX = s.catchX ?? r.positionAt(T).x
          if (age < CATCH_ABSORB_MS) {
            fruitsOnScreen++
            const p = age / CATCH_ABSORB_MS
            this.drawFruitAt(f.big, hue, fx, L.plateY - L.fruitR * 0.2 * p, 1 + 0.45 * p, 1 - 0.6 * p, 1 - p)
          }
          if (age < CATCH_RING_MS) {
            const g = this.rings.next()
            const p = age / CATCH_RING_MS
            g.position.set(fruitCanvasX(L, catchX), L.plateY)
            g.scale.set((1 + 1.6 * easeOutCubic(p)) * (f.big ? 1.3 : 1), (0.45 + 0.5 * easeOutCubic(p)) * (f.big ? 1.3 : 1))
            g.tint = mix(hue, 0xffffff, 0.35)
            g.alpha = 0.9 * (1 - p)
          }
          if (age < f.flightMs) this.drawBall(f.row, f.brickX, f.flightMs, fruitCanvasX(L, catchX), T, hue, t)
        } else {
          lastMiss = Math.max(lastMiss, T)
          if (age < MISS_FALL_MS) {
            fruitsOnScreen++
            const p = age / MISS_FALL_MS
            this.drawFruitAt(f.big, mix(hue, PALETTE.miss, 0.3 + 0.7 * p), fx, fruitCanvasY(L, T, chart.preemptMs, t), 1, 1, 1 - p)
          }
          if (age < MISS_MARK_MS) {
            const g = this.crosses.next()
            const p = age / MISS_MARK_MS
            g.position.set(fx, L.plateY + L.plateH * 2.6)
            g.scale.set(0.8 + 0.3 * easeOutCubic(Math.min(1, p * 4)))
            g.tint = PALETTE.miss
            g.alpha = p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3
          }
        }
      }
    }
    this.drawCatcher(liveX, t, lastCatch, lastMiss)
    this.lastCounts = { fruits: fruitsOnScreen, balls: this.balls.count, bricks: this.bricks.count }
    for (const pool of this.pools()) pool.end()
  }

  dispose(): void {
    this.removeHook()
    this.root.parent?.removeChild(this.root)
    for (const pool of this.pools()) pool.dispose()
    this.root.destroy({ children: true })
    destroyShapes(this.shapes)
    this.lastRuleset = null
    this.chart = null
  }

  // ---- layout --------------------------------------------------------------------------------------------------------

  private pools(): SpritePool[] {
    return [this.bricks, this.flashes, this.shards, this.ticks, this.halos, this.fruitRings, this.fruitCores, this.trails, this.balls, this.rings, this.crosses]
  }

  private bindChart(chart: BounceChart | null): void {
    this.chart = chart
    this.times = chart === null ? [] : chart.objects.map((f) => f.time)
    this.resolves = chart === null ? [] : chart.rows.map((row) => row.resolveMs)
    this.reach = chart?.reach ?? catcherReach(4)
    this.relayout(this.layout.width, this.layout.height)
  }

  private relayout(width: number, height: number): void {
    this.layout = bounceLayout(width, height, this.reach)
    const old = this.shapes
    this.shapes = buildShapes(this.layout)
    this.bricks.setContext(this.shapes.brick)
    this.flashes.setContext(this.shapes.flash)
    this.shards.setContext(this.shapes.shard)
    this.ticks.setContext(this.shapes.tick)
    this.halos.setContext(this.shapes.halo)
    this.fruitRings.setContext(this.shapes.fruitRing)
    this.fruitCores.setContext(this.shapes.fruitCore)
    this.trails.setContext(this.shapes.streak)
    this.balls.setContext(this.shapes.ball)
    this.rings.setContext(this.shapes.ring)
    this.crosses.setContext(this.shapes.cross)
    this.wallLight.context = this.shapes.wallLight
    this.catcherGlow.context = this.shapes.catcherGlow
    this.catcherBody.context = this.shapes.catcher
    destroyShapes(old)
    this.drawBackdrop()
  }

  /** The static column: void around it, a banded night gradient, column guides, the spawn line and the rail. */
  private drawBackdrop(): void {
    const L = this.layout
    const g = this.backdrop.clear()
    g.rect(0, 0, L.width, L.height).fill(PALETTE.void)
    const bands = 12
    for (let i = 0; i < bands; i++) {
      const y0 = (L.height * i) / bands
      g.rect(L.fieldX, y0, L.fieldW, L.height / bands + 1).fill(mix(PALETTE.fieldTop, PALETTE.fieldBottom, i / (bands - 1)))
    }
    for (let c = 1; c < BRICK_COLUMNS; c++) {
      const x = L.fieldX + (c * L.fieldW) / BRICK_COLUMNS
      g.rect(x - 0.5, L.wallTop, 1, L.plateY - L.wallTop).fill({ color: PALETTE.guide, alpha: 0.035 })
    }
    g.rect(L.fieldX, 0, 1.5, L.height).fill({ color: PALETTE.guide, alpha: 0.22 })
    g.rect(L.fieldX + L.fieldW - 1.5, 0, 1.5, L.height).fill({ color: PALETTE.guide, alpha: 0.22 })
    g.rect(L.fieldX, L.wallTop - L.rowH * 0.25, L.fieldW, 1).fill({ color: PALETTE.guide, alpha: 0.12 })
    g.rect(L.fieldX + L.fieldW * 0.08, L.spawnY, L.fieldW * 0.84, 1).fill({ color: PALETTE.guide, alpha: 0.1 })
    const railY = L.plateY + L.plateH * 0.5
    g.rect(L.innerX - L.plateHalfW, railY - 1, L.innerW + L.plateHalfW * 2, 2).fill({ color: PALETTE.rail, alpha: 0.22 })
    g.rect(L.fieldX, railY + L.plateH * 1.2, L.fieldW, L.height - railY).fill({ color: 0x000000, alpha: 0.18 })
  }

  // ---- drawing -------------------------------------------------------------------------------------------------------

  private drawWall(r: BounceRuleset, chart: BounceChart, fruits: readonly BounceFruitState[], offset: number, t: number): void {
    const L = this.layout
    const rows = chart.rows
    const first = Math.max(0, Math.floor(offset) - 1)
    const last = Math.min(rows.length - 1, Math.ceil(offset) + VISIBLE_ROWS)
    const front = rows[Math.min(rows.length - 1, Math.max(0, Math.round(offset)))]
    this.wallLight.tint = front === undefined ? PALETTE.guide : PALETTE.hues[front.hue]!
    this.wallLight.alpha = front === undefined ? 0 : 1
    for (let g = first; g <= last; g++) {
      const row = rows[g]!
      const slot = g - offset
      const hue = PALETTE.hues[row.hue]!
      const rowAlpha = clamp01(VISIBLE_ROWS - slot)
      const crumble = t >= row.resolveMs ? (t - row.resolveMs) / CRUMBLE_MS : -1
      if (crumble >= 1) continue
      const y = brickCanvasY(L, slot)
      for (const fi of row.fruits) {
        const s = fruits[fi]
        if (s === undefined) continue
        const f = s.fruit
        const x = brickCanvasX(L, f.brickX)
        const caught = caughtAt(r, s, chart.reach, t)
        if (caught === true) {
          const landAt = f.time + f.flightMs
          if (t < landAt) {
            this.drawBrick(x, y, hue, rowAlpha, 1)
            continue
          }
          this.drawShatter(x, brickCanvasY(L, g - wallOffset(this.resolves, landAt)), hue, t - landAt)
          continue
        }
        if (caught === false) {
          if (crumble >= 0) {
            const g2 = this.bricks.next()
            g2.position.set(x, y + crumble * crumble * L.rowH * 1.6)
            g2.rotation = (f.brickX - 0.5) * crumble * 0.9
            g2.scale.set(1 - 0.25 * crumble)
            g2.tint = PALETTE.cracked
            g2.alpha = 0.5 * (1 - crumble)
            continue
          }
          this.drawBrick(x, y, PALETTE.cracked, rowAlpha * 0.6, 1)
          continue
        }
        this.drawBrick(x, y, hue, rowAlpha, 1)
      }
    }
  }

  private drawBrick(x: number, y: number, tint: number, alpha: number, scale: number): void {
    if (alpha <= 0) return
    const g = this.bricks.next()
    g.position.set(x, y)
    g.scale.set(scale)
    g.tint = tint
    g.alpha = alpha
  }

  private drawShatter(x: number, y: number, hue: number, age: number): void {
    if (age >= SHATTER_MS) return
    const L = this.layout
    if (age < BRICK_FLASH_MS) {
      // The impact: the brick flashes white and swells, then is gone.
      const p = age / BRICK_FLASH_MS
      const g = this.flashes.next()
      g.position.set(x, y)
      g.scale.set(1 + 0.25 * easeOutCubic(p), 1 + 0.7 * easeOutCubic(p))
      g.tint = mix(0xffffff, hue, p * 0.5)
      g.alpha = 0.9 * (1 - p * p)
    }
    const p = age / SHATTER_MS
    const travel = easeOutCubic(p)
    const ring = this.rings.next()
    ring.position.set(x, y)
    ring.scale.set((L.brickW / (2 * L.fruitR)) * (0.75 + 0.45 * travel), (L.brickH / (2 * L.fruitR)) * (0.9 + 0.9 * travel))
    ring.tint = hue
    ring.alpha = 0.7 * (1 - p)
    for (const [dx, dy, spin] of SHARD_DIRECTIONS) {
      const g = this.shards.next()
      g.position.set(x + dx * L.brickW * 0.7 * travel, y + dy * L.rowH * 1.3 * travel + p * p * L.rowH * 2.2)
      g.rotation = spin * p * Math.PI
      g.scale.set(1 - 0.45 * p)
      g.tint = mix(hue, 0xffffff, 0.35 * (1 - p))
      g.alpha = 1 - p * p
    }
  }

  private drawFallingFruit(big: boolean, hue: number, x: number, y: number, shownMs: number): void {
    const appear = clamp01(shownMs / FRUIT_FADE_IN_MS)
    const s = 0.7 + 0.3 * easeOutCubic(appear)
    this.drawFruitAt(big, hue, x, y, s, s, appear)
  }

  private drawFruitAt(big: boolean, tint: number, x: number, y: number, sx: number, sy: number, alpha: number): void {
    if (alpha <= 0) return
    const k = big ? 1.3 : 1
    const ring = this.fruitRings.next()
    ring.position.set(x, y)
    ring.scale.set(sx * k, sy * k)
    ring.tint = tint
    ring.alpha = alpha
    const core = this.fruitCores.next()
    core.position.set(x, y)
    core.scale.set(sx * k, sy * k)
    core.tint = PALETTE.core
    core.alpha = alpha
    if (big) {
      const halo = this.halos.next()
      halo.position.set(x, y)
      halo.scale.set(sx, sy)
      halo.tint = tint
      halo.alpha = alpha * 0.45
    }
  }

  private drawBall(row: number, brickX: number, flightMs: number, fromX: number, T: number, hue: number, t: number): void {
    const L = this.layout
    const landAt = T + flightMs
    const toX = brickCanvasX(L, brickX)
    const toY = brickCanvasY(L, row - wallOffset(this.resolves, landAt))
    const fromY = L.plateY - L.ballR
    const at = (time: number): [number, number] => {
      const p = clamp01((time - T) / flightMs)
      return [fromX + (toX - fromX) * p, fromY + (toY - fromY) * p]
    }
    const [x, y] = at(t)
    const [tx, ty] = at(t - STREAK_MS)
    const length = Math.hypot(x - tx, y - ty)
    if (length > 1) {
      const streak = this.trails.next()
      streak.position.set(x, y)
      streak.rotation = Math.atan2(y - ty, x - tx)
      streak.scale.set(length, 1)
      streak.tint = hue
      streak.alpha = 0.7
    }
    const ball = this.balls.next()
    ball.position.set(x, y)
    ball.scale.set(1)
    ball.tint = mix(hue, 0xffffff, 0.55)
    ball.alpha = 1
  }

  private drawCatcher(liveX: number, t: number, lastCatch: number, lastMiss: number): void {
    const L = this.layout
    const flash = Number.isFinite(lastCatch) ? clamp01(1 - (t - lastCatch) / CATCH_FLASH_MS) : 0
    const flinch = Number.isFinite(lastMiss) ? clamp01(1 - (t - lastMiss) / MISS_FLINCH_MS) : 0
    const shake = flinch > 0 ? Math.sin((1 - flinch) * Math.PI * 5) * flinch * L.plateH * 0.6 : 0
    const x = fruitCanvasX(L, liveX) + shake
    this.catcherBody.position.set(x, L.plateY + flash * L.plateH * 0.25)
    this.catcherBody.scale.set(1 + 0.05 * flash, 1 - 0.2 * flash)
    this.catcherBody.tint = mix(mix(PALETTE.catcher, 0xffffff, flash), PALETTE.miss, flinch * 0.7)
    this.catcherGlow.position.set(x, L.plateY)
    this.catcherGlow.scale.set(1 + 0.12 * flash, 1 + 0.4 * flash)
    this.catcherGlow.tint = mix(PALETTE.catcherGlow, PALETTE.miss, flinch)
    this.catcherGlow.alpha = 0.55 + 0.45 * Math.max(flash, flinch)
  }

  // ---- test hook -----------------------------------------------------------------------------------------------------

  /** What the test hook returns (also read by the unit tests). */
  readout(): BounceSnapshot {
    const L = this.layout
    const r = this.lastRuleset
    const t = this.lastTrackTimeMs
    let broken = 0
    for (const s of r?.fruits ?? []) if (s.result === HitResult.Great && t >= s.fruit.time + s.fruit.flightMs) broken++
    const normalisedX = r === null ? 0.5 : r.positionAt(t).x
    return {
      canvas: { width: L.width, height: L.height },
      field: { x: L.fieldX, width: L.fieldW },
      inner: { x: L.innerX, width: L.innerW },
      catcher: { x: fruitCanvasX(L, normalisedX), y: L.plateY, halfWidth: L.plateHalfW, normalisedX },
      trackTimeMs: t,
      fruitsOnScreen: this.lastCounts.fruits,
      ballsInFlight: this.lastCounts.balls,
      bricksOnScreen: this.lastCounts.bricks,
      bricksBroken: broken,
      totalBricks: this.chart?.objects.length ?? 0,
      wallOffset: wallOffset(this.resolves, t),
    }
  }
}
