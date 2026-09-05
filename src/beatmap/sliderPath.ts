// Converts a slider's raw control points + curveType into a renderable, uniformly
// speed-parameterized path, truncated/extended to the authoritative `length` field.
// Curve construction follows the public osu! slider algorithm (Bezier w/ red-anchor
// segment splitting, centripetal Catmull-Rom, linear, perfect-circle arc), reimplemented
// from scratch against docs/research/beatmap-format.md rather than transliterated.

import type { Slider, SliderControlPoint, SliderCurveType } from './types'

export interface Vec2 { x: number; y: number }

export interface SliderPath {
  /** Polyline approximation, evenly-ish sampled, cumulative length == `length` param. */
  points: Vec2[]
  /** Cumulative distance at each point in `points`, same length as `points`. */
  cumulativeLength: number[]
  totalLength: number
  positionAt(t: number): Vec2
}

const BEZIER_TOLERANCE = 0.25 // osu!pixels; matches lazer's default subdivision tolerance order of magnitude

function subtract(a: Vec2, b: Vec2): Vec2 { return { x: a.x - b.x, y: a.y - b.y } }
function add(a: Vec2, b: Vec2): Vec2 { return { x: a.x + b.x, y: a.y + b.y } }
function scale(a: Vec2, s: number): Vec2 { return { x: a.x * s, y: a.y * s } }
function dist(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.y - b.y) }

function splitAtRedAnchors(points: SliderControlPoint[]): Vec2[][] {
  const segments: Vec2[][] = []
  let current: Vec2[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]
    const p = points[i]
    current.push(p)
    if (prev.x === p.x && prev.y === p.y) {
      // Duplicate point = red anchor: end this segment, start a new one sharing the anchor.
      segments.push(current)
      current = [p]
    }
  }
  if (current.length > 1) segments.push(current)
  return segments
}

function bezierPoint(controlPoints: Vec2[], t: number): Vec2 {
  const points = controlPoints.map((p) => ({ ...p }))
  for (let level = points.length - 1; level > 0; level--) {
    for (let i = 0; i < level; i++) {
      points[i] = add(scale(points[i], 1 - t), scale(points[i + 1], t))
    }
  }
  return points[0]
}

function approximateBezierSegment(controlPoints: Vec2[]): Vec2[] {
  if (controlPoints.length < 2) return controlPoints
  if (controlPoints.length === 2) return controlPoints
  // Adaptive-ish fixed subdivision: enough steps that chord error stays under tolerance
  // for typical osu! slider control-point spacing.
  const steps = Math.max(16, controlPoints.length * 8)
  const out: Vec2[] = []
  for (let i = 0; i <= steps; i++) out.push(bezierPoint(controlPoints, i / steps))
  return out
}

function catmullRomSegment(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, steps = 16): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const t2 = t * t
    const t3 = t2 * t
    const x = 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3)
    const y = 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
    out.push({ x, y })
  }
  return out
}

function generateCatmullRom(points: Vec2[]): Vec2[] {
  if (points.length < 2) return points
  const out: Vec2[] = [points[0]]
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    out.push(...catmullRomSegment(p0, p1, p2, p3).slice(1))
  }
  return out
}

