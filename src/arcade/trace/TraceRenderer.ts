// #160 Trace: the renderer. Original visuals, drawn with Pixi `Graphics` only (no skin textures, no binary assets).
//
// Composition (portrait frame, 9:16 at most; in landscape and on desktop the frame is centred and the sides are dimmed):
//   - a luminous line flows down the frame towards the strike bar at 80 % of the height. It bends with the source
//     (`TracePath`): node to node with a smoothstep, along the slider path inside a slider hold, coiled inside a spin hold.
//     Small beat dots sit on the line every beat (bigger on the downbeat), so the line itself reads as a metronome;
//   - beat nodes ride the line; a node reaches the bar exactly on its time. The next node to play carries a lock ring
//     that contracts onto it during its last beat, so "when" is readable without counting;
//   - holds are a thick rail along the line from head to tail; while held, the head is pinned to the bar and slides
//     along with the line; spins are star-headed and their rail coils;
//   - the spark where the line crosses the bar is the player's point: it follows the line left and right.
// Feedback: a hit bursts at the bar (ring + shards in the node's colour, bigger for Great), the spark flares; every press
// draws a small ripple at the spark even when it hits nothing; a miss turns the node dull, it sinks past the bar and
// fades, and the bar flashes red. Everything pulses on the beat (line glow, bar glow, spark halo).
//
// Caching: the line (in chunks), the beat dots and every hold rail are built once per chart and layout, in distance space
// (`TraceScroll`), inside one scrolling container. A frame moves that container, toggles chunk / rail visibility, and
// sets position, scale, rotation, alpha and tint of pooled nodes and effects. Nothing is redrawn per frame. Every effect
// is a pure function of the judge state and the time, so seeking backwards or forwards needs no bookkeeping (only the
// press ripples, which are not part of the judge state, are cleared on seek).

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import type { RulesetInputEvent, ModeRuleset } from '../../modes/types.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { LaneObjectState } from '../core/laneJudge.ts'
import type { ArcadeRenderer } from '../core/types.ts'
import { TRACE_ACTION, type TraceObject, type TraceTimingSection } from './convert.ts'
import { TraceBeatClock, TracePath, TraceScroll, traceBeatsBetween } from './geometry.ts'
import type { TraceRuleset } from './TraceRuleset.ts'
import { installTraceHook, type TraceHookSnapshot } from './traceHook.ts'

// ---- palette (original) ---------------------------------------------------------------------------------------------

/** Node / glow colours per palette slot: rose, mint, lilac. */
export const TRACE_PALETTE: readonly number[] = [0xff6f91, 0x5ef2c2, 0xc79bff]
const COLOUR_CORE = 0xfff3e8
const COLOUR_GOLD = 0xffd36e
const COLOUR_DULL = 0x6e5a6a
const COLOUR_FLASH = 0xff4d5e
const COLOUR_MISS_SHARD = 0xb34a5a
const COLOUR_FIELD = 0x0d0a18
const COLOUR_OUTSIDE = 0x000000

// ---- layout ---------------------------------------------------------------------------------------------------------

/** Width / height of the frame at most (portrait 9:16). */
export const TRACE_FRAME_ASPECT = 9 / 16
/** Strike bar height, as a fraction of the canvas height. */
export const TRACE_BAR_RATIO = 0.8
/** Lateral amplitude of the line, as a fraction of the frame width (lateral 1 = this far from the centre). */
const AMPLITUDE_RATIO = 0.36
const NODE_RADIUS_RATIO = 0.045
const NODE_RADIUS_MIN = 9
const NODE_RADIUS_MAX = 26
/** Line chunks: at most this many points per chunk. */
const CHUNK_POINTS = 96
/** Longest line step in pixels (sampling density of the cached line). */
const LINE_STEP_PX = 14

// ---- timing of effects (ms) -----------------------------------------------------------------------------------------

const BURST_MS = 340
const FLASH_DISC_MS = 160
const SHARD_MS = 440
const MISS_FADE_MS = 420
const FLASH_MS = 260
const RIPPLE_MS = 220
const FLARE_MS = 200
/** A finished object stays in the live range this long (longest effect). */
const LINGER_MS = 600
const RIPPLE_SLOTS = 6
/** Presses kept for the test hook. */
const HOOK_PRESSES = 256

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function easeOutCubic(u: number): number {
  const v = 1 - clamp01(u)
  return 1 - v * v * v
}

function mixColour(a: number, b: number, t: number): number {
  const u = clamp01(t)
  const r = Math.round(((a >> 16) & 0xff) * (1 - u) + ((b >> 16) & 0xff) * u)
  const g = Math.round(((a >> 8) & 0xff) * (1 - u) + ((b >> 8) & 0xff) * u)
  const bl = Math.round((a & 0xff) * (1 - u) + (b & 0xff) * u)
  return (r << 16) | (g << 8) | bl
}

