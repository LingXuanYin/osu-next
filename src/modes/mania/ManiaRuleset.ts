// osu!mania gameplay ruleset — judgement, scoring, HP and (skin-texture Sprite) rendering.
//
// Rendering/scroll-speed notes (not covered by docs/ALGORITHMS.md, which only specifies
// judgement/scoring/HP math, not visual scroll rate): AR has no effect in mania
// (docs/ALGORITHMS.md §2.2), so the base visible-time-range comes from the user-tunable
// ScrollSpeed setting (official ManiaRulesetSetting.ScrollSpeed, 1.0–40.0, default 8.0) run
// through official's DrawableManiaRuleset.ComputeScrollTime(speed) = MAX_TIME_RANGE(11485) /
// speed. That gives a constant px/ms *rate*; the *time axis* it's applied against tracks
// per-timing-point green-line SV (scrollSegments.ts — PARITY.md #9): real ms is run through
// virtualTimeAt() before it ever reaches spawn-threshold or on-screen-position math, so a note's
// fall speed locally speeds up/slows down exactly where the beatmap's green lines (and red-line
// BPM changes — those scale mania scroll speed too, see scrollSegments.ts's header) say it should.
// Judgement timing (HitWindows, miss detection) never goes through that conversion — it only ever
// compares real ms, see applyAutoMiss/handleKeyDown/handleKeyUp. Scroll direction
// (ManiaScrollingDirection, default 'down') is a pure rendering flip — which playfield edge notes
// spawn from and which edge the judgement line sits against — and never touches judgement
// timing/results either. taiko has no equivalent setting upstream (TaikoRulesetConfigManager only
// exposes TouchControlScheme/RateAdjustedHitAnimation), so this scroll-speed/direction system is
// mania-only.

import { Assets, Container, FillGradient, Graphics, Sprite, Text, Texture } from 'pixi.js'
import type { DestroyOptions } from 'pixi.js'
import type { Beatmap, HitObject, HitSample, HitSoundFlags, TimingPoint } from '../../beatmap/types'
import type { SkinSource } from '../../skin/types'
import type { SamplePlayer } from '../../audio/SamplePlayer'
import type { HitEvent, InputEvent, JudgementResult, ModeRuleset, ScoreState } from '../shared/Ruleset'
import { ObjectPool } from '../../engine/ObjectPool'
import { PLAYFIELD_HEIGHT } from '../../engine/PixiApp'
import { computeManiaColumnLayout, csToColumnCount, isSpecialColumn, xToColumn } from './columns'
import { parseManiaColumnAction } from './keymap'
import { computeManiaHitWindows, judgeOffset } from './hitWindows'
import type { ManiaHitWindows } from './hitWindows'
import { ManiaScoreProcessor } from './scoring'
import { ManiaHealthProcessor } from './health'
import type { ManiaNoteHealthKind } from './health'
import { buildScrollSegments, virtualTimeAt } from './scrollSegments'
import type { ScrollSegment } from './scrollSegments'

export interface ManiaRulesetOptions {
  /** Use stable-faithful linear hit windows instead of the lazer-default curves. Default false (docs §1.5). */
  classicHitWindows?: boolean
  /** Rate-independence multiplier numerator — tracks track-rate mods (DT/HT). Default 1 (no mods). */
  speedMultiplier?: number
  /** Rate-independence multiplier denominator — mod-driven difficulty adjustment. Default 1 (no mods). */
  difficultyMultiplier?: number
  /** Product of active mods' score multipliers, applied to ComputeTotalScore. Default 1 (no mods). */
  scoreMultiplier?: number
  /** Optional skin source (see modes/registry.ts). Read for every gameplay-object texture in this
   *  stage: notes (`mania-note{col}` / `H`/`L`/`T`), receptor keys (`mania-key{col}` / `D`) and the
   *  stage frame bars (`mania-stage-left`/`-right`), all fetched via `getTextureUrl()` + `Assets.load`
   *  (loadStageTextures()). Every note/key across all columns shares ONE base texture per part and is
   *  distinguished only by `.tint` — that shared base texture is what lets pixi batch hundreds of
   *  notes into a handful of draw calls, the whole reason this pass moved off per-note procedural
   *  Graphics (each independent gradient fill was its own un-batchable draw call — a 97%-render CPU
   *  profile on real hardware). The default skin now rasterises its SVG sources at 2.5× (svgShapes.ts
   *  RASTER_SCALE), so a note magnified by the playfield letterbox stays crisp. Column colour is still
   *  never read from `skin.getComboColour()` — see maniaColumnColour()'s own doc for why (mania column
   *  colour is its own concept, and columnColours[] is the tint source here). */
  skin?: SkinSource
  samplePlayer?: SamplePlayer
  /** Scroll speed (official ManiaRulesetSetting.ScrollSpeed). 1.0–40.0, default 8.0 (official
   *  default) — see the file header and loadBeatmap()'s ComputeScrollTime port for the
   *  speed→visible-time-range conversion. Out-of-range values are clamped, matching the official
   *  Bindable's own [1.0, 40.0] range. */
  scrollSpeed?: number
  /** Scroll direction (official ManiaScrollingDirection). 'down' (official default): notes spawn
   *  at the top of the playfield and fall toward a judgement line at the bottom. 'up': notes
   *  spawn at the bottom and rise toward a judgement line at the top. Purely a rendering flip —
   *  judgement timing/results are identical either way. */
  scrollDirection?: 'up' | 'down'
  /** Active mod acronyms for the current play (e.g. `['HD', 'DT']`) — registry.ts's
   *  CreateRulesetOptions is expected to thread the session's mod list through unconditionally,
   *  same as skin/samplePlayer above. This file only ever reads 'HD' out of it (see hiddenEnabled/
   *  hiddenCoveragePx()'s ManiaModHidden port below); DT/HT already arrive pre-folded into
   *  speedMultiplier/difficultyMultiplier, not through this list, so every other acronym is simply
   *  ignored here. Default `[]` — no mods active. */
  mods?: readonly string[]
}

type NoteKind = 'tap' | 'hold'

interface ManiaNoteState {
  column: number
  kind: NoteKind
  startTime: number
  /** Equal to startTime for tap notes; the hold's release time for hold notes. */
  endTime: number
  /** startTime run through the green-line SV integral (scrollSegments.ts). Used only for the spawn
   *  threshold and on-screen position — judgement always uses startTime itself (real ms), never
   *  this. Equal to virtualEndMs for tap notes. */
  virtualStartMs: number
  /** endTime run through the same integral; equal to virtualStartMs for tap notes. */
  virtualEndMs: number
  headJudged: boolean
  /** True once the note has no further judgement to produce (immediately alongside headJudged for taps). */
  tailJudged: boolean
  /** Hold notes only: head was hit (non-miss) and the key is expected to still be held down.
   *  Toggles false→true→false as the note is dropped/resumed (see handleKeyDown/handleKeyUp) — it
   *  is a live "is the key down right now for this note" flag, NOT a one-shot latch. */
  holding: boolean
  /** Hold notes only: the head's own result was non-miss (DrawableHoldNote.Head.IsHit). Set once at
   *  resolveHoldHead and never touched again — unlike `holding`, this is the one-shot latch
   *  GetCappedResult needs (official reads `HoldNote.Head.IsHit`, which never changes after the
   *  head's judgement is applied). */
  headHit: boolean
  /** Hold notes only: true once the hold has been dropped early at least once (a release whose
   *  scaled offset fell outside every hit window — handleKeyUp's null branch). Official's
   *  equivalent is `DrawableHoldNoteBody.HasHoldBreak`; this project has no body-tick model, so a
   *  premature release is the only source of a hold-break it can detect. Sticky for the note's
   *  lifetime — resuming the hold afterwards does not clear it, matching official (a break is a
   *  break, GetCappedResult keeps reading `HasHoldBreak` for the whole rest of the note). */
  holdBroken: boolean
  visual: ManiaNoteVisual | null
  hitSound: HitSoundFlags
  samples: HitSample
}

/** A note's on-screen visual — skin-texture Sprites using the same tinted-fill / untinted-overlay
 *  split every hit object in this skin uses (see textureLibrary.ts's osu!mania section header for the
 *  shape/material language: a small-radius flat-fill rounded rect plus a single boundary edge stroke):
 *    - `head`  — the tap note (`mania-note{col}`), or a hold's near-the-judgement-line cap
 *      (`mania-note{col}H`, its own distinct request — see noteHoldHeadTex's doc) — both resolve to
 *      the same base texture in the default skin, so every tap head still shares one base texture
 *      across all columns and batches into a single draw call.
 *    - `headOverlay` — the untinted white edge stroke drawn on top of `head` (never tinted — see
 *      maniaNoteOverlayTexture's doc). With anchor/placement identical to `head`, its own leading edge
 *      sits flush on the judgement line at the instant of a hit — the alignment cue an older design's
 *      separate `rail` sprite used to provide, now folded into this piece instead of fighting it for
 *      the same job.
 *    - `body`  — a hold's stretched middle, `mania-note{col}L`, sized to span head→tail every frame.
 *    - `tail`/`tailOverlay` — a hold's far cap and its own keyline overlay, the SAME size as the head
 *      now (round seven — see textureLibrary.ts's osu!mania section header) and differing from it only
 *      in which end its own rounded corners sit on.
 *  `body`/`tail`/`tailOverlay` stay `visible = false` for tap notes (invisible children are skipped
 *  by pixi's batcher, so a tap-heavy section still batches into one draw call). Every *Overlay piece
 *  shares ONE base texture across all columns AND all notes (never tinted, so there is nothing
 *  column-specific to break batching); head/body/tail's own base textures are likewise one-per-part
 *  and only ever `.tint`ed, never redrawn — the steady-state path only ever nudges Sprite
 *  transform/tint/alpha, no per-note Graphics/geometry rebuild. */
class ManiaNoteVisual {
  readonly container = new Container()
  // Round six DELETES the per-note additive backlight round four added here (an always-on halo
  // behind every falling/idle note, tuned via since-removed NOTE_GLOW_ALPHA/NOTE_GLOW_SCALE
  // constants — see this file's header for the full round-by-round history). Direct user feedback
  // on round five's screenshots:
  // "note, especially the hold note, isn't right — redesign it, keep it simple, no decorative
  // flourishes". A halo that is lit 100% of the time regardless of what's happening is decoration,
  // not information — it does not tell the player which key, where the line is, or that they just
  // hit something, the same "is this cue carrying gameplay information?" test this file already
  // applies to shape/colour. The ONE place a glow legitimately belongs is a genuine feedback event
  // — ManiaExplosionVisual's own `glow`, which fires briefly at the instant of a real hit and is
  // untouched by this change — so this class now carries no lighting layer of its own at all.
  readonly body = new Sprite()
  /** Untinted white rim over `body`'s stretched middle — round-2 addition, see
   *  maniaHoldBodyOverlayTexture's own doc for why the body needed one after all (it was the one
   *  mania fill piece still faking a bright rim by tinting its own edge, instead of borrowing a real
   *  untinted white rim the way head/tail already do). */
  readonly bodyOverlay = new Sprite()
  readonly tail = new Sprite()
  readonly tailOverlay = new Sprite()
  readonly head = new Sprite()
  readonly headOverlay = new Sprite()

  constructor() {
    this.body.anchor.set(0, 0)
    this.bodyOverlay.anchor.set(0, 0)
    this.tail.anchor.set(0, 0)
    this.tailOverlay.anchor.set(0, 0)
    this.head.anchor.set(0, 0)
    this.headOverlay.anchor.set(0, 0)
    // body + its overlay, tail + its overlay next, head + its overlay on top — the near-line cap
    // always reads as the crisp foreground, and each piece's own overlay always sits directly above
    // its fill.
    this.container.addChild(this.body, this.bodyOverlay, this.tail, this.tailOverlay, this.head, this.headOverlay)
  }
}

/** Hit explosion at the judgement line — see the EXPLOSION_ / GLOW_ constants block for the full
 *  design argument. `glow` is an ADDITIVE, column-tinted burst reusing std's own `lighting` texture
 *  (the same asset this project's own std hit-lighting/approach-glow uses); `frame` is the
 *  receptor's own small-radius silhouette drawn stroke-only and scaled outward; `bar` is a hard white
 *  slab on the line itself
 *  that stretches sideways and snaps out. `frame`/`bar` stay NORMAL-blended (they are edges/contact
 *  marks, not light); only `glow` blends additively, and only briefly (GLOW_FADE_MS) and dimly
 *  (GLOW_PEAK_ALPHA) — see that constant's own doc for why it is deliberately much more restrained
 *  than std's version of the same effect. `glow` drawn first (bottom of the stack) so the crisp
 *  frame/bar edges always read on top of it. Graphics geometry is baked once per acquire
 *  (spawnExplosion) — same "cheap to redraw at spawn time, only alpha/scale move in the steady-state
 *  path" shape as taiko's drawNoteGraphics; the tick only moves scale/alpha. */
class ManiaExplosionVisual {
  readonly container = new Container()
  readonly glow = new Sprite()
  readonly frame = new Graphics()
  readonly bar = new Graphics()
  bornAt = 0

  constructor() {
    this.glow.anchor.set(0.5)
    this.glow.blendMode = 'add'
    this.glow.visible = false
    this.container.addChild(this.glow, this.frame, this.bar)
  }
}

/** Judgement popup Text render resolution. Without an explicit resolution the popup bakes at the
 *  renderer default (typically 1–2×) and blurs the instant the 512×384 playfield is letterbox-
 *  magnified — the most severe of the mania number-blur cases. Officially this would be
 *  Math.min(12, Math.ceil(stageScaleX * Math.min(devicePixelRatio, 2) * 1.2)), but this ruleset
 *  renders in fixed playfield space and holds no live stage-scale handle (the parent container does
 *  the letterbox scale), so we take the documented fallback: a fixed 6× — crisp at the magnifications
 *  this stage is scaled to in practice, and capped well under Pixi's resolution cost cliff (12). */
const TEXT_RESOLUTION = 6

/** Judgement popup text at the judgement line — simplified port of modes/osu/renderer.ts's
 *  JudgementVisual (plain pooled Pixi Text, kept as crisp resolution-scaled vector text rather than a
 *  bitmap judgement-piece: the user asked judgement numbers specifically NOT read as a pixel texture).
 *  `peakAlpha`/`driftPx`/`spin` are set per spawn (see spawnJudgementPopup) so one pooled instance can
 *  carry a different tier's std-aligned size/opacity/drift each time it's reused — see
 *  MANIA_JUDGEMENT_STYLE's own doc for the "worse judgement reads bigger and more insistent" rule. */
class ManiaJudgementVisual {
  readonly container = new Container()
  readonly label = new Text({
    text: '',
    style: {
      fill: 0xffffff,
      fontSize: 10,
      fontWeight: '800',
      fontFamily: 'Inter, system-ui, sans-serif',
      // Heavier outline than the size alone would suggest: this number is small AND it lands on top of
      // whatever is in the landing strip, which at any real density is a note at 100% of a saturated
      // accent. A hard dark keyline is the only thing that keeps it legible over both near-black column
      // and full-brightness note without resorting to a plate behind it — the same "must survive
      // landing on any combo colour" requirement std's own judgement popups have (renderer.ts's own
      // stroke: { color: 0x05101c, ... }).
      stroke: { color: 0x03060d, width: 2.6, join: 'round' },
    },
  })
  bornAt = 0
  /** Y position at spawn — the popup drifts away from here as it fades, see tickJudgementPopups(). */
  baseY = 0
  /** This spawn's alpha ceiling — MANIA_JUDGEMENT_STYLE's peakAlpha for whichever tier is currently
   *  showing (worse tiers peak more opaque, mirroring std's own 300/100/50/miss alpha table). */
  peakAlpha = 1
  /** This spawn's drift distance in px — wider for miss (see spawnJudgementPopup). */
  driftPx = 10
  /** This spawn's target end-of-life rotation in radians — 0 for every tier except miss, which is
   *  std's own "miss is the one judgement that rotates/displaces, every other tier only scales" rule
   *  (docs: DrawableOsuJudgement's miss-only InQuint rotate+displace). */
  spin = 0
  /** Scale at spawn, before the pop-in settles to 1 — bigger for miss (std's own rebound-from-1.6x
   *  miss animation, docs section 4.3) than every other tier's 1.2. */
  popFrom = 1.2

  constructor() {
    this.label.anchor.set(0.5)
    // Bake the popup at a fixed high resolution so the number stays crisp under playfield magnification
    // (see TEXT_RESOLUTION). Set once at (re)config/spawn time — the value is constant, so the pooled
    // instance keeps it across reuse.
    this.label.resolution = TEXT_RESOLUTION
    this.container.addChild(this.label)
  }
}

