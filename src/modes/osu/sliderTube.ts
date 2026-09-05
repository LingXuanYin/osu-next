// Slider-body geometry + cross-section colouring for osu!standard.
//
// ## What a slider body actually is
//
// It is not a stroked polyline and it is not a solid tube. It is the *union* of the discs of radius
// `PathRadius` swept along the path, shaded by a 1-D cross-section profile: a white border on the
// outside, then the combo colour running from mostly-opaque just inside the border to mostly-
// transparent along the centre line, so the track reads as a hollow channel you can see the
// playfield through. The profile is brightest at the EDGE and faintest at the CENTRE.
//
// Two properties of that definition are load-bearing and are exactly what the previous
// implementation (a mitred triangle strip textured with a mirrored ramp) got wrong:
//
//  1. **It is a union, not an accumulation.** Where the path doubles back inside its own width, or
//     genuinely crosses itself, the overlap must look *identical* to a single pass of tube — not
//     brighter. Source-over compositing is monotonically non-decreasing in alpha, so any approach
//     that draws overlapping semi-transparent geometry gets a brighter patch there.
//  2. **The shading parameter is distance to the *path*, not a coordinate along a strip.** A strip's
//     interpolated U coordinate only equals "distance from the tube edge" while the strip does not
//     fold. On any curve whose radius of curvature is smaller than the tube radius (a tight arc, a
//     hairpin, a red-anchor elbow) the inner offset line folds back through itself and the strip
//     turns inside out — which is where the old implementation grew the bright bow-tie spikes and
//     sunburst fans that made turning sliders look broken.
//
// ## How osu! does it, and what we copy
//
// osu.Framework's `Path` (Path.DrawNode.cs + sh_PathPrepass.fs + sh_Path.fs) renders in two passes:
//
//   pass 1 — every path segment is drawn as a quad covering its capsule, and the fragment shader
//            writes `clamp(1 - distanceToSegment / radius, 0, 1)` — 0 at the tube edge, 1 on the
//            centre line — into an offscreen buffer with blending
//            `Source=One, Dest=One, RGBEquation=Max, AlphaEquation=Max`.
//            MAX blending is what makes the result a union: a pixel covered by several segments
//            keeps the single largest "how deep inside the tube am I", exactly as if the tube had
//            been drawn once.
//   pass 2 — that buffer is resolved through the cross-section ramp
//            (`DrawableSliderPath.ColourAt`) and composited normally.
//
// This file is the same two passes, in PixiJS: `buildTubeGeometry` emits pass-1 quads carrying their
// own segment endpoints, `createSliderDistanceShader` is the pass-1 shader (drawn with Pixi's `max`
// blend mode, which maps to precisely the GL state above), and `SliderBodyFilter` is pass 2, run via
// Pixi's filter machinery so the offscreen buffer, its sizing and the final composite are handled
// for us. The ramp itself is evaluated analytically in the filter rather than baked into a texture:
// same formula, one less resource, and it lets the border edge be antialiased against the real
// per-pixel gradient instead of inheriting the 8-bit quantisation of the intermediate buffer.
//
// The numbers are osu!'s: BORDER_PORTION 0.128 and border size 1 (DrawableSliderPath), edge/centre
// opacity 0.8/0.3 (SliderBody.DefaultDrawableSliderPath.ColourAt). The pixels are ours.
//
// ## SNAKING
//
// osu! does not drop a slider onto the screen whole. `SnakingSliderBody.UpdateProgress` computes an
// arc-length window `[start, end]` — growing from 0 to 1 over the first third of the preempt, then
// retracting from whichever end the ball is travelling away from on the final span — and feeds it
// to `setRange`, which calls `SliderPath.GetPathToProgress` to TRUNCATE the polyline and re-uploads
// the vertices. That growth is the readability mechanism for a many-anchor slider: you learn where
// the path goes by watching it be drawn.
//
// This file implements the same window WITHOUT touching geometry. `buildTubeGeometry` tags every
// quad with the arc-length interval of the segment it covers (`aProgress`), and the pass-1 fragment
// shader clips that segment to `uRange` before measuring the distance to it. Because the body is
// the union of discs swept along the path, clipping the segment and truncating the polyline give
// the identical region — so the geometry stays immutable and cached per slider, and a snaking
// slider costs six floats of uniform per frame instead of a full vertex-buffer rebuild + upload.
// `uEnds` completes the round caps at the two cut points; see DISTANCE_FRAG for why that cannot
// fall out of per-segment clipping alone.
//
// The window itself is computed by `sliderSnakeRange` in renderer.ts (which has the unit tests);
// this file only consumes it.
//
// WebGL only. The project's Pixi application does not set `preference`, and Pixi 8's default
// renderer order is webgl-first, so this is the path that actually runs; a WGSL twin would be dead
// code today. If WebGPU is ever opted into, `createSliderDistanceShader`/`SliderBodyFilter` need
// `gpuProgram` counterparts.