const PALETTE_LIGHT = TRACE_PALETTE.map((c) => mixColour(c, 0xffffff, 0.55))

function paletteOf(slot: number): number {
  return TRACE_PALETTE[slot % TRACE_PALETTE.length]!
}

function lightOf(slot: number): number {
  return PALETTE_LIGHT[slot % PALETTE_LIGHT.length]!
}

// ---- shared unit geometry (achromatic: every use is tinted) ---------------------------------------------------------

function starPoints(spikes: number, outer: number, inner: number): number[] {
  const pts: number[] = []
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outer : inner
    const a = (Math.PI * i) / spikes - Math.PI / 2
    pts.push(Math.cos(a) * r, Math.sin(a) * r)
  }
  return pts
}

/** Unit shapes are drawn at this radius and scaled down by it: Pixi tessellates a circle by its drawn radius, so a radius-1
 *  circle scaled up shows its polygon edges. */
const U = 64

interface UnitShapes {
  readonly disc: GraphicsContext
  readonly ring: GraphicsContext
  readonly thinRing: GraphicsContext
  readonly halo: GraphicsContext
  readonly star: GraphicsContext
  readonly shard: GraphicsContext
}

/** A soft radial glow: many thin concentric discs whose alphas add up to a smooth falloff (no gradient texture). */
function haloContext(): GraphicsContext {
  const ctx = new GraphicsContext()
  const rings = 14
  for (let k = 0; k < rings; k++) {
    const r = U * (1 - k / rings)
    ctx.circle(0, 0, r).fill({ color: 0xffffff, alpha: 0.018 + 0.006 * k })
  }
  return ctx
}

function createUnitShapes(): UnitShapes {
  return {
    disc: new GraphicsContext().circle(0, 0, U).fill(0xffffff),
    ring: new GraphicsContext().circle(0, 0, U).stroke({ width: 0.16 * U, color: 0xffffff }),
    thinRing: new GraphicsContext().circle(0, 0, U).stroke({ width: 0.07 * U, color: 0xffffff }),
    halo: haloContext(),
    star: new GraphicsContext().poly(starPoints(4, U, 0.34 * U)).fill(0xffffff),
    shard: new GraphicsContext().poly([0, -U, 0.32 * U, 0, 0, U, -0.32 * U, 0]).fill(0xffffff),
  }
}

/** A pooled beat node: halo, strong-accent outer ring, ring, core disc, spin star. */
class NodeView {
  readonly root = new Container()
  readonly halo: Graphics
  readonly outer: Graphics
  readonly ring: Graphics
  readonly core: Graphics
  readonly star: Graphics

  constructor(shapes: UnitShapes) {
    this.halo = new Graphics(shapes.halo)
    this.outer = new Graphics(shapes.thinRing)
    this.ring = new Graphics(shapes.ring)
    this.core = new Graphics(shapes.disc)
    this.star = new Graphics(shapes.star)
    this.halo.scale.set(2.6)
    this.outer.scale.set(1.5)
    this.core.scale.set(0.56)
    this.star.scale.set(0.95)
    this.halo.blendMode = 'add'
    this.root.addChild(this.halo, this.outer, this.ring, this.core, this.star)
  }
}

interface LineChunk {
  readonly glow: Graphics
  readonly core: Graphics
  /** Distance-space y range (y grows downwards, so `top < bottom`). */
  readonly top: number
  readonly bottom: number
}

interface Rail {
  readonly g: Graphics
}

/** What the renderer built its cached geometry for. */
interface Built {
  readonly objects: readonly TraceObject[]
  readonly width: number
  readonly height: number
  readonly scroll: TraceScroll
  readonly path: TracePath
  readonly beats: TraceBeatClock
  /** `scroll.pos` of every object's head. */
  readonly headPos: Float64Array
  readonly rails: ReadonlyArray<Rail | null>
  readonly chunks: readonly LineChunk[]
}

export class TraceRenderer implements ArcadeRenderer {
  private readonly root = new Container()
  private readonly backdrop = new Graphics()
  private readonly scroller = new Container()
  private readonly glowLayer = new Container()
  private readonly coreLayer = new Container()
  private readonly railLayer = new Container()
  private readonly nodeLayer = new Container()
  private readonly veil = new Graphics()
  private readonly barGlow = new Graphics()
  private readonly barCore = new Graphics()
  private readonly sparkLayer = new Container()
  private readonly sparkHalo: Graphics
  private readonly sparkCore: Graphics
  private readonly lockRing: Graphics
  private readonly fxLayer = new Container()
  private readonly shapes = createUnitShapes()
  private readonly nodePool: NodeView[] = []
  private readonly ringPool: Graphics[] = []
  private readonly shardPool: Graphics[] = []
  private readonly thinRingPool: Graphics[] = []
  private readonly flashPool: Graphics[] = []
  private readonly shownRails: Graphics[] = []
  private readonly ripples: number[] = []