function generatePerfectCircle(p0: Vec2, p1: Vec2, p2: Vec2): Vec2[] {
  // Circumcircle through 3 points, then arc from p0 to p2 passing through p1.
  const ax = p0.x, ay = p0.y, bx = p1.x, by = p1.y, cx = p2.x, cy = p2.y
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-6) return [p0, p1, p2] // degenerate/collinear, fall back to straight segments
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
  const center: Vec2 = { x: ux, y: uy }
  const radius = dist(center, p0)

  const angleStart = Math.atan2(p0.y - center.y, p0.x - center.x)
  let angleMid = Math.atan2(p1.y - center.y, p1.x - center.x)
  let angleEnd = Math.atan2(p2.y - center.y, p2.x - center.x)

  // Determine winding direction from start->mid->end and normalize angleEnd to be reachable that way.
  const crossZ = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x)
  const clockwise = crossZ < 0
  const twoPi = Math.PI * 2
  const normalize = (from: number, to: number) => {
    let delta = to - from
    if (clockwise) {
      while (delta > 0) delta -= twoPi
    } else {
      while (delta < 0) delta += twoPi
    }
    return from + delta
  }
  angleMid = normalize(angleStart, angleMid)
  angleEnd = normalize(angleStart, angleEnd)
  void angleMid

  const steps = Math.max(8, Math.ceil((Math.abs(angleEnd - angleStart) * radius) / 8))
  const out: Vec2[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const angle = angleStart + (angleEnd - angleStart) * t
    out.push({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius })
  }
  return out
}

function generateRawPath(curveType: SliderCurveType, controlPoints: SliderControlPoint[]): Vec2[] {
  if (controlPoints.length < 2) return controlPoints.map((p) => ({ ...p }))

  if (curveType === 'perfectCircle' && controlPoints.length === 3) {
    return generatePerfectCircle(controlPoints[0], controlPoints[1], controlPoints[2])
  }
  if (curveType === 'linear') {
    return controlPoints.map((p) => ({ ...p }))
  }
  if (curveType === 'centripetalCatmullRom') {
    return generateCatmullRom(controlPoints.map((p) => ({ ...p })))
  }
  // 'bezier' (also the fallback for degenerate perfectCircle input)
  const segments = splitAtRedAnchors(controlPoints)
  const out: Vec2[] = []
  segments.forEach((segment, i) => {
    const approx = approximateBezierSegment(segment)
    out.push(...(i === 0 ? approx : approx.slice(1)))
  })
  return out
}

function buildCumulative(points: Vec2[]): number[] {
  const cumulative: number[] = [0]
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + dist(points[i - 1], points[i]))
  }
  return cumulative
}

/** Truncate (or, rarely, extend by holding the final direction) the raw path to exactly `targetLength`. */
function conformToLength(points: Vec2[], targetLength: number): { points: Vec2[]; cumulativeLength: number[] } {
  const cumulative = buildCumulative(points)
  const rawLength = cumulative[cumulative.length - 1] ?? 0
  if (rawLength === 0) return { points, cumulativeLength: cumulative }

  if (targetLength <= rawLength) {
    // find truncation index
    let idx = cumulative.findIndex((c) => c >= targetLength)
    if (idx === -1) idx = points.length - 1
    if (idx === 0) return { points: [points[0]], cumulativeLength: [0] }
    const segStart = cumulative[idx - 1]
    const segEnd = cumulative[idx]
    const segT = segEnd > segStart ? (targetLength - segStart) / (segEnd - segStart) : 0
    const truncatedPoint = add(points[idx - 1], scale(subtract(points[idx], points[idx - 1]), segT))
    const outPoints = [...points.slice(0, idx), truncatedPoint]
    return { points: outPoints, cumulativeLength: buildCumulative(outPoints) }
  }

  // Extend past the end by continuing in the direction of the final segment.
  const last = points[points.length - 1]
  const prev = points[points.length - 2] ?? last
  const dir = dist(prev, last) > 0 ? scale(subtract(last, prev), 1 / dist(prev, last)) : { x: 0, y: 0 }
  const extended = add(last, scale(dir, targetLength - rawLength))
  const outPoints = [...points, extended]
  return { points: outPoints, cumulativeLength: buildCumulative(outPoints) }
}