import { Buffer, BufferUsage, Filter, Geometry, GlProgram, Shader, UniformGroup } from 'pixi.js'
import type { Vec2 } from '../../beatmap/sliderPath'

/** Fraction of the tube's *radius*, measured inward from the outer edge, occupied by the border.
 *  osu!'s DrawableSliderPath.BORDER_PORTION, with the default BorderSize of 1. */
const BORDER_PORTION = 0.128
/** Accent alpha immediately inside the border, and along the centre line. osu!'s
 *  SliderBody.DefaultDrawableSliderPath opacity_at_edge / opacity_at_centre. */
const OPACITY_AT_EDGE = 0.8
const OPACITY_AT_CENTRE = 0.3

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

export interface TubeGeometryData {
  /** xy per vertex, in the slider container's local space. */
  positions: Float32Array
  /** (startX, startY, endX, endY) of the path segment this vertex's quad is shading. A quad whose
   *  start and end coincide is a *point* and therefore shades a disc — that is how the join wedges
   *  round off corners. */
  segments: Float32Array
  /** (startProgress, endProgress) of that same segment: its two endpoints' arc length along the
   *  whole path, as a 0..1 fraction. This is what lets snaking be a *shader* parameter instead of a
   *  geometry rebuild — see `uRange` in DISTANCE_FRAG. A join wedge carries its joint's single
   *  progress in both components. */
  progress: Float32Array
  /** Tube radius, per vertex. Constant across a slider, but kept per-vertex (as osu! does) so the
   *  shader needs no per-mesh size uniform. */
  radii: Float32Array
  indices: Uint32Array
  /** The merged-segment polyline itself (xy per vertex), kept so the snaking head/tail points can
   *  be looked up from exactly the same geometry the quads were built from — see `progressPoint`. */
  polyline: Float32Array
  /** `polyline`'s per-vertex arc-length fraction, 0 at the first vertex and 1 at the last. */
  polyProgress: Float32Array
}

/** Below this turn angle the outer corner gap is thinner than a pixel at any sane zoom, so the two
 *  quads are simply snapped together instead of paying for a join wedge. osu! uses PI/24 for the
 *  same decision (Path.DrawNode.cs `max_res`). */
const MIN_JOIN_ANGLE = Math.PI / 24
/** Perpendicular tolerance, in osu!pixels, for collapsing a near-straight run of path points into
 *  one segment. The path arrives from an adaptive Bezier subdivision whose tolerance is 0.25px, so a
 *  lot of consecutive points are collinear to well under a tenth of a pixel; merging them cuts the
 *  quad count on a long curvy slider by roughly half at no visible cost. */
const COLLINEAR_TOL = 0.05
/** Cap on how many points one merge run may swallow, so the O(run^2) re-check below stays bounded
 *  on a path that is straight for hundreds of points. */
const MAX_MERGE_RUN = 32

interface Segment { ax: number; ay: number; bx: number; by: number; dx: number; dy: number }

