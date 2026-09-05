// Small, dependency-free helpers for building the flat/geometric SVG shapes that make up
// osu!web's original default skin. Every element in this skin is generated procedurally
// from these primitives at runtime — no binary image assets, zero copyright risk.

/** Wraps an SVG data URI. SVGs are plain ASCII markup so btoa() is safe without any UTF-8 dance. */
export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

/** Every generated skin texture rasterizes at RASTER_SCALE× its authored (viewBox) size. The
 *  playfield is letterboxed up to ~2.8× and the canvas runs at devicePixelRatio (capped 2), so an
 *  element can land on ~5× its osu!pixel size on screen; rasterizing the *vector* source larger
 *  keeps its edges crisp there instead of upscaling a too-small bitmap — the root of the "textures
 *  look blurry when scaled" report. The viewBox (logical coordinate space every builder authors
 *  against) is unchanged, so no shape math changes; only the output pixel resolution grows. Kept
 *  moderate — texture memory grows with its square, and the user flagged VRAM. */
const RASTER_SCALE = 2.5

export function svg(width: number, height: number, body: string): string {
  const rw = Math.round(width * RASTER_SCALE)
  const rh = Math.round(height * RASTER_SCALE)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${rw}" height="${rh}" viewBox="0 0 ${width} ${height}">${body}</svg>`
}

export interface CircleStyle {
  fill?: string
  fillOpacity?: number
  stroke?: string
  strokeWidth?: number
  strokeOpacity?: number
}

export function circle(cx: number, cy: number, r: number, style: CircleStyle = {}): string {
  const attrs = styleAttrs(style)
  return `<circle cx="${cx}" cy="${cy}" r="${r}" ${attrs}/>`
}

/** A ring (annulus): drawn as a stroked circle so the centre stays transparent. */
export function ring(cx: number, cy: number, r: number, stroke: string, strokeWidth: number, strokeOpacity = 1): string {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}"/>`
}

/** Donut shape via evenodd fill rule — used for taiko "kat" notes (hollow centre reads distinctly from "don"). */
export function donut(cx: number, cy: number, outerR: number, innerR: number, fill: string): string {
  return `<path fill-rule="evenodd" fill="${fill}" d="
    M ${cx - outerR} ${cy} a ${outerR} ${outerR} 0 1 0 ${outerR * 2} 0 a ${outerR} ${outerR} 0 1 0 ${-outerR * 2} 0 Z
    M ${cx - innerR} ${cy} a ${innerR} ${innerR} 0 1 1 ${innerR * 2} 0 a ${innerR} ${innerR} 0 1 1 ${-innerR * 2} 0 Z
  "/>`
}

export interface RectStyle {
  fill?: string
  fillOpacity?: number
  stroke?: string
  strokeWidth?: number
  strokeOpacity?: number
}