/** Text/colour/size/peak-alpha per tier. The "worse judgement reads bigger and more opaque" rule is
 *  shared with modes/osu/renderer.ts's own judgement table (this project's cross-mode convention, not
 *  an official one) — a worse hit should be harder to miss in peripheral vision, not easier.
 *
 *  `colour` walks this project's own accent→mint→amber→rose feedback chain (app.css's own tokens,
 *  the same four anchors every other mode's judgement/health/status colour already answers to) rather
 *  than inventing a mania-specific palette: `accent-bright` for the best tier, sliding down through
 *  `accent` → `cyan` → `mint` → `amber` to `rose` at the worst. `text` keeps the score values
 *  (320/300/200/100/50) rather than words — matches GameplayScreen.svelte's own mania judgement-tally
 *  labels — except `miss`, which uses a ✕ glyph instead of the word "MISS" so it never reads as a
 *  language mismatch in a localised UI (the same reasoning renderer.ts's own miss popup already
 *  applies, applied here independently rather than copied). */
const MANIA_JUDGEMENT_STYLE: Record<JudgementResult, { text: string; colour: number; size: number; peakAlpha: number }> = {
  perfect: { text: '320', colour: 0x6fc0ff, size: 8, peakAlpha: 0.6 }, // --accent-bright
  great: { text: '300', colour: 0x3d9dff, size: 9, peakAlpha: 0.72 }, // --accent
  good: { text: '200', colour: 0x22d3ee, size: 10, peakAlpha: 0.8 }, // --cyan
  ok: { text: '100', colour: 0x34d9a4, size: 11, peakAlpha: 0.87 }, // --mint
  meh: { text: '50', colour: 0xf5b544, size: 12, peakAlpha: 0.93 }, // --amber
  // A plain Latin 'X', not the ✕ (U+2715 MULTIPLICATION X) dingbat round four used: an independent
  // design review flagged the old glyph as reading "like a thin pale placeholder", inconsistent with
  // the bold numeral popups beside it, even though both share this exact Text style (same fontWeight
  // 800 / stroke). Confirmed as a font-rendering gap, not a styling one: 'fontWeight' only reliably
  // fattens a font's actual alphabetic/numeral glyphs — most sans fonts (this skin's own stack
  // included) ship symbol/dingbat glyphs like ✕ as fixed-width strokes with little to no bold variant,
  // so requesting weight 800 on it silently no-ops while the same request visibly fattens '320' right
  // next to it. A capital 'X' is an ordinary alphabetic glyph, so it inherits the same bold weight the
  // numerals already get, and it is exactly as legible cross-culturally as a plain cross mark.
  miss: { text: 'X', colour: 0xef4d68, size: 15, peakAlpha: 1 }, // --rose
}

// This project's own value: roughly 5.5% of the 384px playfield height, tall enough that the edge
// stroke overlay (textureLibrary.ts's MANIA_EDGE_WIDTH) stays legible at typical playfield
// magnification, short enough that a dense stream still leaves visible gaps between consecutive notes
// in one column. This is the height of a tap note and of each cap (head/tail) of a hold; a hold's
// stretched middle (`body` sprite) fills whatever remains between the two caps. The Sprite is scaled
// non-uniformly to the column's own width (fixed pixel height, not the base texture's own aspect) so
// dense stacks stay readable regardless of key count.
const NOTE_HEIGHT = 21

// A hold's head/body/tail used to render as three visibly different-sized blocks — a wider/taller
// head, a narrower ribbon body (since-removed HOLD_SPINE_RATIO), an even-shorter tail (since-removed
// TAIL_HEIGHT_RATIO) — which was exactly what an independent pixel-level review of that design read
// as "three glued capsules" rather than one rod (see textureLibrary.ts's osu!mania section header,
// round seven, for the full writeup). Both ratios are gone: a hold now renders at ONE constant width
// (its own note width, same as a tap) and ONE cap height (NOTE_HEIGHT above, covering head/body/tail
// alike) end to end, so its own left/right edges run dead straight for the whole note length with no
// step to read as a joint. The two caps still exist as separate pieces (still needed for the rounded-
// corner art at each true end — see maniaNoteTexture's own doc), they are just no longer sized or
// widened differently from the body they sit on.

/** TailNote.RELEASE_WINDOW_LENIENCE — a hold's tail (release) judgement is looser than every other
 *  judgement in the game by this factor: DrawableHoldNoteTail.CheckForResult divides the raw
 *  `timeMs - note.endTime` offset by this before running it through the normal hit windows, and
 *  TailNote.MaximumJudgementOffset multiplies the Miss window by it too (so the tail's own
 *  auto-miss deadline is pushed out by the same factor — see applyAutoMiss's hold-tail branch).
 *  https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Objects/TailNote.cs */
const TAIL_RELEASE_LENIENCE = 1.5

const COLUMN_PADDING = 3
/** Post-judgement visual lingering window — MISS only. A hit note's visual is released immediately
 *  at resolve time (resolveTap/resolveHoldTail's hideVisual() call, see its own doc: a real hit has
 *  no reason to keep scrolling toward/through the judgement line and off the visible stage). A
 *  missed note keeps its visual (and keeps being positioned every frame, update()'s active-note loop)
 *  for this long after its judgement so the player briefly sees what they missed, then it's released
 *  the same way. */
const DESPAWN_BUFFER_MS = 150

// --- Scroll speed (official ManiaRulesetSetting.ScrollSpeed / DrawableManiaRuleset) -------------
// MAX_TIME_RANGE is the official constant: the visible-time span (ms) at ScrollSpeed=1, its
// slowest setting. ComputeScrollTime(speed) => MAX_TIME_RANGE / speed is ported verbatim in
// loadBeatmap() below. (Official also declares a MIN_TIME_RANGE=290 constant documenting the
// ScrollSpeed=40 case, but it's never actually referenced by ComputeScrollTime or anything else
// in that source file — stale documentation upstream, not a real clamp — so it isn't ported.)
// Exported (not just an internal const) so ui/Settings.svelte's scroll-speed slider reads the
// same numbers instead of redeclaring its own copy — one source of truth for the official range.
export const MANIA_MAX_TIME_RANGE_MS = 11485
export const MANIA_SCROLL_SPEED_MIN = 1.0
export const MANIA_SCROLL_SPEED_MAX = 40.0
export const MANIA_SCROLL_SPEED_DEFAULT = 8.0
// Official DrawableManiaRuleset's TimeRange Bindable itself clamps to [1, MAX_TIME_RANGE] —
// wider (and with a much lower floor) than this file's previous self-invented [300, 4000], which
// silently clamped a ScrollSpeed=40 request back down to a slower effective rate. Kept as
// separate names from the MANIA_SCROLL_SPEED_* pair above since they clamp a different unit (ms of
// visible time) at a later stage of the pipeline.
const MIN_VISIBLE_MS = 1
const MAX_VISIBLE_MS = MANIA_MAX_TIME_RANGE_MS
// Gap between the judgement line and whichever playfield edge it sits against (bottom for 'down',
// top for 'up'). This IS an official constant after all: osu.Game.Rulesets.Mania/UI/Stage.cs's
// `HIT_TARGET_POSITION = 110`, applied by Components/HitPositionPaddedContainer.UpdateHitPosition()
// as `Padding = Direction == Up ? { Top = hitPosition } : { Bottom = hitPosition }` — i.e. exactly
// this "distance from the edge the notes scroll towards". It is expressed in official's own
// 1024x768 reference playfield (ManiaPlayfieldAdjustmentContainer's `TargetDrawSize = (1024, 768)`),
// so it is halved to our 512x384 playfield the same way every other 768-ref constant in this file
// is (see NOTE_HEIGHT / the ManiaModHidden block): 110 * 0.5 = 55.
//
// The previous self-invented 20 put the judgement line at 364/384 = 94.8% of the playfield height
// instead of official's 658/768 = 85.7%. On every aspect ratio wider than 4:3 the mania stage is
// height-limited, so the playfield is exactly the window height and that 94.8% landed the receptor
// row *underneath* the bottom-centre HUD band — measured at 1600x900: judgement line y=853 with
// HitErrorBar.svelte's strip at y=834..848 and .progress-dock at y=871..888 painted straight across
// the receptors and the last stretch of note travel. At 55 the line lands at y=771, clear of both.
// (It also restores the official scroll travel distance: 329/384 = 85.7%, matching 658/768.)
const JUDGEMENT_LINE_MARGIN = 55

// --- Column colours ------------------------------------------------------------------------------
// DUOTONE + ACCENT — kept from the previous pass because the underlying interaction argument is
// sound regardless of which hues fill it in:
//
//  * A column's colour is the only channel that can tell a player *which finger* a note belongs to,
//    and that information is strictly alternating (index/middle/ring across the hand, mirrored
//    around the centre). A strict A/B alternation with one distinct accent for the special (centre/
//    "scratch") column encodes the layout exactly and is instantly parseable in peripheral vision.
//  * Two hues also means the whole stage can be one high-contrast pair on near-black, which is what
//    makes a flat (gradient-free) design read as designed rather than as unfinished — six
//    mid-saturation hues at 100% fill do not sit together as a system; two do.
//
// Hue SOURCE, round 3 revision — the round-2 table (still describing the DUOTONE+ACCENT structure
// above, which stays) picked `--accent` for the A columns and `--violet` for the B columns on the
// theory that a token with "no other semantic claim on it elsewhere in the app" was a safe borrow.
// An independent review disagreed with the RESULT even though it agreed with the reasoning: violet
// next to electric blue, filling most of the playfield at full saturation, is a hue PAIRING that
// still doesn't exist anywhere else on screen (violet appears elsewhere, e.g. the editor, but never
// paired with blue like this), so the stage still read as its own disconnected colour language rather
// than a part of app.css's own cool blue-black system. This table now stays inside ONE hue instead of
// pairing two: `--accent` for the A columns, `--accent-deep` (app.css's own darker step of the exact
// same blue, already used for pressed/active chrome elsewhere) for the B columns — the two read as
// bright/dim variants of one signature colour, not as two different colours, so "which finger" is
// still legible (brightness alternates) without introducing a hue no other screen pairs with blue.
// The single special/scratch column keeps a colour distinct from the regular columns (it needs one —
// it is a structurally different key), but that colour is now `--amber`, this project's own existing
// warning/edit-action semantic accent, used the way the review's own suggestion #4 asks for: "a small
// amount of an existing semantic colour as a garnish", not a new saturated hue invented for mania.
// One column out of 4-10 being amber reads as exactly that — a garnish — not a colour field.
//
// Still deliberately NOT routed through `skin.getComboColour()`: that cycles through all 8 of std's
// colours per-object in beatmap order, which has no mania structure (which finger plays which
// column) to encode against. `SkinSource` also exposes no per-column mania colour lookup (no
// ColumnColours equivalent) — a known simplification — so an imported .osk's own mania colours still
// can't be read and every play uses this palette.
const COLUMN_ACCENT = 0x3d9dff // app.css --accent
const COLUMN_ACCENT_DEEP = 0x1c6fd0 // app.css --accent-deep
const COLUMN_SPECIAL = 0xf5b544 // app.css --amber

function maniaColumnColour(column: number, isSpecial: boolean): number {
  if (isSpecial) return COLUMN_SPECIAL
  return column % 2 === 0 ? COLUMN_ACCENT : COLUMN_ACCENT_DEEP
}

// --- Stage surface -------------------------------------------------------------------------------
// The stage is a dark PANEL, not a set of translucent column washes over whatever the beatmap
// background happens to be. That single change does more for note contrast than any note-shape
// tweak: notes are drawn at 100% of a saturated accent, so they only read as bold if the surface
// under them is genuinely near-black rather than an unpredictable photograph.
//
// Round-3 revision — the panel is no longer a single flat-alpha rect. An independent review of
// round 2 called it out correctly: a hard-edged, fully opaque rectangle sitting on top of
// GameplayScreen's own shared `.backdrop` (the deep-blue-gradient + drifting-band texture every
// other ruleset's playfield floats directly over, background fully visible through the whole
// canvas) reads as a boxed-in iframe widget rather than as gameplay content belonging to the same
// screen. std/taiko/catch never draw a background rect at all — their hit objects sit directly on
// the shared backdrop. Mania still needs *some* controlled-contrast surface (a saturated note tint
// over a busy photographic background reads as noise, and unlike std's circles a mania note has no
// std-style approach-circle/combo-colour redundancy to fall back on), so the panel stays, but its
// edges now FADE rather than cut: a vertical FillGradient fades the panel in from the spawn-side
// edge (PANEL_FADE_IN_FRAC of its own height) instead of starting fully opaque at row 0, and a
// PANEL_FEATHER_PX-wide horizontal gradient strip on each side bleeds the panel's own colour back
// out to fully transparent past stageLeft/stageLeft+stageWidth — the backdrop's own gradient+bands
// show straight through that feather, so the stage's left/right boundary (by far the most visible
// edge during normal letterboxed play, per the review's own screenshots) reads as a soft glow the
// columns sit inside rather than a ruled boundary. Peak alpha is also down from the previous 0.9
// (see STAGE_PANEL_ALPHA) — the backdrop is already near-black, so a slightly translucent panel
// still gives notes their contrast floor while letting a trace of the backdrop's own blue-black
// hue and band texture tint through even at the panel's darkest point, instead of being a
// perfectly flat, disconnected black distinct from anything else on screen.
const STAGE_PANEL_COLOUR = 0x04060b
const STAGE_PANEL_ALPHA = 0.7
/** Fraction of the panel's own height (measured from its spawn-side edge) the vertical fade-in
 *  gradient spans before reaching full STAGE_PANEL_ALPHA. Kept low — this is a brief "the surface
 *  emerges from the backdrop" cue at the one edge of the panel that sits farthest from the
 *  judgement line, not a wash across the whole column (notes still need a near-black floor for
 *  most of their fall). */
const PANEL_FADE_IN_FRAC = 0.1
/** Width (px) of the soft horizontal feather bled out past each side of the stage panel — replaces
 *  what used to be a hard vertical edge with a gradient back to fully transparent, so the shared
 *  backdrop (deep-blue gradient + drifting bands, see this section's own doc) shows through
 *  smoothly right up to where the columns themselves begin, instead of stopping dead at a ruled
 *  line. */
const PANEL_FEATHER_PX = 34
// A per-column hue wash used to live here (COLUMN_TINT_DARKEN/COLUMN_TINT_ALPHA, a translucent fill
// of the column's own accent across the FULL panel height) — gone, see buildStaticStage()'s own doc
// for why: colour belongs to the notes/landing-zone/receptor/feedback, not to 384px of empty scrolling
// space, and COLUMN_GAP's hairline already separates adjacent columns without it.
/** Hard hairline gap between adjacent columns, showing the black panel through. Structure via
 *  NEGATIVE SPACE rather than via drawn separator lines — mania readability advice is explicitly
 *  "no useless stage lines", and a gap costs nothing to look at while still cutting the stage into
 *  countable columns. */
const COLUMN_GAP = 1
/** Height of the "landing zone" — a flat, hard-edged band of the column's own colour sitting against
 *  the judgement line. It gives the composition a floor (without it, columns just run off the edge
 *  of the screen) and it is the surface the press feedback lights up, so the brightening stays local
 *  to where the player is looking instead of washing the whole column. */
const LANDING_ZONE_HEIGHT = 48
const LANDING_ZONE_DARKEN = 0.66
const LANDING_ZONE_ALPHA = 0.5
/** The same band, pre-drawn at a much lighter value and revealed by alpha on press (see update()).
 *  Two stacked flat fills rather than one animated colour: Graphics geometry stays baked, only
 *  `.alpha` moves per frame. */
const LANDING_ZONE_ACTIVE_DARKEN = 0.3
const LANDING_ZONE_ACTIVE_ALPHA = 0.92

// --- Key-press visual feedback -------------------------------------------------------------------
// A press is expressed the way flat interfaces express a button press — an ink/geometry change, not
// "more light": no additive wash anywhere in this cluster. Three simultaneous, non-luminous cues:
//   1. the receptor SOCKET switches from hollow outline to solid fill (an ink change, not a
//      brightness change — visible in peripheral vision and over a bright background);
//   2. the socket TRAVELS, compressing into the judgement line by RECEPTOR_TRAVEL px, so the key
//      physically moves the way a key does;
//   3. the judgement line THICKENS locally over that column, and the landing-zone band steps up to
//      its lighter pre-baked value.
// None of the three is a fade-to-white, so none of them can bloom. Timings: a fast attack (snappy,
// reads as an immediate response to the keystroke) followed by a slower settle back toward a resting
// mid-value — the general "quick in, slow out" shape most tactile UI feedback uses, tuned by feel.
const PRESS_FLASH_MS = 50
const PRESS_SETTLE_MS = 250
const PRESS_SETTLE_ALPHA = 0.5
const RELEASE_FADE_MS = 250 // backgroundOverlay.FadeTo(0, 250, OutQuint)