/**
 * Builds the pass-1 quads for a slider body: one quad per path segment (capsule cover), plus a wedge
 * at every corner sharp enough to leave a gap between consecutive quads.
 *
 * Unlike the old triangle strip this is *allowed* to overlap itself arbitrarily — pass 1 is drawn
 * with MAX blending, so overlapping quads union instead of accumulating. That is the whole reason
 * hairpins, tight arcs and self-crossing sliders come out right.
 */
export function buildTubeGeometry(points: readonly Vec2[], radius: number, offsetX: number, offsetY: number): TubeGeometryData {
  const pts = dedupe(points, offsetX, offsetY)
  if (pts.length < 2) {
    // Degenerate path (zero-length slider): a single point still has to draw its disc.
    const p = pts[0] ?? { x: 0, y: 0 }
    pts.length = 0
    pts.push({ x: p.x, y: p.y }, { x: p.x + 0.01, y: p.y })
  }

  const segs = toSegments(pts)

  // Arc length reached at the START of each segment, plus the total in the last slot. Measured on
  // the *merged* segments rather than the raw polyline: the merge tolerance is COLLINEAR_TOL, so the
  // two totals agree to far under a pixel, and this is the only length the shader ever compares
  // against.
  const arc = new Float64Array(segs.length + 1)
  for (let i = 0; i < segs.length; i++) {
    arc[i + 1] = arc[i] + Math.hypot(segs[i].bx - segs[i].ax, segs[i].by - segs[i].ay)
  }
  const invTotal = arc[segs.length] > 1e-9 ? 1 / arc[segs.length] : 0

  // Worst case: every segment gets a body quad and every joint a wedge.
  const maxQuads = segs.length * 2
  const positions = new Float32Array(maxQuads * 4 * 2)
  const segments = new Float32Array(maxQuads * 4 * 4)
  const progress = new Float32Array(maxQuads * 4 * 2)
  const radii = new Float32Array(maxQuads * 4)
  const indices = new Uint32Array(maxQuads * 6)

  let vi = 0 // vertices written
  let ii = 0 // indices written

  const emit = (
    x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
    sax: number, say: number, sbx: number, sby: number,
    pStart: number, pEnd: number,
  ): void => {
    const base = vi
    positions[vi * 2] = x0; positions[vi * 2 + 1] = y0
    positions[vi * 2 + 2] = x1; positions[vi * 2 + 3] = y1
    positions[vi * 2 + 4] = x2; positions[vi * 2 + 5] = y2
    positions[vi * 2 + 6] = x3; positions[vi * 2 + 7] = y3
    for (let k = 0; k < 4; k++) {
      segments[vi * 4] = sax
      segments[vi * 4 + 1] = say
      segments[vi * 4 + 2] = sbx
      segments[vi * 4 + 3] = sby
      progress[vi * 2] = pStart
      progress[vi * 2 + 1] = pEnd
      radii[vi] = radius
      vi++
    }
    indices[ii++] = base
    indices[ii++] = base + 1
    indices[ii++] = base + 2
    indices[ii++] = base
    indices[ii++] = base + 2
    indices[ii++] = base + 3
  }

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const pStart = arc[i] * invTotal
    const pEnd = arc[i + 1] * invTotal
    const ox = -s.dy * radius
    const oy = s.dx * radius
    // "top" = the +normal side, "left"/"right" = the segment's own start/end.
    let tlx = s.ax + ox, tly = s.ay + oy
    let blx = s.ax - ox, bly = s.ay - oy
    let trx = s.bx + ox, tryy = s.by + oy
    let brx = s.bx - ox, bry = s.by - oy

    let startCap = i === 0

    if (i > 0) {
      const p = segs[i - 1]
      // Direction back down the previous segment. dot >= 0 means the path turned by 90 degrees or
      // more here.
      const d2x = -p.dx
      const d2y = -p.dy
      const dot = s.dx * d2x + s.dy * d2y
      if (dot >= 0) {
        // Too sharp for a wedge (its miter length would run away). Emit an explicit disc quad
        // centred on the joint instead of merely capping this segment's own start: a point on the
        // path is always within its own swept disc, so a square of half-width `radius` around the
        // joint is always safe to union in (it can only add area the true shape already has), and
        // — unlike capping this segment's start by pulling its own quad back — it does not depend
        // on this segment (or the previous one) being at least `radius` long to reach all the way
        // round. Capping only this segment's own start left a gap whenever BOTH this segment and
        // the next one (which relies on THIS disc to round its own start) were short: the pulled-
        // back quad's own rasterised extent stops at this segment's far endpoint, so points beyond
        // it but still within `radius` of the joint went uncovered unless some other, unrelated
        // segment happened to reach back over them. A joint-centred disc has no such dependency —
        // it covers the joint's full swept disc by construction, regardless of what either
        // neighbouring segment does.
        emit(
          s.ax - radius, s.ay - radius, s.ax + radius, s.ay - radius,
          s.ax + radius, s.ay + radius, s.ax - radius, s.ay + radius,
          s.ax, s.ay, s.ax, s.ay, pStart, pStart,
        )
      } else {
        const pDot = s.dx * d2y - s.dy * d2x
        const theta = Math.abs(Math.atan(pDot / dot)) // the turn angle, in [0, PI/2)
        if (theta < MIN_JOIN_ANGLE) {
          // Sub-pixel gap: just stretch this quad's outer corner back onto the previous one.
          if (pDot < 0) { tlx = p.bx - p.dy * radius; tly = p.by + p.dx * radius }
          else { blx = p.bx + p.dy * radius; bly = p.by - p.dx * radius }
        } else {
          // Wedge across the outer corner. Its two far corners are the neighbouring quads' outer
          // corners; the third is where their outer edges actually meet (the miter point, a
          // bounded r*tan(theta/2) back along this segment since theta < 90 degrees here), and the
          // fourth is pushed just past the joint so the wedge cannot leave a hairline crack.
          // Shaded as a *point* (start == end == the joint) so the shader rounds it off to the
          // joint's own disc.
          const t = Math.tan(theta * 0.5) * radius
          let csx: number, csy: number, cex: number, cey: number
          if (pDot < 0) {
            csx = p.bx - p.dy * radius; csy = p.by + p.dx * radius
            cex = tlx; cey = tly
          } else {
            csx = p.bx + p.dy * radius; csy = p.by - p.dx * radius
            cex = blx; cey = bly
          }
          const outerX = cex - s.dx * t
          const outerY = cey - s.dy * t
          const innerX = outerX + (s.ax - outerX) * 1.1
          const innerY = outerY + (s.ay - outerY) * 1.1
          emit(csx, csy, outerX, outerY, cex, cey, innerX, innerY, s.ax, s.ay, s.ax, s.ay, pStart, pStart)
        }
      }
    }

    if (startCap) {
      tlx -= s.dx * radius; tly -= s.dy * radius
      blx -= s.dx * radius; bly -= s.dy * radius
    }
    if (i === segs.length - 1) {
      trx += s.dx * radius; tryy += s.dy * radius
      brx += s.dx * radius; bry += s.dy * radius
    }

    emit(tlx, tly, trx, tryy, brx, bry, blx, bly, s.ax, s.ay, s.bx, s.by, pStart, pEnd)
  }

  // One point per segment endpoint (the first segment's start, then every segment's end), so the
  // shader can binary-search this to find the exact path position at an arbitrary snake progress
  // fraction — needed to round off the cut ends of a partially-snaked slider.
  const polyline = new Float32Array((segs.length + 1) * 2)
  const polyProgress = new Float32Array(segs.length + 1)
  if (segs.length > 0) {
    polyline[0] = segs[0].ax
    polyline[1] = segs[0].ay
    polyProgress[0] = 0
    for (let i = 0; i < segs.length; i++) {
      polyline[(i + 1) * 2] = segs[i].bx
      polyline[(i + 1) * 2 + 1] = segs[i].by
      polyProgress[i + 1] = arc[i + 1] * invTotal
    }
  }

  return {
    positions: positions.subarray(0, vi * 2),
    segments: segments.subarray(0, vi * 4),
    progress: progress.subarray(0, vi * 2),
    radii: radii.subarray(0, vi),
    indices: indices.subarray(0, ii),
    polyline,
    polyProgress,
  }
}

