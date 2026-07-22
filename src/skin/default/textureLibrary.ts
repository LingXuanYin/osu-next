// Builder functions for every visual element osu!web's default skin can produce. Each function
// returns raw SVG markup (wrapped to a data URI by resolveTexture.ts, not here, so builders stay
// trivially unit-testable / reusable). Shapes are intentionally flat and geometric — this is the
// always-available fallback skin, not a piece of fan art.
//
// Base elements (hitcircle, sliderb, approachcircle, cursor family, catch fruit/droplet/banana/
// catcher, ...) are drawn in neutral white/greyscale so the mode renderer can multiply-tint them
// with the active combo colour (catch bananas: their own 3-colour palette) at runtime, exactly like
// a real legacy skin's hitcircle.png / LegacyCatchHitObjectPiece's colouredSprite. Sharing one
// achromatic base per element is also what lets Pixi batch every fruit into a single draw call.
// Elements whose *colour itself* carries meaning (taiko don/kat, mania columns, judgement bursts)
// bake their colour in directly.

import { capsuleRect, circle, discGloss, donut, path, polygon, radialGlow, ring, roundedRect, shadedDisc, svg, text } from './svgShapes'

const WHITE = '#ffffff'

// ---- osu!standard hit-object family -----------------------------------------------------------
//
// Geometry note: these are authored on a 256x256 viewBox with the hit object's own radius at
// exactly 128, i.e. the drawn object fills the texture edge-to-edge. modes/osu/renderer.ts sizes
// every sprite to `radius * 2`, so "drawn radius == half the viewBox" is what makes an element's
// on-screen size equal the real gameplay radius. Anything drawn *outside* r=128 (glow) needs its
// own texture with its own known overdraw factor, never extra padding baked in here.
//
// 256 rather than the 128 these started at: the playfield is letterboxed at up to ~2x and the
// canvas runs at devicePixelRatio (capped 2), so a hit circle can land on ~4x its osu!pixel size.
// At a 128px source that upscale visibly softens the ring edge, which is the single most
// read-critical edge on the screen.

/** Ring thickness as a fraction of the object radius. Mirrors the ratio osu!'s own default skin
 *  uses for its hit-circle ring (`RingPiece(thickness: 9)` against `OBJECT_RADIUS = 64`, i.e.
 *  9/64) — a mechanic/proportion, not an asset. A hairline ring is the main reason a hit circle
 *  reads as a flat placeholder rather than a solid object. */
const RING_RATIO = 9 / 64

export function hitcircleTexture(): string {
  // Achromatic ramp only — see shadedDisc(): this element is multiply-tinted with the combo
  // colour at runtime, so any colour baked in here would fight the beatmap's [Colours].
  const body = `
    ${shadedDisc('hc', 128, 128, 127, [
      { offset: 0, colour: '#ffffff' },
      { offset: 0.5, colour: '#f2f2f2' },
      { offset: 0.82, colour: '#c8c8c8' },
      { offset: 1, colour: '#9a9a9a' },
    ])}
  `
  return svg(256, 256, body)
}

/** Untinted layer drawn over the tinted disc: the white ring plus the specular gloss. Split from
 *  hitcircleTexture because both must survive the combo-colour tint as *white*. */
export function hitcircleOverlayTexture(): string {
  const thickness = 128 * RING_RATIO
  const ringRadius = 128 - thickness / 2
  const body = `
    ${discGloss('hcg', 128, 128, 128 - thickness, { x: 96, y: 88, r: 104, opacity: 0.34 })}
    ${ring(128, 128, ringRadius - thickness / 2 - 1.5, 'rgba(0,0,0,0.22)', 3)}
    ${ring(128, 128, ringRadius, WHITE, thickness, 0.96)}
  `
  return svg(256, 256, body)
}

export function approachCircleTexture(): string {
  // Deliberately thinner than the hit circle's own ring so the two never read as the same object
  // when the approach circle lands on the hit circle at the perfect-hit instant.
  const thickness = 13
  return svg(256, 256, ring(128, 128, 128 - thickness / 2 - 1, WHITE, thickness, 0.95))
}

