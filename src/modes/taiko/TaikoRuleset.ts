// osu!taiko ModeRuleset implementation.
//
// Rendering: the numerous, per-object hit visuals (don/kat notes, drumroll bodies, the input drum)
// are skin-texture `Sprite`s tinted at runtime, exactly like a real legacy skin — a white/achromatic
// base texture multiplied by DON_COLOUR/KAT_COLOUR (see the texture-batching header note below for
// why this replaced the previous flat-colour Graphics). "big"/finisher notes are the same sprite
// scaled up; drumrolls are a tinted capsule you tap through. Elements whose look is a *live-computed
// amount or a one-off* — the swell fill-progress ring, bar lines, hit explosions, kiai wash — stay
// Graphics (no static texture can express a moving fill; the rest are singular/decoration, not the
// per-object draw-call hot path). Countdown/readout numbers stay PIXI Text (crisp vector, not a
// bitmap). All gameplay sprites are acquired/released through ObjectPool (SPEC.md #3) and mutated in
// place per frame (texture/tint/position/alpha/scale only) — no `new Graphics()`/`new Sprite()` in
// the steady-state update() path.
//
// Judgement/scoring/HP formulas are implemented in hitWindows.ts / scoring.ts / health.ts per
// docs/ALGORITHMS.md Part 1.3 / 3.2 / 4.3; this file wires them to AudioClock time and input.
// NONE of that is touched by the P0 visual-parity pass below — every change in this file is either
// a coordinate/layout fix or a new, judgement-independent visual/audio layer (bar lines, drum
// flash, hit explosions); tickHit/judgeNearestNote/tryUpgradeToStrong/scoreProcessor/
// healthProcessor call sites keep their exact original control flow.
//
// P0 visual-parity pass (audit: taiko playfield was letterboxed into the shared 512x384 osu!/
// mania/catch box instead of being the full-width top bar ppy/osu's TaikoPlayfield.cs actually is):
//   - full-width top bar: this file's local coordinate space is now real screen CSS px (origin at
//     the canvas's own top-left), via engine/PixiApp.ts's attachTaikoStageTransform() — see
//     loadBeatmap()/layoutStatic() below. HIT_X/DRUM_CENTER_X are fixed real-px offsets from the
//     left edge (mirrors InputDrum's Anchor.CentreLeft); bandHeight/laneY are real-px and derived
//     from the actual canvas height on every resize (mirrors TaikoPlayfieldAdjustmentContainer's
//     BASE_HEIGHT clamp, simplified to a plain fraction+min/max rather than a literal port of its
//     aspect-ratio formula).
//   - input drum: DrumVisual, always-visible, left-edge, 2 halves x 2 rings (see createDrumVisual).
//   - drumroll/swell tick hit sounds: tickDrumrollInput/tickSpinnerInput now call
//     samplePlayer.playHitSound(), previously silent.
//   - empty-hit feedback: applyInput's flashDrum() call is unconditional (judgement-independent),
//     mirroring DefaultInputDrum.OnPressed's bare IKeyBindingHandler<TaikoAction> (no judgement gate
//     at all in ppy/osu).
//   - bar lines: convert.ts's generateBarLines() + this file's own spawn/scroll/cull layer, entirely
//     separate from the judged-object pool (never touches judgement/scoring/health).
//   - texture-batching pass (team lead 2026-07-22, "改回用贴图，参考官方、共享 base texture 自动批处理
//     降 draw call"): the don/kat notes, drumroll bodies and the input drum are back to skin-texture
//     Sprites. Real-machine profiling put 97% of frame cost in rendering (draw calls), and the
//     interim "one flat-colour Graphics per hit object" scheme could not batch — every note was its
//     own draw call, so a dense stream issued dozens per frame. Sprites that share a base texture
//     batch into a single draw call automatically, which is exactly what osu!lazer's legacy taiko
//     skinning does: LegacyHit tints a white `taikohitcircle` with the accent colour (don red / kat
//     blue), and LegacyInputDrum builds each half from `taiko-drum-outer` (rim) + `taiko-drum-inner`
//     (centre) sprites, the far half being the near half mirrored (ppy/osu Skinning/Legacy/*.cs,
//     fetched 2026-07-22). This port reuses ONE shared base — the `taikohitcircle` disc — for all
//     three: notes are the tinted whole disc, drumroll caps are the disc, and each drum quadrant is a
//     left/right frame-half of it (the default skin's dedicated taiko-drum-inner/outer art carries
//     interior padding that breaks size-to-radius; see the DrumVisual doc). Blur is a non-issue now:
//     skin/default/svgShapes.ts rasterises every element at RASTER_SCALE=2.5x, so a note stays crisp
//     even at the playfield's full letterbox stretch. The texture loads once per ruleset instance
//     (ensureTextures, via a decoded <img> + Texture.from so it works without a global Assets.init)
//     and every pooled Sprite reuses that one shared base — see the ObjectPool fields / configure*.
import { Container, FillGradient, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js'
import type { Beatmap, TimingPoint } from '../../beatmap/types'
import { ObjectPool } from '../../engine/ObjectPool'
import { attachTaikoStageTransform, PLAYFIELD_WIDTH } from '../../engine/PixiApp'
import type { SkinSource } from '../../skin/types'
import type { SamplePlayer } from '../../audio/SamplePlayer'
import type { HitEvent, InputEvent, JudgementResult, ModeRuleset, ScoreState } from '../shared/Ruleset'
import { convertTaikoBeatmap } from './convert'
import { AccumulatingHealthProcessor } from './health'
import { computeTaikoHitWindows, judgeTaikoTiming, type TaikoHitWindows } from './hitWindows'
import { TaikoScoreProcessor } from './scoring'
import type { TaikoBarLine, TaikoDrumroll, TaikoHit, TaikoHitType, TaikoObject, TaikoSpinner } from './types'
import { generateTaikoAutoplayFrames } from './TaikoAutoGenerator'
import { modSelection } from '../../difficulty/modSelection.svelte'

// --- Layout: real full-bleed top bar (P0 fix — was a 512x384 letterbox small box) ----------------
//
// Every constant below is in real screen CSS px (this file's local coordinate space — see
// attachTaikoStageTransform's doc in engine/PixiApp.ts), not the shared 512-wide playfield space
// osu!/mania/catch still use. They're chosen to look reasonable at typical viewport sizes rather
// than being a literal port of ppy/osu's own numbers (BASE_HEIGHT=200/INPUT_DRUM_WIDTH=180 are
// relative to its own aspect-clamped scale, not directly comparable px-for-px to a bare CSS-px
// canvas of arbitrary size).
const BAND_HEIGHT_FRACTION = 0.22 // fraction of real screen height the band aims for
const BAND_HEIGHT_MIN = 120
const BAND_HEIGHT_MAX = 200
// Fixed downward offset (real canvas px, not proportional to screen height) from local y=0 —
// team-lead screenshot (2026-07-22) showed the drum/track pinned flush to the top overlapping the
// always-on top-left HUD cluster (HP bar + SCORE + beatmap title, roughly a fixed ~120px tall
// region regardless of viewport size, since it's rem-sized text/bars, not vh-scaled). That HUD
// lives in ui/GameplayScreen.svelte, outside this file's owner scope, so this can't be derived from
// a shared source of truth — a deliberately generous fixed clearance instead. Note that local y=0
// here is already `.stage-host`'s own top edge, which GameplayScreen.svelte's CSS insets `top: 12%`
// down from `.gameplay`'s top on its own — this constant is *additional* clearance on top of that,
// which is why overlap only showed up on shorter viewports where 12% alone falls short of the
// HUD's roughly-fixed pixel height.
const TOP_HUD_CLEARANCE = 128
const DRUM_CENTER_X = 100 // fixed distance from the canvas's real left edge — Anchor.CentreLeft
const DRUM_RADIUS = 58
const DRUM_INNER_RADIUS = Math.round(DRUM_RADIUS * 0.62)
const HIT_X = DRUM_CENTER_X + DRUM_RADIUS + 66 // receptor sits a fixed gap right of the drum's edge

const NOTE_RADIUS = 18
const BIG_NOTE_RADIUS = 27
const DON_COLOUR = 0xd94f4f
const KAT_COLOUR = 0x4f7fd9
const STRONG_RING_COLOUR = 0xffe066
/** Fixed `Text.resolution` for the swell remaining-hits countdown (SpinnerVisual.label) — mirrors
 *  modes/osu/renderer.ts's own TEXT_RESOLUTION constant and doc comment: Text rasterises against
 *  `renderer.resolution` only (PixiApp.ts caps that at 2) and has no way to see this file's own
 *  letterbox scale (engine/PixiApp.ts resize()) at rasterisation time, so a hard-coded generous
 *  multiplier is what keeps a hit-critical number crisp instead of a stretched, softened bitmap. */
const TEXT_RESOLUTION = 4

const SPAWN_LOOKAHEAD_MS = 3000
// TaikoModHidden.cs's own two constants, unchanged: `fade_out_start_time = 1f` ("how far from the
// hit target, as a fraction of preempt, notes start fading" — 1 means "the instant it spawns") and
// `fade_out_duration = 0.375f` ("how long the fade takes, same units"). Official derives `preempt`
// per-note from `DrawableRuleset.TimeRange / <that note's timing-point SV multiplier>`; this port
// has no per-note preempt (spawnPending's SPAWN_LOOKAHEAD_MS is one global constant for every
// note's spawn regardless of local SV — an existing simplification, not something this HD pass
// introduces), so SPAWN_LOOKAHEAD_MS stands in for `preempt` below — see hiddenAlpha().
const HD_FADE_OUT_START_TIME = 1
const HD_FADE_OUT_DURATION = 0.375
const HIT_ANIM_MS = 420
const HIT_BOUNCE_PX = 10
const MISS_FADE_MS = 100 // ppy/osu DrawableHit: `case ArmedState.Miss: this.FadeOut(100); break;`
const SIMULTANEOUS_BIG_WINDOW_MS = 30

const DRUM_FLASH_MS = 220
const DRUM_IDLE_ALPHA = 0.72

const EXPLOSION_DURATION_MS = 600

const DRUMROLL_IDLE_COLOUR = 0xd9b84f
const DRUMROLL_IDLE_BIG_COLOUR = 0xd98a4f
const DRUMROLL_ENGAGED_COLOUR = 0xfff0b0
const DRUMROLL_ENGAGED_BIG_COLOUR = 0xffd59a

const KIAI_WASH_COLOUR = 0xffd54f
const KIAI_WASH_PEAK_ALPHA = 0.25
const KIAI_TRANSITION_MS = 400
/** How far into the band (as a fraction of its height) the kiai wash takes to reach full strength
 *  from each edge — see buildKiaiWashGradient's own doc for why this exists at all. 0.35 leaves a
 *  30%-of-band fully-lit core in the middle (0.35..0.65) while both edges resolve to fully
 *  transparent, so the additive tint never terminates on a straight line. */
const KIAI_WASH_EDGE_FADE = 0.35

type DrumAction = 'don1' | 'don2' | 'kat1' | 'kat2'

function isDrumAction(action: string): action is DrumAction {
  return action === 'don1' || action === 'don2' || action === 'kat1' || action === 'kat2'
}

/** RX (Relax) auto-drum — see `dispatchRelaxFrames`'s own doc for the full mechanism. Bit values
 *  mirror App.svelte's `TAIKO_REPLAY_KEY_BITS` / TaikoAutoGenerator.ts's own (private) constants —
 *  the exact bit assignment is this project's own replay convention (not an official one), so it
 *  only needs to agree with itself, which it does by construction (both this map and
 *  `generateTaikoAutoplayFrames`'s frames are read/written against the same `kat1/don1/don2/kat2 ->
 *  1/2/4/8` convention). */
const RX_BIT_ACTIONS: ReadonlyArray<{ action: DrumAction; bit: number }> = [
  { action: 'kat1', bit: 1 },
  { action: 'don1', bit: 2 },
  { action: 'don2', bit: 4 },
  { action: 'kat2', bit: 8 },
]

// Each pooled note is a single skin-texture `Sprite` "body" tinted don/kat at configure time (see
// the texture-batching header note): every note reuses the one shared `noteTexture` base, so the
// whole active-note set batches into a single draw call. `container` is what gets positioned/added
// to the stage (its own scale/alpha drives the hit-pop animation, independent of the body's own
// width/height sizing); `token` is bumped on release so any late async writer can no-op.
class NoteVisual {
  readonly container = new Container()
  readonly body = new Sprite()
  token = 0
  constructor() {
    this.body.anchor.set(0.5)
    this.container.addChild(this.body)
  }
}

// A drumroll body is a tinted capsule assembled from three sprites that all share batchable base
// textures: a stretched `Texture.WHITE` middle plus two `noteTexture` (circle) end caps. Drawn as a
// capsule rather than a bare rect so its rounded ends match the interim roundRect look; tinted as
// one (idle/engaged colour, see tickDrumroll) via `.tint` on all three, never re-geometried.
class DrumrollVisual {
  readonly container = new Container()
  readonly body = new Sprite(Texture.WHITE)
  readonly headCap = new Sprite()
  readonly tailCap = new Sprite()
  token = 0
  constructor() {
    this.body.anchor.set(0, 0.5)
    this.headCap.anchor.set(0.5)
    this.tailCap.anchor.set(0.5)
    this.container.addChild(this.body, this.headCap, this.tailCap)
  }
}

class SpinnerVisual {
  readonly container = new Container()
  /** Outline + fill-progress arc: no skin texture can represent a live fill amount, so this was
   *  always Graphics-only (P2 audit finding) — no texture swap ever existed here to remove. */
  readonly ring = new Graphics()
  /** Remaining-hits countdown (P2 audit finding: swells had no readout at all). */
  readonly label = new Text({
    text: '',
    style: { fill: 0xffffff, fontSize: 22, fontWeight: '800', fontFamily: 'Inter, system-ui, sans-serif' },
    resolution: TEXT_RESOLUTION,
  })
  constructor() {
    this.label.anchor.set(0.5)
    this.container.addChild(this.ring, this.label)
  }
}

type TaikoVisual = NoteVisual | DrumrollVisual | SpinnerVisual

/** Purely-visual scrolling bar line (types.ts's TaikoBarLine) — pooled the same way judged objects
 *  are, but ticked in its own array (see spawnBarLines/tickBarLines), entirely separate from
 *  `active`/ActiveVisual so bar lines can never influence judgement/scoring/health. */
class BarLineVisual {
  readonly container = new Container()
  readonly line = new Graphics()
  constructor() {
    this.container.addChild(this.line)
  }
}

/** One-shot judgement-line burst, independent of the note's own visual (P1 audit finding: hits had
 *  no feedback besides the note itself popping) — pooled/ticked in its own `explosions` array. */
class HitExplosionVisual {
  readonly container = new Container()
  readonly ring = new Graphics()
  constructor() {
    this.ring.blendMode = 'add'
    this.container.addChild(this.ring)
  }
}

/** Always-visible left-edge input drum (P0 audit finding: no drum was rendered at all) — two halves
 *  (left/right), each a rim (kat) + centre (don) Sprite, mirroring ppy/osu's LegacyInputDrum: each
 *  `LegacyHalfDrum` is a rim + centre sprite and the right half is the left mirrored (`Scale =
 *  (-1,1)`). Official uses taiko-drum-outer/inner; here every quadrant is instead a left/right *frame
 *  half* of the shared `noteTexture` disc (splitHalves) — the default skin's dedicated drum textures
 *  carry interior padding that breaks size-to-radius, whereas the note disc fills its box, so rim
 *  halves size cleanly to a full DON/KAT-tinted blue disc (DRUM_RADIUS) with the red centre disc
 *  (DRUM_INNER_RADIUS) on top, and all four batch with the notes. Not pooled: one-shot per
 *  loadBeatmap, torn down with the rest of staticLayer. `outline` stays a thin Graphics ring for a
 *  crisp rim edge over the textures. */
class DrumVisual {
  readonly container = new Container()
  readonly leftRim = new Sprite()
  readonly rightRim = new Sprite()
  readonly leftCentre = new Sprite()
  readonly rightCentre = new Sprite()
  readonly outline = new Graphics()
  constructor() {
    this.container.addChild(this.leftRim, this.rightRim, this.leftCentre, this.rightCentre, this.outline)
  }
}

interface ActiveVisual {
  obj: TaikoObject
  visual: TaikoVisual
  judgedAtMs: number | null
}

interface PendingBigHit {
  item: ActiveVisual
  action: string
  timeMs: number
}

interface ActiveBarLine {
  time: number
  major: boolean
  pxPerMs: number
  visual: BarLineVisual
}

interface ActiveExplosion {
  visual: HitExplosionVisual
  spawnedAtMs: number
  peakScale: number
}

// A note's on-screen radius. "big"/finisher notes are the SAME texture at a larger radius — never a
// different shape or an added ring (team lead 2026-07-22: a white outline read as a glossy 3D sphere;
// ppy/osu's DrawableHit is a flat solid-colour circle, distinguished as "big" purely by size). The
// don/kat colour is a `.tint` on the shared white texture (ppy/osu LegacyHit tints `taikohitcircle`
// with the accent colour the same way), applied in configureNoteVisual, not baked into geometry.
function noteRadius(big: boolean): number {
  return big ? BIG_NOTE_RADIUS : NOTE_RADIUS
}

/** Sizes a sprite to `w`x`h`, but only once its texture has real dimensions — an unresolved
 *  (Texture.EMPTY) sprite renders nothing anyway, and every configure* is re-run when textures
 *  finish loading (applyLoadedTextures), so the size lands correctly then. */
function sizeSprite(sprite: Sprite, w: number, h: number): void {
  if (sprite.texture.width > 0 && sprite.texture.height > 0) {
    sprite.width = w
    sprite.height = h
  }
}

/** Lays out a drumroll's three capsule sprites for a body of `widthPx` x `height`, centred on the
 *  local y axis with the head (left) rounded end at local x=0 (matching the interim roundRect's
 *  [0, widthPx] span). Geometry only — the idle/engaged colour is a separate `.tint`, see
 *  configureDrumrollVisual / tickDrumroll's rolling-glow, never a redraw. */
function layoutDrumrollSprites(v: DrumrollVisual, widthPx: number, height: number, capTexture: Texture): void {
  const r = height / 2
  v.headCap.texture = capTexture
  v.tailCap.texture = capTexture
  sizeSprite(v.headCap, height, height)
  sizeSprite(v.tailCap, height, height)
  v.body.height = height
  v.body.width = Math.max(0, widthPx - height) // stretched middle rect, spans [r, widthPx - r]
  v.body.position.set(r, 0)
  v.headCap.position.set(r, 0)
  v.tailCap.position.set(Math.max(r, widthPx - r), 0)
}

function drawSpinnerGraphics(gfx: Graphics, progress: number): void {
  gfx.clear()
  const radius = BIG_NOTE_RADIUS + 10
  gfx.circle(0, 0, radius).stroke({ width: 4, color: 0xffffff, alpha: 0.4 })
  const clamped = Math.max(0, Math.min(1, progress))
  if (clamped > 0) {
    gfx.circle(0, 0, radius * clamped).fill({ color: 0xffe066, alpha: 0.5 })
  }
}

/** Splits a full-circle texture into its left/right frame halves (both sharing the same base
 *  `source`, so sprites drawn from them still batch with each other and with any other sprite on that
 *  base). Used to build the input drum's four quadrants from the shared `noteTexture` disc — the same
 *  left/right half split ppy/osu's LegacyHalfDrum gets by mirroring, done here as a frame crop since
 *  our source is a whole circle rather than a pre-cut half. */
function splitHalves(tex: Texture): [Texture, Texture] {
  const w = tex.source.width
  const h = tex.source.height
  const left = new Texture({ source: tex.source, frame: new Rectangle(0, 0, w / 2, h) })
  const right = new Texture({ source: tex.source, frame: new Rectangle(w / 2, 0, w / 2, h) })
  return [left, right]
}

/** Bar line geometry, centred on local (0,0) — thin white tick every measure, brighter/thicker
 *  with small triangle markers for `major` lines. Mirrors DefaultBarLine.cs: `line.Alpha = major ?
 *  1f : 0.75f` plus a top/bottom EquilateralTriangle pair shown only when major. */
function drawBarLineGraphics(gfx: Graphics, major: boolean, bandHeight: number): void {
  gfx.clear()
  const halfHeight = bandHeight / 2
  const width = major ? 3 : 2
  gfx.rect(-width / 2, -halfHeight, width, bandHeight).fill({ color: 0xffffff, alpha: major ? 1 : 0.75 })
  if (major) {
    const s = 7
    gfx.poly([0, -halfHeight - 2, -s, -halfHeight - 2 - s, s, -halfHeight - 2 - s]).fill({ color: 0xffffff, alpha: 1 })
    gfx.poly([0, halfHeight + 2, -s, halfHeight + 2 + s, s, halfHeight + 2 + s]).fill({ color: 0xffffff, alpha: 1 })
  }
}

/** `rgba(r,g,b,a)` CSS colour string for a 0xRRGGBB colour — FillGradient's colorStops take CSS
 *  colour strings, not the packed-int + separate-alpha pixi.js accepts elsewhere in this file.
 *  Same helper (and same reason) as modes/osu/renderer.ts's hexToRgbaString and
 *  modes/mania/ManiaRuleset.ts's rgbaString. */
function taikoRgba(hex: number, alpha: number): string {
  return `rgba(${(hex >> 16) & 0xff},${(hex >> 8) & 0xff},${hex & 0xff},${alpha})`
}

/**
 * Vertical falloff for the kiai wash: fully transparent at the band's top/bottom edges, full
 * KIAI_WASH_COLOUR across the middle (KIAI_WASH_EDGE_FADE..1-KIAI_WASH_EDGE_FADE).
 *
 * Why this isn't the flat single-colour fill it used to be. The wash is drawn `blendMode:'add'`
 * over a rect that spans the ENTIRE canvas width, so its only two boundaries are the band's own
 * top and bottom — two dead-straight, full-width horizontal lines. During kiai it additively
 * brightened everything inside them by up to KIAI_WASH_PEAK_ALPHA and nothing one pixel outside,
 * which on a beatmap with real background art or a storyboard reads exactly like "a solid bar has
 * been laid over the playfield and is cutting the picture into three brightness bands" — the
 * identical defect that forced modes/osu/renderer.ts's own kiai wash to be rewritten from a flat
 * fill to a radial FillGradient (see drawKiaiWash there for the full write-up and the real-machine
 * report behind it). taiko's copy was never revisited at the time, and is in fact the worse of the
 * two: osu!'s box was confined to the 512x384 playfield, this one is full-bleed horizontally, and
 * its peak alpha is 0.25 against osu!'s 0.14.
 *
 * Reproduced on a real beatmap before fixing (Mothtek - Hope & Fate [Destiny], taiko, AT autoplay,
 * 1600x900): a hard-edged yellow rectangle spanning x=0..1600 with knife-edge seams at y=235 and
 * y=383 straight across the background art.
 *
 * A linear gradient rather than osu!'s radial one because the shape is a full-width band, not a
 * box: there is no left/right boundary to soften (those are the window edges), only the two
 * horizontal ones. `textureSpace` is left at its 'local' default so the 0..1 stops map onto
 * whatever rect layoutStatic() last filled, which is what lets one gradient instance survive every
 * resize instead of being rebuilt per layout.
 */
function buildKiaiWashGradient(): FillGradient {
  return new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 0, y: 1 },
    colorStops: [
      { offset: 0, color: taikoRgba(KIAI_WASH_COLOUR, 0) },
      { offset: KIAI_WASH_EDGE_FADE, color: taikoRgba(KIAI_WASH_COLOUR, 1) },
      { offset: 1 - KIAI_WASH_EDGE_FADE, color: taikoRgba(KIAI_WASH_COLOUR, 1) },
      { offset: 1, color: taikoRgba(KIAI_WASH_COLOUR, 0) },
    ],
  })
}

