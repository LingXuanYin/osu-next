// #160 Dash, portrait presentation: the depth runway. Two lanes run from a glowing portal at the vanishing point to the
// runner in the foreground; objects come out of the distance and grow as they approach.
//
// Projection. An object `d = (t_obj - t_now) / DEPTH_PREEMPT_MS` ahead of the runner (d = 0 at the judge line, 1 at the
// spawn distance) is drawn at scale `s(d) = 1 / (1 + DEPTH_K * d)` (true perspective of a camera behind the runner:
// far objects crawl, near ones rush in), at `y(d) = horizonY + (judgeY - horizonY) * s(d)` and at lateral offsets times
// `s(d)` from the centre line. Objects fade in over the farthest 22 % of the distance.
//
// Composition (portrait, e.g. 390 x 844): horizon at 34 % of the height, judge line at 80 %; the road is 88 % of the
// width at the judge line (two lanes of 44 %), so the lanes meet in a point at the portal. Behind: a dusk sky with stars
// and a pink horizon glow, a dark ground with a violet perspective grid. Motion: a stripe across the road on every beat
// (brighter on downbeats) and a light post at both road edges per beat, streaks along rays from the vanishing point; the
// portal pulses on the beat.
//
// Rendering: the backdrop, road, portal and pads are built in `layout()` only. Notes, obstacles, stripes, posts,
// streaks and effects are pooled sprites of cached unit shapes; a frame only sets position, scale, rotation, alpha, tint
// and zIndex (near objects in front). Hold bodies are 4-vertex meshes whose positions are rewritten each frame (a
// perspective trapezoid has no affine transform); nothing is rebuilt per frame.

import { Container, Graphics, GraphicsContext, MeshSimple, Texture } from 'pixi.js'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { DashLane } from './convert.ts'
import {
  barContext,
  barrierContext,
  beatPulse,
  clamp01,
  CRASH_MS,
  crossContext,
  dashObjectOf,
  decorRandom,
  DODGE_MS,
  easeOutCubic,
  easeOutQuad,
  finishedAtMs,
  flameContext,
  GEM_ASPECT,
  gemContext,
  HIT_BURST_MS,
  isHeadHit,
  LiveCursor,
  MISS_MARK_MS,
  MISSED_FADE_MS,
  mixColour,
  PALETTE,
  ringContext,
  runnerContext,
  runnerPose,
  sparkContext,
  shadowContext,
  SpritePool,
  streakContext,
  type DashSnapshot,
  type DashTrackItem,
  type DashView,
  hitRingTint,
  unitShape,
  unitSprite,
} from './dashVisuals.ts'
import type { ObstacleState } from './DashRuleset.ts'

export const DEPTH_PREEMPT_MS = 1100
export const DEPTH_K = 4
export const HORIZON_RATIO = 0.34
export const DEPTH_JUDGE_RATIO = 0.8
/** Objects are drawn until this far past the runner. */
const MIN_DEPTH = -0.1
/** Beat stripes and posts reach further than notes, so the road is striped up to the portal. */
const STRIPE_MAX_DEPTH = 2.6
const FADE_IN_SPAN = 0.22
const STREAK_COUNT = 26
const STREAK_PERIOD_MS = 950
const STAR_COUNT = 70
const GRID_LINES = 9
/** Glider size relative to the lane width. */
const RUNNER_SIZE = 0.34

interface DepthLayout {
  readonly w: number
  readonly h: number
  readonly cx: number
  readonly horizonY: number
  readonly judgeY: number
  readonly roadHalf: number
  readonly laneOffset: number
  readonly laneWidth: number
}

function scaleAt(d: number): number {
  return 1 / (1 + DEPTH_K * d)
}

class HoldMeshPool {
  private readonly items: MeshSimple[] = []
  private readonly layer: Container
  private used = 0

  constructor(layer: Container) {
    this.layer = layer
  }

  begin(): void {
    this.used = 0
  }