/** Collapses the polyline into segments, merging runs that are straight to within COLLINEAR_TOL. */
function toSegments(pts: readonly Vec2[]): Segment[] {
  const out: Segment[] = []
  let i = 0
  while (i < pts.length - 1) {
    let j = i + 1
    while (j + 1 < pts.length && j - i < MAX_MERGE_RUN && straightWithin(pts, i, j + 1)) j++
    const ax = pts[i].x, ay = pts[i].y
    const bx = pts[j].x, by = pts[j].y
    const len = Math.hypot(bx - ax, by - ay)
    if (len > 1e-6) out.push({ ax, ay, bx, by, dx: (bx - ax) / len, dy: (by - ay) / len })
    i = j
  }
  if (out.length === 0) {
    const a = pts[0]
    out.push({ ax: a.x, ay: a.y, bx: a.x + 0.01, by: a.y, dx: 1, dy: 0 })
  }
  return out
}

/** True when every point strictly between `i` and `k` sits within COLLINEAR_TOL of the chord. */
function straightWithin(pts: readonly Vec2[], i: number, k: number): boolean {
  const ax = pts[i].x, ay = pts[i].y
  const ex = pts[k].x - ax, ey = pts[k].y - ay
  const len = Math.hypot(ex, ey)
  if (len < 1e-6) return false
  for (let m = i + 1; m < k; m++) {
    const d = Math.abs((pts[m].x - ax) * ey - (pts[m].y - ay) * ex) / len
    if (d > COLLINEAR_TOL) return false
  }
  return true
}