  private width = 0
  private height = 0
  private frameX = 0
  private frameW = 0
  private centerX = 0
  private barY = 0
  private amplitude = 0
  private nodeRadius = 0
  private built: Built | null = null
  private lastObjects: readonly LaneObjectState[] | null = null
  private lastTrackTimeMs = Number.NEGATIVE_INFINITY
  private firstLive = 0
  /** Test hook state: which object each pooled node showed in the last frame, and the presses seen. */
  private readonly nodeIndex: number[] = []
  private readonly hookPresses: number[] = []
  private lastRuleset: TraceRuleset | null = null
  private sparkX = 0
  /** Per-frame counters of the burst pools (reset at the start of `render`). */
  private thinRings = 0
  private flashes = 0
  private readonly removeHook: () => void

  private constructor(playfieldRoot: Container, width: number, height: number) {
    this.root.label = 'arcade-trace'
    this.glowLayer.label = 'trace-line-glow'
    this.coreLayer.label = 'trace-line-core'
    this.railLayer.label = 'trace-rails'
    this.nodeLayer.label = 'trace-nodes'
    this.fxLayer.label = 'trace-fx'
    this.barCore.label = 'trace-bar'
    this.sparkLayer.label = 'trace-spark'
    this.scroller.addChild(this.glowLayer, this.railLayer, this.coreLayer)
    this.sparkHalo = new Graphics(this.shapes.halo)
    this.sparkCore = new Graphics(this.shapes.disc)
    this.sparkLayer.addChild(this.sparkHalo, this.sparkCore)
    this.lockRing = new Graphics(this.shapes.thinRing)
    this.lockRing.label = 'trace-lock'
    this.coreLayer.tint = COLOUR_CORE
    // Light adds up: glows, effects and the spark halo blend additively (neon on a dark field).
    this.glowLayer.blendMode = 'add'
    this.fxLayer.blendMode = 'add'
    this.sparkHalo.blendMode = 'add'
    this.root.addChild(this.backdrop, this.scroller, this.nodeLayer, this.lockRing, this.veil, this.barGlow, this.barCore, this.sparkLayer, this.fxLayer)
    playfieldRoot.addChild(this.root)
    this.resize(width, height)
    this.removeHook = __OW_TEST_HOOKS__ ? installTraceHook(() => this.hookSnapshot()) : () => undefined
  }

  static async create(playfieldRoot: Container, initialWidth: number, initialHeight: number): Promise<TraceRenderer> {
    return new TraceRenderer(playfieldRoot, initialWidth, initialHeight)
  }

  toModelInput(): null {
    return null
  }

  /** The whole canvas is one button (the frame only frames the picture): no aiming, any finger anywhere. */
  actionAt(canvasX: number, canvasY: number): string | null {
    if (canvasX < 0 || canvasY < 0 || canvasX > this.width || canvasY > this.height) return null
    return TRACE_ACTION
  }

  /** Frame geometry in canvas pixels (tests, screenshots). */
  get frame(): { readonly x: number; readonly width: number; readonly barY: number } {
    return { x: this.frameX, width: this.frameW, barY: this.barY }
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    this.frameW = Math.min(width, height * TRACE_FRAME_ASPECT)
    this.frameX = (width - this.frameW) / 2
    this.centerX = width / 2
    this.barY = height * TRACE_BAR_RATIO
    this.amplitude = this.frameW * AMPLITUDE_RATIO
    this.nodeRadius = Math.min(NODE_RADIUS_MAX, Math.max(NODE_RADIUS_MIN, this.frameW * NODE_RADIUS_RATIO))
    this.drawStatic()
    // Geometry depends on the layout: rebuilt on the next frame.
    if (this.built !== null) this.clearBuilt()
  }

  onRulesetInput(event: RulesetInputEvent): void {
    if (event.type !== 'press' || event.blocked === true) return
    if (__OW_TEST_HOOKS__) {
      this.hookPresses.push(event.timeMs)
      if (this.hookPresses.length > HOOK_PRESSES) this.hookPresses.shift()
    }
    this.ripples.push(event.timeMs)
    if (this.ripples.length > RIPPLE_SLOTS) this.ripples.shift()
  }

