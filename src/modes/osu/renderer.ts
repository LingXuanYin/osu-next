// Pooled PixiJS rendering for osu!standard hit objects. Every per-object visual (circle,
// slider, spinner) is acquired from an ObjectPool when the object enters its visible window
// and released back when it exits -- SPEC.md #3: zero new sprite/graphics allocation in the
// steady-state per-frame path. Slider path geometry is built once at beatmap-load time
// (beatmap/sliderPath.ts, called from gameplayObjects.ts) and never recomputed per frame here;
// only cheap transform/alpha/visibility properties change per frame.
//
// This module owns *appearance and timing of appearance* only. It never judges anything: it reads
// the already-judged gameplay object state that OsuRuleset hands it and draws the consequences.
//
// ---- Where the numbers come from -------------------------------------------------------------
// The animation constants below are ported from osu!'s own drawables (MIT-licensed *logic*, which
// is what we are allowed to mirror -- no osu! artwork, fonts or samples are used anywhere; every
// pixel here is either a Pixi primitive or one of our own procedurally-generated skin SVGs).
// Each constant cites the type it came from so a future reader can re-verify it rather than
// trusting this comment. Read timing is not decoration: the approach-circle contact instant is the
// player's only cue for *when* to click, so getting its curve and its scale wrong makes a map
// unreadable no matter how good the art is.

import { Container, FillGradient, Graphics, Mesh, MeshGeometry, Text, Texture } from 'pixi.js'
import { ObjectPool } from '../../engine/ObjectPool'
import type { SkinSource } from '../../skin/types'
import type { Beatmap } from '../../beatmap/types'
import { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH } from '../../engine/PixiApp'
import { arToPreemptMs, preemptToFadeInMs } from '../../beatmap/difficultyRanges'
import { buildSliderRampTexture, buildTubeGeometry } from './sliderTube'
import {
  SLIDER_FOLLOW_AREA,
  type FollowPointConnection,
  type GameplayObject,
  type SliderGameplayObject,
  type SpinnerGameplayObject,
  type WholeResult,
} from './gameplayObjects'

// -- approach circle ---------------------------------------------------------------------------
/** osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs sets the approach circle's initial
 *  `Scale = new Vector2(4)` and then `ApproachCircle.ScaleTo(1f, HitObject.TimePreempt)` with no
 *  easing argument -- i.e. it shrinks from 4x the object radius to exactly 1x, LINEARLY, over the
 *  full preempt window. Both halves matter: 4x (not 3x) sets how early the object announces
 *  itself, and linear (not eased) is what makes "ring touches circle edge" a trustworthy metronome
 *  the player can time against. Any easing here silently lies about when to click. */
const APPROACH_START_SCALE = 4
/** DrawableHitCircle.cs: `ApproachCircle.FadeTo(0.9f, Math.Min(TimeFadeIn * 2, TimePreempt))`. */
const APPROACH_ALPHA = 0.9

// -- hit / miss feedback -----------------------------------------------------------------------
// osu.Game.Rulesets.Osu/Skinning/Default/MainCirclePiece.cs, ArmedState.Hit.
const FLASH_IN_MS = 40
const FLASH_OUT_MS = 100
const FLASH_PEAK_ALPHA = 0.8
const EXPLODE_SCALE = 1.5
const EXPLODE_MS = 400
/** Fade applied to things that live on the *pooled hit-object* visual, whose lifetime OsuRuleset
 *  caps at `endTime + RETIRE_BUFFER_MS` (400ms). Anything longer than that would pop off-screen
 *  mid-fade, so object-bound fades (slider body, spinner) are sized to fit the lifetime we are
 *  actually given. The hit *explosion* is no longer one of them -- see BURST_FADE_MS. */
const HIT_FADE_MS = 300
/** MainCirclePiece fades the exploding piece over 800ms. That does not fit a 400ms object lifetime,
 *  so the explosion is spawned into a separate overlay layer (burstLayer) with its own clock, per
 *  docs/RENDERING.md §2.4's implementation note -- which lets the real 800ms run instead of the
 *  compressed 300ms this used to be stuck with. */
const BURST_FADE_MS = 800
const BURST_PEAK_ALPHA = 0.85
/** DrawableHitCircle.cs ArmedState.Miss: `this.FadeOut(100)`. */
const MISS_FADE_MS = 100
const MISS_DRIFT_PX = 14

// -- note-lock shake -----------------------------------------------------------------------------
/** `DrawableExtensions.Shake(this Drawable target, double shakeDuration = 80, float shakeMagnitude
 *  = 8, double? maximumLength = null)` — both osu! callers (`DrawableHitCircle`/`DrawableSlider`)
 *  override `shakeDuration` to 30 via their own `ShakeContainer { ShakeDuration = 30 }`, and neither
 *  overrides `shakeMagnitude`, so 8 is the extension's own default. The unit is osu!'s 512x384
 *  gameplay coordinate space (this module's whole coordinate system, per PLAYFIELD_WIDTH/HEIGHT
 *  below), not screen pixels. */
const SHAKE_DURATION_MS = 30
const SHAKE_MAGNITUDE_PX = 8

// -- slider ------------------------------------------------------------------------------------
/** osu.Game.Rulesets.Osu/Skinning/Default/PlaySliderBody.cs binds
 *  `PathRadius = OsuHitObject.OBJECT_RADIUS * scale` -- the tube is exactly as wide as the hit
 *  circle is, not narrower. The old 0.8x here is why heads visibly bulged out of their own track. */
const SLIDER_BODY_RADIUS_RATIO = 1
/** DefaultFollowCircle.cs transform durations. Press and slider-end both run 300ms; losing tracking
 *  mid-slider and the end-fade both run 150ms. */
const FOLLOW_PRESS_MS = 300
const FOLLOW_RELEASE_MS = 150
const FOLLOW_END_MS = 300
/** DefaultFollowCircle.OnSliderRelease scales *outward* to `FOLLOW_AREA * 1.2` while fading, not
 *  inward -- the follow circle pops as it disappears (docs/RENDERING.md §3.4). */
const FOLLOW_RELEASE_SCALE = SLIDER_FOLLOW_AREA * 1.2
/** DefaultSliderBall.cs ArmedState.Hit: `ScaleTo(1.4f, 450, Easing.Out)`. */
const SLIDER_BALL_HIT_SCALE = 1.4
/** DefaultReverseArrow.cs pulses on a 300ms loop: out to 1.3x over 35ms, back over 250ms. */
const REPEAT_PULSE_TOTAL_MS = 300
const REPEAT_PULSE_OUT_MS = 35
const REPEAT_PULSE_IN_MS = 250
const REPEAT_PULSE_SCALE = 1.3

// -- spinner -----------------------------------------------------------------------------------
const SPINNER_RADIUS = 110
/** DefaultSpinnerDisc.cs: `RotateTo((float)(25 * spinner.Duration / 2000), spinner.TimePreempt +
 *  spinner.Duration)`, begun `TimePreempt / 2` after the disc first appears — a slow ambient turn
 *  layered UNDER the player-driven angle (see updateSpinnerVisual) so an untouched spinner still
 *  visibly turns instead of sitting dead still the whole time nobody is spinning it. The target
 *  is a rotation in DEGREES over the whole preempt+duration window; converted to a turns-per-ms
 *  rate here since this module tracks rotation in radians. */
const SPINNER_AMBIENT_DEG_PER_MS = 25 / 2000
/** DefaultSpinnerDisc.cs: `normalColour = colours.BlueDark; completeColour = colours.YellowLight`.
 *  This project has no OsuColour palette to read from, so these are picked to sit close to the
 *  existing spinner glow's own blue (configureSpinner's 0x3d9dff) and this file's judgement-popup
 *  yellow (JUDGEMENT_STYLE.meh). */
const SPINNER_NORMAL_COLOUR = 0x3d9dff
const SPINNER_COMPLETE_COLOUR = 0xffd93d
/** DefaultSpinnerDisc.cs's ArmedState transforms: `ScaleTo(initial_scale * 1.2f, 320, Easing.Out)`
 *  + `RotateTo(mainContainer.Rotation + 180, 320)` on Hit; `ScaleTo(initial_scale * 0.8f, 320,
 *  Easing.In)` on Miss. */
const SPINNER_HIT_BOUNCE_MS = 320
const SPINNER_HIT_GROW = 1.2
const SPINNER_MISS_SHRINK = 0.8
/** DefaultSpinner.cs's `bonusCounter`: pops per bonus spin banked (`FadeOutFromOne(1500)`,
 *  `ScaleTo(1.5f).Then().ScaleTo(1f, 1000, Easing.OutQuint)`), bigger and yellow-flashed at the
 *  cap (`FadeOutFromOne(500)`, `ScaleTo(1.5f).Then().ScaleTo(2.8f, 1000, Easing.OutQuint)`, text
 *  "MAX"). Both collapsed to one shared, shorter popup here — this project's judgement popups
 *  (JUDGEMENT_MS) already run 800ms and a second, slower-decaying number floating over a spinner
 *  reads as clutter rather than feedback at that length. */
const SPINNER_BONUS_POPUP_MS = 700
const SPINNER_BONUS_POPUP_GROW = 0.6

// -- glow / lighting ---------------------------------------------------------------------------
/** The `lighting` skin element is a radial falloff that reaches zero only at the texture edge, so
 *  it has to be drawn well outside the object radius to look like a halo rather than a disc.
 *
 *  These are kept as small as the effect allows, and the sprites using them are hidden outright
 *  whenever they are fully transparent (see setLayerAlpha). A halo at 3x the object radius is 9x
 *  the fill area of the circle itself, per object, every frame -- and a fully transparent sprite is
 *  still a rasterised quad, so leaving them "visible at alpha 0" for the whole approach window cost
 *  more fill than every opaque element on the playfield combined. Measured: doing exactly that put
 *  median frame time at 50ms in the software-WebGL test environment, over the 33.3ms budget. */
const GLOW_OVERDRAW = 1.6
const HIT_LIGHTING_SCALE = 2.4
/** Fraction of the preempt window, measured back from the hit time, over which the approach glow
 *  is drawn at all. */
const GLOW_LEAD_FRACTION = 0.25
/** Below this an alpha is visually indistinguishable from nothing, so the sprite is hidden rather
 *  than drawn -- it saves the whole quad, not just the blend. */
const ALPHA_CUTOFF = 0.004

// -- kiai ------------------------------------------------------------------------------------
/** `LegacyKiaiFlashingDrawable.flash_opacity` — the legacy skin's per-beat hit-circle flash peak,
 *  reused here as the peak *additive* alpha the approach glow tops out at on a kiai beat (see
 *  updateCircleVisual's `kiaiFlash`). The decay curve is deliberately NOT
 *  `FadeOut(Math.Max(80, beatLength-80), Easing.OutSine)` — it is this project's shared
 *  `exp(-4.2*phase)` beat-pulse curve (see gameplayObjects.beatStateAt's doc comment): three other
 *  call sites already draw that exact curve for the surrounding HTML HUD, and a fourth,
 *  differently-shaped one here would make the Pixi canvas and the HUD visibly disagree about where
 *  "the beat" is. Deliberate graphical deviation from the citation, not a mis-port. */
const KIAI_FLASH_PEAK_ALPHA = 0.3
/** No official engine-level "whole playfield glows during kiai" component exists — confirmed by
 *  spec-10.json's reverse-check of the default (non-legacy) skin, LegacySpinner and
 *  LegacyHealthDisplay: kiai flashing is legacy-skin-only and per-hitcircle only. This wash is this
 *  project's own addition, kept faint so it reads as ambience rather than competing with the
 *  per-object flash above. Colour matches the electric-blue accent already used for the spinner glow
 *  (see configureSpinner's 0x3d9dff) and the CSS `--accent` GameplayScreen.svelte's own kiai state
 *  already uses, so the Pixi canvas and the surrounding HUD read as one system. */
const KIAI_WASH_COLOUR = 0x3d9dff
const KIAI_WASH_BASE_ALPHA = 0.04
const KIAI_WASH_PULSE_ALPHA = 0.10

// -- Hidden mod ----------------------------------------------------------------------------------
/** OsuModHidden.cs: `FADE_IN_DURATION_MULTIPLIER = 0.4` / `FADE_OUT_DURATION_MULTIPLIER = 0.3`,
 *  both multiplying the object's own TimePreempt. Circles (and slider heads, which reach the
 *  fade-out branch through updateSliderVisual's call into updateCircleVisual) get this shortened
 *  fade-in immediately followed by an early fade-out; a slider's own BODY keeps the normal
 *  (unshortened) fade-in instead — `applyFadeInAdjustment`: "Sliders retain their default
 *  TimeFadeIn to match Stable" — and fades out slowly across its own remaining duration instead
 *  (see updateSliderVisual). */
const HD_FADE_IN_MULTIPLIER = 0.4
const HD_FADE_OUT_MULTIPLIER = 0.3

// -- Flashlight mod --------------------------------------------------------------------------
/** OsuModFlashlight.cs: `public override float DefaultFlashlightSize => 125;` (osu!pixels). */
const FLASHLIGHT_DEFAULT_RADIUS = 125
/** ModFlashlight.cs's `GetComboScaleFor(combo)`: unchanged below 100, 0.8125x from 100, 0.625x
 *  from 200. Break-time's separate 2.5x widen is not ported — this project has no break-period
 *  concept for OsuRuleset to read yet. */
const FLASHLIGHT_COMBO_SCALE_100 = 0.8125
const FLASHLIGHT_COMBO_SCALE_200 = 0.625
/** ModFlashlight.cs: `public const double FLASHLIGHT_FADE_DURATION = 800;` — the transform that
 *  runs when the combo-scaled radius target changes (`TransformTo(nameof(FlashlightSize), ...,
 *  FLASHLIGHT_FADE_DURATION)`, no Easing argument, i.e. linear). */
const FLASHLIGHT_RESIZE_MS = 800
/** OsuModFlashlight.cs: `private const double default_follow_delay = 120;` — how long the
 *  flashlight's centre takes to catch up to the cursor (OsuFlashlight.OnMouseMove's rebase-every-
 *  sample lag, ported in updateFlashlight() below). */
const FLASHLIGHT_FOLLOW_DELAY_MS = 120
/** Texel radius the flashlight mask is drawn at 1x scale — see drawFlashlightMask. Chosen so the
 *  square's opaque black margin (CANVAS_HALF / this ratio) stays well beyond the playfield's own
 *  half-diagonal (~320 osu!px) even at the smallest combo-shrunk radius this mod ever produces
 *  (125 * 0.625 = 78.125), rather than redrawing a new shape per size change. */
const FLASHLIGHT_MASK_HOLE_RADIUS_TEXELS = 64
const FLASHLIGHT_MASK_CANVAS_HALF = 512
/** Fraction of the hole radius the mask's edge is softened across. Approximates
 *  ModFlashlight.cs's `FlashlightSmoothness` (1.4 for osu!, default 1.1) — Pixi's Graphics/Sprite
 *  pipeline has no equivalent shader uniform to port the exact falloff curve into, so this is a
 *  baked radial-gradient stand-in for the same "soft-edged hole" read. */
const FLASHLIGHT_MASK_FEATHER = 0.4