function dedupe(points: readonly Vec2[], offsetX: number, offsetY: number): Vec2[] {
  const out: Vec2[] = []
  for (const p of points) {
    const q = { x: p.x + offsetX, y: p.y + offsetY }
    const last = out[out.length - 1]
    if (last && Math.abs(last.x - q.x) < 1e-4 && Math.abs(last.y - q.y) < 1e-4) continue
    out.push(q)
  }
  return out
}

/** Wraps `buildTubeGeometry`'s arrays in the Pixi geometry the distance shader expects. */
export function createTubeGeometry(data: TubeGeometryData): Geometry {
  return new Geometry({
    attributes: {
      aPosition: { buffer: new Buffer({ data: data.positions, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }), format: 'float32x2' },
      aSegment: { buffer: new Buffer({ data: data.segments, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }), format: 'float32x4' },
      aProgress: { buffer: new Buffer({ data: data.progress, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }), format: 'float32x2' },
      aRadius: { buffer: new Buffer({ data: data.radii, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }), format: 'float32' },
    },
    indexBuffer: new Buffer({ data: data.indices, usage: BufferUsage.INDEX | BufferUsage.COPY_DST }),
  })
}

// ---------------------------------------------------------------------------------------------
// Pass 1 — distance field
// ---------------------------------------------------------------------------------------------

const DISTANCE_VERT = /* glsl */ `
in vec2 aPosition;
in vec4 aSegment;
in vec2 aProgress;
in float aRadius;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

out vec2 vPosition;
out vec4 vSegment;
out vec2 vProgress;
out float vRadius;

void main() {
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    // Everything the fragment shader needs stays in the slider's own local space: the distance is
    // immediately divided by the radius, so the ratio is invariant under the playfield's
    // (uniform) scale and nothing has to be re-derived when the letterbox resizes.
    vPosition = aPosition;
    vSegment = aSegment;
    // aProgress is per-QUAD (all four corners carry the same pair), so interpolating it is the
    // identity and no "flat" qualifier is needed -- which matters, because "flat" would force the
    // whole program to GLSL ES 3.00.
    vProgress = aProgress;
    vRadius = aRadius;
}
`