  onSeek(): void {
    this.ripples.length = 0
    this.firstLive = 0
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const trace = ruleset as TraceRuleset
    this.lastRuleset = trace
    const objects = trace.traceObjects
    const lane = trace.laneObjects
    if (this.built === null || this.built.objects !== objects) this.build(objects, trace.timing)
    const built = this.built!
    if (lane !== this.lastObjects || trackTimeMs < this.lastTrackTimeMs) {
      this.firstLive = 0
      if (trackTimeMs < this.lastTrackTimeMs) this.ripples.length = 0
    }
    this.lastObjects = lane
    this.lastTrackTimeMs = trackTimeMs

    const now = trackTimeMs
    const ppu = this.barY
    const posNow = built.scroll.pos(now)
    const beat = built.beats.beatAt(now)
    const pulse = Math.pow(1 - beat.phase, 2.5) * (beat.downbeat ? 1 : 0.7)

    // Line: one transform, chunk visibility.
    this.scroller.position.set(this.centerX, this.barY + posNow * ppu)
    const viewTop = -this.scroller.position.y - this.nodeRadius * 4
    const viewBottom = this.height - this.scroller.position.y + this.nodeRadius * 4
    for (const c of built.chunks) {
      const visible = c.bottom >= viewTop && c.top <= viewBottom
      c.glow.visible = visible
      c.core.visible = visible
    }
    for (const g of this.shownRails) g.visible = false
    this.shownRails.length = 0

    while (this.firstLive < lane.length && isFinished(lane[this.firstLive]!, now)) this.firstLive++

    let nodes = 0
    let rings = 0
    let shards = 0
    this.thinRings = 0
    this.flashes = 0
    let nextIndex = -1
    let currentColour = objects[Math.min(this.firstLive, Math.max(0, objects.length - 1))]?.colour ?? 0
    let latestFailMs = Number.NEGATIVE_INFINITY
    let latestHitMs = Number.NEGATIVE_INFINITY
    let holding: { readonly o: TraceObject; readonly index: number } | null = null

    for (let i = this.firstLive; i < lane.length; i++) {
      const state = lane[i]!
      const o = objects[i]!
      const headY = this.barY - (built.headPos[i]! - posNow) * ppu
      if (headY < -this.nodeRadius * 4) break
      const x = this.centerX + o.lateral * this.amplitude
      const head = state.headResult
      const hold = o.kind !== 'tap'

      // Rail.
      const rail = built.rails[i]
      if (rail !== null && rail !== undefined && (state.tailResultMs === null || now - state.tailResultMs < MISS_FADE_MS)) {
        const g = rail.g
        g.visible = true
        this.shownRails.push(g)
        const failed = (head !== null && !isHit(head)) || state.tailResult === HitResult.LargeTickMiss
        const active = head !== null && isHit(head) && state.tailResult === null
        if (failed) {
          g.tint = COLOUR_DULL
          g.alpha = 0.5 * (1 - clamp01((now - (state.tailResultMs ?? now)) / MISS_FADE_MS))
        } else if (state.tailResult !== null) {
          g.tint = lightOf(o.colour)
          g.alpha = 1 - clamp01((now - state.tailResultMs!) / MISS_FADE_MS)
        } else {
          g.tint = active ? lightOf(o.colour) : paletteOf(o.colour)
          g.alpha = active ? 0.95 + 0.05 * pulse : 0.7
        }
      }

      if (head === null) {
        // Waiting node.
        if (nextIndex < 0) {
          nextIndex = i
          currentColour = o.colour
        }
        const v = this.acquireNode(nodes++, i)
        this.placeNode(v, o, x, headY, 1, 1, false, now)
        if (i === nextIndex) {
          const lead = clamp01((o.time - now) / beat.beatLength)
          this.lockRing.visible = true
          this.lockRing.position.set(x, headY)
          this.lockRing.scale.set((this.nodeRadius * (1.2 + 1.8 * lead)) / U)
          this.lockRing.alpha = 0.2 + 0.8 * (1 - lead)
          this.lockRing.tint = o.strong ? COLOUR_GOLD : lightOf(o.colour)
        }
        continue
      }

      const hit = isHit(head)
      if (!hit) {
        // Missed head: dull node sinks past the bar and fades.
        const age = now - state.headResultMs!
        latestFailMs = Math.max(latestFailMs, state.headResultMs!)
        ;[rings, shards] = this.missBurst(rings, shards, x, state.headResultMs!, now, i)
        if (age < MISS_FADE_MS) {
          const v = this.acquireNode(nodes++, i)
          this.placeNode(v, o, x, headY + age * 0.08, 1 - 0.35 * clamp01(age / MISS_FADE_MS), 1 - clamp01(age / MISS_FADE_MS), true, now)
        }
        continue
      }

      // Hit head: burst at the bar.
      latestHitMs = Math.max(latestHitMs, state.headResultMs!)
      const great = head === HitResult.Great
      ;[rings, shards] = this.burst(rings, shards, x, this.barY, state.headResultMs!, now, o.colour, great ? 1 : 0.7, great ? 8 : 5, i, o.strong)

      if (!hold) continue
      if (state.tailResult === null) {
        // Holding: the head rides the bar along the line.
        holding = { o, index: i }
        currentColour = o.colour
        const lateral = built.path.lateralAt(Math.min(Math.max(now, o.time), o.endTime))
        const v = this.acquireNode(nodes++, i)
        this.placeNode(v, o, this.centerX + lateral * this.amplitude, this.barY, 1.12 + 0.1 * pulse, 1, false, now)
        v.halo.alpha = 1
        continue
      }
      const tailX = this.centerX + built.path.lateralAt(o.endTime) * this.amplitude
      if (state.tailResult === HitResult.LargeTickHit) {
        latestHitMs = Math.max(latestHitMs, state.tailResultMs!)
        ;[rings, shards] = this.burst(rings, shards, tailX, this.barY, state.tailResultMs!, now, o.colour, 0.85, 6, i + 0.5, false)
      } else {
        // Released early: the head drops off the bar.
        latestFailMs = Math.max(latestFailMs, state.tailResultMs!)
        const age = now - state.tailResultMs!
        const lateral = built.path.lateralAt(Math.min(Math.max(state.tailResultMs!, o.time), o.endTime))
        ;[rings, shards] = this.missBurst(rings, shards, this.centerX + lateral * this.amplitude, state.tailResultMs!, now, i + 0.5)
        if (age < MISS_FADE_MS) {
          const v = this.acquireNode(nodes++, i)
          this.placeNode(v, o, this.centerX + lateral * this.amplitude, this.barY + age * 0.12, 1 - 0.35 * clamp01(age / MISS_FADE_MS), 1 - clamp01(age / MISS_FADE_MS), true, now)
        }
      }
    }
    if (nextIndex < 0) this.lockRing.visible = false
    for (let i = nodes; i < this.nodePool.length; i++) this.nodePool[i]!.root.visible = false
    this.nodeIndex.length = nodes

    // Press ripples at the spark.
    const sparkX = this.centerX + built.path.lateralAt(now) * this.amplitude
    this.sparkX = sparkX
    for (const at of this.ripples) {
      const age = now - at
      if (age < 0 || age >= RIPPLE_MS) continue
      const g = this.acquireRing(rings++)
      const u = age / RIPPLE_MS
      g.position.set(sparkX, this.barY)
      g.scale.set((this.nodeRadius * (0.7 + 1.3 * easeOutCubic(u))) / U)
      g.alpha = 0.55 * (1 - u)
      g.tint = 0xffffff
      g.rotation = 0
    }
    for (let i = rings; i < this.ringPool.length; i++) this.ringPool[i]!.visible = false
    for (let i = shards; i < this.shardPool.length; i++) this.shardPool[i]!.visible = false
    for (let i = this.thinRings; i < this.thinRingPool.length; i++) this.thinRingPool[i]!.visible = false
    for (let i = this.flashes; i < this.flashPool.length; i++) this.flashPool[i]!.visible = false

    // Bar, glow, spark.
    const hue = paletteOf(currentColour)
    const flash = 1 - clamp01((now - latestFailMs) / FLASH_MS)
    const flare = 1 - clamp01((now - latestHitMs) / FLARE_MS)
    this.glowLayer.tint = hue
    this.glowLayer.alpha = 0.55 + 0.45 * pulse
    this.barGlow.tint = flash > 0 ? mixColour(hue, COLOUR_FLASH, flash) : hue
    this.barGlow.alpha = 0.45 + 0.35 * pulse + 0.4 * Math.max(flash, flare)
    this.barCore.tint = flash > 0 ? mixColour(COLOUR_CORE, COLOUR_FLASH, flash) : COLOUR_CORE
    this.sparkLayer.position.set(sparkX, this.barY)
    const held = trace.isHeld
    const sparkScale = 1 + 0.25 * pulse + 0.6 * flare + (holding !== null && held ? 0.35 : 0)
    this.sparkHalo.scale.set((this.nodeRadius * 2.4 * sparkScale) / U)
    this.sparkHalo.tint = hue
    this.sparkCore.scale.set((this.nodeRadius * 0.42 * (1 + 0.3 * flare)) / U)
    this.sparkCore.tint = flash > 0 ? mixColour(0xffffff, COLOUR_FLASH, flash) : mixColour(0xffffff, hue, 0.25)
  }

