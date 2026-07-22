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

/** Simple radial-gradient glow used for lighting/particle/cursor-trail elements. Each caller gets its own <defs> id. */
export function radialGlow(id: string, cx: number, cy: number, r: number, colour: string, opacity = 0.9): string {
  return `<defs><radialGradient id="${id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${colour}" stop-opacity="${opacity}"/>
      <stop offset="100%" stop-color="${colour}" stop-opacity="0"/>
    </radialGradient></defs>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})"/>`
}

export interface GradientStop {
  /** 0..1 along the gradient. */
  offset: number
  /** Any CSS colour string. */
  colour: string
  opacity?: number
}

/**
 * Radial gradient disc whose stops are *greyscale luminance*, not colour. Consumers that get
 * multiply-tinted at runtime (osu!standard's hit circle, taiko's don/kat bodies) must be drawn
 * this way: a flat white disc tints to a flat, plasticky slab of the combo colour, whereas a
 * white→grey radial ramp tints to the same hue with a lit centre and a darker rim, which is what
 * gives a hit circle its readable "raised disc" shading. Keep every stop achromatic.
 */
export function shadedDisc(id: string, cx: number, cy: number, r: number, stops: GradientStop[]): string {
  return `<defs><radialGradient id="${id}" cx="50%" cy="50%" r="50%">
      ${gradientStops(stops)}
    </radialGradient></defs>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})"/>`
}

/**
 * Off-centre radial highlight clipped to a circle — the specular "gloss" pass. Drawn as a separate
 * element from the disc it sits on because it must stay *untinted* white: baking it into a
 * tintable disc would turn the highlight the combo colour too and cancel the whole effect.
 */
export function discGloss(
  id: string,
  cx: number,
  cy: number,
  clipR: number,
  highlight: { x: number; y: number; r: number; opacity: number },
): string {
  return `<defs>
      <radialGradient id="${id}-g" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="${highlight.opacity}"/>
        <stop offset="55%" stop-color="#ffffff" stop-opacity="${highlight.opacity * 0.35}"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
      </radialGradient>
      <clipPath id="${id}-c"><circle cx="${cx}" cy="${cy}" r="${clipR}"/></clipPath>
    </defs>
    <g clip-path="url(#${id}-c)">
      <circle cx="${highlight.x}" cy="${highlight.y}" r="${highlight.r}" fill="url(#${id}-g)"/>
    </g>`
}

function gradientStops(stops: GradientStop[]): string {
  return stops
    .map((s) => `<stop offset="${s.offset * 100}%" stop-color="${s.colour}" stop-opacity="${s.opacity ?? 1}"/>`)
    .join('')
}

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