export function sliderBallTexture(): string {
  const thickness = 128 * (10 / 64) // DefaultSliderBall uses a chunkier ring than the hit circle
  const body = `
    ${circle(128, 128, 128 - thickness, { fill: WHITE, fillOpacity: 0.22 })}
    ${ring(128, 128, 128 - thickness / 2 - 1, WHITE, thickness, 0.98)}
  `
  return svg(256, 256, body)
}

export function sliderBallShadowTexture(): string {
  return svg(128, 128, circle(68, 70, 44, { fill: '#000000', fillOpacity: 0.18 }))
}

export function sliderBallHighlightTexture(): string {
  return svg(128, 128, radialGlow('sbspec', 46, 46, 26, WHITE, 0.75))
}

/** Ring + faint interior wash. The interior matters: while tracking, the follow circle should read
 *  as a lit *area* you are keeping the cursor inside, not as a bare outline. */
export function sliderFollowCircleTexture(): string {
  const thickness = 10
  const body = `
    ${circle(128, 128, 128 - thickness, { fill: WHITE, fillOpacity: 0.13 })}
    ${ring(128, 128, 128 - thickness / 2 - 1, WHITE, thickness, 0.85)}
  `
  return svg(256, 256, body)
}

/** Chevron rather than a solid triangle — a filled triangle at slider-head size reads as a
 *  separate hit object sitting on the repeat point; an outline chevron reads as "turn around". */
export function reverseArrowTexture(): string {
  const stroke = 20
  const body = `
    <path d="M 96 68 L 152 128 L 96 188" fill="none" stroke="${WHITE}" stroke-opacity="0.95"
      stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>
  `
  return svg(256, 256, body)
}

export function sliderScorePointTexture(): string {
  return svg(32, 32, circle(16, 16, 6, { fill: WHITE, fillOpacity: 0.9 }))
}

export function followPointTexture(): string {
  const body = polygon(
    [
      [16, 4],
      [28, 16],
      [16, 28],
      [4, 16],
    ],
    { fill: WHITE, fillOpacity: 0.75 },
  )
  return svg(32, 32, body)
}

/**
 * Soft halo, used twice by osu!standard: as the combo-coloured glow sitting behind a hit circle
 * while it is approaching, and as the hit-lighting burst on a successful hit.
 *
 * A plain two-stop radial gradient ramps linearly and reads as a flat disc with a fuzzy rim, so the
 * falloff below is sampled from an inverse-square-ish curve instead: bright core, fast decay, long
 * tail. That is what makes it read as light rather than as another circle.
 *
 * Sampled at 16 stops rather than a handful because this element is drawn additively at up to ~3x
 * the object radius; at that magnification a coarse stop list shows up as visible concentric
 * banding rings around every hit circle (observed, not theorised). Drawn white so it can be tinted
 * with the combo colour.
 */
export function lightingTexture(): string {
  const steps = 16
  const stops: string[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    // Smooth, fast-decaying falloff; squared so the core stays hot and the tail goes to nothing.
    const opacity = 0.62 * Math.pow(1 - t, 2.2)
    stops.push(`<stop offset="${(t * 100).toFixed(1)}%" stop-color="${WHITE}" stop-opacity="${opacity.toFixed(4)}"/>`)
  }
  const body = `<defs><radialGradient id="lighting" cx="50%" cy="50%" r="50%">
      ${stops.join('')}
    </radialGradient></defs>
    <circle cx="128" cy="128" r="128" fill="url(#lighting)"/>`
  return svg(256, 256, body)
}

// ---- spinner -------------------------------------------------------------------------------

export function spinnerBackgroundTexture(): string {
  return svg(256, 256, circle(128, 128, 118, { fill: '#141414', fillOpacity: 0.55 }))
}

