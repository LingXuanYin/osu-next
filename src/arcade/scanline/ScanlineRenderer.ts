// #160 Scanline renderer. Original look, Pixi `Graphics` only (no skin textures, nothing under `src/skin/`).
//
// Composition. A 2:1 playfield box letterboxed into the canvas (`fitPlayfield`): on a landscape phone it fills the
// height, on a desktop it fills the width, in portrait it is a landscape frame in the middle of the screen (the shell's
// mode banner asks to rotate). Inside: a faint oscilloscope grid, beat ticks on the top and bottom edges marking where
// the line will be on each beat of the current sweep, the scanline (a phosphor-lime core in a soft glow, with an
// afterglow trail behind it that grows from the edge it last turned at), and the objects:
//   - Click: a cyan disc with a ring; an approach ring closes onto it during the pre-display.
//   - Hold: an amber disc with a ribbon to where the line will leave it; while held the ribbon fills behind the line.
//   - Drag: a fuchsia diamond, a chain line through small diamond nodes; nodes flash when the finger is on them.
// A touch halo marks the tracked position while the action is held.
//
// Timing of the motion. Pre-display: the object fades in over the first half of its pre-display (one beat), the approach
// ring closes linearly over the whole of it. Hit: the body vanishes into a ring burst (240 ms, ease-out cubic) and a
// four-point spark (160 ms); great hits flash the line. Miss: the body greys and sinks (320 ms) under a red cross
// (380 ms). The line glow pulses on every beat (decay 110 ms), stronger on downbeats.
//
// Palette (original): ink-green field 0x050c0b, grid 0x15342e, phosphor-lime line 0xc6ff3a, cyan clicks 0x35e8ff, amber
// holds 0xffb43a, fuchsia drags 0xf04bff, lime-white great 0xf4ffdc, pale-gold ok 0xffe9a8, red miss 0xff3b4a.
//
// Geometry is cached: unit `GraphicsContext`s are built once per renderer, the grid / trail / line / ticks once per
// layout, a drag's chain once per drag and layout. A frame only changes position, scale, alpha, tint and visibility.
// Every visual is derived from the judge state and the track time, so a seek needs no bookkeeping.

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import { failObjectLayerAlpha } from '../../modes/shared/failDrop.ts'
import type { ModeRuleset, RulesetInputEvent } from '../../modes/types.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { LaneObjectState } from '../core/laneJudge.ts'
import type { ArcadeRenderer } from '../core/types.ts'
import { SCANLINE_ACTION, type ScanlineObject } from './convert.ts'
import { fitPlayfield, LINE_MAX_X, LINE_MIN_X, lineXOf, type PlayfieldBox } from './layout.ts'
import { installScanlineHook, type ScanlineHookSnapshot } from './scanlineHook.ts'
import { NODE_JUDGE_DELAY_MS, nodeDistance, type NodeState } from './ScanlineJudge.ts'
import type { ScanlineRuleset } from './ScanlineRuleset.ts'
import { beatAt, directionAt, lineProgressAt, sweepAt, timeOfSweep, type ScanTiming } from './timing.ts'

export const SCANLINE_PALETTE = {
  outside: 0x020504,
  field: 0x050c0b,
  grid: 0x15342e,
  edge: 0x2b6b5d,
  line: 0xc6ff3a,
  lineCore: 0xf4ffdc,
  click: 0x35e8ff,
  hold: 0xffb43a,
  drag: 0xf04bff,
  great: 0xf4ffdc,
  ok: 0xffe9a8,
  miss: 0xff3b4a,
  dull: 0x3d4a47,
} as const

/** Sizes in box heights. */
export const HEAD_RADIUS = 0.05
export const NODE_RADIUS = 0.024
const RIBBON_HALF = 0.022
const CHAIN_WIDTH = 0.012
const HALO_RADIUS = 0.075

export const HIT_BURST_MS = 240
const SPARK_MS = 160
const FLASH_MS = 110
export const MISS_FADE_MS = 320
const MISS_MARK_MS = 380
const LINE_FLASH_MS = 160
const BEAT_PULSE_DECAY_MS = 110
/** An object stays on the live list this long after its last result (longest feedback above). */
const LIVE_TAIL_MS = 420
const TRAIL_SLICES = 14
/** Trail length as a fraction of the line's sweep width. */
const TRAIL_LENGTH = 0.16

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