  dispose(): void {
    this.removeHook()
    this.lastRuleset = null
    this.clearBuilt()
    this.root.parent?.removeChild(this.root)
    this.nodePool.length = 0
    this.ringPool.length = 0
    this.shardPool.length = 0
    this.thinRingPool.length = 0
    this.flashPool.length = 0
    this.shownRails.length = 0
    this.root.destroy({ children: true })
    for (const ctx of Object.values(this.shapes)) ctx.destroy()
  }

  private hookSnapshot(): TraceHookSnapshot {
    const objects = this.built?.objects ?? []
    const lane = this.lastRuleset?.laneObjects ?? []
    return {
      canvas: { width: this.width, height: this.height },
      frame: this.frame,
      trackTimeMs: this.lastTrackTimeMs,
      spark: { x: this.sparkX, y: this.barY },
      nodes: this.nodeIndex.map((index, k) => {
        const v = this.nodePool[k]!.root
        return { index, time: objects[index]?.time ?? Number.NaN, x: v.position.x, y: v.position.y, alpha: v.alpha }
      }),
      presses: this.hookPresses.slice(),
      objects: lane.map((o) => [o.target.time, o.target.endTime, o.headResult, o.tailResult] as const),
    }
  }

  // ---- static parts --------------------------------------------------------------------------------------------------