export function spinnerMetreTexture(): string {
  const body = `<defs><linearGradient id="metre" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#ff6b6b"/>
      <stop offset="100%" stop-color="#ffd93d"/>
    </linearGradient></defs>
    ${roundedRect(4, 4, 24, 248, 6, { fill: 'url(#metre)' })}`
  return svg(32, 256, body)
}

export function spinnerGlowTexture(): string {
  return svg(256, 256, radialGlow('spinnerglow', 128, 128, 120, WHITE, 0.55))
}

export function spinnerBottomTexture(): string {
  return svg(256, 256, circle(128, 128, 110, { fill: WHITE, fillOpacity: 0.08 }))
}

export function spinnerTopTexture(): string {
  return svg(256, 256, ring(128, 128, 108, WHITE, 3, 0.8))
}

export function spinnerMiddleTexture(): string {
  return svg(256, 256, circle(128, 128, 70, { fill: WHITE, fillOpacity: 0.9 }))
}

export function spinnerMiddle2Texture(): string {
  return svg(256, 256, ring(128, 128, 40, WHITE, 3, 0.85))
}

export function spinnerBadgeTexture(label: string, fill: string, textColour: string): string {
  const w = Math.max(96, label.length * 26)
  const body = `
    ${roundedRect(2, 2, w - 4, 56, 14, { fill, fillOpacity: 0.92 })}
    ${text(w / 2, 30, 24, label, textColour)}
  `
  return svg(w, 60, body)
}

// ---- judgement particles / bursts (shared by osu!std + osu!mania) --------------------------

const JUDGEMENT_COLOURS: Record<string, string> = {
  '0': '#ff6b6b',
  '50': '#54a0ff',
  '100': '#1dd1a1',
  '200': '#4ecdc4',
  '300': '#ffd93d',
  '300g': '#fff4c2',
}

const JUDGEMENT_LABELS: Record<string, string> = {
  '0': 'MISS',
  '50': '50',
  '100': '100',
  '200': '200',
  '300': '300',
  '300g': 'PERFECT',
}

export function particleTexture(tier: string): string {
  const colour = JUDGEMENT_COLOURS[tier] ?? WHITE
  return svg(96, 96, radialGlow(`particle-${tier}`, 48, 48, 42, colour, 0.85))
}

export function judgementBurstTexture(tier: string): string {
  const colour = JUDGEMENT_COLOURS[tier] ?? WHITE
  const label = JUDGEMENT_LABELS[tier] ?? tier
  const w = Math.max(120, label.length * 24)
  const body = `
    ${roundedRect(2, 2, w - 4, 52, 12, { fill: colour, fillOpacity: 0.22 })}
    ${text(w / 2, 28, 22, label, colour)}
  `
  return svg(w, 56, body)
}

// ---- cursor ----------------------------------------------------------------------------------

export function cursorTexture(): string {
  const body = `
    ${radialGlow('cursorglow', 32, 32, 26, WHITE, 0.35)}
    ${circle(32, 32, 9, { fill: WHITE, fillOpacity: 0.95 })}
    <line x1="32" y1="10" x2="32" y2="20" stroke="${WHITE}" stroke-width="2" stroke-opacity="0.8"/>
    <line x1="32" y1="44" x2="32" y2="54" stroke="${WHITE}" stroke-width="2" stroke-opacity="0.8"/>
    <line x1="10" y1="32" x2="20" y2="32" stroke="${WHITE}" stroke-width="2" stroke-opacity="0.8"/>
    <line x1="44" y1="32" x2="54" y2="32" stroke="${WHITE}" stroke-width="2" stroke-opacity="0.8"/>
  `
  return svg(64, 64, body)
}

export function cursorMiddleTexture(): string {
  return svg(32, 32, circle(16, 16, 7, { fill: WHITE, fillOpacity: 0.95 }))
}

export function cursorTrailTexture(): string {
  return svg(64, 64, radialGlow('cursortrail', 32, 32, 28, WHITE, 0.5))
}