function drawHitExplosionGraphics(gfx: Graphics, colour: number, radius: number): void {
  gfx.clear()
  gfx.circle(0, 0, radius).fill({ color: colour, alpha: 1 })
  gfx.circle(0, 0, radius).stroke({ width: 1, color: 0xffffff, alpha: 0.8 })
}

function lerpColour(a: number, b: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff
  const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff
  const r = Math.round(ar + (br - ar) * clamped)
  const g = Math.round(ag + (bg - ag) * clamped)
  const bl = Math.round(ab + (bb - ab) * clamped)
  return (r << 16) | (g << 8) | bl
}

function setNoteTint(v: NoteVisual, colour: number): void {
  v.body.tint = colour
}

function resetNoteVisual(v: NoteVisual): void {
  v.token++
  v.container.visible = false
  v.container.alpha = 1
  v.container.scale.set(1)
  v.body.visible = true
  v.body.tint = 0xffffff
  v.container.parent?.removeChild(v.container)
}

function resetDrumrollVisual(v: DrumrollVisual): void {
  v.token++
  v.container.visible = false
  v.container.alpha = 1
  v.container.scale.set(1)
  v.body.visible = true
  v.body.tint = 0xffffff
  v.headCap.tint = 0xffffff
  v.tailCap.tint = 0xffffff
  v.container.parent?.removeChild(v.container)
}