// -- cursor ----------------------------------------------------------------------------------
// Ported from osu.Game.Rulesets.Osu/Skinning/Legacy/{LegacyCursor,LegacyCursorTrail}.cs, not the
// modern code-drawn OsuCursor/CursorTrail default — this project's skin system (skin/default/
// textureLibrary.ts) ships actual 'cursor'/'cursormiddle'/'cursortrail' sprite textures, i.e. the
// same texture-driven shape the *legacy* cursor skin uses, exactly like this file's hitcircle/
// hitcircleoverlay pair already mirrors the legacy hit-circle rather than the modern masked one.
/** LegacyCursor.cs: `Size = new Vector2(50)`, in a UI-scale space this project's 512x384 playfield
 *  doesn't share — approximated at a size that reads as smaller than a typical hit circle, as it
 *  does in a real client, rather than re-deriving that scale conversion exactly. */
const CURSOR_DIAMETER = 32
/** LegacyCursor.cs: `ExpandTarget?.ScaleTo(released_scale).ScaleTo(pressed_scale, 100,
 *  Easing.Out)` on press, `.ScaleTo(released_scale, 100, Easing.Out)` on release, against
 *  `released_scale = 1f` / `pressed_scale = 1.3f`. Only the 'cursor' sprite (ExpandTarget) scales;
 *  'cursormiddle' never does. */
const CURSOR_EXPAND_SCALE = 1.3
const CURSOR_EXPAND_MS = 100
/** LegacyCursor.cs: `ExpandTarget.Spin(REVOLUTION_DURATION, RotationDirection.Clockwise)`, gated
 *  on the skin's CursorRotate config (defaults true) — this project has no per-skin config layer
 *  for it, so it is unconditionally on, matching the default. */
const CURSOR_SPIN_MS = 10000
/** LegacyCursorTrail.cs: `Texture.ScaleAdjust *= 1.6f` — the "stable magic ratio" applied ONLY to
 *  the trail texture, not the cursor sprite itself. */
const CURSOR_TRAIL_SCALE = 1.6
/** CursorTrail.cs's `AddTrail()`: `interval = Texture.DisplayWidth * CursorScale.X / 2.5f *
 *  IntervalMultiplier`. Our skin always ships both `cursor` and `cursormiddle`, i.e.
 *  LegacyCursorTrail's non-disjoint branch, where `IntervalMultiplier` is `1 / Math.Max(cursorSize,
 *  1)` at the default cursor-size setting of 1 — so it drops out. */
const CURSOR_TRAIL_INTERVAL = (CURSOR_DIAMETER * CURSOR_TRAIL_SCALE) / 2.5
/** LegacyCursorTrail.cs: `FadeDuration => DisjointTrail ? 150 : 500` — non-disjoint (500) is our
 *  branch, see CURSOR_TRAIL_INTERVAL's doc comment. `FadeExponent => 1` on the same class (base
 *  CursorTrail.cs's default is 1.7) means this fade is LINEAR, not eased. */
const CURSOR_TRAIL_FADE_MS = 500
/** Fixed-size ring buffer for trail sprites — generously above what a 500ms fade at any on-screen
 *  cursor speed ever needs alive at once; see CursorInput's own TRAIL_CAPACITY for the same
 *  "big enough, never reallocated" reasoning applied to a different ring buffer. */
const CURSOR_TRAIL_CAPACITY = 64

// -- follow points -----------------------------------------------------------------------------
/** FollowPoint.cs: `private const float width = 8;`, drawn into a same-sized circular mask — i.e.
 *  an 8-osu!pixel circular dot. Our skin's followpoint texture is a diamond, not a circle, but
 *  shares the same target size. */
const FOLLOW_POINT_DIAMETER = 8
/** FollowPointConnection.cs: `fp.Scale = new Vector2(1.5f * end.Scale)` easing down to
 *  `end.Scale` (`Easing.Out`) over the connection's own fade-in — i.e. every dot pops in at 1.5x
 *  its resting size and eases down, in lockstep with its fade-in and move-into-place. */
const FOLLOW_POINT_POP_SCALE = 1.5

/** Judgement popup lifetime. DefaultJudgementPiece.PlayAnimation() ends with `FadeOutFromOne(800)`
 *  for *every* result -- one duration, one curve (linear: no Easing argument is passed), starting
 *  immediately. These popups live in their own layer rather than on the pooled hit-object visual,
 *  so the real 800ms is usable here. */
const JUDGEMENT_MS = 800
/** Miss-only additions, all from DefaultJudgementPiece.PlayAnimation():
 *  `MoveToOffset(new Vector2(0, 100), 800, Easing.InQuint)`,
 *  `RotateTo(40, 800, Easing.InQuint)`, and `ScaleTo(1.6f)` then `ScaleTo(1, 100, Easing.In)`. */
const JUDGEMENT_MISS_DROP_PX = 100
const JUDGEMENT_MISS_ROTATE_RAD = (40 * Math.PI) / 180
const JUDGEMENT_MISS_SCALE_FROM = 1.6
const JUDGEMENT_MISS_SCALE_MS = 100

/** Conventional cycle length for a skin-supplied combo palette. Only consulted when the beatmap
 *  itself declares no [Colours] -- see resolveComboColours(). */
const SKIN_COMBO_COLOUR_COUNT = 8

/** Last-resort palette, used only when there is no beatmap [Colours] section AND no skin at all
 *  (skin is optional in OsuRenderer's signature). The real fallback is the default skin's own
 *  palette in skin/default/comboColours.ts. */
const FALLBACK_COMBO_COLOURS = [
  { r: 0xff, g: 0x6b, b: 0x6b },
  { r: 0x4e, g: 0xcd, b: 0xc4 },
  { r: 0xff, g: 0xd9, b: 0x3d },
  { r: 0x6c, g: 0x5c, b: 0xe7 },
  { r: 0x1d, g: 0xd1, b: 0xa1 },
  { r: 0x54, g: 0xa0, b: 0xff },
  { r: 0xff, g: 0x9f, b: 0xf3 },
  { r: 0xfe, g: 0xca, b: 0x57 },
]

/**
 * Judgement popup presentation.
 *
 * *Timing* is no longer graded: every result now runs the official single 800ms linear fade
 * (JUDGEMENT_MS). The previous per-result durations (380/620/700/800ms) plus a 35%-of-life hold at
 * full opacity were a deliberate de-noising choice, but they are a **timing** deviation -- the
 * popup is feedback about an instant, and how long it takes to decay is part of how a player reads
 * their own consistency. Deviating there trades a real read cue for tidiness.
 *
 * `size`/`colour`/`peak` stay graded, because those are legibility/emphasis choices that do not
 * distort *when* anything happened: a 300 is small and dim, a miss is large and opaque, so what you
 * notice is what went wrong. `peak` is the one remaining deviation from `FadeOutFromOne` (which
 * starts at alpha 1 for everything); the curve below is `peak x (1 - t)`, i.e. the official shape
 * scaled by a per-result brightness.
 *
 * The miss marker is a glyph, not the word "MISS": this is a Chinese-language UI, and it would
 * otherwise be the only English on the playfield.
 *
 * Content note (citation correction): the '300'/'100'/'50' text below is deliberately the
 * *legacy*-skin numeric style (hit300.png etc.), not lazer's modern default-skin
 * `TextJudgementPiece`, which shows a word (`Result.GetDescription().ToUpperInvariant()` —
 * "GREAT"/"OK"/"MEH"/"MISS"). Only the *timing* citation above (DefaultJudgementPiece.
 * PlayAnimation's single 800ms linear FadeOutFromOne) is about the modern default piece; the text
 * CONTENT intentionally follows the legacy numeric convention instead, for the same reason the
 * miss marker is a glyph — a Chinese-localised UI is better served by language-neutral digits than
 * by injecting the one piece of English lazer's word-based judgement text would add every hit.
 */
const JUDGEMENT_STYLE: Record<WholeResult, { text: string; colour: number; size: number; peak: number }> = {
  great: { text: '300', colour: 0x8fd8ff, size: 17, peak: 0.7 },
  ok: { text: '100', colour: 0x7ef0b4, size: 21, peak: 0.95 },
  meh: { text: '50', colour: 0xffd07a, size: 21, peak: 0.95 },
  miss: { text: '✕', colour: 0xff7676, size: 30, peak: 1 },
}

// -- procedural shading (replaces skin-texture Sprites with build-once Graphics/FillGradient) ---
// Every hit-object visual in this file used to be a Sprite loading a skin texture (skin/default/
// textureLibrary.ts's SVG shapes, rasterised once at a fixed pixel size by Assets.load). That raster
// is fine at its own native size, but the playfield gets letterboxed up by engine/PixiApp.ts's
// resize() -- commonly ~2-3x on a normal desktop window, more on a large/high-DPI one -- which
// stretches the already-rasterised bitmap further and softens exactly the edges (ring strokes, a
// disc's own silhouette, digit glyphs) that make an object read as crisp rather than blurry. A Pixi
// Graphics fill is not pre-rasterised: it is real vector geometry, tessellated and rasterised fresh
// by the GPU at whatever the final on-screen resolution actually is (`antialias: true`, PixiApp.ts),
// so its edges stay sharp at any letterbox scale. A FillGradient's own interior shading is still a
// baked ramp texture internally (Pixi has no analytic-gradient shader) -- but a smooth colour ramp
// has no fine edge to lose in the first place, so magnifying one looks the same as redrawing it. Only
// the SHAPE'S edge (Graphics geometry) needed to stop being a Sprite; the gradient mechanism itself
// was never the problem. Every gradient below is built once at module scope (FillGradient's own docs:
// "if you want to animate a gradient... modify and update an existing one" -- these never need to,
// since their stops are fixed and everything that varies per object -- radius, combo colour -- is
// applied via per-instance Graphics scale/tint, never by rebuilding the gradient itself).

/** Fixed `Text.resolution` for every hit-critical number this file draws (judgement popups, the
 *  combo-number label on an unhit circle, the spinner bonus/rpm readouts). Text has no way to see
 *  the scene graph's own transform at rasterisation time -- it only ever rasterises against
 *  `renderer.resolution` (PixiApp.ts caps that at 2), so unlike a Sprite it can't even fall back to
 *  "redraw at native resolution"; it has no idea it is about to be stretched by the SAME letterbox
 *  scale this section's own header comment describes. Concretely: a fontSize-20 label at the default
 *  resolution rasterises a ~40px-tall glyph, then gets displayed at
 *  `fontSize * stage.scale * renderer.resolution` real device px -- ~112px at a common 1920x1080
 *  window's ~2.8x letterbox -- a visible upscale of an already-rasterised bitmap. Hard-coding a
 *  generous multiplier here (rather than trying to read the live stage.scale, which Text's own
 *  constructor has no access to) trades a little unused raster resolution on small/unscaled windows
 *  for staying crisp up to a substantially larger canvas than the common case. */
const TEXT_RESOLUTION = 4

/** Builds a white radial falloff as CSS `rgba()` stops -- shared shape behind every additive glow
 *  below (bright core, fading tail); actual colour is applied per instance via `Graphics.tint`,
 *  exactly like the achromatic ramp textures this replaces (see e.g. skin/default/textureLibrary.ts's
 *  own hitcircleTexture doc comment on why tintable elements stay achromatic here). */
function buildRadialFalloffGradient(stops: { offset: number; alpha: number }[]): FillGradient {
  return new FillGradient({
    type: 'radial',
    center: { x: 0.5, y: 0.5 },
    innerRadius: 0,
    outerCenter: { x: 0.5, y: 0.5 },
    outerRadius: 0.5,
    colorStops: stops.map((s) => ({ offset: s.offset, color: `rgba(255,255,255,${s.alpha})` })),
  })
}

/** Mirrors skin/default/textureLibrary.ts's lightingTexture(): bright core, fast decay, long tail,
 *  sampled at the same 16 stops (a coarser list bands visibly at the ~3x this halo is drawn at) --
 *  just as a Graphics radial fill instead of an SVG raster. Shared by every glow user (CircleVisual.
 *  glow, SpinnerVisual.glow, BurstVisual.lighting): a FillGradient's own local-space stops don't
 *  depend on the shape's absolute size, so one instance covers every radius -- only `Graphics.tint`
 *  (per instance, per frame) ever changes which colour it glows. */
const GLOW_GRADIENT = buildRadialFalloffGradient(
  Array.from({ length: 17 }, (_, i) => {
    const t = i / 16
    return { offset: t, alpha: 0.62 * (1 - t) ** 2.2 }
  }),
)

/** Mirrors skin/default/textureLibrary.ts's hitcircleTexture() achromatic ramp -- drawn white here
 *  and multiply-tinted with the combo colour via `Graphics.tint` at configure time (CircleVisual.
 *  disc), exactly like the Sprite version it replaces was tinted. Kept achromatic for the reason that
 *  file's own comment gives: a colour baked into the stops here would fight the tint instead of
 *  shading it. */
const HITCIRCLE_SHADE_GRADIENT = new FillGradient({
  type: 'radial',
  center: { x: 0.5, y: 0.5 },
  innerRadius: 0,
  outerCenter: { x: 0.5, y: 0.5 },
  outerRadius: 0.5,
  colorStops: [
    { offset: 0, color: '#ffffff' },
    { offset: 0.5, color: '#f2f2f2' },
    { offset: 0.82, color: '#c8c8c8' },
    { offset: 1, color: '#9a9a9a' },
  ],
})

interface Rgb { r: number; g: number; b: number }

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

function colourHex(c: Rgb): number {
  return ((c.r & 0xff) << 16) | ((c.g & 0xff) << 8) | (c.b & 0xff)
}

function outQuad(t: number): number {
  const u = 1 - t
  return 1 - u * u
}

function outQuint(t: number): number {
  const u = 1 - t
  return 1 - u * u * u * u * u
}

function inQuint(t: number): number {
  return t * t * t * t * t
}

/** osu-framework's `Easing.In` / `Easing.Out` are the quadratic pair (`InQuad` / `OutQuad`);
 *  `Easing.InQuint` is t^5 above. */
function inQuad(t: number): number {
  return t * t
}

/** osu-framework's `Easing.None` — a transform with no Easing argument, e.g. the flashlight's
 *  combo-resize (ModFlashlight.cs's `TransformTo(..., FLASHLIGHT_FADE_DURATION)`). */
function linear(t: number): number {
  return t
}

/** osu-framework's `Easing.OutSine` / `InSine` / `InOutSine` — the sine-quarter/half-wave triple
 *  `DrawableExtensions.Shake()`'s five-segment sequence runs (see shakeOffsetX below). All three
 *  map [0,1] -> [0,1], same contract as the eases above. */
function outSine(t: number): number {
  return Math.sin((t * Math.PI) / 2)
}

function inSine(t: number): number {
  return 1 - Math.cos((t * Math.PI) / 2)
}

function inOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2
}

