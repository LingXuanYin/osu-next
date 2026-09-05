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

import { arc, capsuleEndOutline, capsuleRect, circle, donut, path, polygon, radialGlow, ring, roundedRect, svg, text, verticalGradientRect } from './svgShapes'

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

// BORDER_PORTION (std's slider-tube cross-section rim width, 0.128) used to be re-declared here so
// osu!mania's hold body could measure its own rim against std's. Gone with that whole idea: official
// ArgonHoldBodyPiece has no rim at all — it is one flat Box at accentColour.Darken(0.6f) — so there
// is nothing left in this file to measure against std's tube. See the osu!mania section header.

export function hitcircleTexture(): string {
  // FLAT. Was a 4-stop white→grey radial ramp (shadedDisc) faking a lit dome; the ramp is gone and
  // the disc is one solid achromatic fill, so the combo tint lands as exactly the beatmap's colour
  // over the whole face (Argon's hit circle is a flat accent disc, not a shaded ball). Kept at a
  // hair under pure white so hitcircleOverlayTexture's white edge highlight still reads *brighter*
  // than the face after the multiply-tint — the flat-design stand-in for the old specular blob.
  // Achromatic only: any hue baked in here would fight the beatmap's [Colours].
  const body = `
    ${circle(128, 128, 127, { fill: '#efefef' })}
  `
  return svg(256, 256, body)
}

/** Untinted layer drawn over the tinted disc: the white ring, a dark separation stroke and a thin
 *  bright edge highlight. Split from hitcircleTexture because all of it must survive the
 *  combo-colour tint as *white*. */