function resetSpinnerVisual(v: SpinnerVisual): void {
  v.container.visible = false
  v.container.alpha = 1
  v.container.scale.set(1)
  v.container.parent?.removeChild(v.container)
}

function resetBarLineVisual(v: BarLineVisual): void {
  v.container.visible = false
  v.container.parent?.removeChild(v.container)
}

function resetHitExplosionVisual(v: HitExplosionVisual): void {
  v.container.visible = false
  v.container.alpha = 1
  v.container.scale.set(1)
  v.container.parent?.removeChild(v.container)
}

function destroyVisualPool<T extends { container: Container }>(pool: ObjectPool<T>): void {
  let remaining = pool.pooledCount
  while (remaining-- > 0) pool.acquire().container.destroy({ children: true })
}

export interface TaikoRulesetOptions {
  /** The active skin, used purely for its element *textures* (getTextureUrl → 'taikohitcircle' /
   *  'taiko-drum-inner' / 'taiko-drum-outer'), loaded once per instance in ensureTextures(). don/kat
   *  colours are still ALWAYS the fixed DON_COLOUR/KAT_COLOUR constants applied as a `.tint` on those
   *  (achromatic) textures, never read from the skin (ppy/osu#29530: there is no supported skin.ini
   *  way to customize these two colours in either stable or lazer — they are not the beatmap's Combo
   *  colours). Omitting `skin` just leaves the sprites on Texture.EMPTY (nothing drawn) — every call
   *  site in modes/registry.ts passes one. */
  skin?: SkinSource
  samplePlayer?: SamplePlayer
  /** Selected mod acronyms (osu.OsuRuleset.ts's OsuRulesetOptions.mods vocabulary — 'HD', ...).
   *  Optional, defaults to `[]` (nomod) so existing call sites that haven't been updated to pass
   *  this still build and play unmodded. 'HD' (TaikoModHidden), 'CS' (TaikoModConstantSpeed — see
   *  convert.ts's `scrollPxPerMsAt` doc), 'RX' (Relax — see `dispatchRelaxFrames`'s doc) and DA's
   *  Scroll Speed setting (see `layoutStatic`) have an effect below. 'SW' (Swap) and 'RD' (Random)
   *  are already baked into the beatmap one layer up (difficulty/applyMods.ts) before this ruleset
   *  ever sees it, so they need no branch here at all. 'SR' (SimplifiedRhythm) is still
   *  selectable-only — no beatmap/ruleset transform exists for it yet. */
  mods?: readonly string[]
}

export class TaikoRuleset implements ModeRuleset {
  readonly id = 'taiko' as const

  private readonly samplePlayer?: SamplePlayer
  private readonly skin?: SkinSource
  private readonly mods: readonly string[]
  /** TaikoModHidden.cs — cached once from `mods` since it never changes mid-play. */
  private readonly hidden: boolean

  // One shared base texture for every hit visual (see the texture-batching header note): notes are a
  // tinted whole `noteTexture`, drumroll caps are `noteTexture`, and the input drum's four quadrants
  // are left/right frame-splits of it — so notes, drumroll caps and the drum all batch off the one
  // base. (The default skin's dedicated taiko-drum-inner/outer textures carry interior padding that
  // makes frame-split sizing unreliable, whereas `taikohitcircle` is drawn edge-to-edge, so the drum
  // reuses that disc tinted DON/KAT — the same don/kat art, matching the interim solid-disc drum.)
  // Default Texture.EMPTY renders nothing until ensureTextures() resolves it; applyLoadedTextures()
  // then re-applies to whatever was already spawned during the (sub-frame) load. Loaded once per
  // instance and reused across loadBeatmap calls, so the base GPU source is never re-uploaded.
  private noteTexture: Texture = Texture.EMPTY
  private texturesLoaded = false
  /** Set in dispose() so an in-flight ensureTextures() that resolves afterwards frees its texture
   *  instead of stashing an orphaned GPU source (VRAM was a flagged concern). */
  private disposed = false

