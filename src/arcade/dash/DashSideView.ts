// #160 Dash, landscape presentation: the side scroller. Two horizontal tracks (lane 0 upper, lane 1 lower) scroll from
// right to left past the runner near the left edge.
//
// Scroll. An object is at `x = judgeX + (t_obj - t_now) * pxPerMs`, with `pxPerMs` such that it crosses from just off
// the right edge to the judge line in `SIDE_PREEMPT_MS`.
//
// Composition (landscape, e.g. 844 x 390): the two tracks are centred on the middle of the screen (the touch split is
// the same line), each `laneH` tall (20 % of the height at most); the judge line at 18 % of the width. Behind: the dusk
// sky with stars and a pink horizon line above the tracks, a far skyline (5 % of the note speed) and light posts in the
// middle distance (35 %) for parallax, a dark ground below. Motion: a vertical tick across both tracks on every beat
// (brighter on downbeats), horizontal speed streaks faster than the notes.
//
// Rendering as in the depth view: backdrop, skyline, posts, tracks and receptors are built in `layout()`; everything
// else is pooled sprites of cached unit shapes, and a frame only changes transforms, alpha and tint. Hold bodies here
// are plain rectangles (a scaled unit shape).

import { Container, Graphics, GraphicsContext } from 'pixi.js'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { DashLane } from './convert.ts'
import {
  barContext,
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
  HIT_BURST_MS,
  isHeadHit,
  LiveCursor,
  MISS_MARK_MS,
  MISSED_FADE_MS,
  mixColour,
  orbContext,
  PALETTE,
  ringContext,
  runnerContext,
  runnerPose,
  spanContext,
  sparkContext,
  sideBarrierContext,
  SpritePool,
  streakContext,
  type DashSnapshot,
  type DashTrackItem,
  type DashView,
  hitRingTint,
  unitSprite,
} from './dashVisuals.ts'
import type { ObstacleState } from './DashRuleset.ts'

export const SIDE_PREEMPT_MS = 1300
const STREAK_COUNT = 20
const STAR_COUNT = 60
const SKYLINE_SPEED = 0.05
const POST_SPEED = 0.35
const STREAK_SPEED = 1.7

interface SideLayout {
  readonly w: number
  readonly h: number
  readonly judgeX: number
  readonly laneY: readonly [number, number]
  readonly laneH: number
  readonly horizonY: number
  readonly pxPerMs: number
  readonly postSpacing: number
}

export class DashSideView implements DashView {
  readonly root = new Container({ label: 'dash-side' })
  private readonly world = new Container()
  private readonly backdrop = new Graphics({ label: 'dash-side-backdrop' })
  private readonly skyline = new Graphics()
  private readonly postsFar = new Graphics()
  private readonly tracks = new Graphics()
  private readonly tickLayer = new Container()
  private readonly streakLayer = new Container()
  private readonly receptorFill: [Graphics, Graphics] = [new Graphics(), new Graphics()]
  private readonly receptorRing = new Graphics()
  private readonly bodyLayer = new Container({ label: 'dash-side-bodies' })
  private readonly objectLayer = new Container({ label: 'dash-side-objects' })
  private readonly fxLayer = new Container()
  private readonly runnerLayer = new Container()
  private readonly flash = new Graphics()

  private readonly contexts: GraphicsContext[] = []
  private readonly orbs: [SpritePool, SpritePool]
  private readonly caps: [SpritePool, SpritePool]
  private readonly bodies: [SpritePool, SpritePool]
  private readonly links: SpritePool
  private readonly barriers: [SpritePool, SpritePool]
  private readonly ticks: SpritePool
  private readonly streaks: SpritePool
  private readonly rings: SpritePool
  private readonly crosses: SpritePool
  private readonly sparks: SpritePool
  private readonly runner: Container
  trackEnabled = false
  readonly trackItems: DashTrackItem[] = []
  private readonly flame: Container