  next(): MeshSimple {
    let m = this.items[this.used]
    if (m === undefined) {
      m = new MeshSimple({
        texture: Texture.WHITE,
        vertices: new Float32Array(8),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      })
      this.items.push(m)
      this.layer.addChild(m)
    }
    this.used++
    m.visible = true
    return m
  }

  end(): void {
    for (let i = this.used; i < this.items.length; i++) this.items[i]!.visible = false
  }

  destroy(): void {
    for (const m of this.items) m.destroy()
    this.items.length = 0
  }
}

export class DashDepthView implements DashView {
  readonly root = new Container({ label: 'dash-depth' })
  private readonly world = new Container()
  private readonly backdrop = new Graphics({ label: 'dash-depth-backdrop' })
  private readonly portal = new Container()
  private readonly portalRings = new Graphics()
  private readonly portalArcs = new Graphics()
  private readonly road = new Graphics()
  private readonly groundLayer = new Container()
  private readonly streakLayer = new Container()
  private readonly bodyLayer = new Container({ label: 'dash-depth-bodies' })
  private readonly objectLayer = new Container({ label: 'dash-depth-objects' })
  private readonly padLayer = new Container()
  private readonly padFill: [Graphics, Graphics] = [new Graphics(), new Graphics()]
  private readonly padOutline = new Graphics()
  private readonly fxLayer = new Container()
  private readonly runnerLayer = new Container()
  private readonly flash = new Graphics()

  private readonly contexts: GraphicsContext[] = []
  private readonly gems: [SpritePool, SpritePool]
  private readonly tails: [SpritePool, SpritePool]
  private readonly links: SpritePool
  private readonly barriers: [SpritePool, SpritePool]
  private readonly roadStripes: SpritePool
  private readonly groundStripes: SpritePool
  private readonly posts: [SpritePool, SpritePool]
  private readonly streaks: SpritePool
  private readonly rings: SpritePool
  private readonly crosses: SpritePool
  private readonly sparks: SpritePool
  private readonly holdBodies: HoldMeshPool
  private readonly runner: Container
  private readonly shadow: Container
  trackEnabled = false
  readonly trackItems: DashTrackItem[] = []
  private readonly flame: Container

  private readonly noteCursor = new LiveCursor(finishedAtMs)
  private readonly obstacleCursor = new LiveCursor((o: ObstacleState) => o.resultMs)
  private readonly beatCursor = { index: 0 }
  private readonly pulseCursor = { index: 0 }
  private readonly streakSeeds: Array<{ side: number; lateral: number; height: number; phase: number }> = []
  private layoutState: DepthLayout = { w: 1, h: 1, cx: 0.5, horizonY: 0.34, judgeY: 0.8, roadHalf: 0.4, laneOffset: 0.2, laneWidth: 0.4 }