export function roundedRect(
  x: number,
  y: number,
  w: number,
  h: number,
  rx: number,
  style: RectStyle = {},
): string {
  const attrs = styleAttrs(style)
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${attrs}/>`
}

/** Rect rounded only on selected corners — used for long-note heads/tails (osu!mania). */
export function capsuleRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  corners: { topLeft?: boolean; topRight?: boolean; bottomLeft?: boolean; bottomRight?: boolean },
  style: RectStyle = {},
): string {
  const tl = corners.topLeft ? r : 0
  const tr = corners.topRight ? r : 0
  const br = corners.bottomRight ? r : 0
  const bl = corners.bottomLeft ? r : 0
  const d = `
    M ${x + tl} ${y}
    L ${x + w - tr} ${y}
    A ${tr} ${tr} 0 0 1 ${x + w} ${y + tr}
    L ${x + w} ${y + h - br}
    A ${br} ${br} 0 0 1 ${x + w - br} ${y + h}
    L ${x + bl} ${y + h}
    A ${bl} ${bl} 0 0 1 ${x} ${y + h - bl}
    L ${x} ${y + tl}
    A ${tl} ${tl} 0 0 1 ${x + tl} ${y}
    Z
  `
  const attrs = styleAttrs(style)
  return `<path d="${d}" ${attrs}/>`
}

/** The stroke-only counterpart to `capsuleRect()`'s one-end-rounded shape: an OPEN path (no closing
 *  segment) tracing just the two straight sides plus the rounded corners at ONE end — `roundedEnd`
 *  picks top or bottom — and deliberately leaving the opposite (square) end unstroked. Used for a
 *  hold note's head/tail cap keyline (osu!mania): that end butts directly against the stretched body
 *  piece with no gap, so a closed rect stroke would trace a second line right on top of the seam the
 *  body's own edge already sits on. An open path can't do that — there is nothing to stroke there. */
export function capsuleEndOutline(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  roundedEnd: 'top' | 'bottom',
  style: Pick<RectStyle, 'stroke' | 'strokeWidth' | 'strokeOpacity'> = {},
): string {
  const d = roundedEnd === 'bottom'
    ? `M ${x} ${y}
       L ${x} ${y + h - r}
       A ${r} ${r} 0 0 0 ${x + r} ${y + h}
       L ${x + w - r} ${y + h}
       A ${r} ${r} 0 0 0 ${x + w} ${y + h - r}
       L ${x + w} ${y}`
    : `M ${x} ${y + h}
       L ${x} ${y + r}
       A ${r} ${r} 0 0 1 ${x + r} ${y}
       L ${x + w - r} ${y}
       A ${r} ${r} 0 0 1 ${x + w} ${y + r}
       L ${x + w} ${y + h}`
  const attrs = styleAttrs(style)
  return `<path d="${d}" fill="none" ${attrs}/>`
}

// chamferRect() (a rect with 45°-cut corners), a full-stadium capsule shape and skewTopRect() (a rect
// with a sheared top edge) used to live here — osu!mania's first three redesign passes, in order: an
// invented 45°-chamfer motif; a rect fully rounded on its short axis to speak osu!std's own
// circle/capsule language; osu!lazer's own "Argon" skin's rectangle-plus-vertical-gradient system
// ported verbatim. All three are gone, for the same underlying reason each time: borrowing an official
// skin's specific silhouette (down to its exact corner-radius ratio) is still borrowing, whichever
// official skin it is. Round four's own receptor additionally reached for `skewTopRect()` — this
// project's own global "shear" signature (app.css's `--shear: -6deg`) cut across the receptor's top
// edge, on the theory that *some* callback to that signature belonged on the one piece of mania stage
// architecture. An independent design review rejected that piece specifically: app.css's shear is
// authored as a barely-visible ~6° lean on small, secondary interactive chrome (SongSelect.svelte's
// filter chips, its one sheared CTA button per screen) — never as a large, permanently-visible
// coloured block's own silhouette. A receptor is exactly that: a big, static, saturated shape sitting
// at the bottom of the stage for the entire play. Cut at an angle, it reads not as "this app's
// parallelogram accent" but as a keycap/trapezoid borrowed from another rhythm game's own skin
// vocabulary — a fourth unrelated genre reference, just like the three it replaced. `skewTopRect()`
// is gone with it; see textureLibrary.ts's osu!mania section header for the shape language that
// replaced it (small-radius `roundedRect()` fills, no shear, on every mania element without
// exception) and maniaKeyTexture()'s own doc for the receptor specifically.

export function polygon(points: Array<[number, number]>, style: RectStyle = {}): string {
  const pts = points.map(([x, y]) => `${x},${y}`).join(' ')
  const attrs = styleAttrs(style)
  return `<polygon points="${pts}" ${attrs}/>`
}

export function path(d: string, style: RectStyle = {}): string {
  const attrs = styleAttrs(style)
  return `<path d="${d}" ${attrs}/>`
}

export function text(x: number, y: number, size: number, content: string, fill: string, weight = 700): string {
  return `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle" dominant-baseline="middle">${escapeXml(content)}</text>`
}

/**
 * Circular arc, stroked only — the flat-design replacement for a specular gloss blob. A 1–3px
 * bright arc hugging the inside of a disc's rim reads as "this edge catches light" without any
 * ramped fill, which is how osu!lazer's Argon pieces imply volume (border + edge highlight, never
 * a radial ramp). Angles are degrees, 0 = +x axis, growing clockwise in SVG's y-down space.
 */