export function cursorSmokeTexture(): string {
  return svg(64, 64, radialGlow('cursorsmoke', 32, 32, 28, WHITE, 0.15))
}

export function cursorRippleTexture(): string {
  return svg(96, 96, ring(48, 48, 40, WHITE, 3, 0.5))
}

// ---- osu!mania ----------------------------------------------------------------------------------

export const MANIA_COLUMN_COLOURS = {
  normalA: '#dfe7ff',
  normalB: '#c9d4ff',
  special: '#ffd93d',
} as const

export type ManiaNoteVariant = 'tap' | 'head' | 'body' | 'tail'

export function maniaNoteTexture(colour: string, variant: ManiaNoteVariant): string {
  // colour is accepted for resolveTexture signature compatibility but the fills below are authored
  // ACHROMATIC-AROUND-#dfe7ff (the mania unity/NOTE_TEX_BASE) so noteTint()'s per-column tint reads
  // true. Argon ArgonNotePiece: a solid rounded rect with a vertical luminance gradient (darker at
  // the trailing edge, brightest #dfe7ff mid, lightest at the judgement-line-facing LEADING edge)
  // plus a bright specular lip at the leading edge; the hold body is DARKER than the caps.
  void colour
  if (variant === 'body') {
    // Hold middle: darker than the caps (Argon Darken ~0.6) with a HORIZONTAL sheen so a long body
    // stretched vertically still reads as a rounded tube (a horizontal gradient survives vertical
    // stretch; a vertical one or a corner radius does not, so rx stays 0 — the caps supply the
    // rounded silhouette). Authored 2:1 so placePiece scaling stays distortion-free.
    const body = `
      <defs><linearGradient id="mania-body" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#565e7e"/>
        <stop offset="50%" stop-color="#6f79a1"/>
        <stop offset="100%" stop-color="#565e7e"/>
      </linearGradient></defs>
      ${roundedRect(2, 0, 60, 32, 0, { fill: 'url(#mania-body)', fillOpacity: 0.9 })}
    `
    return svg(64, 32, body)
  }
  if (variant === 'tail') {
    // Far cap: dark at the rounded/outer end (bottom), bright toward the inner line-facing edge
    // (top), with a specular lip on that inner edge (the ruleset flips this vertically at render).
    const body = `
      <defs><linearGradient id="mania-tail" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#eef2ff"/>
        <stop offset="45%" stop-color="#dfe7ff"/>
        <stop offset="100%" stop-color="#aeb9dd"/>
      </linearGradient></defs>
      ${capsuleRect(2, 0, 60, 32, 10, { bottomLeft: true, bottomRight: true }, { fill: 'url(#mania-tail)', fillOpacity: 0.98 })}
      ${roundedRect(2, 0, 60, 6, 0, { fill: WHITE, fillOpacity: 0.6 })}
    `
    return svg(64, 32, body)
  }
  // 'tap' and 'head' read identically — the head of a long note looks like a normal tap note.
  // Vertical luminance ramp: trailing-dark (top) -> #dfe7ff mid -> leading-light (bottom), plus a
  // bright specular lip on the leading (judgement-line-facing, bottom) edge — mirrors Argon's lip.
  const body = `
    <defs><linearGradient id="mania-tap" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#aeb9dd"/>
      <stop offset="55%" stop-color="#dfe7ff"/>
      <stop offset="100%" stop-color="#eef2ff"/>
    </linearGradient></defs>
    ${capsuleRect(2, 0, 60, 32, 10, { topLeft: true, topRight: true, bottomLeft: true, bottomRight: true }, { fill: 'url(#mania-tap)', fillOpacity: 0.98 })}
    ${capsuleRect(2, 26, 60, 6, 6, { bottomLeft: true, bottomRight: true }, { fill: WHITE, fillOpacity: 0.6 })}
  `
  return svg(64, 32, body)
}