/**
 * Value of a transform at absolute time `now`.
 *
 * Absolute-time, not per-frame integration. That distinction is the whole point: the previous
 * follow-circle code did `x += (target - x) * (1 - 0.001^(16.7/easeMs))` once per update() call,
 * which has no delta term at all -- it converges in a fixed number of *frames*, so the 300ms
 * DefaultFollowCircle press transform really took ~300ms at 60Hz and ~75ms at 240Hz. With the
 * 120/144/240 frame-limit options in settings that is a live, player-visible inconsistency. A
 * transform evaluated from (start, duration, now) cannot have that bug by construction, and it also
 * inherits the right behaviour for free everywhere else: it freezes when the gameplay clock is
 * paused, and it scales with DT/HT because gameplay time does.
 *
 * `ease` defaults to `outQuint` — every existing caller when this parameter was added wanted that
 * curve (it's what osu!'s own DefaultFollowCircle/approach-circle transforms use) — but a couple of
 * newer callers (the cursor's press-expand, the flashlight's combo-resize) cite different official
 * easings, so this takes whichever curve its citation actually calls for instead of forcing every
 * absolute-time transform in this file through one shape.
 */
function transformAt(from: number, to: number, startMs: number, durationMs: number, now: number, ease: (t: number) => number = outQuint): number {
  if (durationMs <= 0) return to
  return from + (to - from) * ease(clamp01((now - startMs) / durationMs))
}

/**
 * `DrawableExtensions.Shake()`'s five-segment `MoveToX` sequence, with `maximumLength` always null
 * (neither osu! caller passes it, so the "skip the second period" early-out — `maximumLength <
 * shakeDuration * 2` — never triggers and the full sequence always plays):
 *
 *   MoveToX(+m, d/2, OutSine).Then()
 *   MoveToX(-m, d,   InOutSine).Then()
 *   MoveToX(+m, d,   InOutSine).Then()
 *   MoveToX(-m, d,   InOutSine).Then()
 *   MoveToX(0,  d/2, InSine)
 *
 * -- five segments, X-only, total 4*d = 120ms. Kept as an explicit table (module scope, so
 * shakeOffsetX below never rebuilds it per frame) with each row traceable back to one line above.
 */
const SHAKE_SEGMENTS: { startMs: number; durationMs: number; from: number; to: number; ease: (t: number) => number }[] = [
  { startMs: 0, durationMs: SHAKE_DURATION_MS / 2, from: 0, to: SHAKE_MAGNITUDE_PX, ease: outSine },
  { startMs: SHAKE_DURATION_MS / 2, durationMs: SHAKE_DURATION_MS, from: SHAKE_MAGNITUDE_PX, to: -SHAKE_MAGNITUDE_PX, ease: inOutSine },
  { startMs: SHAKE_DURATION_MS * 1.5, durationMs: SHAKE_DURATION_MS, from: -SHAKE_MAGNITUDE_PX, to: SHAKE_MAGNITUDE_PX, ease: inOutSine },
  { startMs: SHAKE_DURATION_MS * 2.5, durationMs: SHAKE_DURATION_MS, from: SHAKE_MAGNITUDE_PX, to: -SHAKE_MAGNITUDE_PX, ease: inOutSine },
  { startMs: SHAKE_DURATION_MS * 3.5, durationMs: SHAKE_DURATION_MS / 2, from: -SHAKE_MAGNITUDE_PX, to: 0, ease: inSine },
]
/** 15 + 30 + 30 + 30 + 15 = 4*SHAKE_DURATION_MS. */
const SHAKE_TOTAL_MS = SHAKE_DURATION_MS * 4

/**
 * X-offset of the note-lock/too-early shake, evaluated as a pure `(shakeStartMs, timeMs) -> number`
 * function of ABSOLUTE time — same shape as transformAt above, for the same reason (see that
 * function's own doc comment): frame-rate independence and pause/DT correctness fall out of it for
 * free, with no per-frame integration state to get wrong. `shakeStartMs === null` (never shaken) and
 * any `timeMs` outside `[shakeStartMs, shakeStartMs + SHAKE_TOTAL_MS)` both return 0, i.e. "at rest"
 * — there is no separate "currently shaking" flag to clear, the value just stops contributing once
 * elapsed time runs past the sequence.
 */
function shakeOffsetX(shakeStartMs: number | null, timeMs: number): number {
  if (shakeStartMs === null) return 0
  const elapsed = timeMs - shakeStartMs
  if (elapsed < 0 || elapsed >= SHAKE_TOTAL_MS) return 0
  for (const seg of SHAKE_SEGMENTS) {
    if (elapsed < seg.startMs + seg.durationMs) {
      const t = clamp01((elapsed - seg.startMs) / seg.durationMs)
      return seg.from + (seg.to - seg.from) * seg.ease(t)
    }
  }
  return 0 // unreachable: the elapsed < SHAKE_TOTAL_MS guard above always matches a segment
}

/** Sets a layer's alpha and drops it out of the draw entirely once it is effectively invisible.
 *  Every caller here is a large overdrawing halo/flash shape that is transparent most of the time.
 *  Typed against `Container` (not `Graphics` specifically) since every current caller is a Graphics
 *  fill, but the contract only ever needed `.alpha`/`.visible`. */
function setLayerAlpha(target: Container, alpha: number): void {
  target.alpha = alpha
  target.visible = alpha > ALPHA_CUTOFF
}

/** A hit circle, or a slider's head (which is the same object visually).
 *
 *  Layer order mirrors osu!'s MainCirclePiece (glow, disc, number, ring, flash, explode). The split
 *  between a *tinted* disc and an *untinted* ring overlay is the load-bearing part: the combo
 *  colour has to multiply the disc without also tinting the white ring, so they stay two separate
 *  Graphics rather than one. Every one of these was a Sprite loading a skin texture until this pass
 *  (see this file's own "-- procedural shading --" section header for why); `disc`/`overlay`/`glow`/
 *  `flash` are now Graphics, redrawn only when the object is (re)configured (never per frame -- see
 *  configureCircleLike), with the shared HITCIRCLE_SHADE_GRADIENT/GLOW_GRADIENT doing the actual
 *  shading work so no per-object gradient gets rebuilt. */
class CircleVisual {
  readonly container = new Container()
  /** Approach-halo + kiai flash backing, tinted to the combo colour. Was a Sprite loading the
   *  skin's `lighting` element. */
  readonly glow = new Graphics()
  /** The tinted disc body. Was a Sprite loading the skin's `hitcircle` element. */
  readonly disc = new Graphics()
  /** The untinted white ring drawn over `disc`. Was a Sprite loading `hitcircleoverlay`. */
  readonly overlay = new Graphics()
  readonly label = new Text({
    text: '',
    style: { fill: 0xffffff, fontSize: 20, fontWeight: '600', fontFamily: 'Inter, system-ui, sans-serif' },
    resolution: TEXT_RESOLUTION,
  })
  /** The hit-impact flash -- a plain white disc. Was a Sprite re-using the `hitcircle` texture,
   *  untinted (osu!'s FlashPiece is the hit circle's own solid shape, not the soft halo -- see
   *  updateCircleVisual's hit branch). */
  readonly flash = new Graphics()
  /**
   * The approach circle is drawn as stroked Graphics geometry, NOT as a sprite, and it is the one
   * element here that deliberately ignores the skin's `approachcircle` texture.
   *
   * It is the largest thing on the playfield: it starts at 4x the object radius, so as a textured
   * sprite it is a quad of (8r)^2 — for a CS3 circle on a 1280x720 canvas that is a ~616x616px
   * quad, over 40% of the entire screen, per object, rasterised every frame for the whole preempt
   * window with ~87% of its texels fully transparent. Three overlapping objects therefore cost more
   * fill than the rest of the scene combined. As a stroked ring it is a thin annulus of geometry
   * instead — roughly 1% of the pixels for a visually identical result.
   *
   * The ring is built once per object at 1x and animated with `scale`, so the stroke thickens as it
   * grows exactly as a scaled sprite would, and no geometry is rebuilt per frame.
   */
  readonly approach = new Graphics()
  hitAnimStart: number | null = null
  hitResult: WholeResult | null = null
  radius = 0
  /** Combo colour resolved at configure time, kept so the hit burst this object spawns into the
   *  overlay layer can be tinted without the renderer having to re-derive it from an object index
   *  it no longer has in hand. */
  comboColour = 0xffffff
  /** Whether this object managed to hand its explosion off to the overlay layer. Always true now
   *  that the burst no longer depends on a skin texture being present (see spawnBurst) -- kept as a
   *  field rather than inlined `true` so updateCircleVisual's hit branch reads the same either way. */
  burstSpawned = false
  token = 0

  constructor() {
    // Light adds, it does not paint over: the approach glow and the impact flash are emissive, so
    // they blend additively against whatever is behind them.
    this.glow.blendMode = 'add'
    this.flash.blendMode = 'add'
    this.label.anchor.set(0.5)
    this.container.addChild(
      this.glow,
      this.disc,
      this.label,
      this.overlay,
      this.flash,
      this.approach,
    )
  }
}

/** The four DefaultFollowCircle states: never grabbed, grabbed, dropped mid-slider, slider over. */
type FollowState = 'idle' | 'tracking' | 'released' | 'ended'

class SliderVisual {
  readonly container = new Container()
  readonly body = new Mesh({ geometry: new MeshGeometry({ positions: new Float32Array(4), uvs: new Float32Array(4), indices: new Uint32Array(3) }), texture: undefined as unknown as Texture })
  readonly head = new CircleVisual()
  /** The slider ball -- was a Sprite loading the skin's `sliderb` element; now Graphics, redrawn at
   *  configure time (see configureSlider) to a ring + faint interior wash matching sliderBallTexture. */
  readonly ball = new Graphics()
  /** The follow circle -- was a Sprite loading `sliderfollowcircle`, same treatment as `ball`. */
  readonly followCircle = new Graphics()
  /** Slider-tick dots -- were Sprites loading `sliderscorepoint`, now small filled Graphics circles
   *  built once per slider in configureSlider (never per frame). */
  tickDots: Graphics[] = []
  /** Repeat-arrow chevrons -- were Sprites loading `reversearrow`, now stroked Graphics chevrons
   *  built once per slider in configureSlider (see drawReverseArrow). */
  repeatArrows: Graphics[] = []
  /** Evaluated follow-circle scale/alpha for the current frame. Both are the value of an
   *  absolute-time transform (see transformAt and followState), never an accumulator. */
  followScale = 1
  followAlpha = 0
  /** Which DefaultFollowCircle transform is currently running. State changes -- and only state
   *  changes -- start a new transform, exactly as OnSliderPress/OnSliderRelease/OnSliderEnd do. */
  followState: FollowState = 'idle'
  followScaleFrom = 1
  followScaleTo = 1
  followScaleStart = 0
  followScaleMs = 0
  followAlphaFrom = 0
  followAlphaTo = 0
  followAlphaStart = 0
  followAlphaMs = 0
  hitAnimStart: number | null = null
  token = 0

  constructor() {
    this.ball.visible = false
    this.followCircle.visible = false
    this.container.addChild(this.body, this.head.container, this.followCircle, this.ball)
  }
}

/**
 * Spinner visual. Everything whose *shape* is fixed is built once in configureSpinner() and then
 * only has cheap transform/alpha properties touched per frame:
 *  - `ticks` is drawn once and spun via `rotation`, not re-stroked every frame
 *  - `innerFill` is drawn once and only its `alpha` tracks completion
 * Only `progressArc` is genuinely re-tessellated per frame, because its sweep angle is its shape.
 * Rebuilding all of it every frame (24 stroked line segments plus three filled circles) is real
 * retessellation work on the CPU each tick for no visual difference.
 */
class SpinnerVisual {
  readonly container = new Container()
  /** Was a Sprite loading the skin's `lighting` element -- same GLOW_GRADIENT/tint treatment as
   *  CircleVisual.glow, see that field's own doc comment. */
  readonly glow = new Graphics()
  readonly disc = new Graphics()
  readonly innerFill = new Graphics()
  readonly ticks = new Graphics()
  readonly progressArc = new Graphics()
  readonly rpmLabel = new Text({
    text: '',
    style: { fill: 0xdfefff, fontSize: 15, fontWeight: '600', fontFamily: 'Inter, system-ui, sans-serif' },
    resolution: TEXT_RESOLUTION,
  })
  readonly hintLabel = new Text({
    text: '',
    style: { fill: 0x9fc6e8, fontSize: 11, fontWeight: '500', fontFamily: 'Inter, system-ui, sans-serif' },
    resolution: TEXT_RESOLUTION,
  })
  /** DefaultSpinner.cs's `bonusCounter` — see SPINNER_BONUS_POPUP_MS's doc comment. */
  readonly bonusLabel = new Text({
    text: '',
    style: {
      fill: 0xffd93d,
      fontSize: 22,
      fontWeight: '800',
      fontFamily: 'Inter, system-ui, sans-serif',
      stroke: { color: 0x05101c, width: 4, join: 'round' },
    },
    resolution: TEXT_RESOLUTION,
  })
  /** Last `SpinnerGameplayObject.bonusSpinsAwarded` this visual has already popped a counter for —
   *  detecting the state CHANGE here (not judging anything) is what lets this module react to a
   *  bonus without itself deciding when one is earned. */
  lastBonusCount = 0
  bonusPopupBornAt: number | null = null
  /** Last value written to `rpmLabel.text` -- see updateSpinnerVisual's own doc for why this
   *  guard exists (PERF). -1 (never a real RPM) so a freshly configured/recycled visual always
   *  writes its first frame. */
  lastRpm = -1
  /** Hit/miss bounce start — same shape as CircleVisual.hitAnimStart, own field because a spinner
   *  is judged once as a whole (`obj.mainJudged`/`obj.mainResult`), not per-head/per-tail. */
  hitAnimStart: number | null = null
  hitResult: WholeResult | null = null
  token = 0

  constructor() {
    this.glow.visible = false
    this.rpmLabel.anchor.set(0.5)
    this.hintLabel.anchor.set(0.5)
    this.bonusLabel.anchor.set(0.5)
    this.rpmLabel.position.set(0, SPINNER_RADIUS + 26)
    this.hintLabel.position.set(0, SPINNER_RADIUS + 44)
    this.bonusLabel.alpha = 0
    this.container.addChild(this.glow, this.disc, this.innerFill, this.ticks, this.progressArc, this.rpmLabel, this.hintLabel, this.bonusLabel)
  }
}

class JudgementVisual {
  readonly container = new Container()
  /** The dark stroke is not decoration. A judgement pops up centred on the object that produced
   *  it, so it lands on a disc filled with the combo colour — and a combo colour can be any hue the
   *  mapper chose, including one very close to the judgement's own. Unstroked text disappears
   *  entirely whenever those two happen to match (verified: a blue 300 over a blue combo circle was
   *  invisible on screen despite being present, visible and correctly positioned in the scene
   *  graph). The outline makes the popup legible against every possible combo colour.
   *
   *  No background Sprite/Graphics sits behind this -- it never did. The judgement popup was
   *  already pure Text with no skin-texture backing of any kind before this pass; `resolution:
   *  TEXT_RESOLUTION` here is this pass's only change to it, so the number itself stays sharp under
   *  the same letterbox magnification that field's own doc comment explains. */
  readonly label = new Text({
    text: '',
    style: {
      fill: 0xffffff,
      fontSize: 22,
      fontWeight: '800',
      fontFamily: 'Inter, system-ui, sans-serif',
      stroke: { color: 0x05101c, width: 4, join: 'round' },
    },
    resolution: TEXT_RESOLUTION,
  })
  /** Gameplay-clock time (AudioClock time, as handed to update()) at which this popup was spawned,
   *  NOT performance.now(). See OsuRenderer.tickOverlays(). */
  bornAt = 0
  isMiss = false
  peakAlpha = 1