  constructor() {
    const ctx = (c: GraphicsContext): GraphicsContext => {
      this.contexts.push(c)
      return c
    }
    this.gems = [new SpritePool(this.objectLayer, ctx(gemContext(0))), new SpritePool(this.objectLayer, ctx(gemContext(1)))]
    this.tails = [new SpritePool(this.objectLayer, this.contexts[0]!), new SpritePool(this.objectLayer, this.contexts[1]!)]
    this.links = new SpritePool(this.objectLayer, ctx(barContext(0xffffff, 0.75)))
    this.barriers = [new SpritePool(this.objectLayer, ctx(barrierContext(1))), new SpritePool(this.objectLayer, ctx(barrierContext(-1)))]
    this.roadStripes = new SpritePool(this.groundLayer, ctx(barContext(PALETTE.roadEdge)))
    this.groundStripes = new SpritePool(this.groundLayer, ctx(barContext(PALETTE.grid)))
    this.posts = [new SpritePool(this.groundLayer, ctx(postContext(PALETTE.lane[0]))), new SpritePool(this.groundLayer, ctx(postContext(PALETTE.lane[1])))]
    this.streaks = new SpritePool(this.streakLayer, ctx(streakContext()))
    this.rings = new SpritePool(this.fxLayer, ctx(ringContext()))
    this.crosses = new SpritePool(this.fxLayer, ctx(crossContext()))
    this.sparks = new SpritePool(this.fxLayer, ctx(sparkContext()))
    this.holdBodies = new HoldMeshPool(this.bodyLayer)
    this.flame = unitSprite(ctx(flameContext()))
    this.runner = unitSprite(ctx(runnerContext()))
    this.shadow = unitSprite(ctx(shadowContext()))
    this.objectLayer.sortableChildren = true

    const rnd = decorRandom(0x5eed)
    for (let i = 0; i < STREAK_COUNT; i++) {
      this.streakSeeds.push({ side: i % 2 === 0 ? -1 : 1, lateral: 1.15 + rnd() * 2.4, height: 0.05 + rnd() * 1.5, phase: rnd() })
    }

    this.portal.addChild(this.portalRings, this.portalArcs)
    this.padLayer.addChild(this.padFill[0], this.padFill[1], this.padOutline)
    this.runnerLayer.addChild(this.shadow, this.flame, this.runner)
    this.world.addChild(this.backdrop, this.portal, this.road, this.groundLayer, this.streakLayer, this.padLayer, this.bodyLayer, this.objectLayer, this.runnerLayer, this.fxLayer)
    this.root.addChild(this.world, this.flash)
  }

  layout(width: number, height: number): void {
    const w = Math.max(1, width)
    const h = Math.max(1, height)
    const horizonY = h * HORIZON_RATIO
    const judgeY = h * DEPTH_JUDGE_RATIO
    const roadHalf = Math.min(w * 0.44, (judgeY - horizonY) * 0.9)
    const L: DepthLayout = { w, h, cx: w / 2, horizonY, judgeY, roadHalf, laneOffset: roadHalf / 2, laneWidth: roadHalf }
    this.layoutState = L
    const bottomScale = (h - horizonY) / (judgeY - horizonY)

    // Sky, stars, horizon glow, ground, perspective grid.
    const g = this.backdrop.clear()
    g.rect(0, 0, w, h).fill(PALETTE.void)
    const bands = 10
    for (let i = 0; i < bands; i++) {
      const y0 = (horizonY * i) / bands
      g.rect(0, y0, w, horizonY / bands + 1).fill(mixColour(PALETTE.skyTop, PALETTE.skyLow, i / (bands - 1)))
    }
    const rnd = decorRandom(0x57a5)
    for (let i = 0; i < STAR_COUNT; i++) {
      const sx = rnd() * w
      const sy = rnd() * horizonY * 0.92
      g.circle(sx, sy, 0.6 + rnd() * 1.1).fill({ color: 0xffffff, alpha: 0.25 + rnd() * 0.55 })
    }
    for (let i = 0; i < 6; i++) {
      const band = (horizonY * 0.28 * (i + 1)) / 6
      g.rect(0, horizonY - band, w, band).fill({ color: PALETTE.horizon, alpha: 0.05 })
    }
    g.rect(0, horizonY, w, h - horizonY).fill(PALETTE.ground)
    for (let n = 1; n <= GRID_LINES; n++) {
      const lateral = roadHalf * (1 + n * 0.62)
      for (const side of [-1, 1]) {
        g.moveTo(L.cx, horizonY)
          .lineTo(L.cx + side * lateral * bottomScale, h)
          .stroke({ width: 1, color: PALETTE.grid, alpha: 0.45 - n * 0.03 })
      }
    }
    g.rect(0, horizonY - 1, w, 2).fill({ color: PALETTE.horizon, alpha: 0.7 })

    // Portal at the vanishing point.
    const r = roadHalf * 0.42
    this.portal.position.set(L.cx, horizonY)
    this.portalRings
      .clear()
      .circle(0, 0, r * 1.25)
      .fill({ color: PALETTE.horizon, alpha: 0.1 })
      .circle(0, 0, r)
      .stroke({ width: 3, color: PALETTE.horizon, alpha: 0.75 })
      .circle(0, 0, r * 0.7)
      .stroke({ width: 2, color: PALETTE.runnerTrim, alpha: 0.6 })
      .circle(0, 0, r * 0.42)
      .fill({ color: PALETTE.skyLow, alpha: 0.9 })
      .circle(0, 0, r * 0.42)
      .stroke({ width: 2, color: 0xffffff, alpha: 0.5 })
    this.portalArcs.clear()
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3
      this.portalArcs
        .arc(0, 0, r * 0.86, a, a + 0.9)
        .stroke({ width: 4, color: i === 0 ? PALETTE.lane[0] : i === 1 ? PALETTE.lane[1] : PALETTE.great, alpha: 0.85 })
    }