  private readonly noteCursor = new LiveCursor(finishedAtMs)
  private readonly obstacleCursor = new LiveCursor((o: ObstacleState) => o.resultMs)
  private readonly beatCursor = { index: 0 }
  private readonly pulseCursor = { index: 0 }
  private readonly streakSeeds: Array<{ y: number; length: number; phase: number; alpha: number }> = []
  private layoutState: SideLayout = { w: 1, h: 1, judgeX: 0.2, laneY: [0.4, 0.6], laneH: 0.2, horizonY: 0.3, pxPerMs: 0.001, postSpacing: 1 }

  constructor() {
    const ctx = (c: GraphicsContext): GraphicsContext => {
      this.contexts.push(c)
      return c
    }
    const orb0 = ctx(orbContext(0))
    const orb1 = ctx(orbContext(1))
    this.orbs = [new SpritePool(this.objectLayer, orb0), new SpritePool(this.objectLayer, orb1)]
    this.caps = [new SpritePool(this.objectLayer, orb0), new SpritePool(this.objectLayer, orb1)]
    this.bodies = [new SpritePool(this.bodyLayer, ctx(spanContext(PALETTE.lane[0], 1))), new SpritePool(this.bodyLayer, ctx(spanContext(PALETTE.lane[1], 1)))]
    this.links = new SpritePool(this.bodyLayer, ctx(barContext(0xffffff, 0.75)))
    this.barriers = [new SpritePool(this.objectLayer, ctx(sideBarrierContext(1))), new SpritePool(this.objectLayer, ctx(sideBarrierContext(-1)))]
    this.ticks = new SpritePool(this.tickLayer, ctx(barContext(PALETTE.roadEdge)))
    this.streaks = new SpritePool(this.streakLayer, ctx(streakContext()))
    this.rings = new SpritePool(this.fxLayer, ctx(ringContext()))
    this.crosses = new SpritePool(this.fxLayer, ctx(crossContext()))
    this.sparks = new SpritePool(this.fxLayer, ctx(sparkContext()))
    this.flame = unitSprite(ctx(flameContext()))
    this.runner = unitSprite(ctx(runnerContext()))

    const rnd = decorRandom(0x51de)
    for (let i = 0; i < STREAK_COUNT; i++) this.streakSeeds.push({ y: rnd(), length: 0.04 + rnd() * 0.12, phase: rnd(), alpha: 0.12 + rnd() * 0.25 })

    this.runnerLayer.addChild(this.flame, this.runner)
    this.world.addChild(
      this.backdrop,
      this.skyline,
      this.postsFar,
      this.tracks,
      this.tickLayer,
      this.streakLayer,
      this.receptorFill[0],
      this.receptorFill[1],
      this.receptorRing,
      this.bodyLayer,
      this.objectLayer,
      this.runnerLayer,
      this.fxLayer,
    )
    this.root.addChild(this.world, this.flash)
  }