  constructor() {
    this.label.anchor.set(0.5)
    this.container.addChild(this.label)
  }
}

/**
 * The hit explosion, lifted off the pooled hit-object visual and into its own overlay layer.
 *
 * MainCirclePiece's hit sequence is ~840ms long (`ScaleTo(1.5, 400, OutQuad)` plus `FadeOut(800)`
 * from t=40), but OsuRuleset retires a hit object at `endTime + RETIRE_BUFFER_MS` = 400ms and the
 * renderer hands its visual straight back to the pool at that moment. Running the explosion on the
 * object therefore forced it into a 300ms fade -- barely a third of the official decay, which is
 * the difference between a hit that *lands* and one that blinks. docs/RENDERING.md §2.4 spells out
 * the fix: give the explosion its own layer with its own lifetime. That is this class.
 *
 * It draws *behind* the object layer, not above it. osu! renders hit objects in reverse start-time
 * order, so the object you just hit (earlier start time) is under the ones still coming -- an
 * explosion that painted over the next note would break exactly the reading rule enter() protects.
 */
class BurstVisual {
  readonly container = new Container()
  /** Was a Sprite loading the skin's `lighting` element, gated off entirely when that texture
   *  failed to resolve (spawnBurst used to `return false` and leave the hit with no burst at all).
   *  Now GLOW_GRADIENT + tint, same as CircleVisual.glow/SpinnerVisual.glow -- always available, so
   *  spawnBurst no longer has a "no lighting texture" branch to fall back from. */
  readonly lighting = new Graphics()
  bornAt = 0

  constructor() {
    this.lighting.blendMode = 'add'
    this.container.addChild(this.lighting)
  }
}

/** One FollowPointConnection's worth of dots — see gameplayObjects.buildFollowPoints(). Sized to
 *  the connection's own point count in configure(), same "own array of children rebuilt on
 *  (re)configure" shape as SliderVisual's tickDots/repeatArrows. */
class FollowConnectionVisual {
  readonly container = new Container()
  /** Were Sprites loading the skin's `followpoint` element (a diamond); now small filled Graphics
   *  diamonds drawn once per dot in configureFollowConnection. */
  dots: Graphics[] = []
  token = 0
}

/**
 * The player's own cursor + its cursor-trail — see the "-- cursor --" constants' doc comments for
 * exactly which official drawables this ports. Unlike every other *Visual class in this file, it
 * is not pooled: there is exactly one for the renderer's whole lifetime (OsuRenderer owns a single
 * instance, built in its constructor, never entering/exiting a pool).
 */
class CursorVisual {
  readonly container = new Container()
  readonly trailContainer = new Container()
  /** Were Sprites loading the skin's `cursortrail` element; now Graphics built once here (never
   *  per spawn -- see spawnCursorTrailPart), GLOW_GRADIENT-filled the same way every other additive
   *  halo in this file is. */
  readonly trail: Graphics[] = []
  readonly trailBornAt: number[] = []
  trailNext = 0
  /** Small ring + crosshair + centre dot, echoing skin/default/textureLibrary.ts's own
   *  cursorTexture() SVG. Was drawn only as a fallback until the skin's `cursor` sprite resolved;
   *  now the sole cursor visual (see this class's own doc comment). */
  readonly cursor = new Graphics()
  /** Was a Sprite loading `cursormiddle`, same treatment as `cursor`. */
  readonly middle = new Graphics()
  hasLast = false
  lastX = 0
  lastY = 0
  /** Press-expand transform state — same "restart from wherever it currently is" shape as
   *  SliderVisual's follow-circle scale/alpha fields (see startFollowScale's doc comment). */
  expandPressed = false
  expandFrom = 1
  expandTo = 1
  expandStart = 0

  constructor() {
    const trailRadius = (CURSOR_DIAMETER * CURSOR_TRAIL_SCALE) / 2
    for (let i = 0; i < CURSOR_TRAIL_CAPACITY; i++) {
      const g = new Graphics()
      g.circle(0, 0, trailRadius).fill(GLOW_GRADIENT)
      g.visible = false
      g.blendMode = 'add' // LegacyCursorTrail.cs's non-disjoint branch: `Blending = BlendingParameters.Additive`
      this.trail.push(g)
      this.trailBornAt.push(-Infinity)
      this.trailContainer.addChild(g)
    }

    const r = CURSOR_DIAMETER / 2
    this.cursor
      .circle(0, 0, r * 0.3)
      .fill({ color: 0xffffff, alpha: 0.95 })
      .moveTo(0, -r * 0.7).lineTo(0, -r * 0.35)
      .moveTo(0, r * 0.35).lineTo(0, r * 0.7)
      .moveTo(-r * 0.7, 0).lineTo(-r * 0.35, 0)
      .moveTo(r * 0.35, 0).lineTo(r * 0.7, 0)
      .stroke({ width: 2, color: 0xffffff, alpha: 0.8 })
    this.middle.circle(0, 0, r * 0.22).fill({ color: 0xffffff, alpha: 0.95 })

    // Trail behind the cursor, cursormiddle drawn last (on top) — LegacyCursor.cs adds ExpandTarget
    // ('cursor') then a plain 'cursormiddle' sprite as its next sibling.
    this.container.addChild(this.trailContainer, this.cursor, this.middle)
  }
}

/**
 * Draws the flashlight-mod dark mask into `g`: transparent within FLASHLIGHT_MASK_HOLE_RADIUS_TEXELS
 * of centre, opaque black beyond it, feathered across FLASHLIGHT_MASK_FEATHER's fraction of the hole
 * radius in between. Built once (only when the mod is selected — see OsuRenderer's constructor) and
 * re-scaled per frame to track the combo-shrinking radius, the same "build once, animate with scale"
 * idiom sliderTube.ts's buildSliderRampTexture and this file's approach circle both use — see
 * FLASHLIGHT_MASK_CANVAS_HALF's doc comment for why a fixed square can be uniformly scaled without
 * ever under-covering the playfield.
 *
 * Was a `Texture.from(canvas)` bake (a `CanvasRenderingContext2D.createRadialGradient` painted onto
 * an offscreen canvas, then wrapped as a Sprite texture) — replaced with a Graphics rect filled by a
 * pixi.js `FillGradient` (radial), per this file's own "-- procedural shading --" section: the mask
 * is pure gradient with no hard edge of its own to blur, so the switch buys nothing for the mask's
 * *interior*, but it does mean this Graphics obeys the same real-resolution rasterisation as every
 * other element in this file rather than being one further one-off canvas bake.
 */
function drawFlashlightMask(g: Graphics): FillGradient {
  const half = FLASHLIGHT_MASK_CANVAS_HALF
  const side = half * 2
  const r0 = Math.max(0, FLASHLIGHT_MASK_HOLE_RADIUS_TEXELS * (1 - FLASHLIGHT_MASK_FEATHER))
  const r1 = FLASHLIGHT_MASK_HOLE_RADIUS_TEXELS * (1 + FLASHLIGHT_MASK_FEATHER)
  const gradient = new FillGradient({
    type: 'radial',
    center: { x: 0.5, y: 0.5 },
    innerRadius: r0 / side,
    outerCenter: { x: 0.5, y: 0.5 },
    outerRadius: r1 / side,
    // FillGradient clamps to the last stop beyond outerRadius by default (wrapMode:
    // 'clamp-to-edge'), so filling the whole square — not just a circle out to r1 — correctly
    // paints the corners fully opaque black, same as the canvas version's own fillRect did.
    colorStops: [{ offset: 0, color: 'rgba(0,0,0,0)' }, { offset: 1, color: 'rgba(0,0,0,1)' }],
  })
  g.rect(-half, -half, side, side).fill(gradient)
  // Returned so the caller can destroy() it in dispose() -- unlike GLOW_GRADIENT/
  // HITCIRCLE_SHADE_GRADIENT (module-scope, shared, live for the process's whole lifetime), this one
  // is built per OsuRenderer instance (only when the flashlight mod is active) and is nobody else's
  // to keep alive once this renderer is torn down.
  return gradient
}

export interface SliderRenderContext {
  isTracking: boolean
}

export class OsuRenderer {
  /** All content lives under one root added to the stage in the constructor, rather than each
   *  visual being parented to the stage directly. Two reasons: judgement popups need to sit above
   *  every hit object without re-sorting the stage on each enter(), and CursorInput adds the cursor
   *  to the same stage *after* this constructor runs, so keeping our depth range inside one child
   *  leaves the cursor unambiguously on top. */
  private readonly root = new Container()
  /** Playfield-wide kiai wash — see KIAI_WASH_* constants' doc comments. Sits at the very bottom of
   *  `root` (added before burstLayer/objectLayer/judgementLayer) so it never occludes a hit
   *  explosion, an object or a judgement popup; it is pure ambient light underneath everything. */
  private readonly kiaiLayer = new Graphics()
  /** Hit explosions, drawn UNDER the objects — see BurstVisual's doc comment for why. */
  private readonly burstLayer = new Container()
  /** Follow-point guide dots — drawn under the objects, same reasoning as burstLayer: a dashed
   *  line between two notes must never occlude the note itself. */
  private readonly followPointLayer = new Container()
  private readonly objectLayer = new Container()
  private readonly judgementLayer = new Container()
  /** Flashlight-mod dark overlay — above every hit object/judgement popup (it is meant to occlude
   *  them), below the cursor layer (the player must always be able to see their own cursor). */
  private readonly flashlightLayer = new Container()
  /** The player's cursor + trail — always the topmost content this renderer draws, matching the
   *  root field's own doc comment about why everything else stays inside one child container. */
  private readonly cursorLayer = new Container()
  private readonly stage: Container
  private readonly comboColours: Rgb[]
  /** Combo-colour index per gameplay-object index. See resolveColourIndices() for why this is not
   *  simply `obj.colourIndex`. */
  private readonly colourIndexByObject: number[]
  private readonly preemptMs: number
  private readonly fadeInMs: number
  /** selectedMods wiring — see OsuRuleset.ts's constructor/loadBeatmap doc comment for where these
   *  booleans come from (difficulty/modSelection.svelte.ts's shared store, by default). Purely
   *  visual: neither flag is read by anything judgement/scoring-related in this file. */
  private readonly hiddenMod: boolean
  private readonly flashlightMod: boolean
  private readonly rampTextures = new Map<number, Texture>()
  /** Tube geometry for the sliders that are on screen *right now*, keyed by object index, and
   *  destroyed again in exit(). Deliberately scoped to active objects rather than kept for the
   *  whole beatmap: each entry owns GPU buffers, and a map with several hundred sliders would
   *  accumulate all of them for the length of the play even though only a handful are ever visible
   *  at once. Rebuilding on re-entry (seek, retry) costs the same as the first entry did. */
  private readonly tubeGeometryCache = new Map<number, MeshGeometry>()

  // Pre-warmed to a generous steady-state size (see ObjectPool's own "SPEC.md #3: steady-state
  // gameplay must allocate zero new pooled objects per frame" doc) rather than left at the default
  // `initialSize = 0`: an un-warmed pool only pays its `create()` cost the first time local
  // concurrency exceeds whatever peak it has seen so far, which for a real beatmap is not
  // necessarily the very first object -- a stream or a stack that only gets denser than anything
  // earlier in the song can hit that cold path mid-play, and each `create()` here builds a whole
  // Container/Sprite/Graphics/Text subtree (CircleVisual alone is 7 display objects). That is a
  // synchronous main-thread spike with no warning, i.e. exactly the "timing is fine but everything
  // stutters for one frame" report a GC/allocation pause looks like from the player's seat. Moving
  // that cost here (paid once, up front, while the loading screen is still showing) trades an
  // imperceptible extra allocation at load time for removing the mid-play spike. Sizes are
  // deliberately generous, not a proven upper bound -- a beatmap denser than these still degrades
  // to the old lazy-`create()` behaviour rather than breaking, just for objects past this count.
  private readonly circlePool = new ObjectPool<CircleVisual>(() => new CircleVisual(), (v) => this.resetCircle(v), 16)
  private readonly sliderPool = new ObjectPool<SliderVisual>(() => new SliderVisual(), (v) => this.resetSlider(v), 8)
  // Spinners never overlap (one hit object is a spinner for its whole duration, and osu! beatmaps
  // don't nest them), so there is never more than one concurrently active -- matches taiko's own
  // spinner pool, which already pins this at 1 for the same reason.
  private readonly spinnerPool = new ObjectPool<SpinnerVisual>(() => new SpinnerVisual(), (v) => this.resetSpinner(v), 1)
  // Judgement popups/hit bursts both live JUDGEMENT_MS/BURST_FADE_MS (800ms) past their spawn on
  // their own overlay layer, so a fast burst of hits (a stream, or several near-simultaneous
  // slider-tick judgements) can have well over the concurrently-*visible*-object count of these
  // alive and fading at once.
  private readonly judgementPool = new ObjectPool<JudgementVisual>(() => new JudgementVisual(), (v) => { v.container.alpha = 1; v.container.scale.set(1); v.container.rotation = 0; v.label.position.set(0, 0) }, 16)
  private readonly burstPool = new ObjectPool<BurstVisual>(() => new BurstVisual(), (v) => { v.container.alpha = 1; v.container.scale.set(1) }, 16)
  // Follow-point connections only ever span the gap between two adjacent, currently-visible
  // objects, so their steady-state concurrency is much lower than the objects themselves.
  private readonly followPointPool = new ObjectPool<FollowConnectionVisual>(() => new FollowConnectionVisual(), (v) => this.resetFollowConnection(v), 4)

  private readonly activeCircles = new Map<number, CircleVisual>()
  private readonly activeSliders = new Map<number, SliderVisual>()
  private readonly activeSpinners = new Map<number, SpinnerVisual>()
  private readonly activeJudgements: JudgementVisual[] = []
  private readonly activeBursts: BurstVisual[] = []
  private readonly activeFollowConnections = new Map<number, FollowConnectionVisual>()

  /** The single persistent cursor + trail visual — see CursorVisual's own doc comment for why this
   *  is not pooled like everything above. */
  private readonly cursorVisual = new CursorVisual()
  /** Only non-null while the flashlight mod is active -- see drawFlashlightMask's own doc comment
   *  for why this (unlike the module-scope shared gradients) needs an explicit dispose(). */
  private flashlightGradient: FillGradient | null = null
  private readonly flashlightMask = new Graphics()
  private flashlightRadiusFrom = FLASHLIGHT_DEFAULT_RADIUS
  private flashlightRadiusTo = FLASHLIGHT_DEFAULT_RADIUS
  private flashlightRadiusStart = 0
  private flashlightPosX = PLAYFIELD_WIDTH / 2
  private flashlightPosY = PLAYFIELD_HEIGHT / 2
  private flashlightLastMs: number | null = null

  private disposed = false
  /** Last beat state pushed by setBeat() (from OsuRuleset.update(), the only place that has both
   *  the beatmap and the AudioClock time). Read by updateCircleVisual's kiai flash. */
  private kiaiActive = false
  private kiaiPulse = 0