export function maniaKeyTexture(colour: string, pressed: boolean): string {
  // Official Argon ArgonKeyArea is a FILLED, glowing key area with NO border stroke (the outlined
  // box read as "不兼容"). Clean filled/rounded key at a readable opacity, plus a subtle bright
  // bottom edge instead of a full border. Fill stays the tintable achromatic base colour.
  const body = `
    ${roundedRect(2, 2, 60, 36, 6, { fill: colour, fillOpacity: pressed ? 0.92 : 0.55 })}
    ${capsuleRect(2, 32, 60, 6, 6, { bottomLeft: true, bottomRight: true }, { fill: WHITE, fillOpacity: pressed ? 0.5 : 0.28 })}
  `
  return svg(64, 40, body)
}

export function maniaStageBarTexture(): string {
  // Was ~12% white and effectively invisible. Restyle as a subtle bright edge gradient (brighter
  // down the middle of the frame bar) so the stage frame/separators read. Kept achromatic; the
  // ManiaRuleset controls the Sprite alpha on top of this.
  const body = `
    <defs><linearGradient id="mania-stage-bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.14"/>
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.14"/>
    </linearGradient></defs>
    ${roundedRect(0, 0, 16, 256, 0, { fill: 'url(#mania-stage-bar)' })}
  `
  return svg(16, 256, body)
}

export function maniaStageHintTexture(): string {
  return svg(256, 16, roundedRect(0, 6, 256, 4, 2, { fill: WHITE, fillOpacity: 0.8 }))
}

export function maniaWarningArrowTexture(): string {
  const body = polygon(
    [
      [8, 4],
      [8, 28],
      [26, 16],
    ],
    { fill: '#feca57', fillOpacity: 0.9 },
  )
  return svg(32, 32, body)
}

// ---- osu!taiko ----------------------------------------------------------------------------------

export function taikoDonTexture(): string {
  // Taiko notes bake their colour directly (NOT tinted), so unlike the mania/osu bases these get a
  // COLOURED radial luminance ramp + specular gloss (like the osu hitcircle / catch fruit) for
  // dimensionality — keeping don's existing red hue, just no longer a flat fill.
  const body = `
    ${shadedDisc('taiko-don', 64, 64, 58, [
      { offset: 0, colour: '#ff8a8a' },
      { offset: 0.55, colour: '#f05a5a' },
      { offset: 1, colour: '#e23b3b' },
    ])}
    ${discGloss('taiko-dong', 64, 64, 58, { x: 50, y: 46, r: 48, opacity: 0.36 })}
    ${ring(64, 64, 55, WHITE, 6, 0.9)}
  `
  return svg(128, 128, body)
}

export function taikoKatTexture(): string {
  // Kat keeps its hollow-centre donut (distinct silhouette from don) but the ring gets a coloured
  // radial ramp; donut() passes fill verbatim so a `url(#id)` gradient fill works. The gloss sits on
  // the top of the ring (not the transparent hollow) for a subtle sheen.
  const body = `
    <defs><radialGradient id="taiko-kat" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#8ab4ff"/>
      <stop offset="55%" stop-color="#5a8bf0"/>
      <stop offset="100%" stop-color="#3b6fe2"/>
    </radialGradient></defs>
    ${donut(64, 64, 58, 30, 'url(#taiko-kat)')}
    ${discGloss('taiko-katg', 64, 64, 58, { x: 64, y: 26, r: 22, opacity: 0.32 })}
    ${ring(64, 64, 55, WHITE, 6, 0.9)}
  `
  return svg(128, 128, body)
}

export function taikoDrumInnerTexture(): string {
  return svg(96, 96, circle(48, 48, 30, { fill: '#9aa0a6', fillOpacity: 0.85 }))
}

export function taikoDrumOuterTexture(): string {
  return svg(96, 96, ring(48, 48, 44, '#9aa0a6', 6, 0.85))
}

export function taikoDrumrollBodyTexture(): string {
  return svg(64, 48, roundedRect(0, 4, 64, 40, 20, { fill: '#ffd93d', fillOpacity: 0.85 }))
}