  private root: Container | null = null
  private objectLayer: Container | null = null
  private staticLayer: Container | null = null
  private barLineLayer: Container | null = null
  private explosionLayer: Container | null = null
  private laneBg: Graphics | null = null
  private kiaiWash: Graphics | null = null
  /** Vertical falloff kiaiWash is filled with — see buildKiaiWashGradient's own doc. Built once per
   *  loaded beatmap and re-used by every layoutStatic() (its 0..1 stops are in 'local' texture
   *  space, so they re-map onto each new band rect for free); owned here, so resetGameplayState()
   *  has to destroy() it explicitly the way modes/osu/renderer.ts destroys its own kiaiGradient. */
  private kiaiGradient: FillGradient | null = null
  private receptor: Graphics | null = null
  private drum: DrumVisual | null = null
  /** Unhooks engine/PixiApp.ts's attachTaikoStageTransform resize listener — see resetGameplayState. */
  private taikoTransformDispose: (() => void) | null = null

  // Real-px layout state, recomputed by layoutStatic() on every canvas resize (see loadBeatmap's
  // attachTaikoStageTransform call) — see this file's header note on why these are real screen CSS
  // px rather than the shared 512-wide playfield space.
  private bandHeight = BAND_HEIGHT_MIN
  /** Top edge of the band, TOP_HUD_CLEARANCE below local y=0 — see that constant's own doc. */
  private bandTop = TOP_HUD_CLEARANCE
  private laneY = TOP_HUD_CLEARANCE + BAND_HEIGHT_MIN / 2
  /** Scroll-speed compensation: obj.pxPerMs (convert.ts) is calibrated against the old 512-wide
   *  playfield space; multiplying by (real screen width / 512) keeps on-screen scroll speed
   *  visually equivalent to before the P0 full-width fix, rather than suddenly scrolling ~1/scale
   *  slower now that this file's local space is real (unscaled) screen px instead of a letterboxed
   *  512-wide space that used to get stretched up to screen size for free. */
  private visualScale = 1
  /** `TaikoModDifficultyAdjust.cs`'s Scroll Speed setting (DA's `scrollSpeed`, taiko-only —
   *  modSelection.svelte.ts's DA settings doc: `ReadCurrentFromDifficulty => 1`, i.e. NOT derived
   *  from the beatmap's own value like DA's other sliders, so `1` really does mean "no override" for
   *  both the setting's own default and this field's pre-load fallback). Folded straight into
   *  `visualScale` (layoutStatic) rather than into convert.ts's `pxPerMs`, since it's a pure display
   *  multiplier with zero judgement effect — same "visual-only" scope as `'CS'` (see convert.ts's
   *  `scrollPxPerMsAt` doc), just resolved here instead because it's a user-set number, not a
   *  beatmap-content transform. Resolved once per loadBeatmap() (mods don't change mid-play). */
  private daScrollMultiplier = 1

  // Pools live for the ruleset instance's whole lifetime (reused across loadBeatmap calls, not
  // just within one song) and are only torn down in dispose() — see destroyVisualPool().
  //
  // Pre-warmed with an `initialSize` (mirrors CatchRuleset.ts's own `pool`/`trailPool`/`burstPool`,
  // and see osu/renderer.ts's pool fields for the same reasoning in more detail): left at the
  // default 0, a pool only pays its `create()` cost the first time local concurrency exceeds
  // whatever peak it has seen so far, which for a real chart is not necessarily near the start —
  // a stream/roll section denser than anything earlier in the song can hit that cold path well into
  // a play, and each `create()` builds a whole Container/Graphics/Sprite subtree synchronously on
  // the main thread. That reads to the player as a sudden stutter with no obvious cause, exactly
  // matching a real-machine report of one. `notePool` at SPAWN_LOOKAHEAD_MS=3000ms/objects can hold
  // dozens of notes concurrently on a dense/high-BPM stream, hence the larger size below.
  private readonly notePool = new ObjectPool<NoteVisual>(() => new NoteVisual(), resetNoteVisual, 32)
  private readonly drumrollPool = new ObjectPool<DrumrollVisual>(() => new DrumrollVisual(), resetDrumrollVisual, 4)
  private readonly spinnerPool = new ObjectPool<SpinnerVisual>(() => new SpinnerVisual(), resetSpinnerVisual, 1)
  private readonly barLinePool = new ObjectPool<BarLineVisual>(() => new BarLineVisual(), resetBarLineVisual, 8)
  private readonly explosionPool = new ObjectPool<HitExplosionVisual>(() => new HitExplosionVisual(), resetHitExplosionVisual, 8)

  private objects: TaikoObject[] = []
  private spawnIndex = 0
  private active: ActiveVisual[] = []
  /** Guards AccumulatingHealthProcessor.finalize() (health.ts) to fire exactly once per play, the
   *  instant the last object has both been dispatched (spawnIndex exhausted) and finished animating
   *  (active empty) — mirroring AccumulatingHealthProcessor.cs's `JudgedHits == MaxHits` one-shot
   *  fail check. See update()'s call site. Bar lines/explosions are deliberately NOT part of this
   *  condition — they're pure decoration, never judged objects. */
  private allObjectsFinished = false

  private hitWindows: TaikoHitWindows = { great: 25, ok: 55, miss: 75 }
  private scoreProcessor!: TaikoScoreProcessor
  private healthProcessor!: AccumulatingHealthProcessor
  private hitCounts: Partial<Record<JudgementResult, number>> = {}
  private hitEvents: HitEvent[] = []
  private hitWindowsMs: Partial<Record<JudgementResult, number>> = {}

  private pendingBigHit: PendingBigHit | null = null

  // --- RX (Relax) — see `dispatchRelaxFrame`'s own doc for the mechanism. Precomputed once per
  // loadBeatmap() from the SAME generator Autoplay itself uses (TaikoAutoGenerator.ts), then replayed
  // through the normal applyInput() path frame-by-frame as `update()` reaches each one — i.e. "always
  // press the perfectly-correct key at the perfectly-correct time", not a judgement-window bypass. ---
  private rxFrames: ReturnType<typeof generateTaikoAutoplayFrames> = []
  private rxFrameIndex = 0
  private rxHeldKeys = 0

  // --- Purely-visual layers: bar lines, hit explosions, drum flash, kiai wash. None of the state
  // below is ever read by judgement/scoring/health. ------------------------------------------------
  private barLines: TaikoBarLine[] = []
  private barLineSpawnIndex = 0
  private activeBarLines: ActiveBarLine[] = []
  private explosions: ActiveExplosion[] = []
  private drumPressAtMs: Record<DrumAction, number | null> = { don1: null, don2: null, kat1: null, kat2: null }
  private timingPoints: TimingPoint[] = []
  private kiaiState: { active: boolean; changedAtMs: number } = { active: false, changedAtMs: -Infinity }
  private kiaiActive = false

  constructor(options: TaikoRulesetOptions = {}) {
    this.samplePlayer = options.samplePlayer
    this.skin = options.skin
    this.mods = options.mods ?? []
    this.hidden = this.mods.includes('HD')
    // Kick off the (async, sub-frame) texture decode now so the shared bases are almost always ready
    // by the time the first note spawns; applyLoadedTextures() covers the race if not. Fire-and-
    // forget — nothing downstream awaits it (sprites just stay on Texture.EMPTY until it lands).
    void this.ensureTextures()
  }

  /** Loads the three shared taiko textures once per instance (see the texture-batching header note).
   *  Uses a decoded <img> + Texture.from rather than Assets.load so it works without a global
   *  Assets.init (engine/PixiApp.ts never calls one); the default skin returns rasterised-SVG data
   *  URIs, which decode synchronously-fast. Re-entrant/idempotent via `texturesLoaded`. */
  private async ensureTextures(): Promise<void> {
    if (this.texturesLoaded || !this.skin) return
    const url = this.skin.getTextureUrl('taikohitcircle')
    if (url) {
      try {
        const image = new Image()
        image.src = url
        await image.decode()
        const texture = Texture.from(image)
        if (this.disposed) {
          texture.destroy(true)
          return
        }
        this.noteTexture = texture
      } catch {
        // leave noteTexture as Texture.EMPTY — sprites just draw nothing
      }
    }
    this.texturesLoaded = true
    this.applyLoadedTextures()
  }

  /** Re-applies the now-loaded shared textures to anything created before ensureTextures() resolved:
   *  every live note/drumroll sprite (re-run its configure) and the input drum's four quadrants.
   *  Runs at most once per instance, off the sub-frame load. */
  private applyLoadedTextures(): void {
    for (const item of this.active) {
      if (item.obj.kind === 'hit') this.configureNoteVisual(item.visual as NoteVisual, item.obj)
      else if (item.obj.kind === 'drumroll') this.configureDrumrollVisual(item.visual as DrumrollVisual, item.obj)
    }
    if (this.drum) this.applyDrumTextures(this.drum)
  }