  constructor(stage: Container, beatmap: Beatmap, skin?: SkinSource, mods?: { hidden?: boolean; flashlight?: boolean }) {
    this.stage = stage
    this.comboColours = resolveComboColours(beatmap, skin)
    this.colourIndexByObject = resolveColourIndices(beatmap, this.comboColours.length)
    this.preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
    this.fadeInMs = preemptToFadeInMs(this.preemptMs)
    this.hiddenMod = mods?.hidden ?? false
    this.flashlightMod = mods?.flashlight ?? false

    // Built once at load: a flat rect covering the whole 512x384 playfield, alpha-driven per frame
    // by setBeat() rather than rebuilt. Starts invisible so a beatmap with no kiai spans never pays
    // for an extra draw call.
    this.kiaiLayer.rect(0, 0, PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT).fill({ color: KIAI_WASH_COLOUR })
    this.kiaiLayer.blendMode = 'add'
    this.kiaiLayer.alpha = 0
    this.kiaiLayer.visible = false

    // Flashlight mask -- drawn only when the mod is actually active, since it's a gradient fill
    // this file's own performance notes elsewhere (see GLOW_OVERDRAW's doc comment) say not to pay
    // for unconditionally.
    this.flashlightMask.visible = this.flashlightMod
    if (this.flashlightMod) {
      this.flashlightGradient = drawFlashlightMask(this.flashlightMask)
      this.flashlightMask.scale.set(FLASHLIGHT_DEFAULT_RADIUS / FLASHLIGHT_MASK_HOLE_RADIUS_TEXELS)
      this.flashlightMask.position.set(this.flashlightPosX, this.flashlightPosY)
    }
    this.flashlightLayer.addChild(this.flashlightMask)

    this.root.addChild(
      this.kiaiLayer,
      this.burstLayer,
      this.followPointLayer,
      this.objectLayer,
      this.judgementLayer,
      this.flashlightLayer,
      this.cursorLayer,
    )
    this.cursorLayer.addChild(this.cursorVisual.container)
    this.stage.addChild(this.root)
  }

  // ---- texture plumbing ----------------------------------------------------------------------
  // Was a much longer section here: preloadTextures()/loadTexture()/applySprite() resolved and
  // cached the skin's 'hitcircle'/'lighting'/'sliderb'/... elements and sized/tinted a Sprite to
  // match. Removed entirely per this file's own "-- procedural shading --" section header — every
  // consumer of it now draws Graphics directly at configure time instead. rampFor() below is the
  // one texture this file still builds: a slider body's cross-section gradient genuinely can't be
  // reproduced with flat Graphics fills (see sliderTube.ts's own header comment for why a Mesh +
  // baked 1-D ramp is the actual mechanism osu! itself uses, not a raster-vs-vector concern).

  private rampFor(colourIndex: number): Texture {
    const key = colourIndex % this.comboColours.length
    let tex = this.rampTextures.get(key)
    if (!tex) {
      tex = buildSliderRampTexture(this.comboColours[key])
      this.rampTextures.set(key, tex)
    }
    return tex
  }

  private colourFor(objectIndex: number): number {
    return colourHex(this.comboColours[this.colourIndexByObject[objectIndex] ?? 0])
  }

  private colourIndexFor(objectIndex: number): number {
    return this.colourIndexByObject[objectIndex] ?? 0
  }

  // ---- pooling -------------------------------------------------------------------------------

  private resetCircle(v: CircleVisual): void {
    v.token++
    v.hitAnimStart = null
    v.hitResult = null
    v.burstSpawned = false
    v.container.alpha = 1
    v.container.scale.set(1)
    v.container.position.set(0, 0)
    v.flash.alpha = 0
    v.flash.visible = false
    v.approach.visible = true
    v.label.visible = true
    v.label.alpha = 1
  }

  private resetSlider(v: SliderVisual): void {
    v.token++
    v.hitAnimStart = null
    v.container.alpha = 1
    v.followState = 'idle'
    v.followScale = 1
    v.followAlpha = 0
    v.followScaleFrom = 1
    v.followScaleTo = 1
    v.followScaleMs = 0
    v.followAlphaFrom = 0
    v.followAlphaTo = 0
    v.followAlphaMs = 0
    v.followCircle.visible = false
    v.ball.visible = false
    v.ball.scale.set(1)
    for (const dot of v.tickDots) { v.container.removeChild(dot); dot.destroy() }
    for (const arrow of v.repeatArrows) { v.container.removeChild(arrow); arrow.destroy() }
    v.tickDots = []
    v.repeatArrows = []
    this.resetCircle(v.head)
  }

  private resetSpinner(v: SpinnerVisual): void {
    v.token++
    v.container.alpha = 1
    v.container.scale.set(1)
    v.container.rotation = 0
    v.lastBonusCount = 0
    v.bonusPopupBornAt = null
    v.bonusLabel.alpha = 0
    v.hitAnimStart = null
    v.hitResult = null
    v.lastRpm = -1
  }

  private resetFollowConnection(v: FollowConnectionVisual): void {
    v.token++
    for (const dot of v.dots) { v.container.removeChild(dot); dot.destroy() }
    v.dots = []
  }

  // ---- lifecycle -----------------------------------------------------------------------------

  /**
   * Objects enter in ascending time order, but each new one is inserted at the BACK of the layer,
   * not the front.
   *
   * This is an osu! reading rule, not a style choice: the object you have to hit next must never be
   * obscured by one that is not due yet. Appending in enter order does the opposite — a note that
   * appears later is drawn over the note currently under the cursor, and with several objects on
   * screen at high AR the one that matters is the one buried. osu! draws its hit objects in reverse
   * start-time order for exactly this reason.
   */
  enter(obj: GameplayObject): void {
    if (obj.kind === 'circle') {
      const v = this.circlePool.acquire()
      this.configureCircleLike(v, obj.position, obj.radius, obj.index, obj.comboNumber)
      this.activeCircles.set(obj.index, v)
      this.objectLayer.addChildAt(v.container, 0)
    } else if (obj.kind === 'slider') {
      const v = this.sliderPool.acquire()
      this.configureSlider(v, obj)
      this.activeSliders.set(obj.index, v)
      this.objectLayer.addChildAt(v.container, 0)
    } else {
      const v = this.spinnerPool.acquire()
      this.configureSpinner(v, obj)
      this.activeSpinners.set(obj.index, v)
      this.objectLayer.addChildAt(v.container, 0)
    }
  }

  /** Follow-point connections have their own lifecycle, scheduled by OsuRuleset the same way hit
   *  objects are (entry cursor + active list + exit sweep) but against a completely separate time
   *  window — see gameplayObjects.buildFollowPoints()'s doc comment for why they can't just ride
   *  along on either endpoint's own enter()/exit(). */
  enterFollowConnection(conn: FollowPointConnection): void {
    const v = this.followPointPool.acquire()
    this.configureFollowConnection(v, conn)
    this.activeFollowConnections.set(conn.index, v)
    this.followPointLayer.addChild(v.container)
  }

  updateFollowConnection(conn: FollowPointConnection, timeMs: number): void {
    const v = this.activeFollowConnections.get(conn.index)
    if (!v) return
    for (let i = 0; i < conn.points.length; i++) {
      const point = conn.points[i]
      const dot = v.dots[i]
      if (!dot) continue

      const fadeInEnd = point.fadeInTime + conn.fadeMs
      if (timeMs < point.fadeInTime || timeMs >= point.fadeOutTime + conn.fadeMs) {
        dot.visible = false
        continue
      }

      let alpha: number
      let scale: number
      let x: number
      let y: number
      if (timeMs < fadeInEnd) {
        // FollowPointConnection.cs: `fp.FadeIn(...)`, `ScaleTo(end.Scale, ..., Easing.Out)`,
        // `MoveTo(pointEndPosition, ..., Easing.Out)` — fade/scale/move all share the same window.
        const t = clamp01((timeMs - point.fadeInTime) / Math.max(1, conn.fadeMs))
        const eased = outQuad(t)
        alpha = t
        scale = FOLLOW_POINT_POP_SCALE - (FOLLOW_POINT_POP_SCALE - 1) * eased
        x = point.fromX + (point.toX - point.fromX) * eased
        y = point.fromY + (point.toY - point.fromY) * eased
      } else if (timeMs < point.fadeOutTime) {
        alpha = 1
        scale = 1
        x = point.toX
        y = point.toY
      } else {
        alpha = 1 - clamp01((timeMs - point.fadeOutTime) / Math.max(1, conn.fadeMs))
        scale = 1
        x = point.toX
        y = point.toY
      }

      dot.visible = true
      dot.alpha = alpha
      dot.scale.set(scale)
      dot.position.set(x, y)
    }
  }

  exitFollowConnection(conn: FollowPointConnection): void {
    const v = this.activeFollowConnections.get(conn.index)
    if (v) {
      this.followPointLayer.removeChild(v.container)
      this.followPointPool.release(v)
      this.activeFollowConnections.delete(conn.index)
    }
  }

  private configureCircleLike(v: CircleVisual, position: { x: number; y: number }, radius: number, objectIndex: number, comboNumber: number): void {
    const colour = this.colourFor(objectIndex)
    v.radius = radius
    v.comboColour = colour
    v.container.position.set(position.x, position.y)

    // Disc + ring, redrawn at this exact radius/colour whenever the object is (re)configured — NOT
    // per frame; update()'s hot path below only ever touches alpha/scale/visible on the results.
    // HITCIRCLE_SHADE_GRADIENT is the achromatic ramp, tinted to the combo colour via Graphics.tint
    // (see this class's own doc comment for why disc/overlay stay two separate Graphics).
    const ringWidth = radius * (9 / 64) // osu!'s own RingPiece(thickness: 9) / OBJECT_RADIUS(64) ratio
    v.disc.clear().circle(0, 0, radius).fill(HITCIRCLE_SHADE_GRADIENT)
    v.disc.tint = colour
    v.disc.visible = true
    v.overlay.clear().circle(0, 0, radius - ringWidth / 2).stroke({ width: ringWidth, color: 0xffffff, alpha: 0.95 })
    v.overlay.visible = true

    // These two start hidden, not merely transparent — see setLayerAlpha.
    v.glow.clear().circle(0, 0, radius * GLOW_OVERDRAW).fill(GLOW_GRADIENT)
    v.glow.tint = colour
    setLayerAlpha(v.glow, 0)
    // The flash is the hit circle's own solid shape, not the soft halo: osu!'s FlashPiece is a
    // filled disc, and a soft gradient at the same alpha barely registers as an impact.
    v.flash.clear().circle(0, 0, radius).fill(0xffffff)
    setLayerAlpha(v.flash, 0)

    // Built once at 1x; update() animates it purely with scale (see the field's doc comment).
    //
    // The path radius is `radius - width/2`, not a bare fraction of `radius`. Pixi strokes are
    // centred on their path (StrokeStyle.alignment defaults to 0.5), so this puts the ring's OUTER
    // EDGE exactly on the object radius when scale reaches 1 -- which is the contract osu! ships:
    // ApproachCircle is a sprite sized to OBJECT_DIMENSIONS and `ScaleTo(1f)`, so at StartTime its
    // outer bound coincides with the hit circle's outer bound, where the hit circle's own white
    // RingPiece also ends (it is masked *inside* the radius). The old `radius * 0.94` put the
    // stroke's *centre line* there instead, i.e. the whole annulus sat ~0.5% of a radius inside
    // where it belongs. Small, but it is read timing: the ring arrives early by that fraction of
    // the 3-radii journey, ~3ms at AR0 and ~0.7ms at AR10.
    const approachWidth = Math.max(1.5, radius * 0.11)
    v.approach
      .clear()
      .circle(0, 0, Math.max(radius * 0.5, radius - approachWidth / 2))
      .stroke({ width: approachWidth, color: colour, alpha: 1 })
    v.approach.visible = true
    v.approach.scale.set(1)

    v.label.text = String(comboNumber)
    v.label.style.fontSize = Math.max(9, radius * 0.78)
    v.label.visible = true
    v.label.alpha = 1
  }

  private configureSlider(v: SliderVisual, obj: SliderGameplayObject): void {
    v.container.position.set(0, 0)
    const colourIndex = this.colourIndexFor(obj.index)
    const bodyRadius = obj.radius * SLIDER_BODY_RADIUS_RATIO

    // Geometry is per-slider and immutable, so it is built once and cached against the object
    // index: re-entering an object after a seek/retry reuses the same buffers instead of
    // reallocating mid-play.
    let geometry = this.tubeGeometryCache.get(obj.index)
    if (!geometry) {
      const data = buildTubeGeometry(
        obj.path.points,
        bodyRadius,
        obj.position.x - obj.hitObject.x,
        obj.position.y - obj.hitObject.y,
      )
      geometry = new MeshGeometry({ positions: data.positions, uvs: data.uvs, indices: data.indices })
      this.tubeGeometryCache.set(obj.index, geometry)
    }
    v.body.geometry = geometry
    v.body.texture = this.rampFor(colourIndex)

    for (const part of obj.nested) {
      if (part.kind === 'tick') {
        // Was a Sprite loading 'sliderscorepoint'; now a small filled dot matching that texture's
        // own proportions (sliderScorePointTexture: a r=6 dot inside a 32-wide box, i.e. the visible
        // dot is 6/32 of whatever diameter target it's sized to).
        const dot = new Graphics()
        dot.circle(0, 0, obj.radius * 0.34 * (6 / 32)).fill({ color: 0xffffff, alpha: 0.9 })
        dot.position.set(part.position.x, part.position.y)
        v.tickDots.push(dot)
        v.container.addChildAt(dot, 1)
      } else {
        // Was a Sprite loading 'reversearrow'; now a stroked chevron -- reverseArrowTexture()'s own
        // path (`M 96 68 L 152 128 L 96 188`, stroke 20, in a 256 viewBox), scaled by `k` so it fills
        // a box of side `obj.radius * 1.5`, exactly like the sprite used to be sized to.
        const arrow = new Graphics()
        const k = (obj.radius * 1.5) / 256
        arrow
          .moveTo(-32 * k, -60 * k)
          .lineTo(24 * k, 0)
          .lineTo(-32 * k, 60 * k)
          .stroke({ width: 20 * k, color: 0xffffff, alpha: 0.95, cap: 'round', join: 'round' })
        arrow.position.set(part.position.x, part.position.y)
        // Point the chevron back along the path it is about to send the player down.
        arrow.rotation = this.repeatAngle(obj, part.time)
        v.repeatArrows.push(arrow)
        v.container.addChildAt(arrow, 1)
      }
    }

    this.configureCircleLike(v.head, obj.position, obj.radius, obj.index, obj.comboNumber)

    // Slider ball -- was a Sprite loading 'sliderb'; ring geometry unchanged from this class's own
    // former Graphics fallback (already visually reviewed/shipped), just no longer conditional on a
    // skin sprite failing to resolve.
    v.ball.clear().circle(0, 0, obj.radius * 0.86).stroke({ width: obj.radius * 0.3, color: 0xffffff, alpha: 0.95 })
    v.ball.visible = false

    // Follow circle -- was a Sprite loading 'sliderfollowcircle', tinted to the combo colour; same
    // treatment as `ball` above (ring geometry unchanged, tint now baked in via Graphics.tint).
    v.followCircle.clear().circle(0, 0, obj.radius).stroke({ width: obj.radius * 0.12, color: 0xffffff, alpha: 0.85 })
    v.followCircle.tint = this.colourFor(obj.index)
    v.followCircle.visible = false

    v.followScale = 1
    v.followAlpha = 0
  }