const DISTANCE_FRAG = /* glsl */ `
in vec2 vPosition;
in vec4 vSegment;
in vec2 vProgress;
in float vRadius;

/** The snaking window, as arc-length fractions of the whole path: (p0, p1). */
uniform vec2 uRange;
/** The two points the window cuts the path at: (tail.xy, head.xy) == path(p0), path(p1), in the
 *  same local space as aPosition. See SNAKING in this file's header. */
uniform vec4 uEnds;

out vec4 finalColor;

float distanceToSegment(vec2 a, vec2 b, vec2 p) {
    vec2 ab = b - a;
    float l2 = dot(ab, ab);
    // A zero-length segment is a point, which is exactly what the corner wedges want.
    float t = l2 > 0.0 ? clamp(dot(p - a, ab) / l2, 0.0, 1.0) : 0.0;
    return distance(p, a + ab * t);
}

void main() {
    // --- snaking -----------------------------------------------------------------------------
    // osu!'s SnakingSliderBody.setRange truncates the *polyline* to [p0, p1] and re-uploads it every
    // time the range moves. Doing that here would mean rebuilding and re-uploading every visible
    // slider's vertex buffers every frame. Since the body is already defined as "the union of the
    // discs of radius r swept along the path", the identical region is obtained by clipping each
    // segment to the window before measuring the distance to it -- the swept region of the clipped
    // polyline IS the swept region of the truncated one. So the geometry stays immutable and cached
    // per slider, and only six floats of uniform change per frame.
    //
    // The one thing per-segment clipping alone cannot do is the ROUND CAP at the cut. The head's
    // half-disc sticks up to r *past* the segment that carries it, and that region is rasterised by
    // the FOLLOWING segments' quads -- which, being out of the window, would otherwise draw nothing
    // and leave the head sheared flat. Hence uEnds: a quad wholly past the window shades the head
    // point, a quad wholly before it shades the tail point. Both are the exact same disc the
    // in-window segment is already drawing, so the union is unchanged wherever it was already
    // covered, and completed wherever it was not.
    vec2 a = vSegment.xy;
    vec2 b = vSegment.zw;
    float pStart = vProgress.x;
    float pEnd = vProgress.y;

    if (pEnd <= uRange.x) {
        a = uEnds.xy;
        b = a;
    } else if (pStart >= uRange.y) {
        a = uEnds.zw;
        b = a;
    } else {
        // max() so a join wedge (pStart == pEnd) lands on t0 = 0, t1 = 1 and keeps its own joint
        // disc: it only reaches this branch when the joint is strictly inside the window.
        float span = max(pEnd - pStart, 1e-6);
        vec2 ab = b - a;
        float t0 = clamp((uRange.x - pStart) / span, 0.0, 1.0);
        float t1 = clamp((uRange.y - pStart) / span, 0.0, 1.0);
        b = a + ab * t1;
        a = a + ab * t0;
    }

    // A window that has closed draws nothing at all, matching osu!framework's Path: with p0 == p1,
    // GetPathToProgress leaves a single vertex, which yields zero segments and hence no geometry.
    // Without this the retracting tail would freeze as a full-radius disc instead of disappearing.
    float open = step(1e-5, uRange.y - uRange.x);

    float d = open * clamp(1.0 - distanceToSegment(a, b, vPosition) / vRadius, 0.0, 1.0);
    // Written into a buffer bound with the 'max' blend mode, so overlapping quads union rather than
    // accumulate. Alpha carries the same value so the intermediate is a valid premultiplied texture
    // and uncovered pixels stay fully transparent. A clipped-away fragment writes 0, which under
    // MAX is a no-op rather than an erase — so ordering still does not matter.
    finalColor = vec4(d, 0.0, 0.0, d);
}
`