  private drawStatic(): void {
    const { width: w, height: h, frameX: fx, frameW: fw, barY } = this
    const b = this.backdrop.clear()
    if (fx > 0.5) {
      b.rect(0, 0, fx, h).fill({ color: COLOUR_OUTSIDE, alpha: 0.6 })
      b.rect(fx + fw, 0, w - fx - fw, h).fill({ color: COLOUR_OUTSIDE, alpha: 0.6 })
    }
    b.rect(fx, 0, fw, h).fill({ color: COLOUR_FIELD, alpha: 0.9 })
    // A faint glow pool under the bar.
    for (let k = 0; k < 6; k++) {
      const r = fw * (0.55 - k * 0.07)
      b.ellipse(this.centerX, barY, r, r * 0.42).fill({ color: 0x2a1840, alpha: 0.12 })
    }
    // Side guides at the edge of the lateral range.
    const guide = this.amplitude * 1.12
    b.rect(this.centerX - guide - 0.5, 0, 1, h).fill({ color: 0xffffff, alpha: 0.05 })
    b.rect(this.centerX + guide - 0.5, 0, 1, h).fill({ color: 0xffffff, alpha: 0.05 })
    if (fx > 0.5) {
      b.rect(fx - 1, 0, 1, h).fill({ color: 0xffffff, alpha: 0.18 })
      b.rect(fx + fw, 0, 1, h).fill({ color: 0xffffff, alpha: 0.18 })
    }

    // Veils: the line emerges from darkness at the top and fades into the past below the bar.
    const v = this.veil.clear()
    // Bands meet exactly (no overlap, no gap): overlapping translucent bands would stripe the line passing under them.
    const steps = 32
    const topBand = h * 0.16
    for (let k = 0; k < steps; k++) {
      const y0 = (topBand * k) / steps
      const y1 = (topBand * (k + 1)) / steps
      v.rect(fx, y0, fw, y1 - y0).fill({ color: COLOUR_FIELD, alpha: 0.92 * (1 - k / steps) })
    }
    const belowTop = barY + 6
    const below = h - belowTop
    for (let k = 0; k < steps; k++) {
      const y0 = belowTop + (below * k) / steps
      const y1 = belowTop + (below * (k + 1)) / steps
      v.rect(fx, y0, fw, y1 - y0).fill({ color: COLOUR_FIELD, alpha: 0.55 + 0.4 * (k / (steps - 1)) })
    }

    const bandH = Math.max(10, this.nodeRadius * 1.1)
    this.barGlow.clear()
    for (let k = 0; k < 4; k++) {
      const half = bandH * (1 - k * 0.22)
      this.barGlow.rect(fx, barY - half, fw, half * 2).fill({ color: 0xffffff, alpha: 0.07 })
    }
    this.barCore.clear().rect(fx, barY - 1.25, fw, 2.5).fill(0xffffff)
    // End caps.
    this.barCore.rect(fx + 2, barY - 6, 2, 12).fill(0xffffff).rect(fx + fw - 4, barY - 6, 2, 12).fill(0xffffff)
  }

  // ---- cached geometry -----------------------------------------------------------------------------------------------