  /** Direction a repeat arrow should point: the tangent of the path at the repeat, flipped for the
   *  slides that travel backwards. */
  private repeatAngle(obj: SliderGameplayObject, atTime: number): number {
    const eps = Math.max(1, obj.singleSlideDuration * 0.02)
    const a = obj.positionAt(atTime - eps)
    const b = obj.positionAt(atTime + eps)
    // At a repeat the path reverses, so sample only the outgoing side.
    const dx = b.x - a.x
    const dy = b.y - a.y
    if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return 0
    return Math.atan2(dy, dx)
  }

  private configureSpinner(v: SpinnerVisual, obj: SpinnerGameplayObject): void {
    v.container.position.set(obj.position.x, obj.position.y)
    v.glow.clear().circle(0, 0, SPINNER_RADIUS * 1.2).fill(GLOW_GRADIENT)
    v.glow.tint = 0x3d9dff
    v.glow.visible = true
    v.glow.alpha = 0.35
    v.rpmLabel.text = ''
    v.hintLabel.text = '转圈'

    const inner = SPINNER_RADIUS * 0.34
    v.disc
      .clear()
      .circle(0, 0, SPINNER_RADIUS)
      .fill({ color: 0x0d1a2a, alpha: 0.55 })
      .circle(0, 0, SPINNER_RADIUS)
      .stroke({ width: 3, color: 0x3d9dff, alpha: 0.35 })
      .circle(0, 0, inner)
      .stroke({ width: 2, color: 0x8fd0ff, alpha: 0.7 })

    // Drawn white and tinted per-frame in updateSpinnerVisual (DefaultSpinnerDisc.cs's
    // normalColour/completeColour transition) rather than baked in here.
    v.innerFill.clear().circle(0, 0, inner).fill({ color: 0xffffff })
    v.innerFill.alpha = 0.12
    v.innerFill.tint = SPINNER_NORMAL_COLOUR

    // Radial ticks, built once and spun by setting `rotation` — this is what makes a flat disc
    // read as actually turning.
    v.ticks.clear()
    const tickCount = 24
    for (let i = 0; i < tickCount; i++) {
      const a = (i / tickCount) * Math.PI * 2
      const r0 = SPINNER_RADIUS * 0.78
      const r1 = SPINNER_RADIUS * (i % 4 === 0 ? 0.94 : 0.88)
      v.ticks.moveTo(Math.cos(a) * r0, Math.sin(a) * r0).lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
    }
    v.ticks.stroke({ width: 2, color: 0xffffff, alpha: 0.45 })
    v.ticks.tint = SPINNER_NORMAL_COLOUR
    v.ticks.rotation = 0
    v.bonusLabel.text = ''
    v.bonusLabel.alpha = 0
    v.bonusLabel.scale.set(1)
  }

  /** Builds one FollowConnectionVisual's dot sprites/fallbacks for `conn.points.length` — same
   *  "own array of children, rebuilt on (re)configure" shape as configureSlider's tick dots. */
  private configureFollowConnection(v: FollowConnectionVisual, conn: FollowPointConnection): void {
    for (const point of conn.points) {
      // Was a Sprite loading 'followpoint' (a diamond); now drawn directly at its final resting
      // size, matching followPointTexture()'s own proportions (a diamond reaching 12px from centre
      // inside a 32px box, i.e. 12/32 of FOLLOW_POINT_DIAMETER) — per-frame scale (see
      // updateFollowConnection) multiplies this directly rather than a separate "base scale".
      const half = FOLLOW_POINT_DIAMETER * (12 / 32)
      const dot = new Graphics()
      dot.moveTo(0, -half).lineTo(half, 0).lineTo(0, half).lineTo(-half, 0).closePath().fill({ color: 0xffffff, alpha: 0.75 })
      dot.visible = false
      dot.rotation = point.rotation
      v.dots.push(dot)
      v.container.addChild(dot)
    }
  }

  // ---- per-frame -----------------------------------------------------------------------------

  /** Pushes this frame's beat state from OsuRuleset.update() (the only place that holds both the
   *  beatmap and the AudioClock time — see gameplayObjects.beatStateAt()). Called unconditionally
   *  every frame regardless of whether any hit object is currently active, so the kiai wash tracks
   *  kiai spans even through a break with nothing on screen. */
  setBeat(kiai: boolean, pulse: number): void {
    this.kiaiActive = kiai
    this.kiaiPulse = pulse
    const alpha = kiai ? KIAI_WASH_BASE_ALPHA + KIAI_WASH_PULSE_ALPHA * pulse : 0
    // setLayerAlpha would work here too (kiaiLayer is a Container like every other caller), but this
    // one line is simple enough that the extra call isn't worth it.
    this.kiaiLayer.alpha = alpha
    this.kiaiLayer.visible = alpha > ALPHA_CUTOFF
  }

  /**
   * Draws the cursor + its trail at `pos`, called unconditionally every frame (same calling
   * convention as setBeat() above) so the cursor keeps tracking through breaks and while watching
   * a replay/Autoplay, not just while a hit object is live. `pressed` drives the press-expand
   * animation (LegacyCursor.cs's Expand()/Contract()) — OsuRuleset passes its own held-button
   * state, which is already correct for both live input and replay/Autoplay input (both go through
   * the same handleClick()).
   */
  updateCursor(pos: { x: number; y: number }, pressed: boolean, timeMs: number): void {
    const v = this.cursorVisual

    // Trail: distance-spaced part spawning, not per-frame sampling — CursorTrail.cs's AddTrail().
    if (v.hasLast) {
      const dx = pos.x - v.lastX
      const dy = pos.y - v.lastY
      const distance = Math.hypot(dx, dy)
      if (distance > 0) {
        const dirX = dx / distance
        const dirY = dy / distance
        // AvoidDrawingNearCursor (true for our non-disjoint trail): stop one interval short of the
        // live cursor so the trail doesn't touch its own tip.
        const stopAt = distance - CURSOR_TRAIL_INTERVAL
        for (let d = CURSOR_TRAIL_INTERVAL; d < stopAt; d += CURSOR_TRAIL_INTERVAL) {
          this.spawnCursorTrailPart(v, v.lastX + dirX * d, v.lastY + dirY * d, timeMs)
        }
      }
    }
    v.lastX = pos.x
    v.lastY = pos.y
    v.hasLast = true

    for (let i = 0; i < CURSOR_TRAIL_CAPACITY; i++) {
      const born = v.trailBornAt[i]
      if (born === -Infinity) continue
      const t = clamp01((timeMs - born) / CURSOR_TRAIL_FADE_MS)
      if (t >= 1) { v.trail[i].visible = false; v.trailBornAt[i] = -Infinity; continue }
      v.trail[i].alpha = 1 - t // LegacyCursorTrail.cs: `FadeExponent => 1`, i.e. linear.
    }

    // Continuous clockwise spin — LegacyCursor.cs's `ExpandTarget.Spin(REVOLUTION_DURATION,
    // RotationDirection.Clockwise)`.
    const spin = ((((timeMs % CURSOR_SPIN_MS) + CURSOR_SPIN_MS) % CURSOR_SPIN_MS) / CURSOR_SPIN_MS) * Math.PI * 2

    // Press-expand — LegacyCursor.cs's Expand()/Contract(), a state-change-triggered transform in
    // the same "restart from wherever it currently is" shape as SliderVisual's follow circle.
    if (pressed !== v.expandPressed) {
      v.expandPressed = pressed
      v.expandFrom = transformAt(v.expandFrom, v.expandTo, v.expandStart, CURSOR_EXPAND_MS, timeMs, outQuad)
      v.expandTo = pressed ? CURSOR_EXPAND_SCALE : 1
      v.expandStart = timeMs
    }
    const expandScale = transformAt(v.expandFrom, v.expandTo, v.expandStart, CURSOR_EXPAND_MS, timeMs, outQuad)

    v.cursor.rotation = spin
    v.cursor.scale.set(expandScale)

    // 'cursormiddle' is never scaled by the press-expand (LegacyCursor.cs only scales
    // ExpandTarget, i.e. the 'cursor' element).
    v.cursor.position.set(pos.x, pos.y)
    v.middle.position.set(pos.x, pos.y)
  }

  private spawnCursorTrailPart(v: CursorVisual, x: number, y: number, timeMs: number): void {
    const i = v.trailNext
    const trail = v.trail[i]
    trail.position.set(x, y)
    trail.alpha = 1
    trail.visible = true
    v.trailBornAt[i] = timeMs
    v.trailNext = (i + 1) % CURSOR_TRAIL_CAPACITY
  }

  /**
   * Flashlight-mod overlay: a dark mask with a combo-shrinking hole centred on a lagged cursor
   * position. No-ops entirely when the mod isn't selected (the mask is never even drawn — see the
   * constructor). Called unconditionally every frame, same convention as setBeat()/
   * updateCursor() above, so the radius/lag transforms are pure functions of gameplay time.
   */
  updateFlashlight(cursor: { x: number; y: number }, combo: number, timeMs: number): void {
    if (!this.flashlightMod) return

    // ModFlashlight.cs's GetComboScaleFor(combo) — break-time's extra 2.5x widen isn't ported, see
    // FLASHLIGHT_COMBO_SCALE_100's doc comment.
    const comboScale = combo >= 200 ? FLASHLIGHT_COMBO_SCALE_200 : combo >= 100 ? FLASHLIGHT_COMBO_SCALE_100 : 1
    const targetRadius = FLASHLIGHT_DEFAULT_RADIUS * comboScale
    if (targetRadius !== this.flashlightRadiusTo) {
      this.flashlightRadiusFrom = transformAt(this.flashlightRadiusFrom, this.flashlightRadiusTo, this.flashlightRadiusStart, FLASHLIGHT_RESIZE_MS, timeMs, linear)
      this.flashlightRadiusTo = targetRadius
      this.flashlightRadiusStart = timeMs
    }
    const radius = transformAt(this.flashlightRadiusFrom, this.flashlightRadiusTo, this.flashlightRadiusStart, FLASHLIGHT_RESIZE_MS, timeMs, linear)

    // Cursor follow-lag — OsuModFlashlight.cs's OsuFlashlight.OnMouseMove: rebased every sample
    // toward the destination over a 120ms Easing.Out window, using the frame's OWN elapsed time
    // (capped at the window) rather than a fixed step, so this is frame-rate independent the same
    // way transformAt/startFollowScale are.
    if (this.flashlightLastMs !== null) {
      const dt = Math.min(Math.abs(timeMs - this.flashlightLastMs), FLASHLIGHT_FOLLOW_DELAY_MS)
      const t = outQuad(dt / FLASHLIGHT_FOLLOW_DELAY_MS)
      this.flashlightPosX += (cursor.x - this.flashlightPosX) * t
      this.flashlightPosY += (cursor.y - this.flashlightPosY) * t
    } else {
      this.flashlightPosX = cursor.x
      this.flashlightPosY = cursor.y
    }
    this.flashlightLastMs = timeMs

    this.flashlightMask.position.set(this.flashlightPosX, this.flashlightPosY)
    this.flashlightMask.scale.set(radius / FLASHLIGHT_MASK_HOLE_RADIUS_TEXELS)
  }

  update(obj: GameplayObject, timeMs: number, ctx?: SliderRenderContext): void {
    if (obj.kind === 'circle') {
      const v = this.activeCircles.get(obj.index)
      if (v) this.updateCircleVisual(v, { time: obj.time, judged: obj.judged, result: obj.result, position: obj.position, shakeStartMs: obj.shakeStartMs }, timeMs)
    } else if (obj.kind === 'slider') {
      const v = this.activeSliders.get(obj.index)
      if (v) this.updateSliderVisual(v, obj, timeMs, ctx?.isTracking ?? false)
    } else {
      const v = this.activeSpinners.get(obj.index)
      if (v) this.updateSpinnerVisual(v, obj, timeMs)
    }
  }