let distanceProgram: GlProgram | null = null

/**
 * Builds a pass-1 shader.
 *
 * One instance PER SliderVisual, not one for the whole app: `uRange` is the slider's own snaking
 * window and changes every frame while it grows or retracts. Only the `Shader`/`UniformGroup`
 * wrapper is per-visual — `GlProgram.from` caches by source, so every one of them still compiles
 * and binds the same GL program, and there are only as many as the renderer's slider pool is deep.
 */
export function createSliderDistanceShader(): Shader {
  distanceProgram ??= GlProgram.from({ vertex: DISTANCE_VERT, fragment: DISTANCE_FRAG, name: 'slider-distance' })
  return new Shader({
    glProgram: distanceProgram,
    resources: {
      sliderSnakeUniforms: new UniformGroup({
        uRange: { value: new Float32Array([0, 1]), type: 'vec2<f32>' },
        uEnds: { value: new Float32Array([0, 0, 0, 0]), type: 'vec4<f32>' },
      }),
    },
  })
}

/**
 * Sets the snaking window on a shader from `createSliderDistanceShader`.
 *
 * `p0`/`p1` are arc-length fractions of the path (0 = start, 1 = end); `tube` supplies the two cut
 * points via `progressPoint`. Writes into the existing Float32Arrays, so a per-frame update from
 * the render loop allocates nothing.
 */
export function setSliderSnakeRange(shader: Shader, tube: TubeGeometryData, p0: number, p1: number): void {
  const u = shader.resources.sliderSnakeUniforms.uniforms
  const range = u.uRange as Float32Array
  range[0] = p0
  range[1] = p1
  const ends = u.uEnds as Float32Array
  progressPoint(tube, p0, ends, 0)
  progressPoint(tube, p1, ends, 2)
}

/**
 * Writes the point at arc-length fraction `p` of `tube`'s path into `out[offset], out[offset + 1]`.
 *
 * Deliberately walks `tube.polyline`/`tube.polyProgress` — the SAME merged-segment polyline the
 * quads were built from — rather than the beatmap's `SliderPath.positionAt`. The two agree to well
 * under a pixel, but "well under a pixel" is not "exactly", and a mismatch here would show up as a
 * hairline notch between the head cap disc and the segment it is capping.
 */
export function progressPoint(tube: TubeGeometryData, p: number, out: Float32Array, offset: number): void {
  const prog = tube.polyProgress
  const line = tube.polyline
  const n = prog.length
  if (n === 0) {
    out[offset] = 0
    out[offset + 1] = 0
    return
  }
  if (p <= 0 || n === 1) {
    out[offset] = line[0]
    out[offset + 1] = line[1]
    return
  }
  if (p >= 1) {
    out[offset] = line[(n - 1) * 2]
    out[offset + 1] = line[(n - 1) * 2 + 1]
    return
  }
  // Binary search for the first vertex at or past `p`; the polyline is short (one entry per merged
  // segment) and this runs twice per visible slider per frame.
  let lo = 1
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (prog[mid] < p) lo = mid + 1
    else hi = mid
  }
  const a = prog[lo - 1]
  const b = prog[lo]
  const t = b > a ? (p - a) / (b - a) : 0
  const i0 = (lo - 1) * 2
  const i1 = lo * 2
  out[offset] = line[i0] + (line[i1] - line[i0]) * t
  out[offset + 1] = line[i0 + 1] + (line[i1 + 1] - line[i0 + 1]) * t
}

// ---------------------------------------------------------------------------------------------
// Pass 2 — cross-section ramp
// ---------------------------------------------------------------------------------------------