  layout(width: number, height: number): void {
    const w = Math.max(1, width)
    const h = Math.max(1, height)
    const laneH = Math.min(h * 0.2, w * 0.11, 130)
    const mid = h / 2
    const laneY: [number, number] = [mid - laneH * 0.62, mid + laneH * 0.62]
    const judgeX = Math.min(Math.max(w * 0.18, 70), 300)
    const horizonY = laneY[0] - laneH * 1.05
    const L: SideLayout = { w, h, judgeX, laneY, laneH, horizonY, pxPerMs: (w + laneH - judgeX) / SIDE_PREEMPT_MS, postSpacing: Math.max(120, w * 0.22) }
    this.layoutState = L

    const g = this.backdrop.clear()
    g.rect(0, 0, w, h).fill(PALETTE.void)
    const bands = 10
    for (let i = 0; i < bands; i++) {
      const y0 = (horizonY * i) / bands
      g.rect(0, y0, w, horizonY / bands + 1).fill(mixColour(PALETTE.skyTop, PALETTE.skyLow, i / (bands - 1)))
    }
    const rnd = decorRandom(0x57a6)
    for (let i = 0; i < STAR_COUNT; i++) g.circle(rnd() * w, rnd() * horizonY * 0.85, 0.6 + rnd() * 1.1).fill({ color: 0xffffff, alpha: 0.25 + rnd() * 0.5 })
    for (let i = 0; i < 5; i++) {
      const band = (horizonY * 0.3 * (i + 1)) / 5
      g.rect(0, horizonY - band, w, band).fill({ color: PALETTE.horizon, alpha: 0.05 })
    }
    g.rect(0, horizonY, w, h - horizonY).fill(PALETTE.ground)
    const groundTop = laneY[1] + laneH / 2
    for (let i = 1; i <= 5; i++) {
      const y = groundTop + ((h - groundTop) * (i * i)) / 30
      g.rect(0, y, w, 1).fill({ color: PALETTE.grid, alpha: 0.4 })
    }
    g.rect(0, horizonY - 1, w, 2).fill({ color: PALETTE.horizon, alpha: 0.7 })

    // Far skyline: blocky silhouettes over two screen widths (scrolled with wrap-around).
    const sky = this.skyline.clear()
    const srnd = decorRandom(0x5c1e)
    let x = 0
    while (x < w * 2) {
      const bw = laneH * (0.4 + srnd() * 0.9)
      const bh = laneH * (0.25 + srnd() * 0.75)
      sky.rect(x, horizonY - bh, bw, bh).fill({ color: 0x1d1238 })
      if (srnd() < 0.6) sky.rect(x + bw * 0.3, horizonY - bh + bh * 0.3, bw * 0.12, bh * 0.1).fill({ color: PALETTE.horizon, alpha: 0.45 })
      x += bw + laneH * srnd() * 0.3
    }
    // Middle-distance posts between the horizon and the upper track.
    const posts = this.postsFar.clear()
    const postTop = horizonY - laneH * 0.55
    const postBottom = laneY[0] - laneH / 2
    for (let px = 0; px < w * 2 + L.postSpacing; px += L.postSpacing) {
      posts.rect(px - 1.5, postTop, 3, postBottom - postTop).fill({ color: PALETTE.grid, alpha: 0.7 })
      posts.circle(px, postTop, 4).fill({ color: PALETTE.great, alpha: 0.9 })
      posts.circle(px, postTop, 9).fill({ color: PALETTE.great, alpha: 0.15 })
    }

    // Tracks with rails, judge line.
    const tr = this.tracks.clear()
    for (const lane of [0, 1] as const) {
      const y = laneY[lane]
      tr.rect(0, y - laneH / 2, w, laneH).fill({ color: PALETTE.road, alpha: 0.95 })
      tr.rect(0, y - laneH / 2, w, laneH).fill({ color: PALETTE.lane[lane], alpha: 0.05 })
      tr.rect(0, y - laneH / 2, w, 2).fill({ color: PALETTE.lane[lane], alpha: 0.8 })
      tr.rect(0, y + laneH / 2 - 2, w, 2).fill({ color: PALETTE.lane[lane], alpha: 0.8 })
      tr.rect(0, y - 0.5, w, 1).fill({ color: PALETTE.roadEdge, alpha: 0.12 })
    }
    tr.rect(judgeX - 5, laneY[0] - laneH / 2, 10, laneY[1] - laneY[0] + laneH).fill({ color: 0xffffff, alpha: 0.08 })
    tr.rect(judgeX - 1.5, laneY[0] - laneH / 2, 3, laneY[1] - laneY[0] + laneH).fill({ color: 0xffffff, alpha: 0.75 })

    const rr = this.receptorRing.clear()
    for (const lane of [0, 1] as const) {
      const r = laneH * 0.38
      rr.circle(judgeX, laneY[lane], r).stroke({ width: 3, color: PALETTE.lane[lane], alpha: 0.95 })
      this.receptorFill[lane].clear().circle(judgeX, laneY[lane], r).fill({ color: PALETTE.lane[lane] })
    }

    this.flash.clear().rect(0, 0, w, h).fill(PALETTE.miss)
    this.flash.alpha = 0
  }

  get runnerSprite(): Container {
    return this.runner
  }

  judgePoints(): [{ x: number; y: number }, { x: number; y: number }] {
    const L = this.layoutState
    const p0 = this.root.toGlobal({ x: L.judgeX, y: L.laneY[0] })
    const p1 = this.root.toGlobal({ x: L.judgeX, y: L.laneY[1] })
    return [{ x: p0.x, y: p0.y }, { x: p1.x, y: p1.y }]
  }