  loadBeatmap(beatmap: Beatmap, stage: Container): void {
    this.resetGameplayState()

    // Replaces a cached `beatmap.general.sampleSet`: the bank / sampleIndex / volume of every note
    // now come from the SampleControlPoint governing that note's own time (docs/AUDIO.md §1.7),
    // which is what makes a mapper's hitsound arrangement audible at all (硬伤 #4).
    this.samplePlayer?.setBeatmap(beatmap)
    const converted = convertTaikoBeatmap(beatmap, this.mods)
    this.objects = converted.objects
    this.spawnIndex = 0
    this.allObjectsFinished = false
    this.hitCounts = {}
    this.hitEvents = []
    this.pendingBigHit = null

    // RX (Relax) — see `dispatchRelaxFrame`'s own doc. Precomputed once here (not recomputed every
    // frame) since it's a pure function of the beatmap alone, same "derive once at load, replay every
    // frame" shape TaikoAutoGenerator.ts's own consumer (App.svelte's Autoplay path) already uses.
    this.rxFrames = this.mods.includes('RX') ? generateTaikoAutoplayFrames(beatmap) : []
    this.rxFrameIndex = 0
    this.rxHeldKeys = 0

    // DA's Scroll Speed setting — see `daScrollMultiplier`'s own doc for why `1` (not the beatmap's
    // own anything) is the correct "not customised" fallback here.
    if (this.mods.includes('DA')) {
      const setting = modSelection.getSetting('DA', 'scrollSpeed')
      this.daScrollMultiplier = typeof setting === 'number' && setting > 0 ? setting : 1
    } else {
      this.daScrollMultiplier = 1
    }

    this.barLines = converted.barLines
    this.barLineSpawnIndex = 0
    this.timingPoints = beatmap.timingPoints

    this.hitWindows = computeTaikoHitWindows(beatmap.difficulty.overallDifficulty)
    // Taiko only ever awards Great/Ok (docs/ALGORITHMS.md Part 1.3) — miss is deliberately
    // excluded, see ScoreState.hitWindowsMs's own doc.
    this.hitWindowsMs = { great: this.hitWindows.great, ok: this.hitWindows.ok }
    this.scoreProcessor = new TaikoScoreProcessor(this.objects)
    this.healthProcessor = new AccumulatingHealthProcessor(beatmap.difficulty.hpDrainRate, converted.hitNoteCount)

    this.root = new Container()
    this.staticLayer = new Container()
    this.barLineLayer = new Container()
    this.explosionLayer = new Container()
    this.objectLayer = new Container()
    this.root.addChild(this.staticLayer, this.barLineLayer, this.explosionLayer, this.objectLayer)
    stage.addChild(this.root)

    this.laneBg = new Graphics()
    this.kiaiWash = new Graphics()
    this.kiaiWash.blendMode = 'add'
    this.kiaiWash.alpha = 0
    this.kiaiGradient = buildKiaiWashGradient()
    this.receptor = new Graphics().circle(0, 0, BIG_NOTE_RADIUS + 6).stroke({ width: 3, color: 0xffffff, alpha: 0.8 })
    this.drum = this.createDrumVisual()
    this.staticLayer.addChild(this.laneBg, this.kiaiWash, this.receptor, this.drum.container)

    // Real screen dimensions aren't known until PixiApp's letterbox-cancelling transform is
    // attached (see engine/PixiApp.ts's attachTaikoStageTransform doc) — this both installs that
    // transform on `this.root` and synchronously runs layoutStatic() once with the real current
    // canvas size, finishing the width/height-dependent half of the setup above (full-width lane
    // background, receptor/drum position, scroll-speed calibration).
    this.taikoTransformDispose = attachTaikoStageTransform(stage, this.root, (area) => this.layoutStatic(area))
  }

  /** Real-px layout, recomputed on every canvas resize — see attachTaikoStageTransform's call site
   *  above and this file's header note on the real-screen-px coordinate space.
   *
   *  `area` is the playfield SAFE AREA, not the raw canvas: the canvas is full-bleed now (the old
   *  `.stage-host { top: 12%; bottom: 12% }` inset moved into engine/PixiApp.ts's letterbox maths,
   *  see GAMEPLAY_LETTERBOX_INSET_Y) so the band must be laid out against the same inset box it
   *  always was, not against the whole window — otherwise it would both grow (BAND_HEIGHT_FRACTION
   *  of a taller box) and slide up to the very top of the screen, straight back into the top-left
   *  HUD cluster that TOP_HUD_CLEARANCE exists to avoid. The lane still spans the full canvas width
   *  (`area.x`/`area.width` are the whole canvas horizontally — only the vertical axis is inset). */
  private layoutStatic(area: { x: number; y: number; width: number; height: number }): void {
    const screenWidth = area.width
    this.bandHeight = Math.min(BAND_HEIGHT_MAX, Math.max(BAND_HEIGHT_MIN, area.height * BAND_HEIGHT_FRACTION))
    this.bandTop = area.y + TOP_HUD_CLEARANCE
    this.laneY = this.bandTop + this.bandHeight / 2
    this.visualScale = (screenWidth / PLAYFIELD_WIDTH) * this.daScrollMultiplier

    this.laneBg?.clear().rect(area.x, this.bandTop, screenWidth, this.bandHeight).fill({ color: 0x101018, alpha: 0.55 })
    // Gradient fill, NOT a flat `{ color: KIAI_WASH_COLOUR }` — see buildKiaiWashGradient's doc for
    // the hard-edged-rectangle-over-the-storyboard defect that fill produced.
    if (this.kiaiWash && this.kiaiGradient) {
      this.kiaiWash.clear().rect(area.x, this.bandTop, screenWidth, this.bandHeight).fill(this.kiaiGradient)
    }
    this.receptor?.position.set(HIT_X, this.laneY)
    this.drum?.container.position.set(DRUM_CENTER_X, this.laneY)
    for (const bl of this.activeBarLines) drawBarLineGraphics(bl.visual.line, bl.major, this.bandHeight)
  }

  /** Builds the always-visible left-edge input drum: 4 flashable half-quadrant Sprites (rim=kat
   *  outer, centre=don inner, per side), each a frame-half of the shared drum texture tinted its
   *  colour — see the DrumVisual doc and ppy/osu LegacyInputDrum. Textures may not be resolved yet at
   *  build time; applyDrumTextures is called both here and from applyLoadedTextures so it lands
   *  whichever finishes first. Anchors put each half's flat (cut) edge on the drum centre so the two
   *  halves meet cleanly and the flash shrink/idle-alpha animate about that centre. */
  private createDrumVisual(): DrumVisual {
    const v = new DrumVisual()
    v.outline.circle(0, 0, DRUM_RADIUS + 3).stroke({ width: 3, color: 0xffffff, alpha: 0.5 })
    v.leftRim.anchor.set(1, 0.5)
    v.leftCentre.anchor.set(1, 0.5)
    v.rightRim.anchor.set(0, 0.5)
    v.rightCentre.anchor.set(0, 0.5)
    v.leftRim.tint = KAT_COLOUR
    v.rightRim.tint = KAT_COLOUR
    v.leftCentre.tint = DON_COLOUR
    v.rightCentre.tint = DON_COLOUR
    v.leftRim.alpha = DRUM_IDLE_ALPHA
    v.rightRim.alpha = DRUM_IDLE_ALPHA
    v.leftCentre.alpha = DRUM_IDLE_ALPHA
    v.rightCentre.alpha = DRUM_IDLE_ALPHA
    this.applyDrumTextures(v)
    return v
  }

  /** Assigns the frame-split half textures + on-screen sizes to a drum's four quadrant sprites, once
   *  the shared note texture has resolved (no-op until then — the sprites stay on Texture.EMPTY and
   *  only the white outline shows for the sub-frame it takes). Both rim and centre are halves of the
   *  same `noteTexture` disc (which fills its box edge-to-edge, so a half sized to width=`radius`
   *  reconstructs a full disc of exactly `radius`): rim halves → DRUM_RADIUS (the blue kat disc),
   *  centre halves → DRUM_INNER_RADIUS (the red don disc drawn on top), matching the interim
   *  solid-disc drum. */
  private applyDrumTextures(v: DrumVisual): void {
    if (this.noteTexture.width <= 0) return
    const [left, right] = splitHalves(this.noteTexture)
    v.leftRim.texture = left
    v.leftCentre.texture = left
    v.rightRim.texture = right
    v.rightCentre.texture = right
    sizeSprite(v.leftRim, DRUM_RADIUS, DRUM_RADIUS * 2)
    sizeSprite(v.rightRim, DRUM_RADIUS, DRUM_RADIUS * 2)
    sizeSprite(v.leftCentre, DRUM_INNER_RADIUS, DRUM_INNER_RADIUS * 2)
    sizeSprite(v.rightCentre, DRUM_INNER_RADIUS, DRUM_INNER_RADIUS * 2)
  }

  update(timeMs: number): void {
    // RX (Relax) — dispatched before spawnPending/tickActiveVisual below, same "synthesize input
    // before this frame's judgement pass reads it" ordering OsuRuleset.update() uses for its own RX
    // branch (see that file's own comment on why ordering matters there).
    if (this.rxFrames.length > 0) this.dispatchRelaxFrames(timeMs)

    this.tickKiai(timeMs)
    this.tickDrumFlash(timeMs)
    this.spawnPending(timeMs)
    this.spawnBarLines(timeMs)

    let write = 0
    for (let read = 0; read < this.active.length; read++) {
      const item = this.active[read]
      if (this.tickActiveVisual(item, timeMs)) {
        this.active[write++] = item
      } else {
        this.releaseVisual(item)
      }
    }
    this.active.length = write

    this.tickBarLines(timeMs)
    this.tickExplosions(timeMs)

    // AccumulatingHealthProcessor's one-shot fail check (health.ts's finalize()/hasFailed doc):
    // fires exactly once, the instant every object has both been dispatched (spawnIndex exhausted)
    // and finished animating off (active empty) — i.e. "the last judgement just happened", never
    // mid-song. Bar lines/explosions never factor in here (see allObjectsFinished's own doc).
    if (!this.allObjectsFinished && this.spawnIndex >= this.objects.length && this.active.length === 0) {
      this.allObjectsFinished = true
      this.healthProcessor.finalize()
    }
  }

  private spawnPending(timeMs: number): void {
    while (this.spawnIndex < this.objects.length && this.objects[this.spawnIndex].time - timeMs <= SPAWN_LOOKAHEAD_MS) {
      const obj = this.objects[this.spawnIndex]
      this.spawnIndex++
      const item = this.createVisual(obj)
      this.active.push(item)
    }
  }

  private createVisual(obj: TaikoObject): ActiveVisual {
    if (obj.kind === 'hit') {
      const v = this.notePool.acquire()
      this.configureNoteVisual(v, obj)
      v.container.visible = true
      this.objectLayer?.addChild(v.container)
      return { obj, visual: v, judgedAtMs: null }
    }
    if (obj.kind === 'drumroll') {
      const v = this.drumrollPool.acquire()
      this.configureDrumrollVisual(v, obj)
      v.container.visible = true
      this.objectLayer?.addChild(v.container)
      return { obj, visual: v, judgedAtMs: null }
    }
    const v = this.spinnerPool.acquire()
    this.configureSpinnerVisual(v, obj)
    v.container.visible = true
    this.objectLayer?.addChild(v.container)
    return { obj, visual: v, judgedAtMs: null }
  }