/** Receptor socket height at rest. */
const RECEPTOR_HEIGHT = 24
/** How far (px) the socket compresses into the judgement line at full press intensity. Its
 *  line-facing edge stays pinned — only the outer edge moves — so the socket's mouth never leaves
 *  the line the notes are being judged against. */
const RECEPTOR_TRAVEL = 4
const RECEPTOR_IDLE_ALPHA = 0.8
const RECEPTOR_PRESSED_ALPHA = 1
/** The judgement line: one continuous, flat, near-white bar spanning the whole stage, drawn as a
 *  single Sprite rather than per column. It is the stage's architectural datum — the one horizontal
 *  every note edge and every socket mouth is measured against — and breaking it into per-column
 *  segments (as before) made it read as decoration on each column instead. */
const JUDGEMENT_LINE_HEIGHT = 2
const JUDGEMENT_LINE_COLOUR = 0xeef3ff
const JUDGEMENT_LINE_ALPHA = 0.9
/** Per-column segment stacked on the datum, revealed on press: the line locally grows to this
 *  thickness. Pure geometry — a thicker bar, not a brighter one. */
const JUDGEMENT_LINE_ACTIVE_HEIGHT = 6
/** Width (px) tapered to fully transparent at each end of the judgement-line datum (see its own doc
 *  a few lines up) — round 2 drew it edge-to-edge with hard square ends flush against the stage
 *  panel's own former hard corners, which an independent review read as a "thick white bar sealing
 *  the bottom" of a boxed-in playfield. Small relative to a column's own width (columns.ts's layout
 *  puts every column comfortably above 100px even at the max 10-key count), so it only softens the
 *  line under the outer few px of the leftmost/rightmost column's own receptor rather than
 *  meaningfully dimming the datum where a real hit is judged. */
const JUDGEMENT_LINE_TAPER_PX = 16

// --- Judgement-line ambient glow — the mania stage's own share of this project's site-wide "the UI
// breathes with the music" rule (ui/beatSync.svelte.ts's doc comment: "节奏游戏的静态界面等同于失败的
// 界面"), the same rule modes/osu/renderer.ts's kiai wash and modes/taiko/TaikoRuleset.ts's kiai wash
// already answer to. This is a THIRD independent local re-derivation of that beat-phase math (see
// maniaBeatStateAt()'s own doc for why it's a local copy rather than a shared import — same reasoning
// osu/gameplayObjects.ts's beatStateAt() already documents for its own copy), driven off this
// gameplay session's actual beatmap timing points rather than a fixed idle period. Reuses the same
// `lighting` texture/asset the hit-explosion glow already shares with std (see ManiaExplosionVisual's
// own doc) — one big, additive, near-imperceptible radial wash straddling the judgement line, scaled
// non-uniformly to a wide, short band that fits a mania stage's own narrow/short shape (std's kiai
// wash is a full-playfield circle; a literal same-size circle here would blow past the stage edges —
// the shape follows this mode's own playfield geometry, the colour/curve/ceiling stay shared). Kept
// at the same "you have to go looking for it" alpha ceiling std/taiko's own kiai washes use: nearly
// invisible in a normal play, and that's by design, not a bug — this doesn't turn it up "so it's
// actually visible".
const LINE_GLOW_BASE_ALPHA = 0.04
const LINE_GLOW_PULSE_ALPHA = 0.06
/** Kiai amplitude multiplier — the same "kiai sections pulse harder" behaviour beatSync.svelte.ts's
 *  own `scale()` helper applies (×1.6 there) and std/taiko's own kiai washes apply by fading a
 *  same-shaped wash fully in rather than leaving it at idle amplitude. */
const LINE_GLOW_KIAI_MULT = 1.8
/** Colour: this project's own signature accent blue, the same hex every mode's kiai/ambient wash
 *  already answers to (see this section's own header) — not a new mania-specific hue. */
const LINE_GLOW_COLOUR = 0x3d9dff
/** Band size as a multiple of the stage width / NOTE_HEIGHT — wide enough to cover the stage, short
 *  enough to stay a "line" glow rather than washing the whole playfield the way std's own kiai wash
 *  covers its whole circular playfield. */
const LINE_GLOW_WIDTH_SCALE = 1.15
const LINE_GLOW_HEIGHT_SCALE = 5.5

/** Beat-pulse decay curve — `Math.exp(-4.2 * phase)`, byte-for-byte the same shape ui/beatSync.svelte.ts,
 *  GameplayScreen.svelte's updateBeat() and osu/gameplayObjects.ts's beatStateAt() all use, so every
 *  mode's UI and every mode's own playfield agree on "where the beat is" even though (per this
 *  project's own established convention — see beatStateAt()'s doc comment) each context re-derives it
 *  locally rather than importing a shared function across a mode/UI boundary. */
function maniaBeatPulse(phase: number): number {
  return Math.exp(-4.2 * phase)
}

const STAGE_BAR_WIDTH = 2
/** Stage-frame side bars — a flat, NORMAL-blended hairline sitting INSIDE the panel's own
 *  PANEL_FEATHER_PX soft edge (not a second, separately hard boundary drawn on top of it) rather
 *  than the additive glowing gradient strip they used to be. Low: at 0.22 on a 4:3/square window
 *  (where the stage is letterboxed up the most) the two bars read as bright grey rails flanking the
 *  stage, which is one more thing competing with the judgement line for "brightest fixed element".
 *  Dropped further for round 3 — now that the panel edge itself is a soft feather rather than a
 *  hard cut (see this file's "Stage surface" section), a bar at the old 0.14 sat inside that glow
 *  as its own small hard-edged line, reinstating exactly the "ruled boundary" look the feather was
 *  added to remove; 0.08 keeps it as a barely-there inner accent instead. */
const STAGE_BAR_ALPHA = 0.08
/** How far the stage panel (and every column band on it) is allowed to overshoot PAST the judgement
 *  line, i.e. the thickness of the "lip" under the line. The panel deliberately does NOT run to the
 *  playfield edge: JUDGEMENT_LINE_MARGIN keeps the line 55px clear of that edge so the receptors
 *  aren't buried under the HUD, and filling those 55px with near-black panel just produced a wide
 *  dead shelf below the line that made the stage look unfinished (the whole judgement cluster —
 *  landing zone, socket, shockwave — lives on the *approach* side of the line, so there is nothing
 *  down there to host). Ending the panel a few px past the line instead gives the stage a deliberate
 *  bottom edge and lets the HUD strip below it read as separate furniture. */
const STAGE_SKIRT = 6

// --- Hit explosion -------------------------------------------------------------------------------
// A restrained two-part hit reaction: a crisp outline shockwave (`frame` + `bar`, both NORMAL-blended)
// plus exactly ONE additive glow (`glow`), never a large/long/saturated additive wash — that was
// specifically what an earlier pass's glow was pulled for. `glow` reuses this project's own shared
// `lighting` sprite/texture (also used by std's own hit-lighting) at a much shorter duration and
// lower ceiling than std's own burst (see GLOW_FADE_MS/GLOW_PEAK_ALPHA/GLOW_SCALE below) — cross-mode
// asset reuse for batching/consistency, not a copy of any official effect.
//
// SHOCKWAVE FRAME (`frame`): the receptor's own small-radius rounded-rect silhouette (EXPLOSION_
// FRAME_RADIUS — same corner language as the note/receptor fills, see textureLibrary.ts's osu!mania
// section), drawn as an outline only, scaling outward from the judgement line and fading; plus a hard
// white bar (`bar`) on the line that stretches sideways and snaps out. Outlines expanding into empty
// space are how flat design shows impact — the eye reads the *motion* of a crisp edge, and because
// the shape is hollow it never obscures the notes still falling behind it.
const EXPLOSION_MS = 200
/** Outline colour: the column accent pushed most of the way to white so the shockwave reads as
 *  energy rather than as another note. */
const EXPLOSION_FRAME_TO_WHITE = 0.55
const EXPLOSION_FRAME_STROKE = 2
/** Corner radius of the shockwave outline — matches MANIA_CORNER's small-rounded-rect proportion in
 *  textureLibrary.ts (not a stadium/pill radius): the shockwave is the receptor's own silhouette
 *  scaling outward, so it needs to actually look like the receptor rather than degrade into a plain
 *  rounded pill the moment it's redrawn as Graphics instead of a Sprite. */
const EXPLOSION_FRAME_RADIUS = 5
/** How much bigger the frame gets over its lifetime (1.0 = the receptor's own size at spawn). Kept
 *  modest so the shockwave stays legibly INSIDE its own column: a burst that visibly overruns into
 *  the neighbouring columns reads as an error at high note density. */
const EXPLOSION_FRAME_GROWTH = 0.3
const EXPLOSION_BAR_HEIGHT = 4
const EXPLOSION_BAR_GROWTH = 0.2
/** Additive glow (`ManiaExplosionVisual.glow`) fade duration — much shorter than a single std hit's
 *  own burst because mania judges notes far more often than std hits circles: a dense stream can fire
 *  several explosions per second in one column, and a slower fade would visibly stack into a
 *  continuous glowing wash rather than read as discrete hits. Shortening the *duration* (not the
 *  falloff shape — that stays the shared `lighting` texture's own steep radial curve) is what keeps
 *  the glow restrained at mania's event rate. */
const GLOW_FADE_MS = 220
/** Peak additive alpha — kept low because this fires far more often than std's own equivalent burst;
 *  overlapping bursts at mania stream density sum their alpha, so a lower ceiling keeps that sum from
 *  reading as sustained bloom. */
const GLOW_PEAK_ALPHA = 0.5
/** Glow sprite diameter as a multiple of the column's own on-screen width — deliberately small so the
 *  glow stays legible INSIDE its own column instead of washing into its neighbours, same constraint
 *  EXPLOSION_FRAME_GROWTH already had to respect. */
const GLOW_SCALE = 1.7

// --- Judgement popup (mirrors modes/osu/renderer.ts's JudgementVisual; official Stage.cs's
// `judgements` JudgementContainer<DrawableManiaJudgement>, simplified to plain pooled text — no
// skin texture backs a full mania judgement-piece animation here) ----------------------------------
// Shortened from 500ms: on a 4K stage at any real density four numbers are on screen at once for most
// of a map, and at half a second each they never clear. A judgement is a confirmation you catch in
// peripheral vision — it only has to survive long enough to be caught.
const JUDGEMENT_POPUP_MS = 340
const JUDGEMENT_POPUP_POP_MS = 80
/** Base drift distance — miss spawns at 1.6× this (see spawnJudgementPopup), std's own
 *  "miss is the one judgement that visibly displaces" rule (docs section 4.3). */
const JUDGEMENT_POPUP_DRIFT_PX = 10
/** Per-tier alpha ceiling now lives in MANIA_JUDGEMENT_STYLE's own peakAlpha (std's "worse judgement
 *  reads more opaque" rule) rather than one flat constant for every tier. */
/** Gap between the judgement line and where a judgement number pops — clear of the ENTIRE landing
 *  zone, not just of the receptor socket. The landing zone, the socket and the line are the cues the
 *  player is actually reading in that strip; a number dropped on top of them buries all three. */
const JUDGEMENT_POPUP_CLEARANCE = LANDING_ZONE_HEIGHT + 10

// --- Hold-note "being held" pulse. A held note gets a brightness pulse; this is now the ONLY
// "you're holding this" cue a hold note carries. It used to sit on top of a form change (the ribbon
// widening to the full cap width, since-removed HOLD_SPINE_RATIO) that did most of the work, but that
// width difference between "holding" and "not holding" was also part of what made a hold read as
// stitched-together blocks rather than one rod (textureLibrary.ts's osu!mania section header, round
// seven) — a hold's width is now constant regardless of holding state, so the pulse alone had to pick
// up the full signalling job, hence the deeper range below. Not a real tween loop — this file has
// none — just a per-frame sine sampled off timeMs directly, see positionVisual()'s note.holding
// branch. -------------------------------------------------------------------------------------------
const HOLD_PULSE_PERIOD_MS = 440
/** How dark the pulse's trough gets. Deepened from round six's 0.85 (back when this was a secondary
 *  cue riding on top of a width change) now that it is the note's only "currently held" signal — needs
 *  to read clearly on its own, not just as a faint liveliness flicker. */
const HOLD_PULSE_MIN_ALPHA = 0.6

// --- Hidden mod (official: osu.Game.Rulesets.Mania/Mods/ManiaModHidden.cs's Coverage bindable +
// UI/PlayfieldCoveringWrapper.cs's cover geometry). Official masks each column's hit-object
// container behind a Container/blend-mode cover; this file has no separate masking layer, so it's
// ported as a straight per-note alpha fade instead (see hiddenCoveragePx()/positionVisual()'s
// hiddenEnabled branch) — same visible result (invisible once within Coverage px of the judgement
// line, fading linearly in over the next GRADIENT_FRACTION-of-playfield px), computed from where the
// note's own leading edge already sits rather than a second render pass. Coverage/gradient constants
// are official's own px values in its 768px-reference playfield — halved (×0.5, i.e. multiplied
// against our own PLAYFIELD_HEIGHT=384 directly) the same way every other 768-ref constant in this
// file is (see NOTE_HEIGHT's doc above). Official additionally zeroes Coverage during breaks
// (`isBreakTime.Value ? 0 : ...`) — not ported: this ruleset has no break-period concept at all, so
// coverage just tracks combo unconditionally.
const MANIA_HIDDEN_REFERENCE_HEIGHT = 768 // ManiaModHidden.reference_playfield_height
const MANIA_HIDDEN_MIN_COVERAGE = 160 // ManiaModHidden.MIN_COVERAGE
const MANIA_HIDDEN_MAX_COVERAGE = 400 // ManiaModHidden.MAX_COVERAGE
const MANIA_HIDDEN_COVERAGE_PER_COMBO = 0.5 // ManiaModHidden.coverage_increase_per_combo
/** PlayfieldCoveringWrapper's `gradient.Height = 0.25f` — the fade band's own height, as a fraction
 *  of the reference playfield height, sitting immediately beyond the solid-covered region. */
const MANIA_HIDDEN_GRADIENT_FRACTION = 0.25

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

/** Index of the last point in an ascending-by-`.time` array at or before `timeMs`, or -1 if none —
 *  shared shape by maniaBeatStateAt()'s two lookups (own local copy of the same binary search
 *  taiko's isKiaiActive()/osu's beatStateAt() each carry, per this project's established
 *  "each context re-derives it locally" convention across a mode-module boundary). */
function lastTimingPointAtOrBefore(points: readonly TimingPoint[], timeMs: number): number {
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
  return idx
}

/** Quintic ease-out, 0..1 in, 0..1 out — this file's own choice of curve for every press/release
 *  transform above (a fast attack that tapers hard near the end, matching PRESS_FLASH_MS's "snappy
 *  attack, slow settle" description). Clamps its own input so a backwards time jump (replay seek)
 *  can't produce a NaN/negative alpha. */
function outQuint(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return 1 - Math.pow(1 - c, 5)
}

function channelsOf(colour: number): { r: number; g: number; b: number } {
  return { r: (colour >> 16) & 0xff, g: (colour >> 8) & 0xff, b: colour & 0xff }
}

/** Linear RGB interpolation between two 0xRRGGBB colours — used for the hit explosion's
 *  accent-toward-white blend. */
function mixColour(a: number, b: number, t: number): number {
  const ca = channelsOf(a)
  const cb = channelsOf(b)
  const r = Math.round(ca.r + (cb.r - ca.r) * t)
  const g = Math.round(ca.g + (cb.g - ca.g) * t)
  const bl = Math.round(ca.b + (cb.b - ca.b) * t)
  return (r << 16) | (g << 8) | bl
}

/** Multiplies each channel toward black. `amount` 0..1: 0 = unchanged, 1 = black. */
function darkenColour(colour: number, amount: number): number {
  const { r, g, b } = channelsOf(colour)
  const k = 1 - clamp(amount, 0, 1)
  return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k)
}