function easeOutCubic(p: number): number {
  const q = 1 - clamp01(p)
  return 1 - q * q * q
}

/** Radius the round shapes are built at: circles are tessellated for this size, so scaled-up rings stay round. A shape
 *  of radius r is drawn with scale `r / SHAPE_UNIT`. */
const SHAPE_UNIT = 64

/** Unit shapes (radius `SHAPE_UNIT`, white: tinted per frame; `rect` is 1 x 1). Built once per renderer. */
function buildShapes(): Record<'disc' | 'ring' | 'thinRing' | 'diamond' | 'rect' | 'cross' | 'spark', GraphicsContext> {
  const U = SHAPE_UNIT
  const scaled = (points: readonly number[]): number[] => points.map((v) => v * U)
  return {
    disc: new GraphicsContext().circle(0, 0, U).fill(0xffffff),
    ring: new GraphicsContext().circle(0, 0, U).stroke({ width: 0.16 * U, color: 0xffffff }),
    thinRing: new GraphicsContext().circle(0, 0, U).stroke({ width: 0.07 * U, color: 0xffffff }),
    diamond: new GraphicsContext().poly(scaled([0, -1, 1, 0, 0, 1, -1, 0])).fill(0xffffff),
    rect: new GraphicsContext().rect(0, 0, 1, 1).fill(0xffffff),
    cross: new GraphicsContext()
      .poly(scaled([-1, -0.78, -0.78, -1, 1, 0.78, 0.78, 1]))
      .fill(0xffffff)
      .poly(scaled([1, -0.78, 0.78, -1, -1, 0.78, -0.78, 1]))
      .fill(0xffffff),
    spark: new GraphicsContext().poly(scaled([0, -1, 0.22, -0.22, 1, 0, 0.22, 0.22, 0, 1, -0.22, 0.22, -1, 0, -0.22, -0.22])).fill(0xffffff),
  }
}

/** Sets a round shape's radius (`SHAPE_UNIT` geometry). */
function setRadius(g: Graphics, r: number): void {
  g.scale.set(r / SHAPE_UNIT)
}

function mixColour(a: number, b: number, f: number): number {
  const ch = (shift: number): number => Math.round(((a >> shift) & 0xff) * (1 - f) + ((b >> shift) & 0xff) * f)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

/** Pooled `Graphics` sharing one context. `begin()` each frame, `next()` per use, `end()` hides the unused rest. */
class Pool {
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
    g.rotation = 0
    return g
  }

  end(): void {
    for (let i = this.used; i < this.items.length; i++) this.items[i]!.visible = false
  }

  /** Items in use this frame (hook). */
  active(): readonly Graphics[] {
    return this.items.slice(0, this.used)
  }

  dispose(): void {
    for (const g of this.items) g.destroy()
    this.items.length = 0
  }
}

export class ScanlineRenderer implements ArcadeRenderer {
  private readonly root = new Container({ label: 'arcade-scanline' })
  private readonly backdrop = new Graphics({ label: 'scanline-backdrop' })
  private readonly tickLayer = new Container({ label: 'scanline-ticks' })
  private readonly objectLayer = new Container({ label: 'scanline-objects' })
  private readonly ribbonLayer = new Container({ label: 'scanline-ribbons' })
  private readonly chainLayer = new Container({ label: 'scanline-chains' })
  private readonly nodeLayer = new Container({ label: 'scanline-nodes' })
  private readonly headLayer = new Container({ label: 'scanline-heads' })
  private readonly effectLayer = new Container({ label: 'scanline-effects' })
  private readonly trail = new Container({ label: 'scanline-trail' })
  private readonly lineRoot = new Container({ label: 'scanline-line' })
  private readonly lineGlow = new Graphics()
  private readonly lineCore = new Graphics()
  private readonly frameEdge = new Graphics({ label: 'scanline-edge' })
  private readonly shapes = buildShapes()

  private readonly ticks: Pool
  private readonly ribbons: Pool
  private readonly fills: Pool
  private readonly nodeBodies: Pool
  private readonly approaches: Pool
  private readonly clickBodies: Pool
  private readonly holdBodies: Pool
  private readonly dragBodies: Pool
  private readonly cores: Pool
  private readonly bursts: Pool
  private readonly flashes: Pool
  private readonly sparks: Pool
  private readonly crosses: Pool
  private readonly halo: Graphics
  /** Chain geometry per drag (chart index), built when the drag first shows, dropped when it is done or on resize. */
  private readonly chains = new Map<number, Graphics>()