  private build(objects: readonly TraceObject[], timing: readonly TraceTimingSection[]): void {
    this.clearBuilt()
    const scroll = new TraceScroll(timing)
    const path = new TracePath(objects)
    const ppu = this.barY
    const amp = this.amplitude
    const yOf = (t: number): number => -scroll.pos(t) * ppu
    const xOf = (t: number): number => path.lateralAt(t) * amp
    const headPos = new Float64Array(objects.length)
    objects.forEach((o, i) => {
      headPos[i] = scroll.pos(o.time)
    })

    const chunks: LineChunk[] = []
    const rails: Array<Rail | null> = []
    const stepMs = (LINE_STEP_PX / Math.max(1, ppu)) * 800
    const lineWidth = Math.max(2, this.nodeRadius * 0.16)
    if (objects.length > 0) {
      const first = objects[0]!
      const last = objects[objects.length - 1]!
      const from = first.time - scroll.preemptAt(first.time) * 2
      const to = last.endTime + scroll.preemptAt(last.endTime) * 2
      const times = path.sampleTimes(from, to, stepMs)
      const beatTimes = traceBeatsBetween(timing, from, to)
      let beatCursor = 0
      for (let start = 0; start < times.length - 1; start += CHUNK_POINTS - 1) {
        const end = Math.min(times.length - 1, start + CHUNK_POINTS - 1)
        const glow = new Graphics()
        const core = new Graphics()
        let top = Number.POSITIVE_INFINITY
        let bottom = Number.NEGATIVE_INFINITY
        const trace = (g: Graphics): void => {
          g.moveTo(xOf(times[start]!), yOf(times[start]!))
          for (let k = start + 1; k <= end; k++) g.lineTo(xOf(times[k]!), yOf(times[k]!))
        }
        for (let k = start; k <= end; k++) {
          const y = yOf(times[k]!)
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
        }
        trace(glow)
        glow.stroke({ width: lineWidth * 7, color: 0xffffff, alpha: 0.07, cap: 'butt', join: 'round' })
        trace(glow)
        glow.stroke({ width: lineWidth * 3.2, color: 0xffffff, alpha: 0.14, cap: 'butt', join: 'round' })
        trace(core)
        core.stroke({ width: lineWidth, color: 0xffffff, alpha: 0.92, cap: 'butt', join: 'round' })
        // Beat dots on this stretch of line.
        const tEnd = times[end]!
        while (beatCursor < beatTimes.length && beatTimes[beatCursor]!.time <= tEnd) {
          const b = beatTimes[beatCursor++]!
          if (b.time < times[start]!) continue
          core.circle(xOf(b.time), yOf(b.time), b.downbeat ? lineWidth * 2.2 : lineWidth * 1.3).fill({ color: 0xffffff, alpha: b.downbeat ? 0.85 : 0.55 })
        }
        this.glowLayer.addChild(glow)
        this.coreLayer.addChild(core)
        chunks.push({ glow, core, top: top - lineWidth * 4, bottom: bottom + lineWidth * 4 })
      }

      const railWidth = this.nodeRadius * 0.95
      for (const o of objects) {
        if (o.kind === 'tap') {
          rails.push(null)
          continue
        }
        const g = new Graphics()
        const ts = path.sampleTimes(o.time, o.endTime, stepMs)
        const draw = (): void => {
          g.moveTo(xOf(ts[0]!), yOf(ts[0]!))
          for (let k = 1; k < ts.length; k++) g.lineTo(xOf(ts[k]!), yOf(ts[k]!))
        }
        draw()
        g.stroke({ width: railWidth, color: 0xffffff, alpha: 0.28, cap: 'round', join: 'round' })
        draw()
        g.stroke({ width: railWidth * 0.34, color: 0xffffff, alpha: 1, cap: 'round', join: 'round' })
        g.visible = false
        this.railLayer.addChild(g)
        rails.push({ g })
      }
    }

    this.built = {
      objects,
      width: this.width,
      height: this.height,
      scroll,
      path,
      beats: new TraceBeatClock(timing),
      headPos,
      rails,
      chunks,
    }
    this.firstLive = 0
  }

  private clearBuilt(): void {
    for (const layer of [this.glowLayer, this.coreLayer, this.railLayer]) {
      for (const child of layer.removeChildren()) child.destroy()
    }
    this.shownRails.length = 0
    this.built = null
  }

  // ---- pools ---------------------------------------------------------------------------------------------------------

  private acquireNode(index: number, objectIndex: number): NodeView {
    this.nodeIndex[index] = objectIndex
    let v = this.nodePool[index]
    if (v === undefined) {
      v = new NodeView(this.shapes)
      this.nodePool.push(v)
      this.nodeLayer.addChild(v.root)
    }
    v.root.visible = true
    return v
  }

  private acquireRing(index: number): Graphics {
    let g = this.ringPool[index]
    if (g === undefined) {
      g = new Graphics(this.shapes.ring)
      this.ringPool.push(g)
      this.fxLayer.addChild(g)
    }
    g.visible = true
    return g
  }

  private acquireFrom(pool: Graphics[], index: number, shape: GraphicsContext): Graphics {
    let g = pool[index]
    if (g === undefined) {
      g = new Graphics(shape)
      pool.push(g)
      this.fxLayer.addChild(g)
    }
    g.visible = true
    return g
  }

  private acquireShard(index: number): Graphics {
    let g = this.shardPool[index]
    if (g === undefined) {
      g = new Graphics(this.shapes.shard)
      this.shardPool.push(g)
      this.fxLayer.addChild(g)
    }
    g.visible = true
    return g
  }