/** RGBA CSS colour string for `hex` at `alpha` (0-1) — FillGradient's colorStops take CSS colour
 *  strings, not the packed-int + separate-alpha pixi.js normally accepts elsewhere in this file.
 *  Local copy of the same helper modes/osu/renderer.ts and modes/taiko/TaikoRuleset.ts each already
 *  carry their own — this project's established convention of re-deriving small cross-mode-file
 *  utilities locally rather than importing across a mode boundary (see maniaBeatPulse's own doc). */
function hexToRgbaString(hex: number, alpha: number): string {
  return `rgba(${(hex >> 16) & 0xff},${(hex >> 8) & 0xff},${hex & 0xff},${alpha})`
}

// NOTE — the note/receptor `.tint` correction factor that used to live here (`noteTint()`, dividing
// the desired colour by the base texture's own near-white 0xdfe7ff) is gone, and deliberately so.
// Every mania FILL piece in the default skin is authored on a PURE WHITE base (see
// skin/default/textureLibrary.ts's mania header), which makes `tint = the column colour` exact, and
// — more importantly — makes any opacity authored inside a fill texture an exact, predictable value
// step of that same colour (the hold body's cross-section ramp is always the same fraction of the
// accent at the same point across its width, on every column). With a near-white-but-not-white base
// neither of those held: the correction had to clamp per channel, so a saturated colour came out
// hue-shifted, and an in-texture value came out unpredictable. OVERLAY pieces (the ring/keyline/
// highlight layered on top of a fill — see ManiaNoteVisual's own doc) are also authored white but
// left deliberately UNtinted, the same way std's hitcircleOverlayTexture is. A tinted Sprite still
// shares one base texture per part across all columns, so batching is unchanged. `lightenColour`/
// `rgbaString` went with the old correction factor — nothing on the stage needs a whitened-per-column
// tint or a CSS-string fill any more, every fill is `{ color, alpha }`.

/** Positions a top-left-anchored (anchor 0,0) note-piece Sprite so it occupies the pixel rect
 *  [x, topY]–[x+w, topY+h], scaling the shared base texture to that size (never touching its
 *  aspect-preserving batch-ability — every column's piece is the same base texture at a different
 *  scale/tint). `flipV` mirrors the sprite vertically in place (used so a cap's overlay highlight —
 *  authored hugging one edge, see maniaPillOverlayMarkup's doc — keeps facing the same physical side
 *  of the note across both scroll directions): with anchor (0,0) a negative y-scale draws upward from
 *  the anchor, so the anchor is moved to the rect's bottom edge to keep the occupied rect unchanged.
 *  Only ever nudges transform — no per-frame geometry rebuild. */
function placePiece(spr: Sprite, x: number, topY: number, w: number, h: number, flipV: boolean): void {
  const orig = spr.texture.orig
  const fw = orig.width || 1
  const fh = orig.height || 1
  spr.x = x
  spr.scale.x = w / fw
  spr.scale.y = (flipV ? -h : h) / fh
  spr.y = flipV ? topY + h : topY
}

export class ManiaRuleset implements ModeRuleset {
  readonly id = 'mania' as const

  private readonly options: ManiaRulesetOptions

  private loaded = false
  private columnCount = 0
  private windows: ManiaHitWindows | null = null
  private hitEvents: HitEvent[] = []
  /** The loaded beatmap's own timing points, kept only for the judgement-line ambient glow's
   *  kiai/beat-pulse lookup (maniaBeatStateAt()) — nothing judgement-related reads this. */
  private timingPoints: TimingPoint[] = []
  /** Uninherited (red-line) points only, filtered once per loadBeatmap so maniaBeatStateAt()'s
   *  binary search over it every frame doesn't re-filter `timingPoints` each time — same perf
   *  reasoning osu/gameplayObjects.ts's own uninheritedPointsOf() cache documents. */
  private uninheritedPoints: TimingPoint[] = []
  private hitWindowsMs: Partial<Record<JudgementResult, number>> = {}

  /** Green-line SV integral for the loaded beatmap (scrollSegments.ts — PARITY.md #9); rebuilt
   *  every loadBeatmap(), read every update() to convert real ms into the virtual-time axis that
   *  spawn threshold and on-screen position (but never judgement) run on. */
  private scrollSegments: ScrollSegment[] = []

  private notes: ManiaNoteState[] = []
  private columnNotes: ManiaNoteState[][] = []
  private columnCursor: number[] = []
  private spawnIndex = 0
  /** Notes currently spawned and holding a pooled sprite; compacted in place (swap-pop), never reallocated. */
  private active: ManiaNoteState[] = []

  private scoreProcessor: ManiaScoreProcessor | null = null
  private healthProcessor: ManiaHealthProcessor | null = null

  // --- Visual (on-screen) column layout — narrow, centred stage; see columns.ts's
  // computeManiaColumnLayout doc for why this is a separate concern from the FORMAT x-encoding
  // (columns.ts's columnWidth()/xToColumn(), untouched, still a uniform 512/columnCount split).
  /** Note sprite rendering x = columnEdgeLeft + COLUMN_PADDING. */
  private columnLeft: number[] = []
  /** Raw column left edge (no COLUMN_PADDING inset) — background/glow/hint-line/receptor/explosion
   *  all span the *full* column width, unlike the note sprite which insets by COLUMN_PADDING. */
  private columnEdgeLeft: number[] = []
  /** Per-column on-screen width (official COLUMN_WIDTH/SPECIAL_COLUMN_WIDTH ratio) — narrower for
   *  isSpecial columns. */
  private columnVisualWidth: number[] = []
  /** Note sprite width per column = columnVisualWidth - COLUMN_PADDING*2. */
  private noteWidths: number[] = []
  /** Left edge / width of the whole centred stage (all columns) — stage border bars hug these. */
  private stageLeft = 0
  private stageWidth = 0

  private columnColours: number[] = []
  /** Odd-key-count middle ("scratch") column — see columns.ts's isSpecialColumn doc. */
  private isSpecial: boolean[] = []
  private scrollDirection: 'up' | 'down' = 'down'
  private judgementLineY = PLAYFIELD_HEIGHT - JUDGEMENT_LINE_MARGIN
  private pixelsPerMs = 1
  private leadTimeMs = MANIA_MAX_TIME_RANGE_MS / MANIA_SCROLL_SPEED_DEFAULT
  /** Resolved once per loadBeatmap from `options.mods` — see hiddenCoveragePx()/positionVisual()'s
   *  ManiaModHidden port. */
  private hiddenEnabled = false

  // --- Key-press visual state (receptor-key sprite, column glow, judgement line + its halo) — see
  // the constants block above (Judgement-key visuals) for the shapes this drives, and applyInput()/
  // pressIntensity() for how it's read/written. All indexed by column, all rebuilt in loadBeatmap().
  private pressed: boolean[] = []
  private lastPressTime: number[] = []
  private lastReleaseTime: number[] = []
  private releaseStartIntensity: number[] = []
  /** Receptor socket per column — `mania-key{col}` (idle outline) / `mania-key{col}D` (pressed solid)
   *  texture, tinted this column's colour. update()'s key-press loop swaps its texture AND drives its
   *  travel/compression (see the key-press constants block). */
  private keySprites: Sprite[] = []
  /** Landing-zone band per column, pre-drawn at its lighter "active" value; `.alpha` rides
   *  pressIntensity(). The dimmer resting band underneath it is static and not kept in a field. */
  private landingZoneActive: Graphics[] = []
  /** Per-column thickening segment stacked on the continuous judgement-line datum. */
  private hintLine: Sprite[] = []
  /** Ambient "breathing" glow straddling the judgement line — see the LINE_GLOW_* constants' own doc. */
  private lineGlow: Sprite | null = null
  /** Stage left/right frame bars — `mania-stage-left`/`-right` Sprites, index 0/1 respectively (each
   *  requests its own element name — see loadStageTextures()'s doc — though both resolve to the same
   *  base texture in the default skin, so the two bars still batch together there). Textures land
   *  asynchronously (loadStageTextures). */
  private stageBarSprites: Sprite[] = []
  /** GPU-backed gradient fills built once in buildStaticStage() for the stage panel's vertical
   *  fade-in and its two horizontal edge feathers (see the "Stage surface" section's own doc) —
   *  tracked so dispose() can explicitly `.destroy()` them, same as every other FillGradient this
   *  project builds (osu/renderer.ts's kiaiGradient/flashlightGradient): a FillGradient owns a GPU
   *  texture that outlives its own Graphics fill unless freed explicitly. */
  private stageGradients: FillGradient[] = []

  // --- Shared gameplay-object base textures (loadStageTextures) — ONE per note/key part across every
  // column; the per-column colour is applied as Sprite.tint, so all notes/keys stay batchable.
  // Start EMPTY and are swapped in when Assets.load resolves; positionVisual()/update() re-assign the
  // shared texture every frame (a same-reference no-op once loaded) so a note spawned before its
  // texture arrived heals automatically. `textureGen` guards a late Assets.load resolution from
  // writing into a since-disposed/reloaded stage.
  private noteHeadTex: Texture = Texture.EMPTY
  /** A hold's head cap specifically (`mania-note{col}H`) — requested separately from noteHeadTex (the
   *  no-suffix lookup a tap note uses) so a
   *  real imported skin with genuinely distinct tap/hold-head art renders correctly; the default skin
   *  happens to resolve both to the same bytes (see loadStageTextures()'s doc), so this costs nothing
   *  extra there. Falls back to noteHeadTex if unset (skin/element absent) via positionVisual()'s own
   *  `|| this.noteHeadTex`. */
  private noteHoldHeadTex: Texture = Texture.EMPTY
  private noteBodyTex: Texture = Texture.EMPTY
  /** Untinted rim overlay for a hold's stretched body (`mania-note{col}L-overlay`) — round-2 addition,
   *  see ManiaNoteVisual's bodyOverlay field / maniaHoldBodyOverlayTexture's own doc. */
  private noteBodyOverlayTex: Texture = Texture.EMPTY
  private noteTailTex: Texture = Texture.EMPTY
  /** Untinted ring/keyline/highlight overlay for a head/tap cap (`mania-note{col}-overlay`) — see
   *  ManiaNoteVisual's own doc for the std-aligned fill/overlay split. Shared by tap and hold heads
   *  the same way noteHeadTex itself is (both request the SAME base note shape). */
  private noteHeadOverlayTex: Texture = Texture.EMPTY
  /** Untinted overlay for a hold's tail cap (`mania-note{col}T-overlay`). Requested separately from
   *  noteHeadOverlayTex for the same reason noteHoldHeadTex is requested separately from noteHeadTex
   *  — a real imported skin could supply genuinely distinct art per role even though this default
   *  skin's own generator returns identical bytes for both. */
  private noteTailOverlayTex: Texture = Texture.EMPTY
  private keyUpTex: Texture = Texture.EMPTY
  private keyDownTex: Texture = Texture.EMPTY
  /** std's own hit-lighting texture (`lighting`, textureLibrary.ts's lightingTexture), reused
   *  verbatim for the hit-explosion glow — see ManiaExplosionVisual's own doc. */
  private lightingTex: Texture = Texture.EMPTY
  private textureGen = 0

  private playfield: Container | null = null
  private notesLayer: Container | null = null
  private visualPool: ObjectPool<ManiaNoteVisual> | null = null

  private explosionLayer: Container | null = null
  private explosionPool: ObjectPool<ManiaExplosionVisual> | null = null
  private activeExplosions: ManiaExplosionVisual[] = []

  private judgementLayer: Container | null = null
  private judgementPool: ObjectPool<ManiaJudgementVisual> | null = null
  private activeJudgements: ManiaJudgementVisual[] = []

  constructor(options: ManiaRulesetOptions = {}) {
    this.options = options
  }

  loadBeatmap(beatmap: Beatmap, stage: Container): void {
    this.dispose()

    // The beatmap's default bank is no longer cached here: SamplePlayer now resolves bank /
    // sampleIndex / volume per object from the governing SampleControlPoint (docs/AUDIO.md §1.7),
    // with beatmap.general.sampleSet as the last fallback inside it. Caching a single bank at load
    // time is exactly the bug that made every mapper's hitsound arrangement inert (硬伤 #4).
    this.options.samplePlayer?.setBeatmap(beatmap)
    this.timingPoints = beatmap.timingPoints
    this.uninheritedPoints = beatmap.timingPoints.filter((p) => p.uninherited)
    this.columnCount = csToColumnCount(beatmap.difficulty.circleSize)
    this.windows = computeManiaHitWindows(beatmap.difficulty.overallDifficulty, {
      classic: this.options.classicHitWindows ?? false,
      totalMultiplier: (this.options.speedMultiplier ?? 1) / (this.options.difficultyMultiplier ?? 1),
    })
    this.hitEvents = []
    // All six mania tiers are scorable except miss — deliberately excluded, see
    // ScoreState.hitWindowsMs's own doc.
    this.hitWindowsMs = {
      perfect: this.windows.perfect,
      great: this.windows.great,
      good: this.windows.good,
      ok: this.windows.ok,
      meh: this.windows.meh,
    }

    // Visual (on-screen) column layout — narrow, centred, official COLUMN_WIDTH/SPECIAL_COLUMN_WIDTH
    // ratios (columns.ts's computeManiaColumnLayout). NOT columns.ts's columnWidth()/xToColumn(),
    // which stay a uniform 512/columnCount split forever — that's the beatmap FORMAT's x-encoding
    // convention (shared with the mania editor's own note-placement math) and must never change;
    // this is the separate "how wide/where does a column render" concern.
    this.isSpecial = Array.from({ length: this.columnCount }, (_, c) => isSpecialColumn(c, this.columnCount))
    const layout = computeManiaColumnLayout(this.columnCount)
    this.columnEdgeLeft = layout.left
    this.columnVisualWidth = layout.width
    this.stageLeft = layout.stageLeft
    this.stageWidth = layout.stageWidth
    this.columnLeft = layout.left.map((x) => x + COLUMN_PADDING)
    this.noteWidths = layout.width.map((w) => Math.max(1, w - COLUMN_PADDING * 2))
    // Always this file's own duotone+accent palette, regardless of options.skin — see that constants
    // block's own doc for the design argument, and for why mania column colour deliberately never
    // routes through skin.getComboColour().
    this.columnColours = Array.from({ length: this.columnCount }, (_, c) => maniaColumnColour(c, this.isSpecial[c]))

    // Key-press visual state — see the field block's doc comment. Rebuilt fresh per column count
    // (columnCount can change beatmap to beatmap); lastPressTime/lastReleaseTime start at -Infinity
    // so pressIntensity() reads a clean "never pressed, never released" 0 before the first input.
    this.pressed = new Array(this.columnCount).fill(false)
    this.lastPressTime = new Array(this.columnCount).fill(-Infinity)
    this.lastReleaseTime = new Array(this.columnCount).fill(-Infinity)
    this.releaseStartIntensity = new Array(this.columnCount).fill(0)

    this.scrollDirection = this.options.scrollDirection ?? 'down'
    this.judgementLineY = this.scrollDirection === 'up'
      ? JUDGEMENT_LINE_MARGIN
      : PLAYFIELD_HEIGHT - JUDGEMENT_LINE_MARGIN
    this.hiddenEnabled = (this.options.mods ?? []).includes('HD')

    // Official: ComputeScrollTime(scrollSpeed) = MAX_TIME_RANGE / scrollSpeed. NOT divided by the
    // beatmap's base SliderMultiplier (this file used to do that — a verified bug, not a
    // simplification: DrawableManiaRuleset.load() forces every control point's Velocity to 1 and
    // folds SliderMultiplier into BaseBeatLength in a way that exactly cancels the base scrolling
    // ruleset's own SliderMultiplier division, so SliderMultiplier has zero net effect on mania
    // scroll speed — see scrollSegments.ts's header for the full citation chain).
    const scrollSpeed = clamp(
      this.options.scrollSpeed ?? MANIA_SCROLL_SPEED_DEFAULT,
      MANIA_SCROLL_SPEED_MIN,
      MANIA_SCROLL_SPEED_MAX,
    )
    const targetTimeRangeMs = MANIA_MAX_TIME_RANGE_MS / scrollSpeed
    const visibleMs = clamp(targetTimeRangeMs, MIN_VISIBLE_MS, MAX_VISIBLE_MS)
    // Travel distance in px between the judgement line and the playfield edge notes spawn from:
    // 'down' spawns at y=0 and travels judgementLineY px toward the line; 'up' spawns at
    // y=PLAYFIELD_HEIGHT and travels (PLAYFIELD_HEIGHT - judgementLineY) px. Computed from
    // judgementLineY rather than assumed-equal so this stays correct even if JUDGEMENT_LINE_MARGIN
    // is ever split into two independent per-direction margins.
    const travelPx = this.scrollDirection === 'up' ? PLAYFIELD_HEIGHT - this.judgementLineY : this.judgementLineY
    this.pixelsPerMs = travelPx / visibleMs
    this.leadTimeMs = visibleMs

    this.scrollSegments = buildScrollSegments(beatmap)
    this.notes = this.buildNotes(beatmap.hitObjects)
    this.columnNotes = Array.from({ length: this.columnCount }, () => [] as ManiaNoteState[])
    for (const note of this.notes) this.columnNotes[note.column].push(note)
    this.columnCursor = new Array(this.columnCount).fill(0)

    const totalJudgements = this.notes.reduce((sum, n) => sum + (n.kind === 'hold' ? 2 : 1), 0)
    this.scoreProcessor = new ManiaScoreProcessor(totalJudgements)
    this.healthProcessor = new ManiaHealthProcessor(beatmap.difficulty.hpDrainRate)

    this.spawnIndex = 0
    this.active = []

    this.playfield = new Container()
    stage.addChild(this.playfield)
    this.buildStaticStage()
    this.loadStageTextures()

    // Top-left anchor on all three piece Sprites regardless of scroll direction — positionVisual()
    // computes each piece's top-left y (and per-frame width/height/scale, including the tail's
    // vertical flip) explicitly for both 'down' and 'up', so nothing here relies on anchor to flip
    // which corner (x,y) refers to. Release resets the alpha/tint/flip state a positionVisual() run
    // will otherwise inherit from whichever note last used this pooled visual; geometry itself is
    // re-derived every frame from the note's own times so no stale-geometry reset is needed.
    this.visualPool = new ObjectPool<ManiaNoteVisual>(
      () => new ManiaNoteVisual(),
      (v) => {
        v.container.visible = false
        v.container.alpha = 1 // undo the hold-pulse/Hidden-fade alpha modulation (positionVisual())
        v.head.tint = 0xffffff
        v.body.tint = 0xffffff
        v.tail.tint = 0xffffff
        v.bodyOverlay.visible = false
        // Undo the up-scroll cap flips. The overlay Sprites are never tinted (see ManiaNoteVisual's
        // own doc) so only their flip needs undoing here, same as their fill counterparts.
        v.head.scale.y = Math.abs(v.head.scale.y)
        v.tail.scale.y = Math.abs(v.tail.scale.y)
        v.headOverlay.scale.y = Math.abs(v.headOverlay.scale.y)
        v.tailOverlay.scale.y = Math.abs(v.tailOverlay.scale.y)
        v.container.parent?.removeChild(v.container)
      },
    )

    this.explosionPool = new ObjectPool<ManiaExplosionVisual>(
      () => new ManiaExplosionVisual(),
      (v) => { v.container.alpha = 1; v.frame.scale.set(1); v.bar.scale.set(1); v.glow.alpha = 0; v.glow.visible = false },
    )
    this.activeExplosions = []

    this.judgementPool = new ObjectPool<ManiaJudgementVisual>(
      () => new ManiaJudgementVisual(),
      (v) => { v.container.alpha = 1; v.container.scale.set(1); v.container.rotation = 0 },
    )
    this.activeJudgements = []

    this.loaded = true
  }