  private width = 0
  private height = 0
  private playBox: PlayfieldBox = { x: 0, y: 0, width: 1, height: 1 }
  private failDrop: { failStartTrackMs: number; terminal: boolean } | null = null
  private lastObjects: readonly ScanlineObject[] | null = null
  private lastTrackTimeMs = Number.NEGATIVE_INFINITY
  private firstLive = 0
  private lastRuleset: ScanlineRuleset | null = null
  private lastLine = { x: 0, direction: 1 as 1 | -1, sweep: 0 }
  private readonly presses: number[] = []
  private readonly drawnHeads: Array<{ index: number; g: Graphics }> = []
  private readonly removeHook: () => void

  private constructor(playfieldRoot: Container, width: number, height: number) {
    this.ticks = new Pool(this.tickLayer, this.shapes.rect)
    this.ribbons = new Pool(this.ribbonLayer, this.shapes.rect)
    this.fills = new Pool(this.ribbonLayer, this.shapes.rect)
    this.nodeBodies = new Pool(this.nodeLayer, this.shapes.diamond)
    this.approaches = new Pool(this.headLayer, this.shapes.thinRing)
    this.clickBodies = new Pool(this.headLayer, this.shapes.disc)
    this.holdBodies = new Pool(this.headLayer, this.shapes.disc)
    this.dragBodies = new Pool(this.headLayer, this.shapes.diamond)
    this.cores = new Pool(this.headLayer, this.shapes.ring)
    this.flashes = new Pool(this.effectLayer, this.shapes.disc)
    this.bursts = new Pool(this.effectLayer, this.shapes.ring)
    this.sparks = new Pool(this.effectLayer, this.shapes.spark)
    this.crosses = new Pool(this.effectLayer, this.shapes.cross)
    this.halo = new Graphics({ context: this.shapes.thinRing, label: 'scanline-halo' })
    this.lineRoot.addChild(this.lineGlow, this.lineCore)
    // Light adds up on the dark field: the glow, the afterglow and the hit feedback blend additively.
    this.lineGlow.blendMode = 'add'
    this.trail.blendMode = 'add'
    this.effectLayer.blendMode = 'add'
    this.objectLayer.addChild(this.ribbonLayer, this.chainLayer, this.nodeLayer, this.headLayer)
    this.root.addChild(this.backdrop, this.tickLayer, this.trail, this.objectLayer, this.lineRoot, this.effectLayer, this.halo, this.frameEdge)
    playfieldRoot.addChild(this.root)
    this.resize(width, height)
    this.removeHook = __OW_TEST_HOOKS__ ? installScanlineHook(() => this.hookSnapshot()) : () => undefined
  }

  static async create(playfieldRoot: Container, initialWidth: number, initialHeight: number): Promise<ScanlineRenderer> {
    return new ScanlineRenderer(playfieldRoot, initialWidth, initialHeight)
  }

  /** The playfield box in canvas pixels. */
  get box(): PlayfieldBox {
    return this.playBox
  }

  toModelInput(): null {
    return null
  }

  /** Every point of the canvas presses the action (a click counts anywhere, see `ScanlineJudge.ts`). */
  actionAt(canvasX: number, canvasY: number): string | null {
    if (canvasX < 0 || canvasY < 0 || canvasX > this.width || canvasY > this.height) return null
    return SCANLINE_ACTION
  }