const RAMP_FRAG = /* glsl */ `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputPixel;
uniform vec3 uAccent;
uniform float uBodyAlpha;

const float BORDER_PORTION = ${BORDER_PORTION.toFixed(4)};
const float OPACITY_AT_EDGE = ${OPACITY_AT_EDGE.toFixed(4)};
const float OPACITY_AT_CENTRE = ${OPACITY_AT_CENTRE.toFixed(4)};

void main() {
    // 0 at the tube's outer edge, 1 on its centre line -- the union of every segment's distance
    // field, courtesy of the max-blended pass-1 buffer.
    float d = texture(uTexture, vTextureCoord).r;

    // How much d changes across one output pixel, measured from the neighbouring texels (the filter
    // resolves 1:1, so one texel is one output pixel). This is fwidth() by hand -- fwidth itself
    // needs either GLSL ES 3.00 or an extension pragma, and forcing the whole shader to ES 3.00
    // would take slider bodies down entirely on a WebGL1 context.
    //
    // osu! instead bakes a fixed 2%-of-radius alpha ramp into its path texture. Deriving the width
    // per pixel gives the same ~1px feather at every zoom level rather than one that thickens as
    // the playfield scales up, and it also hides the 8-bit quantisation of the intermediate buffer
    // along the border edge.
    float dRight = texture(uTexture, vTextureCoord + vec2(uInputPixel.z, 0.0)).r;
    float dDown = texture(uTexture, vTextureCoord + vec2(0.0, uInputPixel.w)).r;
    // length(), not |dx|+|dy|: the sum is up to 41% larger on a diagonal edge than an axis-aligned
    // one, which would make diagonal parts of the silhouette visibly softer than horizontal ones.
    float aa = clamp(length(vec2(dRight - d, dDown - d)), 0.0015, 0.25);

    float silhouette = smoothstep(0.0, aa, d);
    float inside = smoothstep(BORDER_PORTION - aa * 0.5, BORDER_PORTION + aa * 0.5, d);

    float t = clamp((d - BORDER_PORTION) / (1.0 - BORDER_PORTION), 0.0, 1.0);
    float accentAlpha = OPACITY_AT_EDGE - (OPACITY_AT_EDGE - OPACITY_AT_CENTRE) * t;

    vec3 rgb = mix(vec3(1.0), uAccent, inside);
    float a = mix(1.0, accentAlpha, inside) * silhouette * uBodyAlpha;

    finalColor = vec4(rgb * a, a);
}
`

/** Pixi's stock filter vertex shader (filters/defaults/defaultFilter.vert). Inlined because the
 *  package does not export it. */
const DEFAULT_FILTER_VERT = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition( void )
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord( void )
{
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
}
`

/**
 * Pass 2: resolves the max-blended distance buffer through osu!'s cross-section profile.
 *
 * One instance per slider visual, because the accent colour and the body's fade alpha are its
 * uniforms. It is a Pixi `Filter` purely to borrow the offscreen-buffer plumbing — allocation,
 * sizing to the mesh's bounds at the renderer's own resolution, and the final composite.
 */
export class SliderBodyFilter extends Filter {
  constructor() {
    const uniforms = new UniformGroup({
      uAccent: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
      uBodyAlpha: { value: 1, type: 'f32' },
    })
    super({
      glProgram: GlProgram.from({ vertex: DEFAULT_FILTER_VERT, fragment: RAMP_FRAG, name: 'slider-body-ramp' }),
      resources: { sliderBodyUniforms: uniforms },
      // The mesh bounds already include the full tube width; a pixel of slack keeps the outermost
      // antialiased sliver from being clipped by the filter's own frame.
      padding: 1,
      // Without this the body would be resolved at resolution 1 and upscaled on a HiDPI display.
      resolution: 'inherit',
    })
  }

  setAccent(r: number, g: number, b: number): void {
    const v = this.resources.sliderBodyUniforms.uniforms.uAccent as Float32Array
    v[0] = r / 255
    v[1] = g / 255
    v[2] = b / 255
  }

  get bodyAlpha(): number {
    return this.resources.sliderBodyUniforms.uniforms.uBodyAlpha as number
  }

  set bodyAlpha(value: number) {
    this.resources.sliderBodyUniforms.uniforms.uBodyAlpha = value
  }
}