  private updateCircleVisual(
    v: CircleVisual,
    info: { time: number; judged: boolean; result: WholeResult | null; position: { x: number; y: number }; shakeStartMs: number | null },
    timeMs: number,
  ): void {
    if (!info.judged) {
      // --- approaching -------------------------------------------------------------------------
      const appearTime = info.time - this.preemptMs
      // OsuModHidden.cs's applyFadeInAdjustment: circles (and slider heads, which reach here
      // through updateSliderVisual's own call into this method) get a SHORTENED fade-in under
      // Hidden -- `TimePreempt * FADE_IN_DURATION_MULTIPLIER`, not this file's normal `fadeInMs`.
      const fadeInMs = this.hiddenMod ? this.preemptMs * HD_FADE_IN_MULTIPLIER : this.fadeInMs
      const fadeInProgress = clamp01((timeMs - appearTime) / Math.max(1, fadeInMs))

      let alpha: number
      if (this.hiddenMod) {
        // getFadeOutParameters's default case: fade back OUT starting the instant the (shortened)
        // fade-in completes, over `TimePreempt * FADE_OUT_DURATION_MULTIPLIER` -- the object is
        // fully gone well before its own hit time, which is Hidden's whole visible effect here.
        const fadeOutStart = appearTime + fadeInMs
        const fadeOutMs = this.preemptMs * HD_FADE_OUT_MULTIPLIER
        const fadeOutProgress = clamp01((timeMs - fadeOutStart) / Math.max(1, fadeOutMs))
        alpha = fadeInProgress * (1 - fadeOutProgress)
      } else {
        alpha = fadeInProgress
      }
      v.container.alpha = alpha
      v.container.scale.set(1)
      // Never written anywhere else while unjudged (the miss branch below is the only other writer,
      // and it only runs once judged) — shakeOffsetX is 0 outside its 120ms window, so this is a
      // no-op rewrite of the object's resting position on every frame it hasn't been shaken.
      v.container.position.set(info.position.x + shakeOffsetX(info.shakeStartMs, timeMs), info.position.y)

      // Linear 4x -> 1x over the preempt window; `remaining` is 1 at first appearance and 0 exactly
      // at the object's hit time, so scale reaches 1.0 precisely when a perfect hit is due.
      const remaining = clamp01((info.time - timeMs) / Math.max(1, this.preemptMs))
      if (this.hiddenMod) {
        // OsuModHidden.cs's applyHiddenState: `circle.ApproachCircle.Hide()` at
        // StartTime-TimePreempt -- Hidden circles never show an approach ring at all.
        v.approach.visible = false
      } else {
        const scale = 1 + (APPROACH_START_SCALE - 1) * remaining
        v.approach.scale.set(scale)
        v.approach.alpha = APPROACH_ALPHA * clamp01((timeMs - appearTime) / Math.max(1, Math.min(this.fadeInMs * 2, this.preemptMs)))
        v.approach.visible = v.approach.alpha > ALPHA_CUTOFF
      }

      // Glow swells only over the last quarter of the approach. Two reasons, both deliberate: it
      // marks *which* object is imminent rather than haloing everything on screen at once, and it
      // keeps this quad (2.6x the circle's fill area, on its own additive draw call) out of the
      // frame for 75% of every object's life. Measured cost of the renderer as a whole in the
      // software-WebGL test environment is ~6-9ms/frame; large translucent quads are the bulk of it.
      const imminence = clamp01((GLOW_LEAD_FRACTION - remaining) / GLOW_LEAD_FRACTION)
      // Multiplies the object's OWN current alpha (not just fade-in progress) so a Hidden circle's
      // glow disappears together with the rest of it instead of glowing on with nothing left to
      // glow around.
      const approachGlow = 0.55 * alpha * imminence * imminence
      // Kiai flash: LegacyKiaiFlashingDrawable-style per-beat brighten, reusing this same glow
      // sprite (already tinted to the object's combo colour) rather than adding a second additive
      // quad. Confined to `!info.judged` on purpose -- once judged, the object's own 40ms hit flash
      // takes over below and kiai must not fight it (see KIAI_FLASH_PEAK_ALPHA's doc comment for
      // why the decay curve differs from the citation).
      const kiaiFlash = this.kiaiActive ? KIAI_FLASH_PEAK_ALPHA * this.kiaiPulse * alpha : 0
      setLayerAlpha(v.glow, Math.max(approachGlow, kiaiFlash))
      setLayerAlpha(v.flash, 0)
      return
    }

    // --- judged ---------------------------------------------------------------------------------
    if (v.hitAnimStart === null) {
      v.hitAnimStart = timeMs
      v.hitResult = info.result
      // `judged` can be set with a null result (see gameplayObjects.ts) -- that is "resolved, but
      // no tier", and the old `info.result ?? 'great'` turned it into a 300 on screen. A judgement
      // popup is a scoring claim: if there is no result there must be no popup.
      if (info.result !== null) this.spawnJudgement(info.position, info.result, timeMs)
      if (info.result !== null && info.result !== 'miss') {
        v.burstSpawned = this.spawnBurst(info.position, v.radius, v.comboColour, timeMs)
      }
    }
    v.approach.visible = false
    setLayerAlpha(v.glow, 0)

    const elapsed = timeMs - v.hitAnimStart
    if (v.hitResult === 'miss') {
      // A miss must not explode -- it just drops out, per DrawableHitCircle's ArmedState.Miss.
      const t = clamp01(elapsed / MISS_FADE_MS)
      v.container.alpha = 1 - t
      v.container.scale.set(1 - 0.12 * t)
      v.container.position.set(info.position.x, info.position.y + MISS_DRIFT_PX * t * t)
      setLayerAlpha(v.flash, 0)
      return
    }

    // Hit. What remains on the *object* is only the 140ms flash: the disc/ring/number vanish at
    // t=40ms exactly as MainCirclePiece does, and the part that keeps expanding and fading for the
    // full 800ms is the burst this object spawned into the overlay layer, whose lifetime is not
    // capped by RETIRE_BUFFER_MS. `ScaleTo(1.5, 400, OutQuad)` still runs on the piece so the flash
    // grows with it, which is what the flash does upstream (it is a child of the scaling piece).
    const explodeT = clamp01(elapsed / EXPLODE_MS)
    v.container.scale.set(1 + (EXPLODE_SCALE - 1) * outQuad(explodeT))
    v.container.alpha = v.burstSpawned ? 1 : 1 - clamp01(elapsed / HIT_FADE_MS)

    setLayerAlpha(v.flash, elapsed <= FLASH_IN_MS
      ? FLASH_PEAK_ALPHA * (elapsed / FLASH_IN_MS)
      : FLASH_PEAK_ALPHA * (1 - clamp01((elapsed - FLASH_IN_MS) / FLASH_OUT_MS)))

    // The ring/disc/number are hidden right after the flash peaks so the burst is what remains,
    // rather than a scaled-up copy of the circle drifting away.
    const revealed = v.burstSpawned ? elapsed <= FLASH_IN_MS : true
    v.label.visible = revealed
    v.disc.visible = revealed
    v.overlay.visible = revealed
  }

  private updateSliderVisual(v: SliderVisual, obj: SliderGameplayObject, timeMs: number, isTracking: boolean): void {
    // `DrawableSlider`'s own ShakeContainer wraps body/head/ball/tick/reverse-arrow/follow-circle
    // (all of `v.container`'s children -- see SliderVisual's constructor) in one shared 8px shake.
    // `v.head.container` is ALSO a child of `v.container` and, below, gets this same
    // `obj.shakeStartMs` fed into its own local shakeOffsetX call inside updateCircleVisual -- so
    // the two nested offsets add and the head's net displacement doubles to 16px while the rest of
    // the body only ever moves the single 8px here, exactly matching
    // `DrawableSliderHead.Shake() { base.Shake(); DrawableSlider.Shake(); }`'s double-shake. No
    // separate "2x magnitude" constant needed for that -- see SliderGameplayObject.shakeStartMs's
    // doc comment.
    v.container.position.set(shakeOffsetX(obj.shakeStartMs, timeMs), 0)

    this.updateCircleVisual(
      v.head,
      { time: obj.time, judged: obj.headJudged, result: obj.headResult, position: obj.position, shakeStartMs: obj.shakeStartMs },
      timeMs,
    )

    // The body fades in with the head but must not inherit the head's hit explosion, so it carries
    // its own alpha rather than sharing the head container's.
    const appearTime = obj.time - this.preemptMs
    // Sliders retain the NORMAL (unshortened) TimeFadeIn under Hidden — OsuModHidden.cs's
    // applyFadeInAdjustment explicitly skips sliders ("Sliders retain their default TimeFadeIn to
    // match Stable"); only the head circle (updateCircleVisual, above) gets the shortened one.
    const bodyFade = clamp01((timeMs - appearTime) / Math.max(1, this.fadeInMs))
    const active = timeMs >= obj.time && timeMs <= obj.endTime
    const past = timeMs > obj.endTime
    let bodyAlpha: number
    if (past) {
      bodyAlpha = clamp01(1 - (timeMs - obj.endTime) / HIT_FADE_MS)
    } else if (this.hiddenMod) {
      // OsuModHidden.cs's getFadeOutParameters `case Slider`: the body fades out continuously
      // from the moment its own (normal) fade-in completes through to the slider's own end — no
      // separate short fade-out window the way a circle/slider-head gets (see updateCircleVisual).
      const fadeOutStart = appearTime + this.fadeInMs
      const longFadeMs = Math.max(1, obj.endTime - fadeOutStart)
      bodyAlpha = bodyFade * (1 - clamp01((timeMs - fadeOutStart) / longFadeMs))
    } else {
      bodyAlpha = bodyFade
    }
    v.body.alpha = bodyAlpha

    let tickI = 0
    let repeatI = 0
    for (const part of obj.nested) {
      if (part.kind === 'tick') {
        const dot = v.tickDots[tickI++]
        if (dot) {
          dot.visible = !part.judged
          // Approximates DrawableSliderTick.cs's own short pre-tick fade-out window under Hidden
          // by riding the body's fade-out curve instead of a separate per-tick timer — a
          // documented simplification, not a claim of exact parity with that class.
          dot.alpha = bodyAlpha
        }
      } else {
        const arrow = v.repeatArrows[repeatI++]
        if (arrow) {
          arrow.visible = !part.judged
          arrow.alpha = bodyAlpha
          // Looping 300ms breathe, so the arrow reads as "about to happen" rather than as static
          // furniture (DefaultReverseArrow.Update).
          const loopT = ((timeMs - obj.time) % REPEAT_PULSE_TOTAL_MS + REPEAT_PULSE_TOTAL_MS) % REPEAT_PULSE_TOTAL_MS
          const pulse = loopT < REPEAT_PULSE_OUT_MS
            ? 1 + (REPEAT_PULSE_SCALE - 1) * outQuad(loopT / REPEAT_PULSE_OUT_MS)
            : REPEAT_PULSE_SCALE - (REPEAT_PULSE_SCALE - 1) * outQuad(clamp01((loopT - REPEAT_PULSE_OUT_MS) / REPEAT_PULSE_IN_MS))
          arrow.scale.set(pulse)
        }
      }
    }

    v.ball.visible = active

    if (active || past) {
      // Clamped so the follow circle's end transform plays out at the slider's end point rather
      // than wherever positionAt() extrapolates to past endTime.
      const pos = obj.positionAt(Math.min(timeMs, obj.endTime))
      v.ball.position.set(pos.x, pos.y)
      v.followCircle.position.set(pos.x, pos.y)
      // The ball's core brightens while tracking (DefaultSliderBall's box fades 0.05 -> 0.3).
      if (active) v.ball.alpha = isTracking ? 1 : 0.82
    }

    // Follow circle. DefaultFollowCircle drives this from three discrete events, not from a
    // per-frame pull toward a target, and each event starts a fixed-duration OutQuint transform:
    //   OnSliderPress   -> ScaleTo(2.4, 300) + FadeIn(300)
    //   OnSliderRelease -> ScaleTo(2.88, 150) + FadeTo(0, 150)   (outward pop, not inward)
    //   OnSliderEnd     -> ScaleTo(1, 300)   + FadeOut(150)
    // Modelling them as real transforms is what makes this frame-rate independent (see
    // transformAt) and pause/DT correct: the value is a function of gameplay time, so a 300ms grab
    // takes 300ms of gameplay time at 60Hz and at 240Hz alike.
    const nextState: FollowState = past
      ? 'ended'
      : active && isTracking
        ? 'tracking'
        : v.followState === 'tracking' ? 'released' : v.followState === 'idle' ? 'idle' : v.followState
    if (nextState !== v.followState) {
      v.followState = nextState
      if (nextState === 'tracking') {
        this.startFollowScale(v, SLIDER_FOLLOW_AREA, FOLLOW_PRESS_MS, timeMs)
        this.startFollowAlpha(v, 1, FOLLOW_PRESS_MS, timeMs)
      } else if (nextState === 'released') {
        this.startFollowScale(v, FOLLOW_RELEASE_SCALE, FOLLOW_RELEASE_MS, timeMs)
        this.startFollowAlpha(v, 0, FOLLOW_RELEASE_MS, timeMs)
      } else if (nextState === 'ended') {
        this.startFollowScale(v, 1, FOLLOW_END_MS, timeMs)
        this.startFollowAlpha(v, 0, FOLLOW_RELEASE_MS, timeMs)
      }
    }
    v.followScale = transformAt(v.followScaleFrom, v.followScaleTo, v.followScaleStart, v.followScaleMs, timeMs)
    v.followAlpha = transformAt(v.followAlphaFrom, v.followAlphaTo, v.followAlphaStart, v.followAlphaMs, timeMs)

    const showFollow = v.followAlpha > 0.01
    v.followCircle.visible = showFollow
    v.followCircle.scale.set(v.followScale)
    v.followCircle.alpha = v.followAlpha

    if (past) {
      if (v.hitAnimStart === null) v.hitAnimStart = timeMs
      const t = clamp01((timeMs - v.hitAnimStart) / HIT_FADE_MS)
      // Ball swells as it is released (DefaultSliderBall ArmedState.Hit ScaleTo(1.4)).
      v.ball.scale.set(1 + (SLIDER_BALL_HIT_SCALE - 1) * outQuint(t))
      v.ball.alpha = 1 - t
      for (const dot of v.tickDots) dot.alpha = 1 - t
      for (const arrow of v.repeatArrows) arrow.alpha = 1 - t
    }
  }

  /** Starts a follow-circle scale transform *from wherever it currently is*, which is what makes
   *  re-grabbing a dropped slider read continuously instead of snapping. */
  private startFollowScale(v: SliderVisual, to: number, durationMs: number, now: number): void {
    v.followScaleFrom = transformAt(v.followScaleFrom, v.followScaleTo, v.followScaleStart, v.followScaleMs, now)
    v.followScaleTo = to
    v.followScaleStart = now
    v.followScaleMs = durationMs
  }

  private startFollowAlpha(v: SliderVisual, to: number, durationMs: number, now: number): void {
    v.followAlphaFrom = transformAt(v.followAlphaFrom, v.followAlphaTo, v.followAlphaStart, v.followAlphaMs, now)
    v.followAlphaTo = to
    v.followAlphaStart = now
    v.followAlphaMs = durationMs
  }

  private updateSpinnerVisual(v: SpinnerVisual, obj: SpinnerGameplayObject, timeMs: number): void {
    const progress = obj.requiredSpins > 0 ? clamp01(obj.rotations / obj.requiredSpins) : 1
    const complete = progress >= 1

    // Fade in over the same preempt the rest of the mode uses, so a spinner does not simply appear.
    const appear = clamp01((timeMs - (obj.time - this.preemptMs)) / Math.max(1, this.fadeInMs))
    v.container.alpha = appear

    // DefaultSpinnerDisc.cs: a slow ambient auto-rotation runs independently of player input for
    // the disc's whole preempt+duration window (delayed TimePreempt/2), layered UNDER the
    // player-driven angle so an untouched spinner still visibly turns instead of sitting dead
    // still — see SPINNER_AMBIENT_DEG_PER_MS's doc comment for why this project doesn't just
    // replace `obj.lastAngle` with it outright.
    const durationMs = Math.max(0, obj.endTime - obj.time)
    const ambientWindowStart = obj.time - this.preemptMs + this.preemptMs / 2
    const ambientWindowMs = Math.max(1, this.preemptMs + durationMs)
    const ambientProgress = clamp01((timeMs - ambientWindowStart) / ambientWindowMs)
    const ambientDeg = SPINNER_AMBIENT_DEG_PER_MS * durationMs * ambientProgress
    const angle = (obj.lastAngle ?? 0) + (ambientDeg * Math.PI) / 180

    // Shape is fixed (built in configureSpinner); only these cheap properties change per frame.
    v.ticks.rotation = angle

    // DefaultSpinnerDisc.cs: `initial_fill_scale = 0.2f; targetScale = 0.2 + 0.8 * Progress`.
    // Official damps this toward the target over a ~100ms time constant each Update() tick; this
    // project instead reads it as a pure function of `progress` with no incremental per-frame
    // lerp — the same reasoning transformAt's own doc comment gives for why an accumulator would
    // be frame-rate dependent here too.
    const fillScale = 0.2 + 0.8 * progress
    v.innerFill.scale.set(fillScale)
    v.innerFill.alpha = 0.12 + 0.25 * progress

    // DefaultSpinnerDisc.cs: BlueDark -> YellowLight once cleared.
    const tint = complete ? SPINNER_COMPLETE_COLOUR : SPINNER_NORMAL_COLOUR
    v.innerFill.tint = tint
    v.ticks.tint = tint

    v.progressArc.clear()
    if (progress > 0) {
      v.progressArc.arc(0, 0, SPINNER_RADIUS * 1.06, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2)
      v.progressArc.stroke({ width: 6, color: complete ? 0x6ee7a5 : 0x3d9dff, cap: 'round' })
    }

    v.glow.alpha = 0.2 + 0.5 * progress

    // RPM, computed from the spin rate the ruleset has actually accumulated.
    const elapsedSec = Math.max(0.001, (timeMs - obj.time) / 1000)
    const rpm = Math.max(0, Math.round((obj.rotations / elapsedSec) * 60))
    // PERF (real-machine report: occasional ~1s freeze mid-play): `rpm` is a continuous ratio, so
    // without this guard it comes out a different integer on virtually every frame a spinner is
    // active, and reassigning Pixi `Text.text` isn't a cheap property write -- it re-lays-out and
    // re-rasterises the glyphs onto a canvas and re-uploads that as a GPU texture. Writing only
    // when the displayed number actually changed turns "every frame while any spinner is active"
    // into "at most a few times a second", the same steady-state-allocation-avoidance SPEC.md #3
    // already asks for everywhere else in this file, just applied to text glyphs instead of
    // Sprite/Graphics.
    if (rpm !== v.lastRpm) {
      v.lastRpm = rpm
      v.rpmLabel.text = `${rpm} RPM`
    }
    v.hintLabel.text = complete ? '已完成' : '转圈'

    // Bonus-spin popup — DefaultSpinner.cs's `bonusCounter`: pops a number each time a bonus spin
    // is banked, a bigger yellow-flashed "MAX" the instant the bonus cap is reached. Detected as a
    // state CHANGE (`bonusSpinsAwarded` going up) rather than judged here — this module never
    // decides when a bonus is earned, only reacts to OsuRuleset.updateSpinner() having done so.
    if (obj.bonusSpinsAwarded > v.lastBonusCount) {
      v.lastBonusCount = obj.bonusSpinsAwarded
      const maxed = obj.maxBonusSpins > 0 && obj.bonusSpinsAwarded >= obj.maxBonusSpins
      v.bonusLabel.text = maxed ? 'MAX' : String(obj.bonusSpinsAwarded)
      v.bonusPopupBornAt = timeMs
    }
    if (v.bonusPopupBornAt !== null) {
      const t = clamp01((timeMs - v.bonusPopupBornAt) / SPINNER_BONUS_POPUP_MS)
      if (t >= 1) {
        v.bonusLabel.alpha = 0
        v.bonusPopupBornAt = null
      } else {
        v.bonusLabel.alpha = 1 - t
        v.bonusLabel.scale.set(1 + SPINNER_BONUS_POPUP_GROW * outQuad(t))
      }
    }

    // Hit/miss bounce — DefaultSpinnerDisc.cs's ArmedState transforms: `ScaleTo(initial_scale *
    // 1.2f, 320, Easing.Out)` plus a 180° turn on Hit, `ScaleTo(initial_scale * 0.8f, 320,
    // Easing.In)` on Miss.
    if (obj.mainJudged) {
      if (v.hitAnimStart === null) { v.hitAnimStart = timeMs; v.hitResult = obj.mainResult }
      const t = clamp01((timeMs - v.hitAnimStart) / SPINNER_HIT_BOUNCE_MS)
      if (v.hitResult === 'miss') {
        v.container.scale.set(1 - (1 - SPINNER_MISS_SHRINK) * inQuad(t))
      } else {
        v.container.scale.set(1 + (SPINNER_HIT_GROW - 1) * outQuad(t))
        v.container.rotation = Math.PI * t
      }
      if (timeMs > obj.endTime) v.container.alpha = clamp01(1 - (timeMs - obj.endTime) / HIT_FADE_MS)
    }
  }