  actionAt(canvasX: number, canvasY: number): 'lane0' | 'lane1' | null {
    const L = this.layoutState
    if (canvasX < 0 || canvasY < 0 || canvasX > L.w || canvasY > L.h) return null
    return canvasY < L.h / 2 ? 'lane0' : 'lane1'
  }

  setObjectAlpha(alpha: number): void {
    this.objectLayer.alpha = alpha
    this.bodyLayer.alpha = alpha
  }

  draw(snapshot: DashSnapshot, trackTimeMs: number): void {
    this.trackItems.length = 0
    const L = this.layoutState
    const t = trackTimeMs
    const xOf = (time: number): number => L.judgeX + (time - t) * L.pxPerMs
    const rightEdge = L.w + L.laneH
    const leftEdge = -L.laneH
    const orbSize = L.laneH * 0.72

    const crashAge = snapshot.lastCrashMs === null ? Number.POSITIVE_INFINITY : t - snapshot.lastCrashMs
    if (crashAge >= 0 && crashAge < CRASH_MS) {
      const k = 1 - crashAge / CRASH_MS
      this.world.position.set(6 * k * Math.sin(crashAge * 0.11), 7 * k * Math.cos(crashAge * 0.09))
      this.flash.alpha = 0.2 * k * k
    } else {
      this.world.position.set(0, 0)
      this.flash.alpha = 0
    }

    const pulse = beatPulse(snapshot.beats, this.pulseCursor, t)
    const wrap = (v: number, span: number): number => ((v % span) + span) % span
    this.skyline.x = -wrap(t * L.pxPerMs * SKYLINE_SPEED, L.w)
    this.postsFar.x = -wrap(t * L.pxPerMs * POST_SPEED, L.postSpacing)

    // Beat ticks across both tracks.
    this.ticks.begin()
    const beats = snapshot.beats
    if (this.beatCursor.index > beats.length || (this.beatCursor.index > 0 && xOf(beats[this.beatCursor.index - 1]!.time) >= leftEdge)) this.beatCursor.index = 0
    while (this.beatCursor.index < beats.length && xOf(beats[this.beatCursor.index]!.time) < leftEdge) this.beatCursor.index++
    for (let i = this.beatCursor.index; i < beats.length; i++) {
      const b = beats[i]!
      const x = xOf(b.time)
      if (x > rightEdge) break
      const tick = this.ticks.next()
      tick.position.set(x, (L.laneY[0] + L.laneY[1]) / 2)
      tick.scale.set(b.downbeat ? 3 : 1.5, L.laneY[1] - L.laneY[0] + L.laneH)
      tick.alpha = b.downbeat ? 0.2 : 0.08
    }
    this.ticks.end()

    // Speed streaks.
    this.streaks.begin()
    const streakSpan = L.w * 1.3
    for (const seed of this.streakSeeds) {
      const length = seed.length * L.w
      const x = L.w - wrap(t * L.pxPerMs * STREAK_SPEED + seed.phase * streakSpan, streakSpan) + length * 0.2
      const s = this.streaks.next()
      s.position.set(x, seed.y * L.h)
      s.scale.set(length, 1.5)
      s.alpha = seed.alpha * (0.6 + 0.4 * pulse)
    }
    this.streaks.end()

    this.receptorFill[0].alpha = snapshot.held[0] ? 0.5 : 0.08
    this.receptorFill[1].alpha = snapshot.held[1] ? 0.5 : 0.08

    for (const pool of [...this.orbs, ...this.caps, ...this.bodies, this.links, ...this.barriers, this.rings, this.crosses, this.sparks]) pool.begin()

    const notes = snapshot.notes
    for (let i = this.noteCursor.advance(notes, t); i < notes.length; i++) {
      const o = notes[i]!
      const object = dashObjectOf(o)
      const lane = object.lane
      const y = L.laneY[lane]
      const headX = xOf(object.time)
      if (headX > rightEdge) break
      const bigger = object.accent === 'finish' ? 1.15 : 1

      if (o.headResultMs !== null && o.headResult !== null) this.resultEffect(o.headResult, lane, t - o.headResultMs, orbSize)
      if (o.tailResultMs !== null && o.tailResult !== null) this.resultEffect(o.tailResult, lane, t - o.tailResultMs, orbSize * 1.2)

      if (object.kind === 'hold') {
        const tailX = xOf(object.endTime)
        const holding = isHeadHit(o) && o.tailResult === null
        const broken = (o.headResult !== null && !isHit(o.headResult)) || (o.tailResult !== null && !isHit(o.tailResult))
        const done = o.tailResult !== null && isHit(o.tailResult)
        if (!done) {
          const brokenAge = broken ? t - (o.tailResultMs ?? o.headResultMs ?? t) : 0
          const alpha = broken ? 0.45 * clamp01(1 - brokenAge / 450) : holding ? 0.95 : 0.6
          const from = Math.max(holding ? L.judgeX : headX, leftEdge)
          const to = Math.min(tailX, rightEdge)
          if (to > from && alpha > 0) {
            const body = this.bodies[lane].next()
            body.position.set(from, y)
            body.scale.set(to - from, L.laneH * (holding ? 0.4 : 0.32))
            body.alpha = alpha
            body.tint = broken ? PALETTE.missedTint : holding ? PALETTE.laneCore[lane] : 0xffffff
          }
          if (!broken && tailX <= rightEdge) {
            const cap = this.caps[lane].next()
            cap.position.set(tailX, y)
            cap.scale.set(orbSize * 0.55)
            cap.alpha = 0.9
          }
        }
        if (holding) {
          const g = this.orbs[lane].next()
          g.position.set(L.judgeX, y)
          g.scale.set(orbSize * (1.05 + 0.08 * Math.sin(t * 0.03)))
          continue
        }
      }

      if (o.headResult !== null && isHit(o.headResult)) continue
      if (headX < leftEdge) continue
      const missedAge = o.headResult !== null && o.headResultMs !== null ? t - o.headResultMs : null
      const alpha = missedAge === null ? 1 : clamp01(1 - missedAge / MISSED_FADE_MS) * 0.8
      if (alpha <= 0) continue
      const g = this.orbs[lane].next()
      g.position.set(headX, y)
      g.scale.set(orbSize * bigger)
      g.alpha = alpha
      if (missedAge !== null) g.tint = PALETTE.missedTint
      else if (this.trackEnabled) this.trackItems.push({ kind: object.kind, lane, time: object.time, sprite: g })
      if (object.dual && lane === 0 && missedAge === null) {
        const link = this.links.next()
        link.position.set(headX, (L.laneY[0] + L.laneY[1]) / 2)
        link.scale.set(Math.max(3, orbSize * 0.12), L.laneY[1] - L.laneY[0])
        link.alpha = 0.8
      }
    }

    const obstacles = snapshot.obstacles
    for (let i = this.obstacleCursor.advance(obstacles, t); i < obstacles.length; i++) {
      const o = obstacles[i]!
      const lane = o.object.lane
      const x = xOf(o.object.time)
      if (x > rightEdge) break
      const age = o.resultMs === null ? null : t - o.resultMs
      const crashed = o.result === HitResult.LargeTickMiss
      if (age !== null && !crashed && age < DODGE_MS) this.dodgeEffect(lane, age, snapshot, t)
      if (age !== null && crashed && age < CRASH_MS) this.crashEffect(lane, age)
      if (x < leftEdge && !crashed) continue
      const alpha = crashed ? clamp01(1 - (age ?? 0) / CRASH_MS) : 1
      if (alpha <= 0) continue
      const grow = crashed ? 1 + 0.35 * easeOutQuad((age ?? 0) / CRASH_MS) : 1
      const size = L.laneH * 0.92 * grow
      const b = this.barriers[lane].next()
      if (this.trackEnabled && o.result === null) this.trackItems.push({ kind: 'obstacle', lane, time: o.object.time, sprite: b })
      b.position.set(crashed ? L.judgeX : x, L.laneY[lane])
      b.scale.set(size)
      b.alpha = alpha
      if (crashed) b.tint = mixColour(0xffffff, PALETTE.miss, clamp01((age ?? 0) / 120))
    }

    for (const pool of [...this.orbs, ...this.caps, ...this.bodies, this.links, ...this.barriers, this.rings, this.crosses, this.sparks]) pool.end()

    const pose = runnerPose(snapshot.runner, t)
    const ry = L.laneY[0] + (L.laneY[1] - L.laneY[0]) * pose.position
    const size = L.laneH * 0.46
    // Nose on the judge line, body behind it: notes meet the glider without being covered.
    const rx = L.judgeX - size * 1.05 + Math.sin(t * 0.011) * 1.5
    this.runner.position.set(rx, ry)
    this.runner.scale.set(size)
    this.runner.rotation = Math.PI / 2 + pose.lean * 0.35
    this.runner.tint = crashAge >= 0 && crashAge < CRASH_MS * 0.7 ? mixColour(0xffffff, PALETTE.miss, 1 - crashAge / (CRASH_MS * 0.7)) : 0xffffff
    this.flame.position.set(rx - size * 0.45, ry)
    this.flame.scale.set(size * 0.9, size * (0.8 + 0.12 * Math.sin(t * 0.05) + 0.4 * pulse))
    this.flame.rotation = this.runner.rotation
  }