  private buildNotes(hitObjects: HitObject[]): ManiaNoteState[] {
    const notes: ManiaNoteState[] = []
    for (const obj of hitObjects) {
      if (obj.kind === 'circle') {
        const virtualStartMs = virtualTimeAt(this.scrollSegments, obj.time)
        notes.push({
          column: xToColumn(obj.x, this.columnCount),
          kind: 'tap',
          startTime: obj.time,
          endTime: obj.time,
          virtualStartMs,
          virtualEndMs: virtualStartMs,
          headJudged: false,
          tailJudged: false,
          holding: false,
          headHit: false,
          holdBroken: false,
          visual: null,
          hitSound: obj.hitSound,
          samples: obj.samples,
        })
      } else if (obj.kind === 'maniaHold') {
        notes.push({
          column: xToColumn(obj.x, this.columnCount),
          kind: 'hold',
          startTime: obj.time,
          endTime: obj.endTime,
          virtualStartMs: virtualTimeAt(this.scrollSegments, obj.time),
          virtualEndMs: virtualTimeAt(this.scrollSegments, obj.endTime),
          headJudged: false,
          tailJudged: false,
          holding: false,
          headHit: false,
          holdBroken: false,
          visual: null,
          hitSound: obj.hitSound,
          samples: obj.samples,
        })
      }
      // sliders/spinners are not valid mania hit objects; silently skipped rather than crashing.
    }
    notes.sort((a, b) => a.startTime - b.startTime)
    return notes
  }

  /** Bottom-to-top: the solid stage panel, per-column hue wash, landing-zone band (resting + the
   *  alpha-driven active copy), stage edge hairlines, the receptor sockets, the judgement-line datum
   *  and its per-column thickening segments, the note layer, then the two event-driven overlay layers
   *  (explosions above notes, judgement popups above everything — official Column.cs proxies its hit
   *  explosions into TopLevelContainer for exactly this reason: a burst has to read as sitting *on*
   *  the note it just consumed). Everything is built once here; the skin-texture Sprites (sockets,
   *  stage bars) are created EMPTY and filled asynchronously by loadStageTextures().
   *
   *  Every fill in this method is NORMAL-blended (no additive layer anywhere in the stage's static
   *  geometry) and every one of them but the stage panel itself is still a FLAT, single-value fill —
   *  depth mostly comes from stacking discrete values of one hue (panel → landing zone → note) and
   *  from hard gaps between them, not from ramps. The one exception is the panel's own edges (see
   *  the "Stage surface" section's own doc): those went from a flat fill to a small set of
   *  FillGradients specifically to remove the hard-cut "boxed-in iframe" look an independent review
   *  called out, not as a reversal of the flat-fill philosophy generally. */
  /** Top edge (px) of the stage panel and of every column band drawn on it. For down-scroll the panel
   *  starts at the spawn edge (y=0) and ends STAGE_SKIRT px below the judgement line; for up-scroll it
   *  is mirrored, starting STAGE_SKIRT px above the line. See STAGE_SKIRT's own doc. */
  private stagePanelTop(): number {
    return this.scrollDirection === 'up' ? Math.max(0, this.judgementLineY - STAGE_SKIRT) : 0
  }

  private stagePanelHeight(): number {
    return this.scrollDirection === 'up'
      ? PLAYFIELD_HEIGHT - this.stagePanelTop()
      : Math.min(PLAYFIELD_HEIGHT, this.judgementLineY + STAGE_SKIRT)
  }