  // ---- overlay layers (judgement popups + hit bursts) -----------------------------------------

  private spawnJudgement(position: { x: number; y: number }, result: WholeResult, timeMs: number): void {
    const v = this.judgementPool.acquire()
    const style = JUDGEMENT_STYLE[result]
    v.label.text = style.text
    v.label.style.fill = style.colour
    v.label.style.fontSize = style.size
    v.label.position.set(0, 0)
    v.bornAt = timeMs
    v.isMiss = result === 'miss'
    v.peakAlpha = style.peak
    v.container.position.set(position.x, position.y)
    v.container.alpha = style.peak
    v.container.scale.set(v.isMiss ? JUDGEMENT_MISS_SCALE_FROM : 1)
    v.container.rotation = 0
    this.judgementLayer.addChild(v.container)
    this.activeJudgements.push(v)
  }

  /** MainCirclePiece's explode layer, spawned into burstLayer so it can run its full 800ms instead
   *  of being cut to the hit object's 400ms pooled lifetime. Always spawns now: GLOW_GRADIENT is a
   *  module-scope Graphics fill, not a skin texture that can fail to resolve, so there is no longer
   *  a "no lighting texture" case to fall back from (see BurstVisual's own doc comment). */
  private spawnBurst(position: { x: number; y: number }, radius: number, colour: number, timeMs: number): boolean {
    const v = this.burstPool.acquire()
    v.lighting.clear().circle(0, 0, radius * HIT_LIGHTING_SCALE).fill(GLOW_GRADIENT)
    v.lighting.tint = colour
    v.bornAt = timeMs
    v.container.position.set(position.x, position.y)
    v.container.alpha = BURST_PEAK_ALPHA
    v.container.scale.set(1)
    this.burstLayer.addChild(v.container)
    this.activeBursts.push(v)
    return true
  }

  /**
   * Advances the two overlay layers (judgement popups, hit bursts) that live outside the pooled
   * per-object visuals -- see BurstVisual's own doc for why they need their own clock/lifetime at
   * all. Must be called exactly once per frame by the owner (OsuRuleset.update(), the only place
   * that has both the beatmap and the live AudioClock time), unconditionally, regardless of how
   * many hit objects happen to be active that frame -- a popup can easily outlive the object that
   * spawned it (its own pool release, RETIRE_BUFFER_MS=400ms after endTime, is well inside
   * JUDGEMENT_MS/BURST_FADE_MS=800ms), and the same frame's popup can still be fading during a gap
   * in the map with zero active objects.
   *
   * PERF (real-machine report of dropped/uneven fps, especially on dense beatmaps): this used to
   * self-pump via its own `requestAnimationFrame` loop, wired up once in the constructor and torn
   * down in dispose() -- a second, always-on, never-throttled per-frame JS callback running
   * alongside GameplayScreen's own tick() loop AND Pixi's `app.ticker` (which the `maxFps` setting
   * only throttles the *render* half of, per PixiApp.ts's own doc), with a cost that scales with
   * `activeJudgements.length + activeBursts.length` -- i.e. worst exactly when a dense stream is
   * producing lots of hits at once. Folding it into the caller's own already-once-per-frame
   * update() removes that whole extra scheduling chain, and using the real gameplay `timeMs`
   * instead of the previous wall-clock-relative-to-last-sample approximation (`overlayNow()`, now
   * deleted) also incidentally fixes that approximation's own disclosed gap: an in-flight popup
   * fading out during a break used to run on wall time (ignoring DT/HT), and now advances by real
   * beatmap time like everything else here.
   */
  tickOverlays(timeMs: number): void {
    if (this.disposed) return
    const now = timeMs

    for (let i = this.activeJudgements.length - 1; i >= 0; i--) {
      const v = this.activeJudgements[i]
      const elapsed = now - v.bornAt
      const t = elapsed / JUDGEMENT_MS
      // `!(t < 1)` rather than `t >= 1` also catches a NaN, and the negative test retires popups
      // orphaned by a backwards seek (gameplay time can jump back; wall time never could).
      if (!(t < 1) || t < 0) {
        this.judgementLayer.removeChild(v.container)
        this.judgementPool.release(v)
        this.activeJudgements[i] = this.activeJudgements[this.activeJudgements.length - 1]
        this.activeJudgements.pop()
        continue
      }
      // FadeOutFromOne(800): linear, from full, starting immediately. The 35%-of-life hold that
      // used to be here made every popup sit at full opacity for its first ~130-280ms.
      v.container.alpha = v.peakAlpha * (1 - t)
      if (v.isMiss) {
        // ScaleTo(1.6) then ScaleTo(1, 100, Easing.In); MoveToOffset(0, 100, 800, InQuint);
        // RotateTo(40, 800, InQuint). The drift used to be 58px and both InQuint curves were t^3.
        v.container.scale.set(JUDGEMENT_MISS_SCALE_FROM - (JUDGEMENT_MISS_SCALE_FROM - 1) * inQuad(clamp01(elapsed / JUDGEMENT_MISS_SCALE_MS)))
        v.container.rotation = JUDGEMENT_MISS_ROTATE_RAD * inQuint(t)
        v.label.position.y = JUDGEMENT_MISS_DROP_PX * inQuint(t)
      }
    }

    for (let i = this.activeBursts.length - 1; i >= 0; i--) {
      const v = this.activeBursts[i]
      const elapsed = now - v.bornAt
      const t = elapsed / BURST_FADE_MS
      if (!(t < 1) || t < 0) {
        this.burstLayer.removeChild(v.container)
        this.burstPool.release(v)
        this.activeBursts[i] = this.activeBursts[this.activeBursts.length - 1]
        this.activeBursts.pop()
        continue
      }
      // ScaleTo(1.5, 400, OutQuad) over the top of FadeOut(800).
      v.container.scale.set(1 + (EXPLODE_SCALE - 1) * outQuad(clamp01(elapsed / EXPLODE_MS)))
      v.container.alpha = BURST_PEAK_ALPHA * (1 - t)
    }
  }

  exit(obj: GameplayObject): void {
    if (obj.kind === 'circle') {
      const v = this.activeCircles.get(obj.index)
      if (v) { this.objectLayer.removeChild(v.container); this.circlePool.release(v); this.activeCircles.delete(obj.index) }
    } else if (obj.kind === 'slider') {
      const v = this.activeSliders.get(obj.index)
      if (v) { this.objectLayer.removeChild(v.container); this.sliderPool.release(v); this.activeSliders.delete(obj.index) }
      // BUG FIX (real-machine report: occasional ~1s freeze mid-play on long/slider-heavy maps):
      // tubeGeometryCache's own doc comment ("scoped to active objects... destroyed again in
      // exit()") describes exactly this eviction, but it was never actually implemented here —
      // every slider that ever became active stayed in the map, holding its MeshGeometry (GPU
      // position/uv/index buffers) alive for the rest of the play no matter how long ago it
      // retired. That is unbounded growth over a session's length (bounded only by "how many
      // sliders does this beatmap have", not "how many are ever visible at once" as the comment
      // claims), which inflates the heap over the course of a play and is exactly the shape of
      // thing that ends in an unpredictable, mid-session major-GC-sized pause rather than a small
      // per-frame cost. `configureSlider()` already handles a cache miss by rebuilding (needed
      // for re-entry after a seek/retry), so deleting here is safe -- it only means re-entering
      // the *same* slider after it has fully exited rebuilds its geometry once, matching what the
      // doc comment already describes as the accepted cost.
      const geo = this.tubeGeometryCache.get(obj.index)
      if (geo) {
        geo.destroy(true)
        this.tubeGeometryCache.delete(obj.index)
      }
    } else {
      const v = this.activeSpinners.get(obj.index)
      if (v) { this.objectLayer.removeChild(v.container); this.spinnerPool.release(v); this.activeSpinners.delete(obj.index) }
    }
  }

  /** OsuRuleset.loadBeatmap() disposes the *previous* OsuRenderer and constructs a brand-new one
   *  (each with its own fresh pools) rather than resetting+reusing one instance across map loads
   *  — unlike TaikoRuleset's pools, which do live for the ruleset's whole session (see that file's
   *  destroyVisualPool). So this dispose() is always a terminal, whole-instance teardown: every
   *  active *and* pooled-but-idle visual's Graphics/Sprite/Text (GPU textures/geometry — not
   *  reclaimed by JS GC on their own) must be destroyed here, not just detached from the stage. */
  dispose(): void {
    this.disposed = true

    for (const v of this.activeCircles.values()) { this.objectLayer.removeChild(v.container); v.container.destroy({ children: true }) }
    for (const v of this.activeSliders.values()) { this.objectLayer.removeChild(v.container); v.container.destroy({ children: true }) }
    for (const v of this.activeSpinners.values()) { this.objectLayer.removeChild(v.container); v.container.destroy({ children: true }) }
    for (const v of this.activeJudgements) { this.judgementLayer.removeChild(v.container); v.container.destroy({ children: true }) }
    for (const v of this.activeBursts) { this.burstLayer.removeChild(v.container); v.container.destroy({ children: true }) }
    for (const v of this.activeFollowConnections.values()) { this.followPointLayer.removeChild(v.container); v.container.destroy({ children: true }) }
    this.activeCircles.clear()
    this.activeSliders.clear()
    this.activeSpinners.clear()
    this.activeJudgements.length = 0
    this.activeBursts.length = 0
    this.activeFollowConnections.clear()

    destroyVisualPool(this.circlePool)
    destroyVisualPool(this.sliderPool)
    destroyVisualPool(this.spinnerPool)
    destroyVisualPool(this.judgementPool)
    destroyVisualPool(this.burstPool)
    destroyVisualPool(this.followPointPool)

    // Baked ramps and tube geometry are this instance's own GPU resources; nothing else references
    // them once the renderer is gone.
    for (const tex of this.rampTextures.values()) tex.destroy(true)
    this.rampTextures.clear()
    for (const geo of this.tubeGeometryCache.values()) geo.destroy(true)
    this.tubeGeometryCache.clear()
    // This instance's own private gradient (only built when the flashlight mod is active — see
    // drawFlashlightMask's own doc comment for why it isn't one of the shared module-scope ones).
    this.flashlightGradient?.destroy()
    this.flashlightGradient = null

    this.stage.removeChild(this.root)
    this.root.destroy({ children: true })
  }
}

/**
 * Combo palette, in priority order: the beatmap's own [Colours] section, then the active skin's
 * palette, then a built-in list.
 *
 * The beatmap winning is not a preference — a mapper's [Colours] is authored intent (it is how
 * colour-coded patterns and readability decisions are expressed), so a skin must never override it.
 * The skin rung previously did not exist at all here: this module carried its own private
 * four-colour constant, so skin/default/comboColours.ts — the palette the rest of the app treats as
 * the default skin's identity — never reached osu!standard.
 */
function resolveComboColours(beatmap: Beatmap, skin?: SkinSource): Rgb[] {
  if (beatmap.comboColours.length > 0) return beatmap.comboColours
  if (skin) return Array.from({ length: SKIN_COMBO_COLOUR_COUNT }, (_, i) => skin.getComboColour(i))
  return FALLBACK_COMBO_COLOURS
}

/**
 * Combo-colour index per gameplay object.
 *
 * Normally this is just `obj.colourIndex`, which gameplayObjects.ts already computes. But it
 * computes it modulo `beatmap.comboColours.length`, and when a beatmap declares no [Colours] that
 * length is clamped to 1 — so every object comes back with colourIndex 0 and the whole map renders
 * in a single colour. That is fine for a beatmap that really has one colour, but not when we have
 * just substituted an 8-colour skin palette in its place, so the walk is redone here against the
 * palette size actually being drawn with.
 *
 * The walk mirrors gameplayObjects.ts exactly: objects in time order, a new combo advances the
 * index by 1 plus the hit object's own `comboColourSkip`, and the first object always starts at 0.
 */
function resolveColourIndices(beatmap: Beatmap, paletteSize: number): number[] {
  const sorted = [...beatmap.hitObjects].sort((a, b) => a.time - b.time)
  const n = Math.max(1, paletteSize)
  const out: number[] = new Array(sorted.length)
  let colourIndex = -1
  sorted.forEach((hitObject, index) => {
    if (index === 0 || hitObject.newCombo) {
      colourIndex = index === 0 ? 0 : (colourIndex + 1 + hitObject.comboColourSkip) % n
    }
    out[index] = colourIndex < 0 ? 0 : colourIndex
  })
  return out
}

function destroyVisualPool<T extends { container: Container }>(pool: ObjectPool<T>): void {
  let remaining = pool.pooledCount
  while (remaining-- > 0) pool.acquire().container.destroy({ children: true })
}