  /** Canvas pixel to playfield coordinates, clamped into the box (a drag may leave it, or the canvas). */
  positionAt(canvasX: number, canvasY: number): { x: number; y: number } {
    const b = this.playBox
    return { x: clamp01((canvasX - b.x) / b.width), y: clamp01((canvasY - b.y) / b.height) }
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    const b = fitPlayfield(width, height)
    this.playBox = b
    const u = b.height

    const g = this.backdrop.clear()
    g.rect(0, 0, width, height).fill(SCANLINE_PALETTE.outside)
    g.rect(b.x, b.y, b.width, b.height).fill(SCANLINE_PALETTE.field)
    // Grid: eighths across the sweep, quarters down; the sweep edges a little brighter.
    for (let k = 0; k <= 8; k++) {
      const x = b.x + b.width * lineXOf(k / 8)
      g.rect(x - 0.5, b.y, 1, b.height).fill({ color: SCANLINE_PALETTE.grid, alpha: k === 0 || k === 8 ? 0.9 : k % 2 === 0 ? 0.55 : 0.3 })
    }
    for (let k = 1; k < 4; k++) g.rect(b.x, b.y + (b.height * k) / 4 - 0.5, b.width, 1).fill({ color: SCANLINE_PALETTE.grid, alpha: 0.35 })
    // Low vignette bands at the top and bottom of the box.
    for (let k = 0; k < 6; k++) {
      const h = u * 0.02
      g.rect(b.x, b.y + k * h, b.width, h).fill({ color: 0x000000, alpha: 0.22 - k * 0.035 })
      g.rect(b.x, b.y + b.height - (k + 1) * h, b.width, h).fill({ color: 0x000000, alpha: 0.22 - k * 0.035 })
    }

    this.frameEdge.clear().rect(b.x + 0.5, b.y + 0.5, b.width - 1, b.height - 1).stroke({ width: 1, color: SCANLINE_PALETTE.edge, alpha: 0.8 })

    // Line: glow and core, from the box top to its bottom, centred on x = 0 (moved per frame).
    const glowHalf = Math.max(6, u * 0.035)
    this.lineGlow.clear()
    for (let k = 4; k >= 1; k--) this.lineGlow.rect((-glowHalf * k) / 4, b.y, (glowHalf * k) / 2, b.height).fill({ color: 0xffffff, alpha: 0.07 })
    const coreHalf = Math.max(1, u * 0.0045)
    this.lineCore.clear().rect(-coreHalf, b.y, coreHalf * 2, b.height).fill(0xffffff)
    this.lineCore.poly([0, b.y + u * 0.035, -u * 0.018, b.y, u * 0.018, b.y]).fill(0xffffff)
    this.lineCore.poly([0, b.y + b.height - u * 0.035, -u * 0.018, b.y + b.height, u * 0.018, b.y + b.height]).fill(0xffffff)
    this.lineGlow.tint = SCANLINE_PALETTE.line
    this.lineCore.tint = SCANLINE_PALETTE.lineCore

    // Trail: slices fading away from the line towards +x (flipped by the direction per frame).
    this.trail.removeChildren().forEach((c) => c.destroy())
    const trailGraphics = new Graphics()
    const sliceWidth = 1 / TRAIL_SLICES
    for (let k = 0; k < TRAIL_SLICES; k++) {
      const alpha = 0.16 * (1 - k / TRAIL_SLICES) ** 1.6
      trailGraphics.rect(k * sliceWidth, b.y, sliceWidth + 0.001, b.height).fill({ color: 0xffffff, alpha })
    }
    trailGraphics.tint = SCANLINE_PALETTE.line
    this.trail.addChild(trailGraphics)

    for (const chain of this.chains.values()) chain.destroy()
    this.chains.clear()
    this.chainLayer.position.set(b.x, b.y)
  }

  onRulesetInput(event: RulesetInputEvent): void {
    if (event.type !== 'press') return
    this.presses.push(event.timeMs)
    if (this.presses.length > 256) this.presses.shift()
  }

  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    this.failDrop = state
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const r = ruleset as ScanlineRuleset
    this.lastRuleset = r
    const timing = r.timing
    const objects = r.scanObjects
    const lane = r.laneObjects
    const nodeStates = r.nodeStates
    const t = trackTimeMs
    if (objects !== this.lastObjects || t < this.lastTrackTimeMs) {
      this.firstLive = 0
      for (const chain of this.chains.values()) chain.destroy()
      this.chains.clear()
    }
    this.lastObjects = objects
    this.lastTrackTimeMs = t
    const drop = this.failDrop
    this.objectLayer.alpha = drop === null ? 1 : failObjectLayerAlpha(t, drop.failStartTrackMs, drop.terminal)

    const b = this.playBox
    const u = b.height
    const X = (x: number): number => b.x + x * b.width
    const Y = (y: number): number => b.y + y * b.height

    for (const pool of [this.ticks, this.ribbons, this.fills, this.nodeBodies, this.approaches, this.clickBodies, this.holdBodies, this.dragBodies, this.cores, this.flashes, this.bursts, this.sparks, this.crosses]) pool.begin()
    this.drawnHeads.length = 0