export function hitcircleOverlayTexture(): string {
  const thickness = 128 * RING_RATIO
  const ringRadius = 128 - thickness / 2
  const innerEdge = ringRadius - thickness / 2
  const body = `
    ${ring(128, 128, innerEdge - 1.5, 'rgba(0,0,0,0.28)', 3)}
    ${arc(128, 128, innerEdge - 4, 165, 340, WHITE, 3, 0.34)}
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

/** The legacy `sliderb-spec` specular pass. FLAT: was a radial white blob (a gloss highlight, the
 *  same trick removed from the hit circle and the taiko heads); now a thin bright arc riding the
 *  ball's upper-left edge. */
export function sliderBallHighlightTexture(): string {
  return svg(128, 128, arc(64, 64, 44, 175, 300, WHITE, 5, 0.6))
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
  // FLAT. Was a red→yellow vertical linearGradient down the whole bar; now one solid amber fill
  // with a dark keyline and a 2px bright inner lip on the left edge, so the metre still reads as a
  // solid object against the spinner's dark disc without ramping through two hues.
  const body = `
    ${roundedRect(4, 4, 24, 248, 6, { fill: '#ffc93d' })}
    ${roundedRect(4, 4, 24, 248, 6, { fill: 'none', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 2 })}
    ${roundedRect(7, 7, 3, 242, 1.5, { fill: WHITE, fillOpacity: 0.4 })}
  `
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
//
// Round six. Rounds one through three (an invented 45°-chamfer motif; a std-style circle/ring/
// capsule pass; a verbatim port of osu!lazer's own "Argon" mania skin, corner radii and all) borrowed
// a genre/skin's silhouette wholesale and are all gone. Round four tried to stop asking "what does a
// mania skin look like" and ask instead "what does THIS project's own chrome look like, applied to a
// falling rectangle", and round five chased an independent review's "reads as a flat printed sticker"
// finding by ADDING two things: a per-note always-on additive backlight (ManiaRuleset.ts's since-
// removed NOTE_GLOW_ALPHA/NOTE_GLOW_SCALE) and a two-stroke inset keyline — a near-opaque white ring a
// few px inside the fill's own edge, PLUS a dark separation ring outside it. Direct user feedback on
// round five's real screenshots: the notes, hold notes named specifically, "aren't right — redesign,
// keep it simple, no decorative flourishes" (原话:"note,特别是长条的设计不太行,重新设计。保持简洁,
// 不要加花里胡哨的东西"). Comparing the screenshots side by side with that ask: a note lit by a
// permanent halo and traced by two concentric rings reads as a bordered badge sitting under a
// nightlight, not a plain flat rectangle — exactly the kind of added-not-removed decoration the
// feedback rules out. Round six is a pure SUBTRACTION pass, not another add-a-layer pass: the
// backlight is deleted outright (a glow that never changes state carries no information — see
// ManiaNoteVisual's own doc in ManiaRuleset.ts; ManiaExplosionVisual's own genuine hit-flash glow is
// untouched, since that one IS a real feedback event) and the two-stroke ring collapses into ONE
// stroke traced directly on the fill's own boundary — see maniaNoteOverlayTexture's own doc for why
// that alone removes the "sticker" reading without needing a second colour or a second ring to do it.
//
// SHAPE. Every fill piece (note head, hold tail, receptor) is `roundedRect()` at MANIA_CORNER — a
// small radius (see that constant's own doc), the same proportion app.css's own `--r1`/`--r2` panel
// corners sit in, deliberately far from both a chamfer (0%) and a capsule/stadium (50%). A hold's body
// is a square-cornered slab (unrounded — see maniaNoteTexture's own doc for why that one shape stays
// square). No element on the mania stage carries a shear any more — round four's one exception (the
// receptor) is gone, see svgShapes.ts's own retrospective comment for why.
//
// MATERIAL. Every FILL is one flat, single-value colour — no `verticalGradientRect`, no radial ramp,
// nothing here fakes volume by shading a surface. What used to be a gradient (Argon's fade-into-the-
// distance wash, its "Lighten(0.1)" front-edge step) is gone outright rather than replaced with a
// flat approximation of the same idea — this design does not need a note to visually announce which
// end is "the front"; the whole rectangle is what's timed, and its OWN motion already says so. The
// only thing drawn over the flat fill is ONE thin, near-opaque white stroke traced on the fill's own
// silhouette (see maniaNoteOverlayTexture's own doc) — a crisp printed edge, not a lit object. This
// project's own reference for "flat fill + highlight, no permanent glow" is app.css's `.btn-primary`:
// a flat `--accent` fill, `border-color: transparent`, depth from a `box-shadow` glow token that only
// appears on `:hover` — never sitting there lit at rest. A mania note at rest gets the equivalent
// treatment now; a glow is spent only on ManiaExplosionVisual's own genuine hit-flash, never on a
// note for the whole of its fall.
//
// TINTING MODEL, unchanged in kind from every previous pass: every FILL piece is authored on a pure
// white base so ManiaRuleset's per-column `.tint` IS the column colour with no correction factor, and
// one shared base texture per part keeps every column's notes in a single pixi batch. OVERLAY pieces
// (the edge stroke, the hold-body edge stroke) are left untinted so they read as a constant structural
// white on every column, the same fill/overlay split std's own hitcircle uses.
//
// Round seven, HOLD NOTES ONLY. An independent review of round six's real screenshots: the tap note
// passed ("clean, single stroke"), but a hold still reads as "三节拼接的胶囊管" (a tube glued from
// three capsules) — the head cap, body ribbon and tail cap each traced their OWN full-rectangle stroke
// (maniaNoteOverlayTexture's old `variant !== 'body'` branch stroked all four sides unconditionally),
// so at the exact row where a cap meets the body two independently-drawn white lines sit one against
// the other, and a hold's near-line cap was also a wider, taller, independently-shaped block than its
// own body/tail (ManiaRuleset's old HOLD_SPINE_RATIO/TAIL_HEIGHT_RATIO), reading as a genuinely
// separate coloured box rather than one rod's own end. Both are fixed here without touching the tap
// note's own (already-approved) recipe at all:
//   1. `capsuleEndOutline()` (svgShapes.ts) replaces the closed rect-stroke for a hold's head/tail
//      overlay with an OPEN path that only traces the two straight sides plus the rounded corners at
//      the note's own TRUE outer end (near-line for the head, far end for the tail) — the end that
//      butts against the body is left entirely unstroked, because there is nothing to seam there any
//      more: body's own fill is the same flat white base under the same column tint, so the two pieces
//      already meet as one continuous colour with nothing drawn on top of the join.
//   2. ManiaRuleset.ts drops HOLD_SPINE_RATIO/TAIL_HEIGHT_RATIO's shape difference: the whole hold —
//      head, body, tail — now renders at the SAME width and the SAME cap height, so the note's own
//      left/right edges run dead straight from end to end with no step to trace at all, and the ONLY
//      lines a hold note draws are the two rounded ends (see capsuleEndOutline's own doc) plus the
//      body's own straight left/right edge lines (maniaNoteOverlayTexture's `body` branch, unchanged) —
//      together exactly one continuous outline around the note's own silhouette, no more. Those two
//      rounded ends are also this design's answer to the review's own suggested minimum: "a thin line
//      at the very top, a thin line at the very bottom" to mark a hold's start/end — that's already
//      what a rounded-corner stroke at each true end reads as, so nothing further was added for it.

/** The authoring height of a tap/hold-head cap. Width is chosen close to the on-screen aspect
 *  ManiaRuleset actually stretches the sprite to (a roughly 2:1 note at this project's narrow
 *  columns), which is what keeps the sprite's X/Y scale factors close enough to equal that
 *  MANIA_CORNER survives as a near-circular corner instead of a visibly squashed ellipse. */
const MANIA_NOTE_VIEW_W = 80
const MANIA_NOTE_VIEW_H = 40
/** A hold's stretched body/overlay used to author at a tiny, narrower 8×8/64×8 viewBox of its own —
 *  round seven drops that separate size in favour of authoring the body at the exact same
 *  MANIA_NOTE_VIEW_W as the head/tail caps it butts against. Two reasons, not just one:
 *   - Resolution (the original reason this viewBox was ever widened past a literal 8×8): a real
 *     column runs 100-160px wide, so a narrow source gets magnified several times over by Pixi's
 *     linear texture filtering before it reaches the screen — round 3's independent review once read
 *     that magnification blur as a lit "candy/water-pipe cylinder", the exact material language this
 *     section's own MATERIAL doc argues against, even though the SOURCE markup is only a flat fill
 *     plus two thin edge lines. Matching MANIA_NOTE_VIEW_W already comfortably out-resolves the
 *     widest real column, same as before.
 *   - Alignment (round seven's own reason): ManiaRuleset scales every piece's own source width to the
 *     SAME on-screen note width, so two DIFFERENT source viewBox widths would scale the SAME nominal
 *     MANIA_EDGE_WIDTH stroke to two DIFFERENT on-screen thicknesses — the body's own left/right edge
 *     line would render measurably thinner (or thicker) than the exact same line running through the
 *     head/tail caps directly above/below it, a visible step in stroke weight at the seam even after
 *     everything else about the seam was unified. Sharing one viewBox width makes every piece's
 *     MANIA_EDGE_WIDTH scale by the identical factor, so the note's own left/right edge lines are
 *     pixel-exact continuations of each other across all three pieces, not just the same colour. */
/** Corner radius as a fraction of a cap's height: ~10%, the same "de-sharpened, not de-cornered"
 *  proportion app.css's own `--r1`(3px)/`--r2`(6px) panel radii sit in relative to the elements they
 *  round — small enough to read as a crisp rectangle at a glance, not a capsule and not a chamfer. */
const MANIA_CORNER = 4
/** Edge-stroke width — traced directly on the fill's own boundary (SVG centres a stroke on the path
 *  it draws, so half of this sits just inside the fill and half just outside it; there is no inset
 *  gap to tune separately any more, see maniaNoteOverlayTexture's own doc for why round six collapsed
 *  the old inset-keyline-plus-dark-ring pair into this one line). Thin enough to read as a printed
 *  edge rather than a second border, thick enough to survive the raster's 2.5x scale and the note's
 *  own on-screen minification. */
const MANIA_EDGE_WIDTH = 1.6
/** Stroke opacity for the white edge — near-opaque (std's own `hitcircleOverlayTexture` ring strokes
 *  at 0.96) so it composites as genuinely WHITE over any column tint instead of a lighter shade of the
 *  fill's own hue (round four's regression at 0.55: read as a same-hue "cartoon outline", not a
 *  highlight — see maniaNoteOverlayTexture's own doc). */
const MANIA_EDGE_OPACITY = 0.9

export type ManiaNoteVariant = 'tap' | 'head' | 'body' | 'tail'

export function maniaNoteTexture(colour: string, variant: ManiaNoteVariant): string {
  // `colour` is accepted only for resolveTexture's shared builder signature — every fill here is
  // authored on a pure-white base (see this section's TINTING MODEL note) so the ruleset's per-column
  // tint is applied verbatim.
  void colour
  if (variant === 'body') {
    // A hold's stretched middle. Authored as a plain SQUARE-CORNERED white slab, deliberately not
    // sharing MANIA_CORNER: both its ends butt directly against a rounded cap (ManiaRuleset's
    // placePiece stacks head/tail flush against it, same width — round seven, see this section's own
    // header), so any corner radius here would only poke out past the caps' own straight sides, and a
    // square-cornered single-value rect is the one shape that survives being stretched to an arbitrary
    // hold length — any length, any aspect — with zero distortion. Same MANIA_NOTE_VIEW_W-wide viewBox
    // as the head/tail caps (see that constant's own doc — resolution AND stroke-width alignment, not
    // just resolution any more); a flat single-value fill would look identical at any width, so the
    // fill itself is unaffected, only its overlay's stroke thickness depends on this.
    return svg(MANIA_NOTE_VIEW_W, 8, roundedRect(0, 0, MANIA_NOTE_VIEW_W, 8, 0, { fill: WHITE }))
  }
  // Head and tail are now the SAME size (MANIA_NOTE_VIEW_W × MANIA_NOTE_VIEW_H, matching a tap note —
  // round seven dropped the old TAIL_HEIGHT_RATIO/HOLD_SPINE_RATIO size difference, see this section's
  // own header) and differ ONLY in which end is rounded: a head's true outer end (the one that never
  // touches the body — see placePiece's own doc for why this is always the texture's BOTTOM edge
  // regardless of scroll direction) is rounded, its body-facing top edge stays square; a tail is the
  // mirror image (its true outer end is the texture's TOP edge, its body-facing bottom stays square).
  // `capsuleRect()` draws exactly that one-end-rounded silhouette; `tap` keeps the plain symmetric
  // `roundedRect()` (all four corners, no adjoining piece to leave square for).
  if (variant === 'tail') {
    return svg(MANIA_NOTE_VIEW_W, MANIA_NOTE_VIEW_H, capsuleRect(0, 0, MANIA_NOTE_VIEW_W, MANIA_NOTE_VIEW_H, MANIA_CORNER, { topLeft: true, topRight: true }, { fill: WHITE }))
  }
  if (variant === 'head') {
    return svg(MANIA_NOTE_VIEW_W, MANIA_NOTE_VIEW_H, capsuleRect(0, 0, MANIA_NOTE_VIEW_W, MANIA_NOTE_VIEW_H, MANIA_CORNER, { bottomLeft: true, bottomRight: true }, { fill: WHITE }))
  }
  return svg(MANIA_NOTE_VIEW_W, MANIA_NOTE_VIEW_H, roundedRect(0, 0, MANIA_NOTE_VIEW_W, MANIA_NOTE_VIEW_H, MANIA_CORNER, { fill: WHITE }))
}

/**
 * The UNTINTED half of a note/hold-cap: ONE thin, near-opaque white stroke traced directly on the
 * fill's own boundary — SAME rect, SAME corner radius (MANIA_CORNER) as maniaNoteTexture's fill, so
 * this overlay is not a smaller shape sitting inside the fill, it IS the fill's own outline. Round
 * five drew two concentric strokes here instead (a dark separation ring, then a white ring inset
 * several px further in) — the same stack std's own `hitcircleOverlayTexture` draws over its tinted
 * disc. That reads fine on a single lone hit circle; stacked dozens of times down a narrow mania
 * column it reads as a badge/sticker border, not a flat rectangle, and was named directly in the
 * user's round-five feedback (see this section's header). A single boundary stroke removes that
 * "two concentric rings" impression outright: there is no dark ring because there is no longer a gap
 * between the fill's own edge (which already contrasts against the dark playfield background) and the
 * white line — they are the same edge now.
 *
 * Round four authored the white stroke at 0.55 opacity. Composited over a saturated tinted fill that
 * reads as a BRIGHTER VERSION OF THE SAME HUE, not as white — exactly the "hard cartoon outline in the
 * note's own colour" an independent design review called out (real screenshots showed a lighter-blue
 * rim on blue notes, a lighter-violet rim on violet ones). std's own equivalent ring is stroked at 0.96
 * — close enough to opaque that it reads as genuinely white on every combo colour it's tinted under.
 * MANIA_EDGE_OPACITY below stays in that near-opaque range for the same reason.
 *
 * `variant === 'body'` CANNOT reuse that same "stroke the whole rect" trick, for a reason specific to
 * how a hold's body is rendered: ManiaRuleset stretches this texture non-uniformly to an arbitrary
 * on-screen length (`.height = spanLen`, any hold duration), scaling only the Y axis. A stroke drawn
 * across the TOP/BOTTOM of the source rect would stretch right along with it — a hairline that reads
 * fine at the tiny 8px source height balloons into a soft, tens-of-pixels-tall band the instant a real
 * hold multiplies that axis by 20-50×, exactly the "candy/water-pipe cylinder" glow band round 3's
 * independent review already flagged once (this section's own header). So `body` keeps its own
 * treatment: two plain FILLED bars tracing only the LEFT/RIGHT edges (parallel to the stretch axis, so
 * no amount of Y-stretch can widen them) at the same MANIA_EDGE_WIDTH/OPACITY as every other piece's
 * boundary stroke, leaving the top/bottom edges bare — there is genuinely nothing to trace there any
 * more (round seven: no head/tail overlay reaches its own body-facing edge either, see below), so no
 * seam is possible in either direction. Same MANIA_NOTE_VIEW_W-wide viewBox as the fill (see that
 * constant's own doc) — resolution AND, since round seven, exact stroke-width alignment with the
 * head/tail caps' own left/right lines either side of it.
 *
 * `variant === 'head'`/`'tail'` (round seven): NOT a closed rect stroke any more. A hold's cap butts
 * directly against its own body with no gap and no size difference (maniaNoteTexture's own doc), so
 * stroking that shared boundary would draw a second line exactly on top of the one the neighbouring
 * piece already sits on — the "two parallel white lines at the seam" an independent review's pixel-
 * level inspection of round six caught directly. `capsuleEndOutline()` (svgShapes.ts) draws an OPEN
 * path instead: the two straight sides plus the rounded corners at the note's own true outer end only
 * (matching maniaNoteTexture's own fill shape exactly), stopping dead at the body-facing edge rather
 * than closing the rectangle across it. There is nothing left to double up.
 */
export function maniaNoteOverlayTexture(variant: ManiaNoteVariant = 'tap'): string {
  if (variant === 'body') {
    const edgeStyle = { fill: WHITE, fillOpacity: MANIA_EDGE_OPACITY } as const
    const body = `
      ${roundedRect(0, 0, MANIA_EDGE_WIDTH, 8, 0, edgeStyle)}
      ${roundedRect(MANIA_NOTE_VIEW_W - MANIA_EDGE_WIDTH, 0, MANIA_EDGE_WIDTH, 8, 0, edgeStyle)}
    `
    return svg(MANIA_NOTE_VIEW_W, 8, body)
  }
  const strokeStyle = { stroke: WHITE, strokeWidth: MANIA_EDGE_WIDTH, strokeOpacity: MANIA_EDGE_OPACITY } as const
  const w = MANIA_NOTE_VIEW_W
  const h = MANIA_NOTE_VIEW_H
  if (variant === 'tail') return svg(w, h, capsuleEndOutline(0, 0, w, h, MANIA_CORNER, 'top', strokeStyle))
  if (variant === 'head') return svg(w, h, capsuleEndOutline(0, 0, w, h, MANIA_CORNER, 'bottom', strokeStyle))
  return svg(w, h, roundedRect(0, 0, w, h, MANIA_CORNER, { fill: 'none', ...strokeStyle }))
}

/** The receptor socket — the one FIXED piece of stage architecture a note lands on, as opposed to the
 *  falling notes themselves. Same MANIA_CORNER radius, plain `roundedRect()` silhouette and flat-fill
 *  material as a note (so a note visually "docks" into its receptor rather than two unrelated shapes
 *  meeting) — no shear. Round four cut the receptor's outer edge at this project's global shear angle
 *  on the theory that mania architecture deserved one callback to that signature; an independent
 *  design review rejected it (see svgShapes.ts's own retrospective comment for the full argument: this
 *  project's real shear is a barely-visible lean on small secondary chrome, never a big static coloured
 *  block's own outline, and a cut top edge reads as a foreign rhythm-game "keycap", not this app's own
 *  parallelogram accent). The receptor's own "this is where you press" cue is instead exactly what the
 *  review's own suggestion #1 asked for: the judgement-line datum sitting on its near edge (already a
 *  bright, ManiaRuleset-drawn bar) plus that line's own ambient glow (LINE_GLOW_* in ManiaRuleset.ts) —
 *  a lighting/position cue, not a geometry cue, so the receptor itself can stay the same small-radius
 *  rect every other mania element is. Idle is stroke-only (a hollow socket, ManiaRuleset's
 *  `RECEPTOR_IDLE_ALPHA` applying the rest); pressed is the same silhouette solid-filled — an ink
 *  change, not a brightness change, matching the press-feedback design already argued for in
 *  ManiaRuleset.ts's constants block. Authored white/untinted at the fill level; ManiaRuleset applies
 *  the column tint. */
export function maniaKeyTexture(colour: string, pressed: boolean): string {
  void colour
  const w = MANIA_NOTE_VIEW_W
  const h = 48
  if (!pressed) return svg(w, h, roundedRect(0, 0, w, h, MANIA_CORNER, { fill: 'none', stroke: WHITE, strokeWidth: 3, strokeOpacity: 0.9 }))
  return svg(w, h, roundedRect(0, 0, w, h, MANIA_CORNER, { fill: WHITE }))
}

/** Additive hit-target wash for an imported skin's own `mania-stage-bottom`/`-hint` lookup (unused by
 *  this project's own default-skin render path — ManiaRuleset draws its landing zone as flat Graphics
 *  fills instead, see that file's own LANDING_ZONE_* constants). Kept flat/untinted for consistency
 *  with every other element in this section. */
export function maniaHitTargetTexture(): string {
  const w = MANIA_NOTE_VIEW_W
  const h = MANIA_NOTE_VIEW_H
  return svg(w, h, roundedRect(0, 0, w, h, MANIA_CORNER, { fill: WHITE, fillOpacity: 0.3 }))
}

/** Per-column key-press wash for an imported skin's own `mania-stage-light` lookup (unused by this
 *  project's own default-skin render path — see maniaHitTargetTexture's own doc for why). A flat
 *  translucent slab rather than a gradient ramp, matching this section's no-gradient-fills rule. */
export function maniaColumnLightTexture(): string {
  return svg(8, 256, roundedRect(0, 0, 8, 256, 0, { fill: WHITE, fillOpacity: 0.35 }))
}

/** Hit-target-edge accent line for an imported skin's own `mania-key-line` lookup (unused by this
 *  project's own default-skin render path — ManiaRuleset's judgement-line datum is drawn directly as
 *  a Sprite, see that file's own JUDGEMENT_LINE_* constants). */
export function maniaKeyLineTexture(): string {
  const w = MANIA_NOTE_VIEW_W
  const h = MANIA_CORNER
  return svg(w, h, roundedRect(0, 0, w, h, h / 2, { fill: WHITE }))
}

/** Small paired dots for an imported skin's own `mania-key-icon` lookup (unused by this project's own
 *  default-skin render path). One shared disc texture, drawn twice per column by a real skin. */
export function maniaKeyIconTexture(): string {
  return svg(8, 8, circle(4, 4, 4, { fill: WHITE }))
}

export function maniaStageBarTexture(): string {
  // Flat solid hairline — the stage panel's own edge, drawn at low alpha with NORMAL blending by
  // ManiaRuleset. Not a light source.
  return svg(8, 256, roundedRect(0, 0, 8, 256, 0, { fill: WHITE, fillOpacity: 0.9 }))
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
  // FLAT. Was a 3-stop coloured radial ramp + an off-centre specular gloss (a shiny ball). Now one
  // solid red disc, its existing white rim ring, a dark separation stroke just inside that ring so
  // the rim still pops against a bright background, and a thin bright arc along the upper inner
  // edge — Argon-style border+edge-light instead of ramped shading.
  const body = `
    ${circle(64, 64, 58, { fill: '#ea4d4d' })}
    ${ring(64, 64, 51, 'rgba(0,0,0,0.22)', 2)}
    ${arc(64, 64, 47, 170, 335, WHITE, 3, 0.3)}
    ${ring(64, 64, 55, WHITE, 6, 0.9)}
  `
  return svg(128, 128, body)
}

export function taikoKatTexture(): string {
  // FLAT. Kat keeps its hollow-centre donut (distinct silhouette from don); the ring's coloured
  // radial ramp and its gloss are replaced by a solid blue fill plus the same dark separation
  // stroke + thin upper-edge highlight arc as don, so the two heads stay siblings visually.
  const body = `
    ${donut(64, 64, 58, 30, '#4a7ee8')}
    ${ring(64, 64, 51, 'rgba(0,0,0,0.22)', 2)}
    ${arc(64, 64, 47, 190, 320, WHITE, 3, 0.28)}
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
// FLAT: the white→grey ramps these used to carry are gone. Each body is one solid off-white fill
// with a dark keyline (black survives any multiply-tint, so the outline reads on every combo
// colour) and a thin pure-white edge highlight (brighter than the body fill, so it survives the
// tint as a lit edge) — the same border+edge-light language as osu!standard's hit circle.

/** osu!catch fruit body. `kind` is accepted for call-site compatibility but no longer affects the
 *  output — the fruit's colour is the runtime combo tint, not the fruit name, so every fruit
 *  resolves ONE shared base texture and Pixi batches them into a single draw call. */
export function fruitTexture(_kind?: string): string {
  const body = `
    ${circle(32, 36, 26, { fill: '#e6e6e6' })}
    ${circle(32, 36, 25, { fill: 'none', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 2 })}
    ${arc(32, 36, 20, 165, 340, '#ffffff', 3, 0.85)}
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
  // FLAT. Was a corner-to-corner white→grey linearGradient. Solid fill + dark keyline + a bright
  // inner rule along the crescent's outer curve.
  const d = 'M 12 52 C 10 30, 24 10, 46 8 C 40 14, 30 26, 26 44 C 24 50, 18 54, 12 52 Z'
  const body = `
    ${path(d, { fill: '#e6e6e6' })}
    ${path(d, { fill: 'none', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 2 })}
    <path d="M 15 46 C 14 30, 26 15, 42 11" fill="none" stroke="#ffffff" stroke-opacity="0.85" stroke-width="2.5" stroke-linecap="round"/>
  `
  return svg(64, 64, body)
}

export function dropletTexture(): string {
  // FLAT. Was an off-centre radialGradient. Solid fill + dark keyline + a short bright arc on the
  // bulb's upper-left edge.
  const d = 'M 16 4 C 24 16, 30 24, 30 32 A 14 14 0 1 1 2 32 C 2 24, 8 16, 16 4 Z'
  const body = `
    ${path(d, { fill: '#e6e6e6' })}
    ${path(d, { fill: 'none', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 1.6 })}
    ${arc(16, 32, 9, 170, 265, '#ffffff', 2.2, 0.85)}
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