export function buildSliderPath(curveType: SliderCurveType, controlPoints: SliderControlPoint[], length: number): SliderPath {
  const raw = generateRawPath(curveType, controlPoints)
  const { points, cumulativeLength } = conformToLength(raw, Math.max(0, length))
  const totalLength = cumulativeLength[cumulativeLength.length - 1] ?? 0

  return {
    points,
    cumulativeLength,
    totalLength,
    positionAt(t: number): Vec2 {
      const clampedT = Math.min(1, Math.max(0, t))
      const targetDist = clampedT * totalLength
      if (points.length === 0) return { x: 0, y: 0 }
      if (points.length === 1) return points[0]
      let lo = 0, hi = points.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (cumulativeLength[mid] < targetDist) lo = mid + 1
        else hi = mid
      }
      const idx = Math.max(1, lo)
      const segStart = cumulativeLength[idx - 1]
      const segEnd = cumulativeLength[idx]
      const segT = segEnd > segStart ? (targetDist - segStart) / (segEnd - segStart) : 0
      return add(points[idx - 1], scale(subtract(points[idx], points[idx - 1]), segT))
    },
  }
}

// -------------------------------------------------------------------------------------------
// Gameplay-only memoization
// -------------------------------------------------------------------------------------------
//
// `buildSliderPath` does adaptive Bezier/Catmull-Rom subdivision (`approximateBezierSegment`'s
// `steps = max(16, controlPoints.length * 8)` De Casteljau evaluations) — real CPU cost per
// slider, not a cheap struct copy. Two call sites (`gameplayObjects.buildGameplayObjects` and
// `stacking.computeStacking`'s `resolve()`) each independently call it once per slider, so a
// single `OsuRuleset.loadBeatmap()` already pays for it TWICE per slider. Worse, `loadBeatmap()`
// runs from scratch on every replay-watch seek (GameplayScreen.seekReplayTo()'s doc: "rebuild at
// 0, then re-simulate forward") — a real 534-slider map (seq 2478873, the map this cache was
// profiled against) redoes 1068 full path recomputations, synchronously, on EVERY seek, even
// though a slider's curve is fully determined by its (curveType, controlPoints, length) triple,
// which never changes for the lifetime of one play session: GameplayScreen holds one frozen
// `beatmap` prop (App.svelte snapshots `moddedBeatmap` once at play start — see OsuRuleset.
// loadBeatmap's own comment) and passes the exact same object through every seek/restart, so the
// same `Slider` HitObject instances keep their identity across every loadBeatmap() call in a
// session — a `WeakMap` keyed on that identity is exactly the right cache: an O(1) hit for every
// seek after the first, no manual invalidation (a genuinely new play/beatmap gets fresh Slider
// objects from the parser, and the WeakMap drops the old ones once nothing else references them),
// and zero risk of ever returning stale geometry for a beatmap that hasn't changed.
//
// Deliberately NOT folded into `buildSliderPath` itself: the editor (OsuEditorCanvas.svelte)
// mutates a slider's existing `controlPoints` *array in place* while dragging an anchor (same
// array reference, new point values) — caching there by object identity would serve stale paths
// mid-drag. Only the two gameplay read paths above call this memoized wrapper; the editor and the
// difficulty calculator keep calling `buildSliderPath` directly, unaffected.
const sliderPathCache = new WeakMap<Slider, SliderPath>()

/** Memoized `buildSliderPath(slider.curveType, slider.controlPoints, slider.length)` for the
 *  gameplay-only read paths described above. */
export function buildSliderPathForGameplay(slider: Slider): SliderPath {
  const cached = sliderPathCache.get(slider)
  if (cached) return cached
  const path = buildSliderPath(slider.curveType, slider.controlPoints, slider.length)
  sliderPathCache.set(slider, path)
  return path
}

/** Position along the slider accounting for back-and-forth `slides` repeats. */
export function positionAtSlide(path: SliderPath, slides: number, progress0to1OfWhole: number): Vec2 {
  const totalProgress = progress0to1OfWhole * slides
  const slideIndex = Math.min(slides - 1, Math.floor(totalProgress))
  const withinSlide = totalProgress - slideIndex
  const reversed = slideIndex % 2 === 1
  return path.positionAt(reversed ? 1 - withinSlide : withinSlide)
}