    // ---- the line ----
    let lastGreatMs = Number.NEGATIVE_INFINITY
    if (timing !== null) this.drawLine(timing, t, X)

    // ---- objects ----
    while (this.firstLive < objects.length && isFinished(objects[this.firstLive]!, lane[this.firstLive], nodeStates[this.firstLive], t)) {
      this.chains.get(this.firstLive)?.destroy()
      this.chains.delete(this.firstLive)
      this.firstLive++
    }
    const livePosition = r.positionAt(t)
    const held = r.isHeld
    for (let i = this.firstLive; i < objects.length; i++) {
      const o = objects[i]!
      if (o.time - o.preemptMs > t) break
      const state = lane[i]
      if (state === undefined) continue
      const nodes = nodeStates[i] ?? []
      if (isFinished(o, state, nodes, t)) {
        this.chains.get(i)?.destroy()
        this.chains.delete(i)
        continue
      }
      const appear = easeOutCubic((t - (o.time - o.preemptMs)) / (o.preemptMs * 0.5))
      const colour = o.kind === 'click' ? SCANLINE_PALETTE.click : o.kind === 'hold' ? SCANLINE_PALETTE.hold : SCANLINE_PALETTE.drag
      const radius = HEAD_RADIUS * u * (o.strong ? 1.18 : 1)
      const hx = X(o.x)
      const hy = Y(o.y)
      const head = state.headResult
      const headMs = state.headResultMs

      if (o.kind === 'hold') this.drawHold(o, state, t, appear, X, Y, u)
      if (o.kind === 'drag') this.drawDrag(i, o, nodes, t, appear, X, Y, u, held, livePosition)

      if (head === null) {
        // Approach ring closing onto the head over the whole pre-display.
        const remaining = clamp01((o.time - t) / o.preemptMs)
        const ring = this.approaches.next()
        ring.position.set(hx, hy)
        setRadius(ring, radius * (1 + 1.6 * remaining))
        ring.tint = colour
        ring.alpha = appear * 0.85
        const body = (o.kind === 'click' ? this.clickBodies : o.kind === 'hold' ? this.holdBodies : this.dragBodies).next()
        body.position.set(hx, hy)
        setRadius(body, o.kind === 'drag' ? radius * 1.15 : radius)
        body.tint = colour
        body.alpha = appear
        const core = this.cores.next()
        core.position.set(hx, hy)
        setRadius(core, radius * 0.55)
        core.tint = SCANLINE_PALETTE.lineCore
        core.alpha = appear
        this.drawnHeads.push({ index: i, g: body })
      } else if (headMs !== null) {
        if (isHit(head)) {
          if (head === HitResult.Great) lastGreatMs = Math.max(lastGreatMs, headMs)
          this.burst(hx, hy, radius, t - headMs, head === HitResult.Great ? mixColour(colour, 0xffffff, 0.45) : SCANLINE_PALETTE.ok)
        } else {
          this.missed(o.kind === 'click' ? this.clickBodies : o.kind === 'hold' ? this.holdBodies : this.dragBodies, hx, hy, radius, t - headMs, u)
        }
      }
    }

    // Great hits flash the line.
    const flash = Math.exp(-Math.max(0, t - lastGreatMs) / LINE_FLASH_MS)
    this.lineGlow.alpha = Math.min(1, this.lineGlow.alpha + 0.5 * flash)

    // ---- touch halo ----
    this.halo.visible = held
    if (held) {
      this.halo.position.set(X(livePosition.x), Y(livePosition.y))
      setRadius(this.halo, HALO_RADIUS * u)
      this.halo.tint = SCANLINE_PALETTE.lineCore
      this.halo.alpha = 0.75
    }