    // Road: two lane triangles from the vanishing point, edges and centre line, judge line.
    const bl = L.cx - roadHalf * bottomScale
    const br = L.cx + roadHalf * bottomScale
    this.road
      .clear()
      .poly([L.cx, horizonY, br, h, bl, h])
      .fill(PALETTE.road)
      .poly([L.cx, horizonY, L.cx, h, bl, h])
      .fill({ color: PALETTE.lane[0], alpha: 0.06 })
      .poly([L.cx, horizonY, br, h, L.cx, h])
      .fill({ color: PALETTE.lane[1], alpha: 0.06 })
      .moveTo(L.cx, horizonY)
      .lineTo(bl, h)
      .stroke({ width: 3, color: PALETTE.lane[0], alpha: 0.9 })
      .moveTo(L.cx, horizonY)
      .lineTo(br, h)
      .stroke({ width: 3, color: PALETTE.lane[1], alpha: 0.9 })
      .moveTo(L.cx, horizonY)
      .lineTo(L.cx, h)
      .stroke({ width: 1.5, color: PALETTE.roadEdge, alpha: 0.3 })
      .moveTo(L.cx - roadHalf, judgeY)
      .lineTo(L.cx + roadHalf, judgeY)
      .stroke({ width: 2, color: 0xffffff, alpha: 0.55 })

    // Lane pads on the judge line (fill alpha follows the held state).
    const padW = L.laneWidth * 0.84
    const padH = Math.max(10, L.laneWidth * 0.12)
    this.padOutline.clear()
    for (const lane of [0, 1] as const) {
      const x = L.cx + (lane === 0 ? -1 : 1) * L.laneOffset - padW / 2
      this.padFill[lane].clear().roundRect(x, judgeY - padH / 2, padW, padH, padH / 2).fill({ color: PALETTE.lane[lane] })
      this.padOutline.roundRect(x, judgeY - padH / 2, padW, padH, padH / 2).stroke({ width: 2, color: PALETTE.lane[lane], alpha: 0.9 })
    }