export function taikoDrumrollEndTexture(): string {
  const body = capsuleRect(0, 4, 32, 40, 20, { topLeft: true, bottomLeft: true }, { fill: '#ffd93d', fillOpacity: 0.85 })
  return svg(32, 48, body)
}

export function taikoBalloonTexture(): string {
  const body = `
    ${circle(64, 64, 56, { fill: '#ffd93d', fillOpacity: 0.9 })}
    ${ring(64, 64, 53, WHITE, 5, 0.8)}
  `
  return svg(128, 128, body)
}

// ---- osu!catch ----------------------------------------------------------------------------------

// The catch fruit/droplet/banana bodies below are authored *achromatic* (white→grey shading only):
// modes/catch/CatchRuleset.ts draws each object as a Sprite of the shared base texture and sets
// Sprite.tint to the combo colour (bananas: Banana.getBananaColour's own palette), exactly like
// osu!lazer's LegacyCatchHitObjectPiece (`colouredSprite.Colour = AccentColour` over a white base).
// A baked hue here would multiply against that tint and read muddy, so every fill stays greyscale.
// The white→grey ramp (rather than flat white) survives the tint as a lit-centre/darker-rim shaded
// fruit instead of a flat plastic slab — the same reason osu!standard's hitcircle uses shadedDisc.

/** osu!catch fruit body. `kind` is accepted for call-site compatibility but no longer affects the
 *  output — the fruit's colour is the runtime combo tint, not the fruit name, so every fruit
 *  resolves ONE shared base texture and Pixi batches them into a single draw call. */
export function fruitTexture(_kind?: string): string {
  const body = `
    ${shadedDisc('fruit-body', 32, 36, 26, [
      { offset: 0, colour: '#ffffff' },
      { offset: 0.62, colour: '#e8e8e8' },
      { offset: 1, colour: '#8f8f8f' },
    ])}
    ${roundedRect(29, 4, 6, 14, 3, { fill: '#cfcfcf' })}
    ${polygon(
      [
        [35, 8],
        [48, 4],
        [40, 16],
      ],
      { fill: '#e2e2e2', fillOpacity: 0.9 },
    )}
  `
  return svg(64, 64, body)
}

export function bananaTexture(): string {
  const body = `
    <defs><linearGradient id="banana-shade" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#9a9a9a"/>
    </linearGradient></defs>
    <path d="M 12 52 C 10 30, 24 10, 46 8 C 40 14, 30 26, 26 44 C 24 50, 18 54, 12 52 Z" fill="url(#banana-shade)"/>
  `
  return svg(64, 64, body)
}

export function dropletTexture(): string {
  const body = `
    <defs><radialGradient id="droplet-shade" cx="45%" cy="62%" r="60%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#e6e6e6"/>
      <stop offset="100%" stop-color="#8f8f8f"/>
    </radialGradient></defs>
    <path d="M 16 4 C 24 16, 30 24, 30 32 A 14 14 0 1 1 2 32 C 2 24, 8 16, 16 4 Z" fill="url(#droplet-shade)"/>
  `
  return svg(32, 40, body)
}

/** osu!catch catcher plate. Achromatic so CatchRuleset's redrawCatcher can tint it with
 *  CATCHER_BASE_COLOUR (near-white) normally and HYPER_DASH_COLOUR (red) on hyperdash — the same
 *  colour its Graphics fallback fills the trapezoid with, so textured and fallback catchers match. */
export function catcherTexture(): string {
  const body = `
    ${roundedRect(4, 8, 152, 24, 10, { fill: '#ffffff' })}
    ${roundedRect(4, 8, 152, 24, 10, { fill: 'none', stroke: 'rgba(0,0,0,0.25)', strokeWidth: 2 })}
    ${roundedRect(70, 0, 20, 12, 4, { fill: '#d0d0d0' })}
  `
  return svg(160, 40, body)
}