  private resultEffect(result: HitResult, lane: DashLane, age: number, size: number): void {
    const L = this.layoutState
    if (age < 0) return
    const y = L.laneY[lane]
    if (isHit(result)) {
      if (age >= HIT_BURST_MS) return
      const p = age / HIT_BURST_MS
      const ring = this.rings.next()
      ring.position.set(L.judgeX, y)
      ring.scale.set(size * (0.4 + 0.5 * easeOutCubic(p)))
      ring.alpha = 1 - p
      ring.tint = hitRingTint(result, lane)
      return
    }
    if (age >= MISS_MARK_MS) return
    const p = age / MISS_MARK_MS
    const cross = this.crosses.next()
    cross.position.set(L.judgeX - size * 0.4 * p, y)
    cross.scale.set(size * 0.22)
    cross.alpha = 1 - p * p
    cross.tint = PALETTE.miss
  }

  private dodgeEffect(lane: DashLane, age: number, snapshot: DashSnapshot, t: number): void {
    const L = this.layoutState
    const p = age / DODGE_MS
    const pose = runnerPose(snapshot.runner, t)
    const ry = L.laneY[0] + (L.laneY[1] - L.laneY[0]) * pose.position
    const side = lane === 0 ? -1 : 1
    for (let k = 0; k < 4; k++) {
      const spark = this.sparks.next()
      spark.position.set(L.judgeX - L.laneH * (0.5 + 0.25 * k * easeOutCubic(p)), ry + side * L.laneH * (0.25 + 0.25 * easeOutCubic(p)))
      spark.scale.set(L.laneH * 0.07 * (1 - p * 0.5))
      spark.alpha = 1 - p
      spark.tint = PALETTE.dodge
      spark.rotation = p * 2 + k
    }
  }

  private crashEffect(lane: DashLane, age: number): void {
    const L = this.layoutState
    const p = age / CRASH_MS
    for (let k = 0; k < 7; k++) {
      const a = Math.PI + (k - 3) * 0.45
      const spark = this.sparks.next()
      const dist = L.laneH * 0.9 * easeOutCubic(p)
      spark.position.set(L.judgeX + Math.cos(a) * dist, L.laneY[lane] + Math.sin(a) * dist + L.laneH * 0.3 * p * p)
      spark.scale.set(L.laneH * 0.08 * (1 - p * 0.6))
      spark.alpha = 1 - p
      spark.tint = k % 2 === 0 ? PALETTE.obstacleLight : PALETTE.obstacle
      spark.rotation = k + p * 4
    }
  }

  dispose(): void {
    this.root.parent?.removeChild(this.root)
    for (const pool of [...this.orbs, ...this.caps, ...this.bodies, this.links, ...this.barriers, this.ticks, this.streaks, this.rings, this.crosses, this.sparks]) pool.destroy()
    this.root.destroy({ children: true })
    for (const c of this.contexts) c.destroy()
    this.contexts.length = 0
  }
}