  private configureNoteVisual(v: NoteVisual, obj: TaikoHit): void {
    const radius = noteRadius(obj.big)
    v.body.texture = this.noteTexture
    sizeSprite(v.body, radius * 2, radius * 2)
    v.body.tint = this.noteColour(obj.hitType)
    v.body.visible = true
  }

  private configureDrumrollVisual(v: DrumrollVisual, obj: TaikoDrumroll): void {
    const widthPx = Math.max(4, (obj.endTime - obj.time) * obj.pxPerMs * this.visualScale)
    const height = noteRadius(obj.big) * 2
    const idleColour = obj.big ? DRUMROLL_IDLE_BIG_COLOUR : DRUMROLL_IDLE_COLOUR
    layoutDrumrollSprites(v, widthPx, height, this.noteTexture)
    v.body.visible = true
    v.body.tint = idleColour
    v.headCap.tint = idleColour
    v.tailCap.tint = idleColour
  }

  private configureSpinnerVisual(v: SpinnerVisual, obj: TaikoSpinner): void {
    const progress = obj.hitsSoFar / Math.max(1, obj.requiredHits)
    drawSpinnerGraphics(v.ring, progress)
    v.label.text = String(Math.max(0, obj.requiredHits - obj.hitsSoFar))
  }

  private releaseVisual(item: ActiveVisual): void {
    if (item.obj.kind === 'hit') this.notePool.release(item.visual as NoteVisual)
    else if (item.obj.kind === 'drumroll') this.drumrollPool.release(item.visual as DrumrollVisual)
    else this.spinnerPool.release(item.visual as SpinnerVisual)
  }

  /** Returns false when the visual should be released back to its pool. */
  private tickActiveVisual(item: ActiveVisual, timeMs: number): boolean {
    if (item.obj.kind === 'hit') return this.tickHit(item, item.obj, timeMs)
    if (item.obj.kind === 'drumroll') return this.tickDrumroll(item, item.obj, timeMs)
    return this.tickSpinner(item, item.obj, timeMs)
  }

  private tickHit(item: ActiveVisual, obj: TaikoHit, timeMs: number): boolean {
    if (!obj.judged) {
      if (timeMs - obj.time > this.hitWindows.miss) {
        this.applyHitJudgement(item, obj, 'miss', timeMs)
      } else {
        item.visual.container.x = HIT_X + (obj.time - timeMs) * obj.pxPerMs * this.visualScale
        item.visual.container.y = this.laneY
        // TaikoModHidden.cs's ApplyNormalVisibilityState only matches DrawableDrumRollTick/
        // DrawableHit — drumrolls' own body sprite and swells are untouched by HD, so this only
        // runs for plain hit notes (see tickDrumroll/tickSpinner, which never call hiddenAlpha).
        if (this.hidden) item.visual.container.alpha = this.hiddenAlpha(obj.time, timeMs)
        return true
      }
    }
    return this.animateJudged(item, timeMs)
  }

  /** TaikoModHidden.cs's DrawableHit case: `start = StartTime - preempt * fade_out_start_time`,
   *  `duration = preempt * fade_out_duration`, then a linear `FadeOut(duration)` beginning at
   *  `start` — reproduced 1:1 against SPAWN_LOOKAHEAD_MS standing in for `preempt` (see that
   *  constant's own doc). Judging (hit or miss) hands the note off to animateJudged, which sets
   *  alpha from its own elapsed-since-judged clock every frame, so it always overrides whatever
   *  this left behind — matching official, where the ArmedState hit/miss transform independently
   *  takes over from the HD fade sequence the instant the object is judged. */
  private hiddenAlpha(objTime: number, timeMs: number): number {
    const preempt = SPAWN_LOOKAHEAD_MS
    const start = objTime - preempt * HD_FADE_OUT_START_TIME
    const duration = preempt * HD_FADE_OUT_DURATION
    const t = (timeMs - start) / duration
    return 1 - Math.max(0, Math.min(1, t))
  }

  private tickDrumroll(item: ActiveVisual, obj: TaikoDrumroll, timeMs: number): boolean {
    if (timeMs > obj.endTime) {
      obj.finalized = true
      return false
    }
    item.visual.container.x = HIT_X + (obj.time - timeMs) * obj.pxPerMs * this.visualScale
    item.visual.container.y = this.laneY

    // P2 fix: real-time "am I keeping up with this roll" glow. Recomputed fresh from
    // ticksHit/expected-so-far every frame (not an incremental +1/-1 counter like ppy/osu's
    // DrawableDrumRoll.rollingHits) so it stays correct under replay seeking/scrubbing, which this
    // engine supports and an incremental per-tick counter wouldn't survive.
    const span = Math.max(1, obj.endTime - obj.time)
    const progress = Math.min(1, Math.max(0, (timeMs - obj.time) / span))
    const expected = Math.max(1, obj.totalTicks * progress)
    const ratio = Math.min(1, obj.ticksHit / expected)
    const idle = obj.big ? DRUMROLL_IDLE_BIG_COLOUR : DRUMROLL_IDLE_COLOUR
    const engaged = obj.big ? DRUMROLL_ENGAGED_BIG_COLOUR : DRUMROLL_ENGAGED_COLOUR
    const colour = lerpColour(idle, engaged, ratio)
    const v = item.visual as DrumrollVisual
    // Tint the whole capsule as one — body + both rounded caps share the roll's current glow colour.
    v.body.tint = colour
    v.headCap.tint = colour
    v.tailCap.tint = colour
    return true
  }

  private tickSpinner(item: ActiveVisual, obj: TaikoSpinner, timeMs: number): boolean {
    // Already resolved this frame (or an earlier one) by tickSpinnerInput reaching requiredHits
    // early — DrawableSwell.CheckForResult's user-triggered branch applies ApplyMaxResult() as soon
    // as RequiredHits is hit, which can be well before endTime; nothing further to do here.
    if (obj.finalized) return false
    if (timeMs > obj.endTime) {
      obj.finalized = true
      // Byte-verified: DrawableSwell.CheckForResult's non-user-triggered (endTime) branch applies
      // ApplyMinResult() when numHits < RequiredHits at endTime -> TaikoSwellJudgement.HealthIncreaseFor
      // returns -0.65 for that HitResult.IgnoreMiss case (health.ts's 'swellFail'; 0 score, matching
      // SwellTick/TaikoSwellJudgement's bonus-only, no-combo/-accuracy shape — see scoring.ts header).
      this.healthProcessor.applyResult('swellFail')
      return false
    }
    const x = timeMs < obj.time ? HIT_X + (obj.time - timeMs) * obj.pxPerMs * this.visualScale : HIT_X
    item.visual.container.x = x
    item.visual.container.y = this.laneY
    return true
  }

  private animateJudged(item: ActiveVisual, timeMs: number): boolean {
    if (item.judgedAtMs === null) return true
    const elapsed = timeMs - item.judgedAtMs
    const isMiss = item.obj.kind === 'hit' && item.obj.result === 'miss'
    if (isMiss) {
      // P1 fix: ppy/osu DrawableHit.UpdateHitStateTransforms: `case ArmedState.Miss:
      // this.FadeOut(100); break;` — no position/scale change at all, just fade exactly where the
      // note already scrolled to. container.x/y is simply left at whatever tickHit's scrolling
      // branch last set it to (this method stops touching position for a miss), so there is no
      // "snap back to the hit line" — the previous behaviour this fixes.
      if (elapsed > MISS_FADE_MS) return false
      item.visual.container.alpha = 1 - elapsed / MISS_FADE_MS
      return true
    }
    if (elapsed > HIT_ANIM_MS) return false
    const t = elapsed / HIT_ANIM_MS
    item.visual.container.x = HIT_X
    // P1 fix: was a growing pop (scale 1->1.4); now a slight upward bounce + shrink (scale 1->0.8),
    // closer to DrawableHit's own "hop up, fall back down, shrink, long fade" — not a literal port
    // (its 800ms fade is longer than fits this port's snappier feel), see HIT_ANIM_MS's own doc.
    item.visual.container.y = this.laneY - Math.sin(Math.min(t, 1) * Math.PI) * HIT_BOUNCE_PX
    item.visual.container.alpha = 1 - t
    item.visual.container.scale.set(1 - t * 0.2)
    return true
  }

  private applyHitJudgement(item: ActiveVisual, obj: TaikoHit, result: 'great' | 'ok' | 'miss', timeMs: number): void {
    obj.judged = true
    obj.result = result
    // Unconditional — hit and miss both flow through here, mirroring ScoreProcessor.HitEvents'
    // "record everything, consumers filter" architecture (see HitEvent's own doc).
    this.hitEvents.push({ atMs: timeMs, offsetMs: timeMs - obj.time, result })
    item.judgedAtMs = timeMs
    if (result !== 'miss') {
      // don/kat/big ARE the hitSound bits, just already classified: convert.ts's classifyHitType
      // maps whistle|clap -> kat and finish -> big (docs/AUDIO.md §1.7 notes official taiko derives
      // the same state from the sample set rather than from a separate field). Reconstructing the
      // flags — instead of hand-assembling sample name strings as this used to — is what lets the
      // note go through the normal SampleControlPoint resolution for bank / index / volume.
      //
      // `samples` is null because TaikoHit (convert.ts) doesn't retain the source HitObject's own
      // HitSample, so per-object bank/volume overrides can't apply here; the control point still
      // does. Lifting that limit means widening convert.ts's TaikoHit, which is outside this
      // change's file ownership — reported rather than done.
      this.samplePlayer?.playHitSound(
        { normal: true, whistle: obj.hitType === 'kat', finish: obj.big, clap: false },
        null,
        obj.time,
      )
      // P1 fix: independent judgement-line burst, separate from the note's own pop animation above
      // (ppy/osu TaikoPlayfield.cs's hitExplosionContainer) — see spawnHitExplosion's own doc for
      // why great/ok are given a size/brightness split here despite the *default* skin not actually
      // distinguishing them by colour.
      this.spawnHitExplosion(obj.hitType, result, obj.big, timeMs)
    }

    this.scoreProcessor.recordHit(result, false)
    this.healthProcessor.applyResult(result)
    this.hitCounts[result] = (this.hitCounts[result] ?? 0) + 1
  }