    for (const pool of [this.ticks, this.ribbons, this.fills, this.nodeBodies, this.approaches, this.clickBodies, this.holdBodies, this.dragBodies, this.cores, this.flashes, this.bursts, this.sparks, this.crosses]) pool.end()
  }

  dispose(): void {
    this.removeHook()
    this.lastRuleset = null
    for (const chain of this.chains.values()) chain.destroy()
    this.chains.clear()
    for (const pool of [this.ticks, this.ribbons, this.fills, this.nodeBodies, this.approaches, this.clickBodies, this.holdBodies, this.dragBodies, this.cores, this.flashes, this.bursts, this.sparks, this.crosses]) pool.dispose()
    this.root.parent?.removeChild(this.root)
    this.root.destroy({ children: true })
    for (const ctx of Object.values(this.shapes)) ctx.destroy()
  }

  // ---- parts -------------------------------------------------------------------------------------------------------

  private drawLine(timing: ScanTiming, t: number, X: (x: number) => number): void {
    const b = this.playBox
    const u = b.height
    const sweep = sweepAt(timing, t)
    const direction = directionAt(timing, t)
    const lx = X(lineXOf(lineProgressAt(timing, t)))
    this.lineRoot.position.x = lx
    const beat = beatAt(timing, t)
    const pulse = Math.exp(-(beat.frac * beat.beatLength) / BEAT_PULSE_DECAY_MS) * (beat.downbeat ? 1 : 0.6)
    this.lineGlow.alpha = 0.55 + 0.45 * pulse
    this.lineGlow.scale.x = 1 + 0.5 * pulse
    this.lastLine = { x: lx, direction, sweep }

    // Afterglow trail behind the line, never longer than the distance from the edge it turned at.
    const sweepWidth = b.width * (LINE_MAX_X - LINE_MIN_X)
    const travelled = (sweep - Math.floor(sweep)) * sweepWidth
    this.trail.position.x = lx
    this.trail.scale.x = -direction * Math.min(TRAIL_LENGTH * sweepWidth, travelled)
    this.trail.alpha = 0.7 + 0.3 * pulse

    // Beat ticks of the current sweep on the top and bottom edges.
    const n = Math.floor(sweep)
    const startMs = timeOfSweep(timing, n)
    const endMs = timeOfSweep(timing, n + 1)
    const first = beatAt(timing, startMs)
    let beatIndex = first.frac < 1e-6 ? first.index : first.index + 1
    const sectionStart = startMs - (first.index + first.frac) * first.beatLength
    for (let k = 0; k < 40; k++) {
      const bt = sectionStart + beatIndex * first.beatLength
      if (bt > endMs + 0.5) break
      beatIndex++
      const x = X(lineXOf(lineProgressAt(timing, bt)))
      const passed = bt <= t
      const down = beatAt(timing, bt).downbeat
      const len = u * (down ? 0.05 : 0.028)
      const w = Math.max(1.5, u * (down ? 0.006 : 0.004))
      for (const top of [true, false]) {
        const tick = this.ticks.next()
        tick.position.set(x - w / 2, top ? b.y : b.y + b.height - len)
        tick.scale.set(w, len)
        tick.tint = passed ? SCANLINE_PALETTE.grid : SCANLINE_PALETTE.line
        tick.alpha = passed ? 0.9 : down ? 0.85 : 0.5
      }
    }
  }

  private drawHold(o: ScanlineObject, state: LaneObjectState, t: number, appear: number, X: (x: number) => number, Y: (y: number) => number, u: number): void {
    const x0 = X(Math.min(o.x, o.endX))
    const x1 = X(Math.max(o.x, o.endX))
    const y = Y(o.y)
    const half = RIBBON_HALF * u
    const tailDone = state.tailResult !== null && state.tailResultMs !== null
    const broken = state.tailResult === HitResult.LargeTickMiss || (state.headResult !== null && !isHit(state.headResult))
    const fade = tailDone ? clamp01(1 - (t - state.tailResultMs!) / MISS_FADE_MS) : 1
    const ribbon = this.ribbons.next()
    ribbon.position.set(x0, y - half)
    ribbon.scale.set(Math.max(1, x1 - x0), half * 2)
    ribbon.tint = broken ? SCANLINE_PALETTE.dull : SCANLINE_PALETTE.hold
    ribbon.alpha = appear * 0.35 * fade
    // Fill behind the line while the hold is being held.
    if (state.headResult !== null && isHit(state.headResult) && !broken) {
      const progress = clamp01((t - o.time) / Math.max(1, o.endTime - o.time))
      const fx = X(o.x + (o.endX - o.x) * progress)
      const fill = this.fills.next()
      fill.position.set(Math.min(X(o.x), fx), y - half * 0.6)
      fill.scale.set(Math.max(1, Math.abs(fx - X(o.x))), half * 1.2)
      fill.tint = SCANLINE_PALETTE.hold
      fill.alpha = 0.9 * fade
      if (!tailDone) {
        const rider = this.cores.next()
        rider.position.set(fx, y)
        setRadius(rider, HEAD_RADIUS * u * (0.8 + 0.15 * Math.sin(t / 45)))
        rider.tint = SCANLINE_PALETTE.hold
        rider.alpha = 1
      }
    }
    // Tail cap.
    const cap = this.cores.next()
    cap.position.set(X(o.endX), y)
    setRadius(cap, HEAD_RADIUS * u * 0.6)
    cap.tint = broken ? SCANLINE_PALETTE.dull : SCANLINE_PALETTE.hold
    cap.alpha = appear * fade
    if (state.tailResult === HitResult.LargeTickHit && state.tailResultMs !== null) this.burst(X(o.endX), y, HEAD_RADIUS * u, t - state.tailResultMs, mixColour(SCANLINE_PALETTE.hold, 0xffffff, 0.45))
  }

  private drawDrag(
    index: number,
    o: ScanlineObject,
    nodes: readonly NodeState[],
    t: number,
    appear: number,
    X: (x: number) => number,
    Y: (y: number) => number,
    u: number,
    held: boolean,
    live: { x: number; y: number },
  ): void {
    let chain = this.chains.get(index)
    if (chain === undefined) {
      chain = new Graphics()
      const b = this.playBox
      const pts = [o, ...o.nodes].flatMap((p) => [p.x * b.width, p.y * b.height])
      chain.poly(pts, false).stroke({ width: CHAIN_WIDTH * u * 3.2, color: 0xffffff, alpha: 0.18, cap: 'round', join: 'round' })
      chain.poly(pts, false).stroke({ width: CHAIN_WIDTH * u, color: 0xffffff, alpha: 0.85, cap: 'round', join: 'round' })
      chain.tint = SCANLINE_PALETTE.drag
      this.chainLayer.addChild(chain)
      this.chains.set(index, chain)
    }
    const lastNode = nodes[nodes.length - 1]
    const doneMs = lastNode?.result !== null && lastNode !== undefined ? lastNode.node.time + NODE_JUDGE_DELAY_MS : null
    chain.alpha = appear * 0.8 * (doneMs === null ? 1 : clamp01(1 - (t - doneMs) / MISS_FADE_MS))
    // The lead: where the finger should be now, riding the chain with the line.
    if (t >= o.time && t <= o.endTime) {
      let a: { time: number; x: number; y: number } = o
      for (const n of o.nodes) {
        if (n.time >= t) {
          const f = (t - a.time) / Math.max(1, n.time - a.time)
          const lead = this.cores.next()
          lead.position.set(X(a.x + (n.x - a.x) * f), Y(a.y + (n.y - a.y) * f))
          setRadius(lead, HEAD_RADIUS * u * 0.75)
          lead.tint = SCANLINE_PALETTE.drag
          lead.alpha = 1
          break
        }
        a = n
      }
    }
    for (const n of nodes) {
      const nx = X(n.node.x)
      const ny = Y(n.node.y)
      const size = NODE_RADIUS * u
      if (n.result === null) {
        const body = this.nodeBodies.next()
        body.position.set(nx, ny)
        const caught = t >= n.node.time && held && nodeDistance(n.node, live) <= 1
        setRadius(body, caught ? size * 1.5 : size)
        body.tint = caught ? SCANLINE_PALETTE.great : SCANLINE_PALETTE.drag
        body.alpha = appear
      } else if (n.result === HitResult.LargeTickHit) {
        this.burst(nx, ny, size * 1.6, t - n.node.time, mixColour(SCANLINE_PALETTE.drag, 0xffffff, 0.45), false)
      } else {
        this.missed(this.nodeBodies, nx, ny, size, t - (n.node.time + NODE_JUDGE_DELAY_MS), u)
      }
    }
  }

  /** Hit feedback: a white flash disc (110 ms), a ring in the object's colour (lightened) opening to 2.4 radii (240 ms,
   *  ease-out cubic), and a four-point spark (160 ms). Drawn additively. */
  private burst(x: number, y: number, radius: number, ageMs: number, tint: number, spark = true): void {
    if (ageMs < 0 || ageMs > HIT_BURST_MS) return
    const p = ageMs / HIT_BURST_MS
    if (ageMs <= FLASH_MS) {
      const f = ageMs / FLASH_MS
      const flash = this.flashes.next()
      flash.position.set(x, y)
      setRadius(flash, radius * (1.05 + 0.3 * f))
      flash.tint = 0xffffff
      flash.alpha = 0.75 * (1 - f)
    }
    const ring = this.bursts.next()
    ring.position.set(x, y)
    setRadius(ring, radius * (1 + 1.4 * easeOutCubic(p)))
    ring.tint = tint
    ring.alpha = (1 - p) * (1 - p)
    if (!spark || ageMs > SPARK_MS) return
    const q = ageMs / SPARK_MS
    const s = this.sparks.next()
    s.position.set(x, y)
    s.rotation = Math.PI / 4 + q * 0.6
    setRadius(s, radius * (1.7 - 0.9 * q))
    s.tint = tint
    s.alpha = 1 - q
  }

  /** Miss feedback: the body greys and sinks (320 ms); a red cross pops (1.3 -> 1) and fades (380 ms). */
  private missed(pool: Pool, x: number, y: number, radius: number, ageMs: number, u: number): void {
    if (ageMs < 0) return
    if (ageMs <= MISS_FADE_MS) {
      const p = ageMs / MISS_FADE_MS
      const body = pool.next()
      body.position.set(x, y + u * 0.04 * easeOutCubic(p))
      setRadius(body, radius * (1 - 0.25 * p))
      body.tint = SCANLINE_PALETTE.dull
      body.alpha = 1 - p
    }
    if (ageMs <= MISS_MARK_MS) {
      const q = ageMs / MISS_MARK_MS
      const cross = this.crosses.next()
      cross.position.set(x, y)
      setRadius(cross, Math.max(radius, HEAD_RADIUS * u * 0.6) * 0.75 * (1.3 - 0.3 * easeOutCubic(q * 3)))
      cross.tint = SCANLINE_PALETTE.miss
      cross.alpha = 1 - q * q
    }
  }

  /** `__owArcadeScanline` reading (test hooks only). */
  private hookSnapshot(): ScanlineHookSnapshot {
    const b = this.playBox
    const r = this.lastRuleset
    const objects = r?.scanObjects ?? []
    const lane = r?.laneObjects ?? []
    const nodeStates = r?.nodeStates ?? []
    const X = (x: number): number => b.x + x * b.width
    const Y = (y: number): number => b.y + y * b.height
    const pos = r?.positionAt(this.lastTrackTimeMs) ?? { x: 0.5, y: 0.5 }
    return {
      canvas: { width: this.width, height: this.height },
      box: { x: b.x, y: b.y, width: b.width, height: b.height },
      trackTimeMs: this.lastTrackTimeMs,
      line: { x: this.lineRoot.getGlobalPosition().x, direction: this.lastLine.direction, sweep: this.lastLine.sweep },
      held: r?.isHeld ?? false,
      position: { x: X(pos.x), y: Y(pos.y) },
      drawn: this.drawnHeads.map(({ index, g }) => {
        const p = g.getGlobalPosition()
        return { index, x: p.x, y: p.y, alpha: g.alpha }
      }),
      presses: [...this.presses],
      objects: objects.map((o, i) => ({
        kind: o.kind,
        time: o.time,
        endTime: o.endTime,
        x: X(o.x),
        y: Y(o.y),
        head: lane[i]?.headResult ?? null,
        tail: lane[i]?.tailResult ?? null,
        nodes: (nodeStates[i] ?? []).map((n) => [n.node.time, X(n.node.x), Y(n.node.y), n.result] as const),
      })),
    }
  }
}

/** All results in and the last feedback over. */
function isFinished(o: ScanlineObject, state: LaneObjectState | undefined, nodes: readonly NodeState[] | undefined, t: number): boolean {
  if (state === undefined || state.headResultMs === null) return false
  let lastMs = state.headResultMs
  if (o.kind === 'hold') {
    if (state.tailResultMs === null) return false
    lastMs = Math.max(lastMs, state.tailResultMs)
  }
  for (const n of nodes ?? []) {
    if (n.result === null) return false
    lastMs = Math.max(lastMs, n.node.time + NODE_JUDGE_DELAY_MS)
  }
  return t - lastMs > LIVE_TAIL_MS
}