    this.flash.clear().rect(0, 0, w, h).fill(PALETTE.miss)
    this.flash.alpha = 0
  }

  get runnerSprite(): Container {
    return this.runner
  }

  judgePoints(): [{ x: number; y: number }, { x: number; y: number }] {
    const L = this.layoutState
    const p0 = this.root.toGlobal({ x: L.cx - L.laneOffset, y: L.judgeY })
    const p1 = this.root.toGlobal({ x: L.cx + L.laneOffset, y: L.judgeY })
    return [{ x: p0.x, y: p0.y }, { x: p1.x, y: p1.y }]
  }

  actionAt(canvasX: number, canvasY: number): 'lane0' | 'lane1' | null {
    const L = this.layoutState
    if (canvasX < 0 || canvasY < 0 || canvasX > L.w || canvasY > L.h) return null
    return canvasX < L.w / 2 ? 'lane0' : 'lane1'
  }

  setObjectAlpha(alpha: number): void {
    this.objectLayer.alpha = alpha
    this.bodyLayer.alpha = alpha
  }

  draw(snapshot: DashSnapshot, trackTimeMs: number): void {
    this.trackItems.length = 0
    const L = this.layoutState
    const t = trackTimeMs
    const yAt = (d: number): number => L.horizonY + (L.judgeY - L.horizonY) * scaleAt(d)
    const xAt = (d: number, lateral: number): number => L.cx + lateral * scaleAt(d)
    const laneLateral = (lane: DashLane): number => (lane === 0 ? -1 : 1) * L.laneOffset
    const depthOf = (time: number): number => (time - t) / DEPTH_PREEMPT_MS
    const fadeIn = (d: number): number => clamp01((1 - d) / FADE_IN_SPAN)
    const gemW = L.laneWidth * 0.62
    const gemH = gemW * GEM_ASPECT

    // Camera shake and red flash after a crash.
    const crashAge = snapshot.lastCrashMs === null ? Number.POSITIVE_INFINITY : t - snapshot.lastCrashMs
    if (crashAge >= 0 && crashAge < CRASH_MS) {
      const k = 1 - crashAge / CRASH_MS
      this.world.position.set(8 * k * Math.sin(crashAge * 0.09), 5 * k * Math.cos(crashAge * 0.13))
      this.flash.alpha = 0.22 * k * k
    } else {
      this.world.position.set(0, 0)
      this.flash.alpha = 0
    }

    const pulse = beatPulse(snapshot.beats, this.pulseCursor, t)
    this.portal.scale.set(1 + 0.08 * pulse)
    this.portalArcs.rotation = t * 0.0006

    // Beat stripes and posts.
    this.roadStripes.begin()
    this.groundStripes.begin()
    this.posts[0].begin()
    this.posts[1].begin()
    const beats = snapshot.beats
    if (this.beatCursor.index > beats.length || (this.beatCursor.index > 0 && depthOf(beats[this.beatCursor.index - 1]!.time) >= MIN_DEPTH)) this.beatCursor.index = 0
    while (this.beatCursor.index < beats.length && depthOf(beats[this.beatCursor.index]!.time) < MIN_DEPTH) this.beatCursor.index++
    for (let i = this.beatCursor.index; i < beats.length; i++) {
      const b = beats[i]!
      const d = depthOf(b.time)
      if (d > STRIPE_MAX_DEPTH) break
      const s = scaleAt(d)
      const y = yAt(d)
      const far = clamp01((STRIPE_MAX_DEPTH - d) / 0.9)
      const rs = this.roadStripes.next()
      rs.position.set(L.cx, y)
      rs.scale.set(2 * L.roadHalf * s, Math.max(1, (b.downbeat ? 7 : 4) * s))
      rs.alpha = (b.downbeat ? 0.75 : 0.35) * far
      const gs = this.groundStripes.next()
      gs.position.set(L.cx, y)
      gs.scale.set(L.w * 1.02, Math.max(1, 2 * s))
      gs.alpha = 0.55 * far
      for (const lane of [0, 1] as const) {
        const p = this.posts[lane].next()
        p.position.set(L.cx + (lane === 0 ? -1 : 1) * L.roadHalf * 1.1 * s, y)
        p.scale.set(L.laneWidth * 0.55 * s)
        p.alpha = far * (b.downbeat ? 1 : 0.55)
      }
    }
    this.roadStripes.end()
    this.groundStripes.end()
    this.posts[0].end()
    this.posts[1].end()

    // Streaks along rays from the vanishing point.
    this.streaks.begin()
    for (const seed of this.streakSeeds) {
      const phase = (t / STREAK_PERIOD_MS + seed.phase) % 1
      const d = STRIPE_MAX_DEPTH * (1 - (phase < 0 ? phase + 1 : phase)) - 0.1
      if (d < MIN_DEPTH) continue
      const s = scaleAt(d)
      const lateral = seed.side * seed.lateral * L.roadHalf
      const lift = seed.height * L.laneWidth
      const x = L.cx + lateral * s
      const y = L.horizonY + ((L.judgeY - L.horizonY) - lift) * s
      const g = this.streaks.next()
      g.position.set(x, y)
      g.rotation = Math.atan2(y - L.horizonY, x - L.cx)
      g.scale.set(L.laneWidth * 0.6 * s, Math.max(1, 2 * s))
      g.alpha = 0.4 * clamp01((STRIPE_MAX_DEPTH - d) / 1.2) * clamp01((d + 0.1) / 0.25)
    }
    this.streaks.end()

    // Pads.
    this.padFill[0].alpha = snapshot.held[0] ? 0.55 : 0.1
    this.padFill[1].alpha = snapshot.held[1] ? 0.55 : 0.1

    // Notes.
    this.gems[0].begin()
    this.gems[1].begin()
    this.tails[0].begin()
    this.tails[1].begin()
    this.links.begin()
    this.barriers[0].begin()
    this.barriers[1].begin()
    this.holdBodies.begin()
    this.rings.begin()
    this.crosses.begin()
    this.sparks.begin()

    const notes = snapshot.notes
    for (let i = this.noteCursor.advance(notes, t); i < notes.length; i++) {
      const o = notes[i]!
      const object = dashObjectOf(o)
      const lane = object.lane
      const lateral = laneLateral(lane)
      const headD = depthOf(object.time)
      if (headD > 1) break
      const bigger = object.accent === 'finish' ? 1.15 : 1

      // Effects of results.
      if (o.headResultMs !== null && o.headResult !== null) this.resultEffect(o.headResult, lane, t - o.headResultMs, gemW, gemH)
      if (o.tailResultMs !== null && o.tailResult !== null) this.resultEffect(o.tailResult, lane, t - o.tailResultMs, gemW * 1.2, gemH)

      if (object.kind === 'hold') {
        const tailD = depthOf(object.endTime)
        const holding = isHeadHit(o) && o.tailResult === null
        const broken = (o.headResult !== null && !isHit(o.headResult)) || (o.tailResult !== null && !isHit(o.tailResult))
        const done = o.tailResult !== null && isHit(o.tailResult)
        if (!done) {
          const brokenAge = broken ? t - (o.tailResultMs ?? o.headResultMs ?? t) : 0
          const alpha = broken ? 0.45 * clamp01(1 - brokenAge / 450) : holding ? 0.9 : 0.75
          const near = Math.max(holding ? 0 : headD, MIN_DEPTH)
          const far = Math.min(tailD, 1)
          if (far > near && alpha > 0) {
            const bw = L.laneWidth * 0.5
            const m = this.holdBodies.next()
            const v = m.vertices
            const sn = scaleAt(near)
            const sf = scaleAt(far)
            v[0] = L.cx + (lateral - bw / 2) * sn
            v[1] = yAt(near)
            v[2] = L.cx + (lateral + bw / 2) * sn
            v[3] = yAt(near)
            v[4] = L.cx + (lateral + bw / 2) * sf
            v[5] = yAt(far)
            v[6] = L.cx + (lateral - bw / 2) * sf
            v[7] = yAt(far)
            m.tint = broken ? PALETTE.missedTint : holding ? PALETTE.laneCore[lane] : PALETTE.lane[lane]
            m.alpha = alpha * fadeIn(near)
          }
          if (!broken && tailD <= 1 && tailD >= MIN_DEPTH) {
            const s = scaleAt(tailD)
            const cap = this.tails[lane].next()
            cap.position.set(xAt(tailD, lateral), yAt(tailD) - gemH * 0.3 * s)
            cap.scale.set(gemW * 0.55 * s)
            cap.alpha = fadeIn(tailD) * 0.9
            cap.zIndex = -tailD
          }
        }
        if (holding) {
          // Head pinned on the judge line, pulsing.
          const g = this.gems[lane].next()
          g.position.set(xAt(0, lateral), L.judgeY - gemH * 0.5)
          g.scale.set(gemW * (1.05 + 0.08 * Math.sin(t * 0.03)))
          g.zIndex = 0.01
          continue
        }
      }

      if (o.headResult !== null && isHit(o.headResult)) continue
      if (headD < MIN_DEPTH) continue
      const missedAge = o.headResult !== null && o.headResultMs !== null ? t - o.headResultMs : null
      const alpha = missedAge === null ? fadeIn(headD) : clamp01(1 - missedAge / MISSED_FADE_MS) * 0.8
      if (alpha <= 0) continue
      const s = scaleAt(headD)
      const g = this.gems[lane].next()
      g.position.set(xAt(headD, lateral), yAt(headD) - gemH * 0.5 * s)
      g.scale.set(gemW * s * bigger)
      g.alpha = alpha
      g.zIndex = -headD
      if (missedAge !== null) g.tint = PALETTE.missedTint
      else if (this.trackEnabled) this.trackItems.push({ kind: object.kind, lane, time: object.time, sprite: g })
      if (object.dual && lane === 0 && missedAge === null) {
        const link = this.links.next()
        link.position.set(L.cx, yAt(headD) - gemH * 0.5 * s)
        link.scale.set(2 * L.laneOffset * s, Math.max(2, gemH * 0.22 * s))
        link.alpha = alpha * 0.8
        link.zIndex = -headD - 0.001
      }
    }

    // Obstacles.
    const obstacles = snapshot.obstacles
    for (let i = this.obstacleCursor.advance(obstacles, t); i < obstacles.length; i++) {
      const o = obstacles[i]!
      const lane = o.object.lane
      const d = depthOf(o.object.time)
      if (d > 1) break
      const age = o.resultMs === null ? null : t - o.resultMs
      const crashed = o.result === HitResult.LargeTickMiss
      if (age !== null && !crashed && age < DODGE_MS) this.dodgeEffect(lane, age, snapshot, t)
      if (age !== null && crashed && age < CRASH_MS) this.crashEffect(lane, age, gemW)
      if (d < MIN_DEPTH && !crashed) continue
      const s = crashed ? scaleAt(0) : scaleAt(d)
      const alpha = crashed ? clamp01(1 - (age ?? 0) / CRASH_MS) : fadeIn(d) * (d < 0 ? 0.7 * clamp01(1 + d / 0.05) : 1)
      if (alpha <= 0) continue
      const b = this.barriers[lane].next()
      if (this.trackEnabled && o.result === null) this.trackItems.push({ kind: 'obstacle', lane, time: o.object.time, sprite: b })
      const grow = crashed ? 1 + 0.35 * easeOutQuad((age ?? 0) / CRASH_MS) : 1
      b.position.set(xAt(crashed ? 0 : d, laneLateral(lane)), yAt(crashed ? 0 : d))
      b.scale.set(L.laneWidth * 0.9 * s * grow)
      b.alpha = alpha
      b.zIndex = crashed ? 0.02 : -d
      if (crashed) b.tint = mixColour(0xffffff, PALETTE.miss, clamp01((age ?? 0) / 120))
    }

    this.gems[0].end()
    this.gems[1].end()
    this.tails[0].end()
    this.tails[1].end()
    this.links.end()
    this.barriers[0].end()
    this.barriers[1].end()
    this.holdBodies.end()
    this.rings.end()
    this.crosses.end()
    this.sparks.end()

    // Runner.
    const pose = runnerPose(snapshot.runner, t)
    const rx = L.cx + (-1 + 2 * pose.position) * L.laneOffset
    // The glider rides just in front of the judge line, its nose on the line: notes meet it without being covered.
    const size = L.laneWidth * RUNNER_SIZE
    const ry = L.judgeY + size * 1.08 + Math.sin(t * 0.011) * 2
    this.runner.position.set(rx, ry)
    this.runner.scale.set(size)
    this.runner.rotation = pose.lean * 0.32
    this.runner.tint = crashAge >= 0 && crashAge < CRASH_MS * 0.7 ? mixColour(0xffffff, PALETTE.miss, 1 - crashAge / (CRASH_MS * 0.7)) : 0xffffff
    this.flame.position.set(rx, ry + size * 0.45)
    this.flame.scale.set(size * 0.9, size * (0.7 + 0.12 * Math.sin(t * 0.05) + 0.35 * pulse))
    this.flame.rotation = this.runner.rotation
    this.shadow.position.set(rx, ry + size * 0.62)
    this.shadow.scale.set(size)
  }

  private resultEffect(result: HitResult, lane: DashLane, age: number, gemW: number, gemH: number): void {
    const L = this.layoutState
    if (age < 0) return
    const x = L.cx + (lane === 0 ? -1 : 1) * L.laneOffset
    const y = L.judgeY - gemH * 0.5
    if (isHit(result)) {
      if (age >= HIT_BURST_MS) return
      const p = age / HIT_BURST_MS
      const ring = this.rings.next()
      // A shockwave lying on the road around the pad (flattened like the ground).
      const r = gemW * (0.42 + 0.3 * easeOutCubic(p))
      ring.position.set(x, L.judgeY)
      ring.scale.set(r, r * 0.32)
      ring.alpha = (1 - p) * (1 - p * 0.5)
      ring.tint = hitRingTint(result, lane)
      return
    }
    if (age >= MISS_MARK_MS) return
    const p = age / MISS_MARK_MS
    const cross = this.crosses.next()
    cross.position.set(x, y + gemW * 0.15 * p)
    cross.scale.set(gemW * 0.16)
    cross.alpha = 1 - p * p
    cross.tint = PALETTE.miss
  }

  private dodgeEffect(lane: DashLane, age: number, snapshot: DashSnapshot, t: number): void {
    const L = this.layoutState
    const p = age / DODGE_MS
    const pose = runnerPose(snapshot.runner, t)
    const rx = L.cx + (-1 + 2 * pose.position) * L.laneOffset
    const side = lane === 0 ? -1 : 1
    for (let k = 0; k < 4; k++) {
      const spark = this.sparks.next()
      const spread = (k - 1.5) * 0.35
      spark.position.set(rx + side * L.laneWidth * (0.18 + 0.4 * easeOutCubic(p)), L.judgeY + L.laneWidth * (RUNNER_SIZE - spread * 0.5) - L.laneWidth * 0.2 * p)
      spark.scale.set(L.laneWidth * 0.05 * (1 - p * 0.5))
      spark.alpha = 1 - p
      spark.tint = PALETTE.dodge
      spark.rotation = p * 2
    }
  }

  private crashEffect(lane: DashLane, age: number, gemW: number): void {
    const L = this.layoutState
    const p = age / CRASH_MS
    const x = L.cx + (lane === 0 ? -1 : 1) * L.laneOffset
    const y = L.judgeY - L.laneWidth * 0.3
    for (let k = 0; k < 7; k++) {
      const a = -Math.PI / 2 + (k - 3) * 0.42
      const spark = this.sparks.next()
      const dist = gemW * 0.9 * easeOutCubic(p)
      spark.position.set(x + Math.cos(a) * dist, y + Math.sin(a) * dist + gemW * 0.4 * p * p)
      spark.scale.set(gemW * 0.07 * (1 - p * 0.6))
      spark.alpha = 1 - p
      spark.tint = k % 2 === 0 ? PALETTE.obstacleLight : PALETTE.obstacle
      spark.rotation = k + p * 4
    }
  }

  dispose(): void {
    this.root.parent?.removeChild(this.root)
    for (const pool of [...this.gems, ...this.tails, this.links, ...this.barriers, this.roadStripes, this.groundStripes, ...this.posts, this.streaks, this.rings, this.crosses, this.sparks]) pool.destroy()
    this.holdBodies.destroy()
    this.root.destroy({ children: true })
    for (const c of this.contexts) c.destroy()
    this.contexts.length = 0
  }
}

/** Light post: a slim pillar from y 0 up to y -1 with a glowing cap, width about 0.08. */
function postContext(colour: number): GraphicsContext {
  return unitShape()
    .rect(-0.03, -1, 0.06, 1)
    .fill({ color: colour, alpha: 0.85 })
    .circle(0, -1, 0.09)
    .fill({ color: colour, alpha: 0.35 })
    .circle(0, -1, 0.045)
    .fill({ color: 0xffffff })
    .done()
}