  /**
   * RX (Relax) — replays `rxFrames` (precomputed in loadBeatmap() by `generateTaikoAutoplayFrames`,
   * the exact same generator this project's Autoplay feature already uses) through the normal
   * `applyInput()` path, frame-by-frame, as `timeMs` reaches each one. `applyInput` only ever reacts
   * to a `down:true` transition (this file's own header note #7 on why releases carry no judgement
   * meaning here), so only rising edges need dispatching — the XOR-against-`rxHeldKeys` shape mirrors
   * replay/player.ts's `ReplayPlayer.dispatchFrame`, simplified to skip the release half entirely
   * since nothing downstream reads it.
   *
   * KNOWN EDGE CASE: if a play combines Autoplay AND RX-taiko together (mods carrying both),
   * GameplayScreen ALSO drives a separately-generated Autoplay frame stream through this exact same
   * `applyInput()` path (`ReplayPlayer`, fed by App.svelte's own `generateAutoplayReplay`) — since
   * both streams come from the identical `generateTaikoAutoplayFrames(beatmap)` call, hit-circle
   * presses are byte-identical and idempotent (the second dispatch finds no un-judged note left, see
   * `judgeNearestNote`'s own `obj.judged` guard), but a drumroll/swell TICK has no such guard
   * (`tickDrumrollInput`/`tickSpinnerInput` only cap on `totalTicks`/`requiredHits`, never "was this
   * exact tap already counted") — so that one double-selected combination can finish a roll/swell up
   * to 2x faster than intended. Rare (selecting Autoplay and Relax together is an unusual combination
   * even in official osu!) and low-severity (never a miss/incorrect judgement, only an early finish),
   * flagged here rather than silently accepted.
   */
  private dispatchRelaxFrames(timeMs: number): void {
    while (this.rxFrameIndex < this.rxFrames.length && this.rxFrames[this.rxFrameIndex].timeMs <= timeMs) {
      const frame = this.rxFrames[this.rxFrameIndex]
      const changed = frame.keys ^ this.rxHeldKeys
      if (changed !== 0) {
        for (const { action, bit } of RX_BIT_ACTIONS) {
          if ((changed & bit) !== 0 && (frame.keys & bit) !== 0) {
            this.applyInput({ timeMs: frame.timeMs, action, down: true })
          }
        }
      }
      this.rxHeldKeys = frame.keys
      this.rxFrameIndex++
    }
  }

  applyInput(event: InputEvent): void {
    if (!event.down) return
    const hitType = actionToHitType(event.action)
    if (!hitType) return

    // P0 fix: any recognised don/kat press flashes its drum quadrant, independent of whether it
    // judges anything — ppy/osu's DefaultInputDrum.OnPressed is a bare
    // IKeyBindingHandler<TaikoAction> with no judgement gate at all (audit finding: this file had
    // zero visual feedback anywhere for a press that hit nothing). Must run before the
    // tryUpgradeToStrong early-return below so that path (which intentionally skips the rest of
    // this method) still flashes.
    if (isDrumAction(event.action)) this.flashDrum(event.action, event.timeMs)

    if (this.tryUpgradeToStrong(hitType, event.action, event.timeMs)) return
    this.judgeNearestNote(hitType, event.action, event.timeMs)
    this.tickDrumrollInput(hitType, event.timeMs)
    this.tickSpinnerInput(hitType, event.timeMs)
  }

  /**
   * Both keys of the *same* type (don1+don2, or kat1+kat2) pressed within the window upgrade the
   * note that was just hit to a "strong"/big judgement. The first key press always judges
   * immediately (SPEC.md #3: no delay may sit between input and judgement) — only this second,
   * closely-following press retroactively adds the strong-hit score bonus.
   *
   * Investigated against DrawableHit.StrongNestedHit.OnPressed (ppy/osu master): official's own
   * gate is `HitActions.Contains(e.Action) && HitAction != null` — no explicit `e.Action !=
   * HitAction` check. But official's `HitAction` is nulled the instant the first key is *released*
   * (`OnReleased`), so a real "press-release-press-the-same-key" sequence already fails there
   * regardless; official's true requirement is closer to "second key still held/chorded", not just
   * "close in time". This engine only ever sees `down:true` transitions (releases carry no
   * judgement meaning anywhere in this file — see the header note on `applyInput`), so it has no
   * hold-state to reproduce that semantic; the `pending.action === action` guard below is this
   * architecture's substitute signal for "a genuinely different physical key", not a byte-ported
   * rule — removing it without also adding hold-tracking would let a single key double-tapped fast
   * enough grant a strong bonus, which is further from official than keeping it.
   */
  private tryUpgradeToStrong(hitType: TaikoHitType, action: string, timeMs: number): boolean {
    const pending = this.pendingBigHit
    if (!pending || pending.action === action) return false
    if (timeMs - pending.timeMs > SIMULTANEOUS_BIG_WINDOW_MS) return false
    const obj = pending.item.obj
    if (obj.kind !== 'hit' || !obj.big || obj.strong || obj.result === 'miss' || obj.hitType !== hitType) return false

    obj.strong = true
    this.scoreProcessor.upgradeToStrong()
    setNoteTint(pending.item.visual as NoteVisual, STRONG_RING_COLOUR)
    this.pendingBigHit = null
    return true
  }

  private judgeNearestNote(hitType: TaikoHitType, action: string, timeMs: number): void {
    let best: ActiveVisual | null = null
    let bestAbs = Infinity
    for (const item of this.active) {
      const obj = item.obj
      if (obj.kind !== 'hit' || obj.judged || obj.hitType !== hitType) continue
      const abs = Math.abs(timeMs - obj.time)
      if (abs > this.hitWindows.miss) continue
      if (abs < bestAbs) {
        bestAbs = abs
        best = item
      }
    }
    if (!best) return
    const obj = best.obj as TaikoHit
    const result = judgeTaikoTiming(timeMs - obj.time, this.hitWindows)
    if (!result) return
    this.applyHitJudgement(best, obj, result, timeMs)
    if (obj.big && result !== 'miss') {
      this.pendingBigHit = { item: best, action, timeMs }
    }
  }

  private tickDrumrollInput(hitType: TaikoHitType, timeMs: number): void {
    for (const item of this.active) {
      const obj = item.obj
      if (obj.kind !== 'drumroll' || obj.finalized) continue
      if (timeMs < obj.time || timeMs > obj.endTime) continue
      if (obj.ticksHit >= obj.totalTicks) continue
      obj.ticksHit++
      this.scoreProcessor.recordDrumrollTick(obj.big)
      // No healthProcessor call: TaikoDrumRollTickJudgement.HealthIncreaseFor => 0 (health.ts header).
      // P0 fix: drumroll ticks were completely silent before this pass — every successful tick now
      // plays the same don/kat hit sample a normal note would. Resolved at the tick's own timeMs
      // (not obj.time, which only marks the roll's *start*) since the gameplay object model has no
      // per-tick timestamp to resolve a control point against instead — this is the closest
      // equivalent to "the tick's own time" this model can express.
      this.samplePlayer?.playHitSound({ normal: true, whistle: hitType === 'kat', finish: obj.big, clap: false }, null, timeMs)
      return
    }
  }

  private tickSpinnerInput(hitType: TaikoHitType, timeMs: number): void {
    for (const item of this.active) {
      const obj = item.obj
      if (obj.kind !== 'spinner' || obj.finalized) continue
      if (timeMs < obj.time || timeMs > obj.endTime) continue
      if (obj.lastHitType === hitType) continue // must alternate don/kat to shake the spinner
      obj.lastHitType = hitType
      obj.hitsSoFar++
      // No scoreProcessor/healthProcessor call for the shake itself: SwellTick.CreateJudgement() is
      // an IgnoreJudgement (0 score, 0 health — see scoring.ts/health.ts headers). DrawableSwell's
      // own CheckForResult applies its ONE judgement (TaikoSwellJudgement, flat LargeBonus) the
      // instant RequiredHits is reached — which may be well before endTime — so mirror that here:
      // finalize the swell now rather than waiting for tickSpinner()'s endTime sweep to do it as a
      // (wrong, 0-value) timeout.
      if (obj.hitsSoFar >= obj.requiredHits) {
        obj.finalized = true
        this.scoreProcessor.recordSwellComplete()
      }
      this.configureSpinnerVisual(item.visual as SpinnerVisual, obj)
      // P0 fix: swell alternate-taps were completely silent — same treatment as drumroll ticks above.
      this.samplePlayer?.playHitSound({ normal: true, whistle: hitType === 'kat', finish: false, clap: false }, null, timeMs)
      return
    }
  }

  // --- Bar lines (P0 fix): pure visual scroll reference, spawned/scrolled/culled the same way
  // judged objects are but in a fully separate array — never read by judgement/scoring/health. ----

  private spawnBarLines(timeMs: number): void {
    while (this.barLineSpawnIndex < this.barLines.length && this.barLines[this.barLineSpawnIndex].time - timeMs <= SPAWN_LOOKAHEAD_MS) {
      const bl = this.barLines[this.barLineSpawnIndex]
      this.barLineSpawnIndex++
      const v = this.barLinePool.acquire()
      drawBarLineGraphics(v.line, bl.major, this.bandHeight)
      v.container.visible = true
      this.barLineLayer?.addChild(v.container)
      this.activeBarLines.push({ time: bl.time, major: bl.major, pxPerMs: bl.pxPerMs, visual: v })
    }
  }