  private buildStaticStage(): void {
    if (!this.playfield) return
    const up = this.scrollDirection === 'up'

    // 1. The stage panel: a near-black slab behind every column. Notes are drawn at 100% of a
    // saturated accent, and that only reads as bold over a surface we control — over a raw beatmap
    // background it reads as whatever that photo happens to be.
    // It spans from the spawn edge to STAGE_SKIRT px past the judgement line, not the whole playfield
    // — see STAGE_SKIRT's own doc.
    //
    // Round 3: no longer a single flat-alpha rect. See this file's "Stage surface" section for the
    // full argument — in short, a hard-edged opaque rectangle sitting on top of GameplayScreen's own
    // shared `.backdrop` (every other ruleset's playfield floats directly over it, fully visible)
    // read as a boxed-in widget rather than as this screen's own content. Three FillGradients replace
    // the flat fill: a vertical one fades the panel in from its spawn-side edge instead of starting
    // opaque at row 0, and two horizontal ones (`leftFeather`/`rightFeather`) bleed the same colour
    // back out to fully transparent PANEL_FEATHER_PX past each side of the stage, so the backdrop's
    // own gradient+bands show through smoothly right up to the columns instead of stopping at a
    // ruled line. All three gradients are tracked in `stageGradients` for explicit disposal.
    const panelTop = this.stagePanelTop()
    const panelHeight = this.stagePanelHeight()
    const opaque = hexToRgbaString(STAGE_PANEL_COLOUR, STAGE_PANEL_ALPHA)
    const clear = hexToRgbaString(STAGE_PANEL_COLOUR, 0)

    const panelGradient = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      // Local coordinates run top(0)->bottom(1) of the filled rect regardless of scroll direction, so
      // which end is the "spawn" edge (the one that fades in) flips with `up` — see stagePanelTop()'s
      // own doc for which physical edge that is in each direction.
      colorStops: up
        ? [
            { offset: 0, color: opaque },
            { offset: 1 - PANEL_FADE_IN_FRAC, color: opaque },
            { offset: 1, color: clear },
          ]
        : [
            { offset: 0, color: clear },
            { offset: PANEL_FADE_IN_FRAC, color: opaque },
            { offset: 1, color: opaque },
          ],
    })
    const panel = new Graphics()
    panel.rect(this.stageLeft, panelTop, this.stageWidth, panelHeight).fill(panelGradient)
    this.playfield.addChild(panel)

    const leftFeatherGradient = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      colorStops: [
        { offset: 0, color: clear },
        { offset: 1, color: opaque },
      ],
    })
    const leftFeather = new Graphics()
    leftFeather.rect(this.stageLeft - PANEL_FEATHER_PX, panelTop, PANEL_FEATHER_PX, panelHeight).fill(leftFeatherGradient)
    this.playfield.addChild(leftFeather)

    const rightFeatherGradient = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      colorStops: [
        { offset: 0, color: opaque },
        { offset: 1, color: clear },
      ],
    })
    const rightFeather = new Graphics()
    rightFeather.rect(this.stageLeft + this.stageWidth, panelTop, PANEL_FEATHER_PX, panelHeight).fill(rightFeatherGradient)
    this.playfield.addChild(rightFeather)

    this.stageGradients = [panelGradient, leftFeatherGradient, rightFeatherGradient]

    // 2. Landing zone. Each column is inset by COLUMN_GAP so the panel shows through as a hairline
    // between neighbours (negative-space separators — see COLUMN_GAP's doc). Positions/widths come
    // from columnEdgeLeft/columnVisualWidth (the narrow official-ratio layout, columns.ts's
    // computeManiaColumnLayout) — NOT a uniform PLAYFIELD_WIDTH/columnCount split. The landing zone is
    // the flat band against the judgement line; its lighter "active" copy is stacked directly on top
    // at alpha 0 and revealed by pressIntensity() in update().
    //
    // Round four also painted a per-column hue wash across the FULL panel height here (top of the
    // stage to the judgement line) — a permanent, saturated colour stripe running the whole column,
    // every frame, at rest. An independent design review flagged it as the single biggest thing
    // fighting the app's own "near-black surfaces, colour only where it's meaningful" identity (no
    // other screen in this app — main menu, song select, std/taiko's own playfield — paints a large
    // static saturated colour field; even std's own combo colours only ever appear ON an object, glowing,
    // never as a background fill) and, functionally, redundant: COLUMN_GAP's hairline already separates
    // adjacent columns via negative space, so the wash bought no legibility a plain near-black panel
    // didn't already have. Removed outright rather than merely dimmed — colour on this stage now lives
    // exactly where the review's own suggestion #3 says it should: the notes themselves, the landing
    // zone (LOCAL to the 48px against the line, not the whole column), the receptor tint and the
    // press/hit feedback, every one of which is inherently transient or spatially small, never a
    // permanent full-height field.
    const zoneY = up ? this.judgementLineY : this.judgementLineY - LANDING_ZONE_HEIGHT
    this.landingZoneActive = []
    for (let c = 0; c < this.columnCount; c++) {
      const x = this.columnEdgeLeft[c] + COLUMN_GAP
      const w = Math.max(1, this.columnVisualWidth[c] - COLUMN_GAP * 2)
      const colour = this.columnColours[c]

      const zone = new Graphics()
      zone.rect(x, zoneY, w, LANDING_ZONE_HEIGHT).fill({ color: darkenColour(colour, LANDING_ZONE_DARKEN), alpha: LANDING_ZONE_ALPHA })
      this.playfield.addChild(zone)

      const zoneActive = new Graphics()
      zoneActive.rect(x, zoneY, w, LANDING_ZONE_HEIGHT).fill({ color: darkenColour(colour, LANDING_ZONE_ACTIVE_DARKEN), alpha: LANDING_ZONE_ACTIVE_ALPHA })
      zoneActive.alpha = 0
      this.playfield.addChild(zoneActive)
      this.landingZoneActive.push(zoneActive)
    }

    // 3. Stage edge hairlines — official Stage's left/right frame (`mania-stage-left`/`-right`),
    // hugging the narrow centred stage (stageLeft/stageWidth) rather than the full 512-wide playfield
    // edges. Each side requests its own element name (loadStageTextures) rather than sharing one
    // lookup — the default skin resolves both to the same bar image (so they still batch together
    // there), but an imported skin supplying genuinely distinct left/right art renders correctly too.
    // NORMAL blend at a low alpha: these delineate the panel's edge, they are not a light source
    // (they used to be additive, i.e. glow). Created EMPTY here, sized once Assets.load resolves.
    this.stageBarSprites = []
    const leftBar = new Sprite()
    leftBar.position.set(this.stageLeft - STAGE_BAR_WIDTH, panelTop)
    leftBar.alpha = STAGE_BAR_ALPHA
    this.playfield.addChild(leftBar)
    this.stageBarSprites.push(leftBar)

    const rightBar = new Sprite()
    rightBar.position.set(this.stageLeft + this.stageWidth, panelTop)
    rightBar.alpha = STAGE_BAR_ALPHA
    this.playfield.addChild(rightBar)
    this.stageBarSprites.push(rightBar)

    // 3.5. Ambient judgement-line glow — see the LINE_GLOW_* constants' own doc. Drawn before (i.e.
    // visually beneath) the receptors/datum/notes so their own crisp edges always read on top of it,
    // the same "glow at the bottom of the stack" rule ManiaExplosionVisual's own doc already argues
    // for. EMPTY texture until loadStageTextures()'s 'lighting' load resolves — invisible, not an
    // error, until then (same pattern as the receptor/note textures beside it).
    // Sized in loadStageTextures()'s 'lighting' callback, not here: Sprite width/height setters divide
    // by the texture's own pixel size, and this Sprite starts on Texture.EMPTY (0×0) until that async
    // load resolves — same reason the stage-bar Sprites just above defer their own width/height to
    // their load callbacks instead of setting them at creation time.
    const glowY = up ? this.judgementLineY : this.judgementLineY - JUDGEMENT_LINE_HEIGHT
    const lineGlow = new Sprite()
    lineGlow.anchor.set(0.5)
    lineGlow.blendMode = 'add'
    lineGlow.tint = LINE_GLOW_COLOUR
    lineGlow.alpha = LINE_GLOW_BASE_ALPHA
    lineGlow.position.set(this.stageLeft + this.stageWidth / 2, glowY)
    this.playfield.addChild(lineGlow)
    this.lineGlow = lineGlow

    // 4. Receptor sockets — `mania-key{col}` (hollow outline) / `mania-key{col}D` (solid), swapped on
    // press, tinted this column's colour. Texture assignment/sizing happens in update() once Assets.load resolves (and
    // every frame after, since the socket also travels); here it's just tinted and parented.
    this.keySprites = []
    for (let c = 0; c < this.columnCount; c++) {
      const key = new Sprite()
      key.anchor.set(0, 0)
      // Base textures are authored pure white now, so the tint IS the column colour, uncorrected.
      key.tint = this.columnColours[c]
      key.alpha = RECEPTOR_IDLE_ALPHA
      this.playfield.addChild(key)
      this.keySprites.push(key)
    }

    // 5. The judgement-line datum — ONE continuous bar across the whole stage, not per column, so it
    // reads as the single horizontal everything on the stage is measured against. Deliberately the
    // same untinted near-white as the notes' leading rails: at the moment of a hit the two coincide
    // and become one line. Drawn as a Graphics + horizontal FillGradient (not a flat Sprite fill any
    // more) so its two ends taper to transparent over JUDGEMENT_LINE_TAPER_PX instead of terminating
    // in a hard square corner flush with the stage panel's own edge — see that constant's own doc.
    const hintY = up ? this.judgementLineY : this.judgementLineY - JUDGEMENT_LINE_HEIGHT
    const lineColour = hexToRgbaString(JUDGEMENT_LINE_COLOUR, JUDGEMENT_LINE_ALPHA)
    const lineClear = hexToRgbaString(JUDGEMENT_LINE_COLOUR, 0)
    const taperFrac = Math.min(0.45, JUDGEMENT_LINE_TAPER_PX / this.stageWidth)
    const datumGradient = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      colorStops: [
        { offset: 0, color: lineClear },
        { offset: taperFrac, color: lineColour },
        { offset: 1 - taperFrac, color: lineColour },
        { offset: 1, color: lineClear },
      ],
    })
    const datum = new Graphics()
    datum.rect(this.stageLeft, hintY, this.stageWidth, JUDGEMENT_LINE_HEIGHT).fill(datumGradient)
    this.playfield.addChild(datum)
    this.stageGradients.push(datumGradient)

    // 6. Per-column thickening segments stacked on the datum — alpha 0 at rest, revealed on press so
    // the line grows locally from JUDGEMENT_LINE_HEIGHT to JUDGEMENT_LINE_ACTIVE_HEIGHT under the key
    // being held. A geometry change, not a brightness change.
    const activeY = up ? this.judgementLineY : this.judgementLineY - JUDGEMENT_LINE_ACTIVE_HEIGHT
    this.hintLine = []
    for (let c = 0; c < this.columnCount; c++) {
      const seg = new Sprite(Texture.WHITE)
      seg.tint = JUDGEMENT_LINE_COLOUR
      seg.alpha = 0
      seg.position.set(this.columnEdgeLeft[c] + COLUMN_GAP, activeY)
      seg.width = Math.max(1, this.columnVisualWidth[c] - COLUMN_GAP * 2)
      seg.height = JUDGEMENT_LINE_ACTIVE_HEIGHT
      this.playfield.addChild(seg)
      this.hintLine.push(seg)
    }

    this.notesLayer = new Container()
    // Clip note rendering to the narrow stage rect (stageLeft..stageLeft+stageWidth horizontally,
    // the full playfield height vertically) — a plain rectangle Graphics mask, which pixi.js resolves
    // to a cheap geometry clip (StencilMask just flags the mask shape non-renderable and hands its
    // bounds to the mask pipe — no filter/blur pass, see this method's own doc for why nothing here
    // uses filters at all). Defensive correctness net, not the actual fix for notes rendering outside
    // the stage: that was hideVisual() stopping a HIT note from continuing to scroll past the
    // judgement line in the first place (see its own doc) — this mask only catches whatever's left
    // (a lingering MISS during its DESPAWN_BUFFER_MS window, primarily) and guarantees it can never
    // paint outside the stage regardless.
    const notesMask = new Graphics()
    notesMask.rect(this.stageLeft, 0, this.stageWidth, PLAYFIELD_HEIGHT).fill(0xffffff)
    this.notesLayer.addChild(notesMask)
    this.notesLayer.mask = notesMask
    this.playfield.addChild(this.notesLayer)

    // Hit explosions render above notes (official proxies them into TopLevelContainer for the same
    // reason); judgement popups render above everything, including explosions, so they stay legible.
    this.explosionLayer = new Container()
    this.playfield.addChild(this.explosionLayer)

    this.judgementLayer = new Container()
    this.playfield.addChild(this.judgementLayer)
  }

  /** Kicks off the async `Assets.load()` for every gameplay-object base texture this stage needs —
   *  ONE per note/key part (column "1" is requested as the neutral base; the per-column colour is
   *  applied as `.tint`, so all notes/keys share these base textures and batch). Results land into
   *  the shared-texture fields (positionVisual()/update() re-read them every frame, so a note spawned
   *  before its texture arrived heals as soon as it does). `textureGen` (bumped by every dispose())
   *  discards a resolution that arrives after this stage was torn down or reloaded. All names go
   *  through the skin's own forgiving matcher (resolveTexture.ts); a null URL (skin absent / element
   *  unmatched) simply leaves that field EMPTY — the corresponding Sprites render nothing rather than
   *  crashing. Tap notes and a hold's head cap, and the left/right stage bars, each request their own
   *  element name ('mania-note{col}' vs '-{col}H'; 'mania-stage-left' vs '-right') rather
   *  than sharing one lookup — the *default* skin happens to resolve every one of those pairs to
   *  identical bytes (resolveTexture.ts's matchMania/matchStage), so this costs nothing extra here,
   *  but a real imported skin (LoadedSkin.ts) can supply genuinely distinct art per name and this
   *  stays correct for that case instead of silently reusing one side's/role's image for both. */
  private loadStageTextures(): void {
    const skin = this.options.skin
    const gen = this.textureGen
    const load = (name: string, assign: (tex: Texture) => void): void => {
      const url = skin?.getTextureUrl(name)
      if (!url) return
      Assets.load(url)
        .then((tex: Texture) => { if (gen === this.textureGen) assign(tex) })
        .catch(() => {})
    }
    load('mania-note1', (t) => { this.noteHeadTex = t })
    load('mania-note1H', (t) => { this.noteHoldHeadTex = t })
    load('mania-note1L', (t) => { this.noteBodyTex = t })
    load('mania-note1T', (t) => { this.noteTailTex = t })
    load('mania-note1-overlay', (t) => { this.noteHeadOverlayTex = t })
    load('mania-note1L-overlay', (t) => { this.noteBodyOverlayTex = t })
    load('mania-note1T-overlay', (t) => { this.noteTailOverlayTex = t })
    load('mania-key1', (t) => { this.keyUpTex = t })
    load('mania-key1D', (t) => { this.keyDownTex = t })
    load('lighting', (t) => {
      this.lightingTex = t
      if (this.lineGlow) {
        this.lineGlow.texture = t
        this.lineGlow.width = this.stageWidth * LINE_GLOW_WIDTH_SCALE
        this.lineGlow.height = NOTE_HEIGHT * LINE_GLOW_HEIGHT_SCALE
      }
    })
    load('mania-stage-left', (t) => {
      const left = this.stageBarSprites[0]
      if (left) { left.texture = t; left.width = STAGE_BAR_WIDTH; left.height = this.stagePanelHeight() }
    })
    load('mania-stage-right', (t) => {
      const right = this.stageBarSprites[1]
      if (right) { right.texture = t; right.width = STAGE_BAR_WIDTH; right.height = this.stagePanelHeight() }
    })
  }

  /** 0..1 "how lit up is this column right now" — drives the column glow's alpha and the hint
   *  line's brightening (PRESS_FLASH_MS/PRESS_SETTLE_MS/RELEASE_FADE_MS — see the constants block's
   *  own doc). Runs on the same real-timeMs domain
   *  lastPressTime/lastReleaseTime are recorded in (applyInput's event.timeMs) — this is pure
   *  cosmetics, not judgement, so which time axis it uses doesn't matter, but reusing the domain
   *  it's already recorded in avoids introducing a third clock for no reason. */
  private pressIntensity(column: number, timeMs: number): number {
    if (this.pressed[column]) {
      const dt = timeMs - this.lastPressTime[column]
      if (dt <= 0) return 1
      if (dt < PRESS_FLASH_MS) return outQuint(dt / PRESS_FLASH_MS)
      const t = clamp((dt - PRESS_FLASH_MS) / PRESS_SETTLE_MS, 0, 1)
      return 1 - (1 - PRESS_SETTLE_ALPHA) * outQuint(t)
    }
    const dt = timeMs - this.lastReleaseTime[column]
    if (dt >= RELEASE_FADE_MS) return 0
    return this.releaseStartIntensity[column] * (1 - outQuint(clamp(dt / RELEASE_FADE_MS, 0, 1)))
  }

  /** Official: HitObjectArea.Explosions only ever receives a *hit* result (Column.cs's OnNewResult
   *  gates on `result.IsHit`, i.e. never a miss) — see this method's two call sites below, both of
   *  which already guard on `result !== 'miss'`. */
  private spawnExplosion(column: number, timeMs: number): void {
    if (!this.explosionLayer || !this.explosionPool) return
    const colW = Math.max(1, this.columnVisualWidth[column] - COLUMN_GAP * 2)
    const accent = this.columnColours[column]
    const frameColour = mixColour(accent, 0xffffff, EXPLOSION_FRAME_TO_WHITE)
    // `dir` is the sign of the "away from the judgement line" axis in screen space (up the column for
    // down-scroll, down for up-scroll). The container's origin sits on the line at the column's
    // CENTRE — not its left edge — so scaling a child expands it symmetrically outward from the exact
    // point of impact, which is what makes the shockwave read as radiating rather than sliding. All
    // geometry is baked here at acquire; the steady-state tick only moves scale/alpha.
    const dir = this.scrollDirection === 'up' ? 1 : -1
    const v = this.explosionPool.acquire()

    // Outline of the receptor's own small-radius silhouette, stroke only, rescaled to this column's
    // actual receptor rect so the shockwave leaves the socket's exact outline behind (a rounded rect
    // at EXPLOSION_FRAME_RADIUS, same corner language as the receptor/note fills — not a stadium: see
    // that constant's own doc).
    const h = RECEPTOR_HEIGHT
    const halfW = colW / 2
    const r = Math.min(EXPLOSION_FRAME_RADIUS, halfW, h / 2)
    v.frame.clear()
      .roundRect(-halfW, Math.min(0, dir * h), colW, h, r)
      .stroke({ width: EXPLOSION_FRAME_STROKE, color: frameColour, alpha: 0.95 })

    // Hard white slab on the line itself — the "contact" mark. Stretches sideways past the column as
    // it snaps out, so a hit briefly punches through the column grid.
    v.bar.clear()
      .rect(-halfW, dir < 0 ? -EXPLOSION_BAR_HEIGHT : 0, colW, EXPLOSION_BAR_HEIGHT)
      .fill({ color: 0xffffff, alpha: 0.95 })

    // Additive glow — std's own `lighting` texture, column-tinted, sized off this column's own width
    // rather than the receptor height (see GLOW_SCALE's own doc). Skipped harmlessly if the texture
    // hasn't resolved yet (loadStageTextures is async).
    if (this.lightingTex !== Texture.EMPTY) {
      v.glow.texture = this.lightingTex
      v.glow.tint = accent
      const size = colW * GLOW_SCALE
      v.glow.width = size
      v.glow.height = size
      v.glow.visible = true
    } else {
      v.glow.visible = false
    }

    v.container.position.set(this.columnEdgeLeft[column] + this.columnVisualWidth[column] / 2, this.judgementLineY)
    v.container.alpha = 1
    v.frame.scale.set(1)
    v.frame.alpha = 1
    v.bar.scale.set(1)
    v.bar.alpha = 1
    v.glow.alpha = GLOW_PEAK_ALPHA
    v.bornAt = timeMs
    this.explosionLayer.addChild(v.container)
    this.activeExplosions.push(v)
  }

  private spawnJudgementPopup(column: number, result: JudgementResult, timeMs: number): void {
    if (!this.judgementLayer || !this.judgementPool) return
    const style = MANIA_JUDGEMENT_STYLE[result]
    const v = this.judgementPool.acquire()
    v.label.text = style.text
    v.label.style.fill = style.colour
    v.label.style.fontSize = style.size
    v.peakAlpha = style.peakAlpha
    // Miss drifts further and spins — std's own "miss is the one judgement that visibly displaces and
    // rotates, every other tier only scales" rule (docs section 4.3). Sign randomised so a run of
    // consecutive misses doesn't all kick the same way.
    const isMiss = result === 'miss'
    v.driftPx = isMiss ? JUDGEMENT_POPUP_DRIFT_PX * 1.6 : JUDGEMENT_POPUP_DRIFT_PX
    v.spin = isMiss ? (Math.random() < 0.5 ? -1 : 1) * 0.35 : 0
    // Clear of the whole judgement cluster, not sitting on it. Popping the number up right where the
    // receptor and the landing zone meet buries both cues the player is actually reading; parking it
    // just beyond the landing zone keeps that strip clean and still puts the number in the same glance.
    v.baseY = this.scrollDirection === 'up'
      ? this.judgementLineY + JUDGEMENT_POPUP_CLEARANCE
      : this.judgementLineY - JUDGEMENT_POPUP_CLEARANCE
    // Visual column centre (columnEdgeLeft/columnVisualWidth), not columns.ts's columnCenterX() —
    // that's the FORMAT x-encoding's centre, valid in the old uniform-width space, not the narrow
    // centred on-screen layout this popup actually renders in.
    const centreX = this.columnEdgeLeft[column] + this.columnVisualWidth[column] / 2
    v.container.position.set(centreX, v.baseY)
    v.popFrom = isMiss ? 1.6 : 1.2
    v.container.rotation = 0
    v.container.alpha = v.peakAlpha
    v.container.scale.set(v.popFrom)
    v.bornAt = timeMs
    this.judgementLayer.addChild(v.container)
    this.activeJudgements.push(v)
  }

  private tickExplosions(timeMs: number): void {
    if (!this.explosionLayer || !this.explosionPool) return
    for (let i = this.activeExplosions.length - 1; i >= 0; i--) {
      const v = this.activeExplosions[i]
      const elapsed = timeMs - v.bornAt
      const lifespan = Math.max(EXPLOSION_MS, GLOW_FADE_MS)
      if (!(elapsed < lifespan) || elapsed < 0) {
        this.explosionLayer.removeChild(v.container)
        this.explosionPool.release(v)
        this.activeExplosions[i] = this.activeExplosions[this.activeExplosions.length - 1]
        this.activeExplosions.pop()
        continue
      }
      const t = clamp(elapsed / EXPLOSION_MS, 0, 1)
      // The frame expands outward from the impact point over the full 200ms while fading on a
      // quadratic ease-out (fast at first, tapering — the shape FadeOutFromOne(DURATION, Easing.Out)
      // gives). A crisp edge travelling through empty space IS the whole effect, so it has to stay
      // legible for most of its life rather than vanishing instantly.
      //
      // Round-3 fix: this used to be `v.frame.scale.set(...)`, a UNIFORM scale — but the frame's
      // resting width already equals the column's own rendering width (spawnExplosion's `colW`), so
      // any uniform growth necessarily pushes the frame's left/right edges past the column gap into
      // both neighbours (confirmed visually: a real screenshot at PRESS_FLASH-era timing showed the
      // "shockwave" reading as a soft grey ellipse straddling two columns, not a receptor-shaped
      // outline — exactly the "overruns into neighbouring columns reads as an error" failure
      // EXPLOSION_FRAME_GROWTH's own doc already says was rejected once on the pre-this-file additive
      // version, just reintroduced here by an isotropic scale instead of an oversized glow). X stays
      // pinned at 1 (the frame's outline never leaves its own column); only Y grows, reading as the
      // rounded-rect outline stretching away from the point of impact along the note's own direction of travel —
      // still "an edge expanding into empty space", just anisotropic to respect the column's hard
      // width budget the way std's own hit circle (which has empty playfield on every side) never had
      // to.
      const remaining = 1 - t
      v.frame.scale.x = 1
      v.frame.scale.y = 1 + EXPLOSION_FRAME_GROWTH * outQuint(t)
      v.frame.alpha = remaining * remaining
      // The contact slab is the opposite: a hard snap. It stretches only sideways (the line it sits on
      // must not thicken) and is gone in the first third, so it reads as an instantaneous strike.
      v.bar.scale.x = 1 + EXPLOSION_BAR_GROWTH * outQuint(t)
      v.bar.alpha = Math.max(0, 1 - t * 3)

      // Additive glow fades on its own, longer-than-frame/bar timer (GLOW_FADE_MS) with a plain
      // linear ramp — the same shape std's own hit-lighting burst fades on (renderer.ts's
      // `BURST_PEAK_ALPHA * (1 - t)`), just over a shorter window (see GLOW_FADE_MS's own doc).
      const gt = clamp(elapsed / GLOW_FADE_MS, 0, 1)
      v.glow.alpha = GLOW_PEAK_ALPHA * (1 - gt)
    }
  }

  private tickJudgementPopups(timeMs: number): void {
    if (!this.judgementLayer || !this.judgementPool) return
    for (let i = this.activeJudgements.length - 1; i >= 0; i--) {
      const v = this.activeJudgements[i]
      const elapsed = timeMs - v.bornAt
      const t = elapsed / JUDGEMENT_POPUP_MS
      if (!(t < 1) || t < 0) {
        this.judgementLayer.removeChild(v.container)
        this.judgementPool.release(v)
        this.activeJudgements[i] = this.activeJudgements[this.activeJudgements.length - 1]
        this.activeJudgements.pop()
        continue
      }
      v.container.alpha = v.peakAlpha * (1 - t)
      // Drift away from the judgement line, whichever side of the stage it is on; miss additionally
      // rotates toward its spawn-time spin target (see spawnJudgementPopup's own doc).
      v.container.position.y = v.baseY + (this.scrollDirection === 'up' ? 1 : -1) * v.driftPx * t
      if (v.spin !== 0) v.container.rotation = v.spin * t
      const pop = clamp(elapsed / JUDGEMENT_POPUP_POP_MS, 0, 1)
      v.container.scale.set(v.popFrom - (v.popFrom - 1) * pop)
    }
  }

  /** Current kiai flag and beat pulse for the judgement-line ambient glow — see the LINE_GLOW_*
   *  constants' own doc for why this exists as a third independent local copy of the same formula
   *  ui/beatSync.svelte.ts / GameplayScreen.svelte / osu/gameplayObjects.ts's beatStateAt() each carry
   *  their own copy of, rather than a shared import. Binary search (this.timingPoints/
   *  this.uninheritedPoints are both ascending by construction — the beatmap parser's own guarantee)
   *  so a map with hundreds of green lines doesn't cost this a linear scan every frame, same fix
   *  taiko's own isKiaiActive()/osu's own beatStateAt() already apply to this identical lookup. */
  private maniaBeatStateAt(timeMs: number): { kiai: boolean; pulse: number } {
    const kiaiIdx = lastTimingPointAtOrBefore(this.timingPoints, timeMs)
    const kiai = kiaiIdx >= 0 ? this.timingPoints[kiaiIdx].kiai : false

    const redIdx = lastTimingPointAtOrBefore(this.uninheritedPoints, timeMs)
    const redLine = redIdx >= 0 ? this.uninheritedPoints[redIdx] : (this.uninheritedPoints[0] ?? null)
    if (!redLine || redLine.beatLength <= 0) return { kiai: false, pulse: 0 }
    const beatMs = redLine.beatLength
    const phase = (((timeMs - redLine.time) % beatMs) + beatMs) % beatMs / beatMs
    return { kiai, pulse: maniaBeatPulse(phase) }
  }

  update(timeMs: number): void {
    if (!this.loaded || !this.visualPool || !this.notesLayer) return

    // Real ms run through the green-line SV integral (scrollSegments.ts — PARITY.md #9). Spawn
    // threshold and on-screen position both read this; judgement below (applyAutoMiss,
    // handleKeyDown/Up) deliberately keeps using real `timeMs` / note.startTime / note.endTime —
    // SV must only ever change where a note is drawn, never when it's judged.
    const virtualNow = virtualTimeAt(this.scrollSegments, timeMs)

    // NOTE: spawnIndex/columnCursor only ever advance — this ruleset assumes monotonically
    // increasing time (live gameplay). Seeking backward (e.g. replay scrubbing) is not
    // supported here and would require an explicit rebuild; out of scope for this module.
    while (this.spawnIndex < this.notes.length && this.notes[this.spawnIndex].virtualStartMs - this.leadTimeMs <= virtualNow) {
      const note = this.notes[this.spawnIndex]
      const v = this.visualPool.acquire()
      v.container.visible = true
      // Per-column colour as a shared-base-texture tint — set once at spawn, not per frame;
      // positionVisual() assigns the shared textures + geometry below in this same update() call. The
      // three FILL pieces all carry the same tint so head/body/tail read as one note; the two OVERLAY
      // pieces are pointedly left untinted (Pixi's default 0xffffff tint) — see ManiaNoteVisual's own
      // doc for why that's the std-aligned "coloured fill + untinted white structural ring" split.
      const tint = this.columnColours[note.column]
      v.head.tint = tint
      v.body.tint = tint
      v.tail.tint = tint
      this.notesLayer.addChild(v.container)
      note.visual = v
      this.active.push(note)
      this.spawnIndex++
    }

    for (let i = 0; i < this.active.length; i++) {
      const note = this.active[i]
      // Once tailJudged, neither auto-miss check nor positioning has anything left to do for this
      // note — auto-miss's two branches both require a `!headJudged`/`!tailJudged` that's now
      // permanently false, and a hit note's visual is already gone (hideVisual(), below). Skipping
      // both outright (rather than relying on their own early-return guards) is a real perf win on
      // dense beatmaps: this loop runs over every still-`active` note every frame, and a judged note
      // can sit here for a while (DESPAWN_BUFFER_MS for a miss; even a hit note stays in `active`
      // until the removal check just below fires on the *next* frame).
      if (!note.tailJudged) this.applyAutoMiss(note, timeMs)
      // Body/edge position, hold-pulse alpha and Hidden's fade alpha are all computed together here
      // — see positionVisual()'s own doc for why they live in one place.
      if (note.visual) this.positionVisual(note, virtualNow, timeMs)

      if (note.tailJudged) {
        // Real ms, deliberately not virtualNow: DESPAWN_BUFFER_MS's own doc — MISS-only lingering
        // window. A hit note's visual is already null (hideVisual() ran at resolve time), so this
        // release is a no-op for it; the removal below fires on this very check for a hit, or once
        // the buffer elapses for a miss — either way, "not a full frame is spent here once it can be
        // helped" (this pass's dense-beatmap perf ask).
        if (note.visual && timeMs > note.endTime + DESPAWN_BUFFER_MS) {
          this.visualPool.release(note.visual)
          note.visual = null
        }
        if (!note.visual) {
          this.active[i] = this.active[this.active.length - 1]
          this.active.pop()
          i--
        }
      }
    }

    // Key-press visual feedback — three simultaneous non-luminous cues per column, all riding the
    // same continuous pressIntensity() curve (see that constants block for the design argument): the
    // socket switches hollow→solid and compresses into the line, the landing-zone band steps up to its
    // lighter value, and the judgement line thickens locally.
    const upScroll = this.scrollDirection === 'up'
    for (let c = 0; c < this.columnCount; c++) {
      const intensity = this.pressIntensity(c, timeMs)

      const key = this.keySprites[c]
      if (key) {
        // Idle↔pressed texture swap (hollow-outline vs solid-fill receptor, see maniaKeyTexture's own
        // doc). Both are authored on the same viewBox, so the placement below is valid across the
        // swap. EMPTY (pre-load) is skipped, so the socket simply isn't drawn until its texture
        // arrives rather than rendering at a bogus size.
        const tex = this.pressed[c] ? this.keyDownTex : this.keyUpTex
        if (tex !== Texture.EMPTY) {
          key.texture = tex
          // Travel: the socket's line-facing edge stays pinned to the judgement line while its outer
          // edge is pulled in by up to RECEPTOR_TRAVEL px, i.e. the key visibly depresses. Flipped for
          // up-scroll for the same reason a note cap flips (placePiece's own doc).
          const h = RECEPTOR_HEIGHT - RECEPTOR_TRAVEL * intensity
          const x = this.columnEdgeLeft[c] + COLUMN_GAP
          const w = Math.max(1, this.columnVisualWidth[c] - COLUMN_GAP * 2)
          placePiece(key, x, upScroll ? this.judgementLineY : this.judgementLineY - h, w, h, upScroll)
        }
        key.alpha = RECEPTOR_IDLE_ALPHA + intensity * (RECEPTOR_PRESSED_ALPHA - RECEPTOR_IDLE_ALPHA)
      }

      if (this.landingZoneActive[c]) this.landingZoneActive[c].alpha = intensity
      if (this.hintLine[c]) this.hintLine[c].alpha = intensity
    }

    // Ambient judgement-line glow — real beat pulse against the beatmap's own timing points (see
    // maniaBeatStateAt()'s own doc), amplified during kiai the same way beatSync.svelte.ts's own
    // scale() helper and std/taiko's own kiai washes react to it.
    if (this.lineGlow) {
      const beat = this.maniaBeatStateAt(timeMs)
      const mult = beat.kiai ? LINE_GLOW_KIAI_MULT : 1
      this.lineGlow.alpha = LINE_GLOW_BASE_ALPHA + LINE_GLOW_PULSE_ALPHA * beat.pulse * mult
    }

    this.tickExplosions(timeMs)
    this.tickJudgementPopups(timeMs)
  }

  /** Direction-aware note placement. `virtualNow` and `note.virtualStartMs`/`virtualEndMs` are real
   *  ms already run through the green-line SV integral (scrollSegments.ts — PARITY.md #9): the
   *  integral lives entirely in *which time values* get subtracted here, so the single
   *  `this.pixelsPerMs` scalar and the up/down sign flip below are both untouched — the y/height
   *  algebra that decides a note's leading/trailing edge is byte-for-byte the same as before the
   *  texture pass; only *what it positions* changed (three shared-texture Sprites instead of a
   *  Graphics bar). Taps show only the `head` cap + its `rail`; holds show `head` (near-line cap) +
   *  `body` (the stretched narrower ribbon) + `tail` (far wedge) + `rail`, following official legacy
   *  mania's three-piece layout. Also owns the visual's alpha
   *  (hold-pulse × Hidden-fade, see the method's tail); `timeMs` (real, not `virtualNow`) is only
   *  ever used for the pulse's sine. */
  private positionVisual(note: ManiaNoteState, virtualNow: number, timeMs: number): void {
    const v = note.visual
    if (!v) return
    const x = this.columnLeft[note.column]
    const w = this.noteWidths[note.column]
    const up = this.scrollDirection === 'up'

    // Pixel Y of the point that aligns with the judgement line exactly at note-virtual-time `t`.
    // 'down' is `judgementLineY - (t - virtualNow) * pixelsPerMs`; 'up' is the same shape with the
    // sign flipped, since a not-yet-due note renders on the far side of the line from the direction
    // it's travelling toward.
    const leadingEdge = (t: number): number =>
      up ? this.judgementLineY + (t - virtualNow) * this.pixelsPerMs : this.judgementLineY - (t - virtualNow) * this.pixelsPerMs

    // Shared base textures re-assigned every frame (a same-reference no-op once loaded, per pixi's
    // Sprite.texture setter) so a note spawned before its texture finished loading heals as soon as
    // it does — no per-note load token needed. A hold's head cap prefers its own HoldNoteHeadImage
    // texture (noteHoldHeadTex) but falls back to the tap NoteImage one (noteHeadTex) until/unless
    // the skin actually supplies a distinct 'mania-note{col}H' (see noteHoldHeadTex's own doc) —
    // never shows nothing just because the more specific request hasn't resolved yet. The overlay
    // has no such per-role variant to prefer (see noteHeadOverlayTex's own doc) — one texture for
    // both tap and hold heads.
    v.head.visible = true
    v.head.texture = note.kind === 'tap' ? this.noteHeadTex : (this.noteHoldHeadTex !== Texture.EMPTY ? this.noteHoldHeadTex : this.noteHeadTex)
    v.headOverlay.visible = this.noteHeadOverlayTex !== Texture.EMPTY
    v.headOverlay.texture = this.noteHeadOverlayTex

    // Head/tail fills are each rounded on only their own true outer end (asymmetric — see
    // maniaNoteTexture's own doc) and their overlay traces that same single end (capsuleEndOutline);
    // both are still symmetric LEFT-RIGHT, so this default skin's own art has no "this side is the
    // front" cue left to flip at all on that axis, and `capFlip` stays a no-op for it exactly like
    // before. Kept (rather than deleted) purely so a real imported skin supplying genuinely
    // directional head/tail art via the same element names still orients correctly for both scroll
    // directions.
    const capFlip = up
    // A hold's body/tail render at the SAME width as its head (round seven — see this file's own
    // header comment above NOTE_HEIGHT and textureLibrary.ts's osu!mania section for the full
    // writeup), so there is no ribbon/spine to size separately any more; `spineW`/`spineX` are kept as
    // named locals only because every placePiece() call below already expects an (x, w) pair, not
    // because they still differ from the note's own (x, w).
    const spineW = w
    const spineX = x

    let headEdge: number
    if (note.kind === 'tap') {
      v.body.visible = false
      v.bodyOverlay.visible = false
      v.tail.visible = false
      v.tailOverlay.visible = false
      headEdge = leadingEdge(note.virtualStartMs)
      // 'down': headEdge is the bottom (leading) edge, cap occupies [headEdge-NOTE_HEIGHT, headEdge].
      // 'up': headEdge is the top edge, cap occupies [headEdge, headEdge+NOTE_HEIGHT].
      placePiece(v.head, x, up ? headEdge : headEdge - NOTE_HEIGHT, w, NOTE_HEIGHT, capFlip)
      placePiece(v.headOverlay, x, up ? headEdge : headEdge - NOTE_HEIGHT, w, NOTE_HEIGHT, capFlip)
    } else {
      v.body.visible = true
      v.bodyOverlay.visible = this.noteBodyOverlayTex !== Texture.EMPTY
      v.tail.visible = true
      v.tailOverlay.visible = this.noteTailOverlayTex !== Texture.EMPTY
      v.body.texture = this.noteBodyTex
      v.bodyOverlay.texture = this.noteBodyOverlayTex
      v.tail.texture = this.noteTailTex
      v.tailOverlay.texture = this.noteTailOverlayTex
      headEdge = note.holding ? this.judgementLineY : leadingEdge(note.virtualStartMs)
      const tailEdge = leadingEdge(note.virtualEndMs)
      // Minimum-length clamp so a zero/near-zero hold still reads as a bar rather than collapsing.
      const spanLen = Math.max(NOTE_HEIGHT, Math.abs(headEdge - tailEdge))
      // The body spans the hold end to end at the note's own full width and the caps are simply drawn
      // over it, flush at the same width/X (round seven — see this file's own header above
      // NOTE_HEIGHT): the body's fill is the same flat colour as the caps and its own left/right edge
      // lines share their exact on-screen X and thickness with the caps' (textureLibrary.ts's own
      // MANIA_NOTE_VIEW_W doc), so wherever a cap covers it there is nothing visually different
      // underneath, and where it doesn't (the true body-only stretch) the note simply continues as the
      // same rod. `bodyOverlay` (its own untinted white rim, see ManiaNoteVisual's own doc) always
      // tracks `body`'s exact rect one-for-one.
      const top = up ? headEdge : headEdge - spanLen
      placePiece(v.body, spineX, top, spineW, spanLen, false)
      placePiece(v.bodyOverlay, spineX, top, spineW, spanLen, false)
      if (up) {
        // Near end = top (headEdge), far end = bottom (headEdge + spanLen).
        placePiece(v.head, x, headEdge, w, NOTE_HEIGHT, capFlip)
        placePiece(v.headOverlay, x, headEdge, w, NOTE_HEIGHT, capFlip)
        placePiece(v.tail, spineX, headEdge + spanLen - NOTE_HEIGHT, spineW, NOTE_HEIGHT, capFlip)
        placePiece(v.tailOverlay, spineX, headEdge + spanLen - NOTE_HEIGHT, spineW, NOTE_HEIGHT, capFlip)
      } else {
        // Near end = bottom (headEdge), far end = top (headEdge - spanLen).
        placePiece(v.head, x, headEdge - NOTE_HEIGHT, w, NOTE_HEIGHT, capFlip)
        placePiece(v.headOverlay, x, headEdge - NOTE_HEIGHT, w, NOTE_HEIGHT, capFlip)
        placePiece(v.tail, spineX, top, spineW, NOTE_HEIGHT, capFlip)
        placePiece(v.tailOverlay, spineX, top, spineW, NOTE_HEIGHT, capFlip)
      }
    }

    // Hold-note "being held" pulse — a brightness pulse for as long as the note is actively held;
    // this file has no tween loop, so it's sampled directly off timeMs with a sine (see
    // HOLD_PULSE_PERIOD_MS's doc comment — it's the note's ONLY "you're holding this" cue now, hence
    // HOLD_PULSE_MIN_ALPHA's deeper range). Reset to full alpha as soon as the note stops being an
    // actively-held hold (covers both "never was a hold" and "was released/judged") rather than only
    // touching it conditionally, so a note can never get stuck at a mid-pulse alpha.
    const pulse = note.holding
      ? HOLD_PULSE_MIN_ALPHA + (1 - HOLD_PULSE_MIN_ALPHA) * (0.5 + 0.5 * Math.sin((timeMs / HOLD_PULSE_PERIOD_MS) * Math.PI * 2))
      : 1

    // Hidden (official ManiaModHidden, see the constants block's own doc) — fades this note's whole
    // visual by how close its own leading edge (`headEdge`, judgement-line-relative like everything
    // else here) currently is to the judgement line: untouched beyond the fade band, linearly
    // ramping to invisible across it, fully invisible once within the solid-covered distance
    // (always true the instant a hold starts being held, since headEdge is then pinned exactly at
    // the line — matches official, whose cover sits right on the hit target). Simplification: a
    // single alpha for the whole note rather than a continuous per-pixel mask means an actively-held
    // long note's still-distant tail fades along with its (already-at-the-line) head instead of
    // staying independently visible — acceptable given the note's own height is tiny next to the
    // fade band's width for every other case (approaching taps/holds), where the two are
    // indistinguishable anyway.
    let hiddenFade = 1
    if (this.hiddenEnabled) {
      const distance = Math.abs(this.judgementLineY - headEdge)
      const coveragePx = this.hiddenCoveragePx()
      const gradientPx = MANIA_HIDDEN_GRADIENT_FRACTION * PLAYFIELD_HEIGHT
      hiddenFade = distance <= coveragePx ? 0 : distance >= coveragePx + gradientPx ? 1 : (distance - coveragePx) / gradientPx
    }

    v.container.alpha = pulse * hiddenFade
  }

  /** ManiaModHidden.Update()'s Coverage bindable, in our own pixels — see the constants block's own
   *  doc for the official px→fraction→our-px conversion chain. */
  private hiddenCoveragePx(): number {
    const combo = this.scoreProcessor?.combo ?? 0
    const coverage = Math.min(
      MANIA_HIDDEN_MAX_COVERAGE,
      MANIA_HIDDEN_MIN_COVERAGE + combo * MANIA_HIDDEN_COVERAGE_PER_COMBO,
    ) / MANIA_HIDDEN_REFERENCE_HEIGHT
    return coverage * PLAYFIELD_HEIGHT
  }

  /** Real `timeMs` against real `note.startTime`/`note.endTime` throughout — deliberately never the
   *  virtual-time axis positionVisual()/the spawn threshold use (scrollSegments.ts — PARITY.md #9):
   *  green-line SV must only ever change where a note is drawn, never when it's judged. Same rule
   *  applies to handleKeyDown/handleKeyUp below. */
  private applyAutoMiss(note: ManiaNoteState, timeMs: number): void {
    const windows = this.windows
    if (!windows) return

    if (!note.headJudged && timeMs > note.startTime + windows.miss) {
      if (note.kind === 'tap') {
        this.resolveTap(note, 'miss', timeMs)
      } else {
        this.resolveHoldHead(note, 'miss', timeMs)
        // Simplification: a hold whose head is never grabbed in time is treated as fully
        // broken immediately (no mid-body "catch-up" grab modeled) — see task summary. Both
        // judgements share this same `timeMs` — not a new approximation introduced for hitEvents,
        // just this pre-existing simplification's offsetMs now being recorded too.
        this.resolveHoldTail(note, 'miss', timeMs)
      }
      return
    }

    // Note: deliberately keyed on `note.headJudged`, NOT `note.holding` — a dropped-then-not-yet-
    // resumed hold (handleKeyUp's null branch below) still needs to auto-miss once the (lenience-
    // widened) deadline passes, exactly like a hold the player never released at all. Deadline is
    // `endTime + windows.miss * TAIL_RELEASE_LENIENCE` — TailNote.MaximumJudgementOffset, see that
    // constant's own doc.
    if (note.kind === 'hold' && note.headJudged && !note.tailJudged && timeMs > note.endTime + windows.miss * TAIL_RELEASE_LENIENCE) {
      this.resolveHoldTail(note, 'miss', timeMs)
    }
  }

  /** Key-press visual bookkeeping (pressed[]/lastPressTime[]/lastReleaseTime[]) sits here rather
   *  than inside handleKeyDown/handleKeyUp — deliberately: it must always run, even when there's no
   *  note in the column left to judge (handleKeyDown/handleKeyUp both no-op in that case), since the
   *  judgement-key cluster/glow lighting up is about the *physical key state*, not about whether a
   *  note happened to be there. All the actual visual response reads pressIntensity() every frame in
   *  update() (no more per-event receptor-texture swap to trigger here — see that constants block's
   *  own doc), so this only ever needs to record the timestamps/state pressIntensity() itself reads.
   *  The two judging calls below are otherwise unaffected — judgement/scoring untouched. */
  applyInput(event: InputEvent): void {
    if (!this.loaded) return
    const column = parseManiaColumnAction(event.action)
    if (column === null || column < 0 || column >= this.columnCount) return
    if (event.down) {
      this.pressed[column] = true
      this.lastPressTime[column] = event.timeMs
      this.handleKeyDown(column, event.timeMs)
    } else {
      // Snapshot the current press-intensity *before* flipping pressed to false, so the release
      // fade (pressIntensity()'s pressed===false branch) starts from wherever the press/settle
      // curve actually was, instead of always assuming a full press.
      this.releaseStartIntensity[column] = this.pressIntensity(column, event.timeMs)
      this.pressed[column] = false
      this.lastReleaseTime[column] = event.timeMs
      this.handleKeyUp(column, event.timeMs)
    }
  }

  private handleKeyDown(column: number, timeMs: number): void {
    const windows = this.windows
    if (!windows) return
    const note = this.columnNotes[column][this.columnCursor[column]]
    if (!note) return
    if (note.headJudged) {
      // Head already judged: the only thing a press can still do here is resume a dropped hold.
      // Official DrawableHoldNote.OnPressed's beginHoldAt has no upper bound on this either — any
      // press before the note is AllJudged just flips IsHolding back on
      // (https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Objects/Drawables/DrawableHoldNote.cs).
      // No-op for a tap (already fully judged) or a hold whose cursor has already advanced past it.
      if (note.kind === 'hold' && !note.tailJudged && !note.holding) note.holding = true
      return
    }
    const result = judgeOffset(timeMs - note.startTime, windows)
    if (result === null) return // outside even the Miss window — ignore the keystroke, don't consume the note
    if (note.kind === 'tap') this.resolveTap(note, result, timeMs)
    else this.resolveHoldHead(note, result, timeMs)
  }

  private handleKeyUp(column: number, timeMs: number): void {
    const windows = this.windows
    if (!windows) return
    const note = this.columnNotes[column][this.columnCursor[column]]
    if (!note || note.kind !== 'hold' || !note.holding || note.tailJudged) return
    // Tail release lenience: official DrawableHoldNoteTail.CheckForResult divides the raw offset by
    // TAIL_RELEASE_LENIENCE before the normal hit-window lookup — see that constant's own doc.
    const result = judgeOffset((timeMs - note.endTime) / TAIL_RELEASE_LENIENCE, windows)
    if (result === null) {
      // Released far outside even the lenient Miss window (e.g. let go right after pressing, long
      // before the tail arrives). Official's UpdateResult(userTriggered: true) -> HitWindows.ResultFor
      // returns HitResult.None here, so CheckForResult does nothing at all: the note is NOT forced to
      // Miss, it's simply left unjudged — a hold-break. The player can still press the column again
      // before the tail's own auto-miss deadline to resume holding (see handleKeyDown above); if they
      // never do, applyAutoMiss eventually forces the Miss once the deadline passes.
      note.holding = false
      note.holdBroken = true
      return
    }
    this.resolveHoldTail(note, result, timeMs)
  }

  /** Non-miss only (docs/AUDIO.md §1.7 播放时机). `note.startTime` — the note's own time, not the
   *  judgement time — is what selects the governing SampleControlPoint; see
   *  SamplePlayer.playHitSound's doc for why.
   *
   *  Only ever called for a tap note or a hold's **head** — a hold's tail must stay silent, this is
   *  not a simplification. Verified live this pass by tracing the real conversion path a genuine
   *  `.osu` hold note takes (`LegacyHitObjectType.Hold` is not `IHasRepeats`, so it can't inherit a
   *  slider's real per-edge `NodeSamples`):
   *    `PassThroughPatternGenerator.Generate()`:
   *      `NodeSamples = (HitObject as IHasRepeats)?.NodeSamples ?? HoldNote.CreateDefaultNodeSamples(HitObject)`
   *      https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Beatmaps/Patterns/Legacy/PassThroughPatternGenerator.cs
   *    `HoldNote.CreateDefaultNodeSamples(obj) => { obj.Samples, new List<HitSampleInfo>() }`
   *      — node 0 (head) gets the real resolved samples, node 1 (tail) is an **empty list** — with
   *      the doc comment "By default, osu!mania beatmaps in only play samples at the start of the
   *      hold note." right above it:
   *      https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Objects/HoldNote.cs
   *  This project's model doesn't carry per-node samples at all (`note.samples` is one set shared by
   *  head and tail), so the correct port isn't "resolve the tail's own empty node" — it's simpler:
   *  never call this for the tail. (Previously this file called it for the tail too, reusing the
   *  head's data — an audible, verified-wrong extra sound on every hold release; fixed this pass.)
   */
  private playNoteHitSound(note: ManiaNoteState, result: JudgementResult): void {
    if (result === 'miss') return
    this.options.samplePlayer?.playHitSound(note.hitSound, note.samples, note.startTime)
  }

  /** Releases a note's pooled visual back to the pool and clears the reference — called the instant
   *  a note's judgement is *fully* done with a real hit (resolveTap/resolveHoldTail, `result !==
   *  'miss'`), rather than waiting out DESPAWN_BUFFER_MS the way a miss still does (see that
   *  constant's own doc). A hit note has nothing left to show the player — letting it keep scrolling
   *  toward, through, and past the judgement line for another 150ms was a real bug (visual-QA:
   *  "命中后没消失、漏到游玩区外"), not a stylistic choice: nothing else in this file ever wanted a
   *  hit note to render beyond the frame it was hit on. */
  private hideVisual(note: ManiaNoteState): void {
    if (!note.visual || !this.visualPool) return
    this.visualPool.release(note.visual)
    note.visual = null
  }

  private resolveTap(note: ManiaNoteState, result: JudgementResult, timeMs: number): void {
    note.headJudged = true
    note.tailJudged = true
    this.playNoteHitSound(note, result)
    this.registerJudgement(result, 'note')
    this.recordHitEvent(timeMs, timeMs - note.startTime, result)
    // Visual-only, mirrors official Column.cs's OnNewResult (judgement popup for every result;
    // hit explosion only for a non-miss `result.IsHit`) — see spawnExplosion's doc.
    this.spawnJudgementPopup(note.column, result, timeMs)
    if (result !== 'miss') {
      this.spawnExplosion(note.column, timeMs)
      this.hideVisual(note)
    }
    this.advanceCursor(note.column)
  }

  private resolveHoldHead(note: ManiaNoteState, result: JudgementResult, timeMs: number): void {
    note.headJudged = true
    note.headHit = result !== 'miss'
    note.holding = result !== 'miss'
    this.playNoteHitSound(note, result)
    this.registerJudgement(result, 'headOrTail')
    this.recordHitEvent(timeMs, timeMs - note.startTime, result)
    this.spawnJudgementPopup(note.column, result, timeMs)
    if (result !== 'miss') this.spawnExplosion(note.column, timeMs)
    // Cursor stays put: the tail judgement for this same note is still pending.
  }

  private resolveHoldTail(note: ManiaNoteState, result: JudgementResult, timeMs: number): void {
    note.tailJudged = true
    note.holding = false
    // DrawableHoldNoteTail.GetCappedResult: once the head was missed or the hold broke at least once
    // (dropped early — handleKeyUp's null branch above), any tail result better than Meh is capped
    // down to Meh. A fully-redeemed (Great/Perfect) tail requires the hold to have stayed pressed,
    // unbroken, the whole way through.
    // https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Objects/Drawables/DrawableHoldNoteTail.cs
    if (result !== 'miss' && result !== 'meh' && (!note.headHit || note.holdBroken)) {
      result = 'meh'
    }
    // No playNoteHitSound() here — see that method's doc: official plays no sample at all on a
    // hold's tail (release), only on its head. Judgement/scoring below is unaffected either way.
    this.registerJudgement(result, 'headOrTail')
    // Offset relative to the tail's own time (endTime), not the head's startTime — a hold note has
    // two independent timing-bearing judgements, and this is the second one.
    this.recordHitEvent(timeMs, timeMs - note.endTime, result)
    this.spawnJudgementPopup(note.column, result, timeMs)
    if (result !== 'miss') {
      this.spawnExplosion(note.column, timeMs)
      this.hideVisual(note)
    }
    this.advanceCursor(note.column)
  }

  private registerJudgement(result: JudgementResult, healthKind: ManiaNoteHealthKind): void {
    this.scoreProcessor?.registerJudgement(result)
    this.healthProcessor?.applyJudgement(result, healthKind)
  }

  private recordHitEvent(atMs: number, offsetMs: number, result: JudgementResult): void {
    this.hitEvents.push({ atMs, offsetMs, result })
  }

  private advanceCursor(column: number): void {
    const notes = this.columnNotes[column]
    let cursor = this.columnCursor[column]
    while (cursor < notes.length && notes[cursor].tailJudged) cursor++
    this.columnCursor[column] = cursor
  }

  getScoreState(): Readonly<ScoreState> {
    if (!this.scoreProcessor || !this.healthProcessor) {
      return { score: 0, combo: 0, maxCombo: 0, health: 1, hitCounts: {}, accuracy: 1, hasFailed: false, hitEvents: this.hitEvents, hitWindowsMs: this.hitWindowsMs }
    }
    return {
      score: this.scoreProcessor.totalScore(this.options.scoreMultiplier ?? 1),
      combo: this.scoreProcessor.combo,
      maxCombo: this.scoreProcessor.maxCombo,
      health: this.healthProcessor.health,
      hitCounts: { ...this.scoreProcessor.counts },
      accuracy: this.scoreProcessor.accuracy,
      hasFailed: this.healthProcessor.failed,
      hitEvents: this.hitEvents,
      hitWindowsMs: this.hitWindowsMs,
    }
  }

  dispose(): void {
    // Bump the texture generation so any still-in-flight Assets.load() resolution (loadStageTextures)
    // is discarded instead of writing a texture into a torn-down stage. Shared base textures
    // themselves are Assets-managed and intentionally NOT destroyed (they're reused next play, and
    // the pooled Sprites below destroy with `{children:true}` only — never `{texture:true}` — so a
    // shared base texture is never freed out from under another Sprite still holding it).
    this.textureGen++
    this.noteHeadTex = Texture.EMPTY
    this.noteHoldHeadTex = Texture.EMPTY
    this.noteBodyTex = Texture.EMPTY
    this.noteBodyOverlayTex = Texture.EMPTY
    this.noteTailTex = Texture.EMPTY
    this.noteHeadOverlayTex = Texture.EMPTY
    this.noteTailOverlayTex = Texture.EMPTY
    this.keyUpTex = Texture.EMPTY
    this.keyDownTex = Texture.EMPTY
    this.lightingTex = Texture.EMPTY

    if (this.playfield) {
      this.playfield.parent?.removeChild(this.playfield)
      const destroyOptions: DestroyOptions = { children: true }
      this.playfield.destroy(destroyOptions)
    }
    this.playfield = null
    this.notesLayer = null
    this.explosionLayer = null
    this.judgementLayer = null

    // playfield.destroy({children:true}) above only reaches *active* note/explosion/judgement
    // visuals (still parented under notesLayer/explosionLayer/judgementLayer) — a released-but-
    // pooled instance is detached from the stage on release, so it survives that call untouched;
    // its GPU texture/geometry would otherwise leak, never reclaimed by JS GC. Same drain shape for
    // all three pools.
    if (this.visualPool) {
      let remaining = this.visualPool.pooledCount
      while (remaining-- > 0) this.visualPool.acquire().container.destroy({ children: true })
    }
    this.visualPool = null

    if (this.explosionPool) {
      let remaining = this.explosionPool.pooledCount
      while (remaining-- > 0) this.explosionPool.acquire().container.destroy({ children: true })
    }
    this.explosionPool = null
    this.activeExplosions = []

    if (this.judgementPool) {
      let remaining = this.judgementPool.pooledCount
      while (remaining-- > 0) this.judgementPool.acquire().container.destroy({ children: true })
    }
    this.judgementPool = null
    this.activeJudgements = []

    // See stageGradients' own doc — playfield.destroy({children:true}) above frees the Graphics that
    // hold these fills but not the FillGradients' own GPU textures, same as osu/renderer.ts's
    // kiaiGradient/flashlightGradient.
    for (const g of this.stageGradients) g.destroy()
    this.stageGradients = []

    this.keySprites = []
    this.stageBarSprites = []
    this.landingZoneActive = []
    this.hintLine = []
    this.lineGlow = null
    this.pressed = []
    this.lastPressTime = []
    this.lastReleaseTime = []
    this.releaseStartIntensity = []
    this.isSpecial = []

    this.loaded = false
    this.windows = null
    this.timingPoints = []
    this.uninheritedPoints = []
    this.scrollSegments = []
    this.notes = []
    this.columnNotes = []
    this.columnCursor = []
    this.spawnIndex = 0
    this.active = []
    this.scoreProcessor = null
    this.healthProcessor = null
  }
}
