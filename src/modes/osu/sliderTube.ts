// Slider-body geometry + cross-section colouring for osu!standard.
//
// Why a mesh and not a fat stroked polyline: an osu! slider body is not a solid tube, it is a
// *cross-section gradient* — a white border on the outside, then the combo colour running from
// mostly-opaque just inside the border to mostly-transparent along the centre line, so the track
// reads as a hollow channel you can see the playfield through. That profile is brightest at the
// EDGE and faintest at the CENTRE.
//
// That is impossible to build by stacking stroked polylines of decreasing width: source-over
// compositing is monotonically non-decreasing in alpha, so wherever strokes overlap the result can
// only ever get *more* opaque. Stacking narrower strokes on top always yields a centre that is at
// least as opaque as the edge — exactly backwards. (The previous implementation sidestepped this
// by drawing one flat 50%-alpha stroke, which is why the body read as a solid muddy pipe.)
//
// osu! itself solves this by drawing the path as geometry textured with a 1-D cross-section ramp
// (osu.Game.Rulesets.Osu/Skinning/SliderBody.cs's DefaultDrawableSliderPath.ColourAt). We do the
// same: build a triangle strip along the path whose U coordinate runs 0 → 1 across the tube's
// width, and sample a baked ramp texture. The ramp is the mechanism; the pixels are ours.

import { Texture } from 'pixi.js'
import type { Vec2 } from '../../beatmap/sliderPath'

/** Fraction of the tube's *radius*, measured inward from the outer edge, occupied by the border.
 *  Matches osu!'s DrawableSliderPath.BORDER_PORTION. */
const BORDER_PORTION = 0.128
/** Accent alpha immediately inside the border, and along the centre line. osu!'s
 *  DefaultDrawableSliderPath opacity_at_edge / opacity_at_centre. */
const OPACITY_AT_EDGE = 0.8
const OPACITY_AT_CENTRE = 0.3

/** Width of the baked 1-D ramp. 128 texels across the full tube width is far more than the ~80
 *  device pixels a tube is normally drawn at, so the border edge stays crisp under magnification. */
const RAMP_TEXELS = 128
/** Outermost slice of the ramp used to fade alpha to zero. The mesh has hard polygon edges and
 *  gets no multisampling, so without this the tube's silhouette aliases badly; ramping inside the
 *  geometry is how the edge gets antialiased. */
const EDGE_FEATHER = 0.055

/**
 * Bakes the cross-section ramp for one accent colour into a 1-pixel-tall texture.
 *
 * U maps across the whole tube: 0 and 1 are the two outer edges, 0.5 is the centre line. `position`
 * below is osu!'s parameter — distance inward from the nearest edge, 0 at the edge and 1 at the
 * centre — so the two halves are mirror images and cap fans (rim at U=0, hub at U=0.5) sample the
 * same profile as the body quads without a seam.
 */
export function buildSliderRampTexture(accent: { r: number; g: number; b: number }): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = RAMP_TEXELS
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (!ctx) return Texture.WHITE

  const image = ctx.createImageData(RAMP_TEXELS, 1)
  for (let i = 0; i < RAMP_TEXELS; i++) {
    const u = (i + 0.5) / RAMP_TEXELS
    const position = 1 - Math.abs(2 * u - 1) // 0 at either edge, 1 at the centre line
    let r: number
    let g: number
    let b: number
    let a: number
    if (position <= BORDER_PORTION) {
      r = 255
      g = 255
      b = 255
      a = 1
    } else {
      const t = (position - BORDER_PORTION) / (1 - BORDER_PORTION)
      r = accent.r
      g = accent.g
      b = accent.b
      a = OPACITY_AT_EDGE - (OPACITY_AT_EDGE - OPACITY_AT_CENTRE) * t
    }
    // Feather the outermost sliver to zero so the mesh silhouette is antialiased.
    if (position < EDGE_FEATHER) a *= position / EDGE_FEATHER

    const o = i * 4
    image.data[o] = r
    image.data[o + 1] = g
    image.data[o + 2] = b
    image.data[o + 3] = Math.round(a * 255)
  }
  ctx.putImageData(image, 0, 0)

  const texture = Texture.from(canvas)
  // Clamp: the ramp is a gradient across the tube, and wrapping would bleed the opaque white
  // border across the centre line.
  texture.source.addressMode = 'clamp-to-edge'
  texture.source.scaleMode = 'linear'
  return texture
}

export interface TubeGeometryData {
  positions: Float32Array
  uvs: Float32Array
  indices: Uint32Array
}

/** Segments per end cap. The caps are half-discs; 12 keeps them round at the largest CS. */
const CAP_SEGMENTS = 12
/** Miter limit, as the minimum cosine of the half-angle between adjacent segments. Below this the
 *  offset is clamped instead of spiking to infinity on a hairpin. */
const MIN_MITER_COS = 0.45
/** Longest allowed gap between consecutive tube cross-sections, in osu!pixels. Slider paths arrive
 *  as polylines whose vertex spacing varies wildly (a linear slider is 2 points end to end), and
 *  widely-spaced cross-sections make a curve visibly faceted. */
const MAX_SEGMENT_LEN = 6

/**
 * Builds a triangle strip along `points`, offset ±radius, with round caps at both ends.
 *
 * Known limitation, stated plainly: adjacent cross-sections share vertices and use a miter join, so
 * the strip never self-overlaps on gentle curves — but a slider that genuinely crosses over itself
 * (or doubles back inside its own width) draws the tube twice there, and the semi-transparent
 * interior double-blends into a visibly brighter patch. osu! avoids this with a depth buffer, which
 * Pixi's batched 2-D renderer does not expose. Gentle-to-moderate curvature — nearly every real
 * slider — is unaffected; hairpins get a slightly cut outer corner from the miter clamp instead of
 * a bowtie.
 */