  private tickBarLines(timeMs: number): void {
    let write = 0
    for (let read = 0; read < this.activeBarLines.length; read++) {
      const bl = this.activeBarLines[read]
      const x = HIT_X + (bl.time - timeMs) * bl.pxPerMs * this.visualScale
      if (x < -40) {
        this.barLinePool.release(bl.visual)
        continue
      }
      bl.visual.container.x = x
      bl.visual.container.y = this.laneY
      this.activeBarLines[write++] = bl
    }
    this.activeBarLines.length = write
  }

  // --- Hit explosions (P1 fix): one-shot judgement-line burst, independent of the note's own pop
  // animation. --------------------------------------------------------------------------------------

  private spawnHitExplosion(hitType: TaikoHitType, result: 'great' | 'ok', big: boolean, timeMs: number): void {
    if (!this.explosionLayer) return
    const v = this.explosionPool.acquire()
    const colour = hitType === 'kat' ? KAT_COLOUR : DON_COLOUR
    const radius = big ? BIG_NOTE_RADIUS : NOTE_RADIUS
    drawHitExplosionGraphics(v.ring, colour, radius)
    v.container.position.set(HIT_X, this.laneY)
    v.container.alpha = 0.15
    v.container.scale.set(0.5)
    v.container.visible = true
    this.explosionLayer.addChild(v.container)
    // ppy/osu's *default* skin doesn't actually distinguish Great/Ok hit explosions by colour
    // (DefaultHitExplosion.cs only branches on don/kat i.e. `isRim`) — this size/brightness split is
    // a deliberate readability enhancement beyond strict default-skin parity, not a reproduced
    // official behaviour, flagged here so it isn't mistaken for one.
    const resultBoost = result === 'great' ? 1 : 0.78
    const bigBoost = big ? 1.3 : 1
    const kiaiBoost = this.kiaiActive ? 1.25 : 1
    this.explosions.push({ visual: v, spawnedAtMs: timeMs, peakScale: resultBoost * bigBoost * kiaiBoost })
  }

  private tickExplosions(timeMs: number): void {
    let write = 0
    for (let read = 0; read < this.explosions.length; read++) {
      const e = this.explosions[read]
      const t = (timeMs - e.spawnedAtMs) / EXPLOSION_DURATION_MS
      if (t >= 1) {
        this.explosionPool.release(e.visual)
        continue
      }
      e.visual.container.scale.set(0.5 + t * e.peakScale * 2.2)
      e.visual.container.alpha = Math.max(0, 0.6 * (1 - t))
      this.explosions[write++] = e
    }
    this.explosions.length = write
  }

  // --- Input drum flash (P0 fix): judgement-independent per-quadrant press feedback. Each quadrant
  // sprite's alpha is mutated every frame, never redrawn — see applyQuadrant's own doc. -------------

  private flashDrum(action: DrumAction, timeMs: number): void {
    this.drumPressAtMs[action] = timeMs
  }

  private tickDrumFlash(timeMs: number): void {
    if (!this.drum) return
    this.applyQuadrant(this.drum.leftRim, 'kat1', timeMs)
    this.applyQuadrant(this.drum.leftCentre, 'don1', timeMs)
    this.applyQuadrant(this.drum.rightRim, 'kat2', timeMs)
    this.applyQuadrant(this.drum.rightCentre, 'don2', timeMs)
  }

  /** Pure function of `timeMs` and the press's own captured timestamp (same "capture the instant,
   *  animate as elapsed-since" shape as animateJudged above) — mutates ALPHA only (bright on press,
   *  fading back to DRUM_IDLE_ALPHA), matching ppy/osu DefaultInputDrum's alpha-only FadeTo/FadeOut
   *  flash. Scale is deliberately left untouched: each quadrant sprite's scale already encodes its
   *  frame-half sizing (sizeSprite in applyDrumTextures), so writing scale here would resize it. */
  private applyQuadrant(sprite: Sprite, action: DrumAction, timeMs: number): void {
    const pressedAt = this.drumPressAtMs[action]
    const t = pressedAt === null ? 1 : Math.min(1, Math.max(0, (timeMs - pressedAt) / DRUM_FLASH_MS))
    sprite.alpha = DRUM_IDLE_ALPHA + (1 - DRUM_IDLE_ALPHA) * (1 - t)
  }

  // --- Kiai wash (P2 fix): laneBg gets a soft additive glow during kiai sections, and hit
  // explosions get a brightness boost (see spawnHitExplosion). Computed from the beatmap's own
  // timing points, same "each context re-derives it locally" convention modes/osu/gameplayObjects.ts's
  // beatStateAt() documents (that file explicitly is NOT shared cross-module for import-boundary
  // reasons) — taiko doesn't need the beat-pulse half of that formula, only the kiai flag. --------

  // PERF (real-machine report of fps dropping more on dense/complex beatmaps than the on-screen
  // note count alone would explain): this used to be a plain linear scan of the ENTIRE
  // `this.timingPoints` array every single frame (called unconditionally from update() via
  // tickKiai() below) -- cheap for a handful of timing points, but real maps commonly carry
  // hundreds to low thousands of green (SV-only) lines, and it's exactly the busier/denser maps
  // that tend to have the most of them. Binary search (the array is ascending -- same guarantee
  // the old scan's `break` already relied on) replaces it with an O(log n) lookup returning
  // byte-for-byte the same result, ties included; see osu/gameplayObjects.ts's `beatStateAt` for
  // the identical fix applied to that mode's own separate (P2-doc-mandated non-shared) copy of
  // this lookup.
  private isKiaiActive(timeMs: number): boolean {
    const points = this.timingPoints
    let lo = 0
    let hi = points.length - 1
    let idx = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (points[mid].time <= timeMs) {
        idx = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    return idx >= 0 ? points[idx].kiai : false
  }

  private tickKiai(timeMs: number): void {
    const active = this.isKiaiActive(timeMs)
    if (active !== this.kiaiState.active) this.kiaiState = { active, changedAtMs: timeMs }
    const elapsed = timeMs - this.kiaiState.changedAtMs
    const t = Math.min(1, Math.max(0, elapsed / KIAI_TRANSITION_MS))
    const alpha = this.kiaiState.active ? t * KIAI_WASH_PEAK_ALPHA : (1 - t) * KIAI_WASH_PEAK_ALPHA
    if (this.kiaiWash) this.kiaiWash.alpha = alpha
    this.kiaiActive = this.kiaiState.active
  }

  getScoreState(): Readonly<ScoreState> {
    return {
      score: this.scoreProcessor.totalScore,
      combo: this.scoreProcessor.combo,
      maxCombo: this.scoreProcessor.maxCombo,
      health: this.healthProcessor.health,
      hitCounts: { ...this.hitCounts },
      accuracy: this.scoreProcessor.accuracy,
      hasFailed: this.healthProcessor.hasFailed,
      hitEvents: this.hitEvents,
      hitWindowsMs: this.hitWindowsMs,
    }
  }

  /** Releases any in-flight visuals + tears down this song's display tree; pools themselves survive for reuse by the next loadBeatmap. */
  private resetGameplayState(): void {
    for (const item of this.active) this.releaseVisual(item)
    this.active = []
    for (const bl of this.activeBarLines) this.barLinePool.release(bl.visual)
    this.activeBarLines = []
    for (const e of this.explosions) this.explosionPool.release(e.visual)
    this.explosions = []
    this.taikoTransformDispose?.()
    this.taikoTransformDispose = null
    // Destroy Graphics objects before destroying root to avoid "Cannot read properties of null" errors
    // when Pixi's render system tries to update already-destroyed children.
    this.laneBg?.destroy()
    this.kiaiWash?.destroy()
    // The gradient owns its own GPU texture and is not a display-list child, so destroying
    // kiaiWash/root does not reach it — mirrors modes/osu/renderer.ts's own kiaiGradient.destroy().
    this.kiaiGradient?.destroy()
    this.receptor?.destroy()
    this.drum?.container.destroy({ children: true })
    this.root?.parent?.removeChild(this.root)
    this.root?.destroy({ children: true })
    this.root = null
    this.objectLayer = null
    this.staticLayer = null
    this.barLineLayer = null
    this.explosionLayer = null
    this.laneBg = null
    this.kiaiWash = null
    this.kiaiGradient = null
    this.receptor = null
    this.drum = null
    this.drumPressAtMs = { don1: null, don2: null, kat1: null, kat2: null }
    this.kiaiState = { active: false, changedAtMs: -Infinity }
    this.kiaiActive = false
    this.rxFrames = []
    this.rxFrameIndex = 0
    this.rxHeldKeys = 0
  }

  /** Full scene-exit teardown (SPEC.md #3): also drains + destroys pooled visuals so repeated enter/exit doesn't grow memory. */
  dispose(): void {
    this.disposed = true
    this.resetGameplayState()
    destroyVisualPool(this.notePool)
    destroyVisualPool(this.drumrollPool)
    destroyVisualPool(this.spinnerPool)
    destroyVisualPool(this.barLinePool)
    destroyVisualPool(this.explosionPool)
    // Free the shared base texture's GPU source (see the noteTexture field doc). Texture.EMPTY's
    // destroy is a no-op singleton guard, so the branch is only real once a texture actually loaded.
    // Safe here: resetGameplayState() above already destroyed the drum + released every sprite that
    // referenced this source or its frame-split halves.
    if (this.noteTexture !== Texture.EMPTY) {
      this.noteTexture.destroy(true)
      this.noteTexture = Texture.EMPTY
    }
  }

  private noteColour(hitType: TaikoHitType): number {
    return hitType === 'don' ? DON_COLOUR : KAT_COLOUR
  }
}

/**
 * DEFAULT_TAIKO_KEYMAP actions -> hit type. don1/don2 are the two centre (red) keys, kat1/kat2 the
 * two rim (blue) keys — pressing both keys of the *same* type within SIMULTANEOUS_BIG_WINDOW_MS is
 * the standard osu!taiko "big note" (finisher) input, handled by tryUpgradeToStrong above.
 */
function actionToHitType(action: string): TaikoHitType | null {
  if (action === 'don1' || action === 'don2') return 'don'
  if (action === 'kat1' || action === 'kat2') return 'kat'
  return null
}