export function arc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  stroke: string,
  strokeWidth: number,
  strokeOpacity = 1,
): string {
  const a0 = (startDeg * Math.PI) / 180
  const a1 = (endDeg * Math.PI) / 180
  const x0 = (cx + Math.cos(a0) * r).toFixed(2)
  const y0 = (cy + Math.sin(a0) * r).toFixed(2)
  const x1 = (cx + Math.cos(a1) * r).toFixed(2)
  const y1 = (cy + Math.sin(a1) * r).toFixed(2)
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0
  const sweep = endDeg > startDeg ? 1 : 0
  return `<path d="M ${x0} ${y0} A ${r} ${r} 0 ${large} ${sweep} ${x1} ${y1}" fill="none" stroke="${stroke}"
    stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}" stroke-linecap="round"/>`
}

/**
 * Radial *glow* (light bloom), the one soft falloff this skin still uses. It is not a shading
 * gradient: nothing here is trying to fake a lit surface — it is the flat-design "glow"/box-shadow
 * primitive (lighting bursts, particles, cursor trail, spinner bloom), which stays legal under the
 * no-gradients style rule exactly the way `box-shadow` does in CSS. Every filled *surface* in this
 * skin is a flat colour with a stroke and, where volume is wanted, a thin `arc()` edge highlight.
 * Each caller gets its own <defs> id.
 */
export function radialGlow(id: string, cx: number, cy: number, r: number, colour: string, opacity = 0.9): string {
  return `<defs><radialGradient id="${id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${colour}" stop-opacity="${opacity}"/>
      <stop offset="100%" stop-color="${colour}" stop-opacity="0"/>
    </radialGradient></defs>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})"/>`
}

export interface GradientStop {
  /** 0..1 along the gradient axis (top → bottom). */
  offset: number
  /** Stop colour. Defaults to the rect's `colour` argument when omitted. */
  colour?: string
  opacity: number
}

/**
 * A rect filled with a strictly VERTICAL (top→bottom) linear ramp, optionally rounded.
 *
 * This is the one gradient primitive osu!lazer's Argon osu!mania skin actually uses, and it uses it
 * three times, always on the same axis — the scroll axis:
 *   * `ArgonNotePiece`'s bottom Box: `ColourInfo.GradientVertical(Black.Opacity(0), Black)`, the dark
 *     "fades in from a distance" wash behind every note/hold-tail cap;
 *   * the same piece's accent Box: `GradientVertical(accent.Lighten(0.1f), accent)`, a deliberately
 *     tiny value step across the coloured block;
 *   * `ArgonColumnBackground`'s `backgroundOverlay`: `GradientVertical(accent.Opacity(0.6f),
 *     accent.Opacity(0f))` (flipped per scroll direction so the bright end always hugs the hit
 *     target), drawn ADDITIVE — the key-press light wash.
 * All three are linear ramps along the playfield's vertical axis, never radial, and none of them is
 * shading a surface to fake volume — which is what keeps them inside this skin's flat-design rule
 * (see textureLibrary.ts's osu!mania section header).
 *
 * Each caller supplies its own `<defs>` id.
 */
export function verticalGradientRect(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  rx: number,
  colour: string,
  stops: GradientStop[],
): string {
  const stopEls = stops
    .map((s) => `<stop offset="${(s.offset * 100).toFixed(2)}%" stop-color="${s.colour ?? colour}" stop-opacity="${s.opacity}"/>`)
    .join('')
  return `<defs><linearGradient id="${id}" x1="0%" y1="0%" x2="0%" y2="100%">${stopEls}</linearGradient></defs>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="url(#${id})"/>`
}

// shadedDisc()/discGloss() (a greyscale radial luminance ramp + an off-centre specular blob) used to
// live here and were how the hit circle / taiko heads / catch fruit faked volume. Both are gone:
// the skin's style rule is now flat fill + stroke + a thin `arc()` edge highlight, so there is no
// gradient primitive left to reach for. Anything that needs to read as "raised" gets a dark
// separation stroke on the outside and a bright arc on the inside instead.

function styleAttrs(style: CircleStyle & RectStyle): string {
  const parts: string[] = []
  if (style.fill !== undefined) parts.push(`fill="${style.fill}"`)
  if (style.fillOpacity !== undefined) parts.push(`fill-opacity="${style.fillOpacity}"`)
  if (style.stroke !== undefined) parts.push(`stroke="${style.stroke}"`)
  if (style.strokeWidth !== undefined) parts.push(`stroke-width="${style.strokeWidth}"`)
  if ('strokeOpacity' in style && style.strokeOpacity !== undefined) parts.push(`stroke-opacity="${style.strokeOpacity}"`)
  return parts.join(' ')
}

function escapeXml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