  private placeNode(v: NodeView, o: TraceObject, x: number, y: number, scale: number, alpha: number, dull: boolean, now: number): void {
    const hue = dull ? COLOUR_DULL : paletteOf(o.colour)
    const light = dull ? COLOUR_DULL : lightOf(o.colour)
    const r = this.nodeRadius * (o.strong ? 1.3 : 1) * scale
    v.root.position.set(x, y)
    v.root.scale.set(r / U)
    v.root.alpha = alpha
    v.halo.tint = hue
    v.halo.alpha = dull ? 0.3 : 0.85
    v.ring.tint = hue
    v.outer.visible = o.strong
    v.outer.tint = dull ? COLOUR_DULL : COLOUR_GOLD
    const spin = o.kind === 'spin'
    v.core.visible = !spin
    v.star.visible = spin
    v.core.tint = light
    v.star.tint = light
    v.star.rotation = spin ? now / 260 : 0
  }

  /** A miss at the bar: a red ring that barely opens and four dull shards dropping out of it. */
  private missBurst(rings: number, shards: number, x: number, atMs: number, now: number, seed: number): [number, number] {
    const age = now - atMs
    if (age < 0 || age >= MISS_FADE_MS) return [rings, shards]
    const u = age / MISS_FADE_MS
    const r = this.nodeRadius
    const g = this.acquireRing(rings++)
    g.position.set(x, this.barY)
    g.scale.set((r * (1.1 + 0.7 * easeOutCubic(u))) / U)
    g.alpha = 0.95 * (1 - u)
    g.tint = COLOUR_FLASH
    g.rotation = 0
    const offset = (seed * 0.618034) % 1
    for (let k = 0; k < 4; k++) {
      const angle = Math.PI * (0.15 + 0.7 * ((k + offset) / 4))
      const t = age / 1000
      const shard = this.acquireShard(shards++)
      shard.position.set(x + Math.cos(angle) * r * 4 * t * 3, this.barY + Math.sin(angle) * r * 3 * t * 3 + 900 * t * t)
      shard.rotation = angle + Math.PI / 2
      shard.scale.set((r * 0.26) / U, (r * 0.42) / U)
      shard.alpha = 1 - u
      shard.tint = COLOUR_MISS_SHARD
    }
    return [rings, shards]
  }

  /** Ring and shards of a hit at `(x, y)` that happened at `atMs`. `seed` varies the shard angles per object. */
  private burst(rings: number, shards: number, x: number, y: number, atMs: number, now: number, colour: number, size: number, count: number, seed: number, strong: boolean): [number, number] {
    const age = now - atMs
    if (age < 0 || age >= Math.max(BURST_MS, SHARD_MS)) return [rings, shards]
    const r = this.nodeRadius * (strong ? 1.3 : 1)
    const hue = strong ? COLOUR_GOLD : paletteOf(colour)
    if (age < FLASH_DISC_MS) {
      // A short bright flash where the node met the bar.
      const u = age / FLASH_DISC_MS
      const f = this.acquireFrom(this.flashPool, this.flashes++, this.shapes.halo)
      f.position.set(x, y)
      f.scale.set((r * (1.6 + 0.8 * u) * (0.6 + 0.4 * size)) / U)
      f.alpha = (1 - u) * size
      f.tint = mixColour(hue, 0xffffff, 0.5)
    }
    if (age < BURST_MS) {
      const u = age / BURST_MS
      const g = this.acquireFrom(this.thinRingPool, this.thinRings++, this.shapes.thinRing)
      g.position.set(x, y)
      g.scale.set((r * (1 + 2.6 * size * easeOutCubic(u))) / U)
      g.alpha = 1 - u * u
      g.tint = hue
      g.rotation = 0
    }
    if (age < SHARD_MS) {
      const u = age / SHARD_MS
      const offset = (seed * 0.618034) % 1
      const reach = r * (1.2 + 3.6 * size * easeOutCubic(u))
      for (let k = 0; k < count; k++) {
        const angle = ((k + offset) / count) * Math.PI * 2
        const g = this.acquireShard(shards++)
        g.position.set(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach * 0.8)
        g.rotation = angle + Math.PI / 2
        g.scale.set((r * 0.32 * (1 - 0.6 * u)) / U, (r * 0.55 * (1 - 0.5 * u)) / U)
        g.alpha = 1 - u
        g.tint = k % 2 === 0 ? paletteOf(colour) : 0xffffff
      }
    }
    return [rings, shards]
  }
}

function isFinished(o: LaneObjectState, trackTimeMs: number): boolean {
  const doneMs = o.target.hold ? o.tailResultMs : o.headResultMs
  return doneMs !== null && trackTimeMs - doneMs > LINGER_MS
}