export function buildTubeGeometry(points: readonly Vec2[], radius: number, offsetX: number, offsetY: number): TubeGeometryData {
  const pts = densify(dedupe(points, offsetX, offsetY))
  if (pts.length < 2) {
    // Degenerate path (zero-length slider): emit a tiny stub so the caps still draw a disc.
    const p = pts[0] ?? { x: 0, y: 0 }
    pts.length = 0
    pts.push({ x: p.x - 0.01, y: p.y }, { x: p.x + 0.01, y: p.y })
  }

  const n = pts.length
  const bodyVerts = n * 2
  const capVerts = (CAP_SEGMENTS + 2) * 2 // hub + rim per cap
  const totalVerts = bodyVerts + capVerts

  const positions = new Float32Array(totalVerts * 2)
  const uvs = new Float32Array(totalVerts * 2)
  const indices = new Uint32Array((n - 1) * 6 + CAP_SEGMENTS * 3 * 2)

  // --- body ---------------------------------------------------------------------------------
  let ii = 0
  for (let i = 0; i < n; i++) {
    const { nx, ny, scale } = miterAt(pts, i)
    const ox = nx * radius * scale
    const oy = ny * radius * scale
    positions[i * 4] = pts[i].x - ox
    positions[i * 4 + 1] = pts[i].y - oy
    positions[i * 4 + 2] = pts[i].x + ox
    positions[i * 4 + 3] = pts[i].y + oy
    uvs[i * 4] = 0
    uvs[i * 4 + 1] = 0.5
    uvs[i * 4 + 2] = 1
    uvs[i * 4 + 3] = 0.5

    if (i < n - 1) {
      const a = i * 2
      indices[ii++] = a
      indices[ii++] = a + 1
      indices[ii++] = a + 2
      indices[ii++] = a + 1
      indices[ii++] = a + 3
      indices[ii++] = a + 2
    }
  }

  // --- caps ---------------------------------------------------------------------------------
  // Half-disc fan: hub at U=0.5 (centre-line colour), rim at U=0 (outer-edge colour). Sweeping
  // from the tube's own +normal round the outside to its -normal makes the fan meet the body quad
  // exactly at the two seam vertices.
  let vi = bodyVerts
  ii = emitCap(pts[0], pts[1], radius, positions, uvs, indices, ii, vi)
  vi += CAP_SEGMENTS + 2
  emitCap(pts[n - 1], pts[n - 2], radius, positions, uvs, indices, ii, vi)

  return { positions, uvs, indices }
}

function emitCap(
  tip: Vec2,
  inward: Vec2,
  radius: number,
  positions: Float32Array,
  uvs: Float32Array,
  indices: Uint32Array,
  indexCursor: number,
  vertexBase: number,
): number {
  const dx = tip.x - inward.x
  const dy = tip.y - inward.y
  const len = Math.hypot(dx, dy) || 1
  const outAngle = Math.atan2(dy / len, dx / len)

  positions[vertexBase * 2] = tip.x
  positions[vertexBase * 2 + 1] = tip.y
  uvs[vertexBase * 2] = 0.5
  uvs[vertexBase * 2 + 1] = 0.5

  for (let s = 0; s <= CAP_SEGMENTS; s++) {
    const a = outAngle - Math.PI / 2 + (Math.PI * s) / CAP_SEGMENTS
    const v = vertexBase + 1 + s
    positions[v * 2] = tip.x + Math.cos(a) * radius
    positions[v * 2 + 1] = tip.y + Math.sin(a) * radius
    uvs[v * 2] = 0
    uvs[v * 2 + 1] = 0.5
  }

  let ii = indexCursor
  for (let s = 0; s < CAP_SEGMENTS; s++) {
    indices[ii++] = vertexBase
    indices[ii++] = vertexBase + 1 + s
    indices[ii++] = vertexBase + 2 + s
  }
  return ii
}

/** Averaged (miter) normal at vertex i, with the offset scale needed to keep the tube's width
 *  constant through the corner, clamped so hairpins cut the corner rather than spiking. */
function miterAt(pts: readonly Vec2[], i: number): { nx: number; ny: number; scale: number } {
  const n = pts.length
  const prev = i > 0 ? unit(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) : null
  const next = i < n - 1 ? unit(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) : null

  if (!prev) return { nx: -next!.y, ny: next!.x, scale: 1 }
  if (!next) return { nx: -prev.y, ny: prev.x, scale: 1 }

  const mx = prev.x + next.x
  const my = prev.y + next.y
  const m = unit(mx, my)
  if (m.x === 0 && m.y === 0) {
    // Exact 180° reversal — no meaningful miter; fall back to the incoming normal.
    return { nx: -prev.y, ny: prev.x, scale: 1 }
  }
  const nx = -m.y
  const ny = m.x
  // cos of the half-angle between the segments; offset must grow by 1/cos to hold the width.
  const cos = Math.max(nx * -next.y + ny * next.x, MIN_MITER_COS)
  return { nx, ny, scale: 1 / Math.abs(cos || 1) }
}

function unit(x: number, y: number): Vec2 {
  const l = Math.hypot(x, y)
  return l > 1e-6 ? { x: x / l, y: y / l } : { x: 0, y: 0 }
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

/** Subdivides any segment longer than MAX_SEGMENT_LEN. Original vertices are always kept, so real
 *  corners (a red anchor, a linear slider's elbow) stay sharp instead of being sampled away. */
function densify(points: Vec2[]): Vec2[] {
  if (points.length < 2) return points
  const out: Vec2[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const steps = Math.ceil(len / MAX_SEGMENT_LEN)
    for (let s = 1; s < steps; s++) {
      const t = s / steps
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
    out.push(b)
  }
  return out
}
