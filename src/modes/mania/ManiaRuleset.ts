// osu!mania gameplay ruleset — judgement, scoring, HP and (procedural, asset-free) rendering.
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

import { Container, FillGradient, Graphics, Sprite, Text, Texture } from 'pixi.js'
import type { DestroyOptions } from 'pixi.js'
import type { Beatmap, HitObject, HitSample, HitSoundFlags } from '../../beatmap/types'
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
  /** Optional skin source (see modes/registry.ts). Currently unread by this file: every visual
   *  element in this stage — notes, receptor/landing-glow, judgement-line, stage frame — is drawn
   *  procedurally (Graphics/FillGradient/Texture.WHITE), not loaded from a skin texture. That's a
   *  deliberate, verified-necessary choice, not an oversight: this whole stage gets scaled up
   *  roughly 2.8x by the playfield's own letterbox (PixiApp.resize), and every *loaded* bitmap this
   *  file used to request (note bars, 'mania-key<col>[D]' receptors, 'mania-stage-*' frame/hint)
   *  read visibly blurry/washed-out once magnified that far — vector Graphics fills don't have that
   *  failure mode at any scale. Column colour is likewise never read from `skin.getComboColour()`
   *  — see argonColumnColour()'s own doc for why. Kept in this interface only so registry.ts/
   *  App.svelte's call site (shared across every mode) still compiles; a future per-column
   *  mania-specific skin colour source (see argonColumnColour's "known simplification" note) is the
   *  one plausible reason this field might get read again. */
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
  /** Hold notes only: head was hit (non-miss) and the key is expected to still be held down. */
  holding: boolean
  visual: ManiaNoteVisual | null
  hitSound: HitSoundFlags
  samples: HitSample
}

/** A note's on-screen visual — a rounded-corner solid bar (`body`, a Graphics roundRect, official
 *  ArgonNotePiece's CORNER_RADIUS/gradient-fill shape, see NOTE_CORNER_RADIUS/drawManiaNoteBody's
 *  doc) plus a brighter thin strip (`edge`) at whichever end of the bar is closest to the judgement
 *  line, official ArgonNotePiece's "bottom highlight" idea done as a flat Sprite rect. Still no
 *  skin-texture request, no token/guard machinery — see ManiaRulesetOptions.skin's doc for why notes
 *  dropped the async skin texture entirely (a small rasterised SVG stretched across a much wider
 *  on-screen column was the actual source of "notes look blurry", not an alpha/opacity issue, and
 *  not something this Graphics-vector redraw can reintroduce — it's never a stretched raster). Body
 *  is only ever redrawn when its drawn width/height/colour actually change (bodyDrawn*, checked by
 *  positionVisual) — never per frame just for scrolling past a new y position — same
 *  "geometry is cheap to redraw at spawn/change time, steady-state is a property nudge" shape as
 *  taiko's drawDrumrollGraphics. */
class ManiaNoteVisual {
  readonly container = new Container()
  readonly body = new Graphics()
  readonly edge = new Sprite(Texture.WHITE)
  bodyDrawnWidth = NaN
  bodyDrawnHeight = NaN
  bodyDrawnColour = NaN

  constructor() {
    this.edge.anchor.set(0, 0)
    this.container.addChild(this.body, this.edge)
  }
}

/** Hit explosion at the judgement line — official ArgonHitExplosion's mostly-white core (accent
 *  colour blended 80% toward white, additive) plus a coloured glow, faded out over
 *  PoolableHitExplosion's 200ms DURATION. Geometry is redrawn on every acquire (spawnExplosion) —
 *  not per frame — same "Graphics content is cheap to redraw at spawn time, only alpha/scale move
 *  in the steady-state path" shape as taiko's drawNoteGraphics/drawDrumrollGraphics. */
class ManiaExplosionVisual {
  readonly container = new Container()
  readonly glow = new Graphics()
  readonly core = new Graphics()
  bornAt = 0

  constructor() {
    this.glow.blendMode = 'add'
    this.core.blendMode = 'add'
    this.container.addChild(this.glow, this.core)
  }
}

/** Judgement popup text at the judgement line — simplified port of modes/osu/renderer.ts's
 *  JudgementVisual (plain pooled Pixi Text; this stage draws no skin textures at all any more, see
 *  ManiaRulesetOptions.skin's doc, so there was never a real judgement-piece sprite to swap here). */
class ManiaJudgementVisual {
  readonly container = new Container()
  readonly label = new Text({
    text: '',
    style: {
      fill: 0xffffff,
      fontSize: 18,
      fontWeight: '800',
      fontFamily: 'Inter, system-ui, sans-serif',
      stroke: { color: 0x05101c, width: 3, join: 'round' },
    },
  })
  bornAt = 0
  /** Y position at spawn — the popup drifts upward from here as it fades, see tickJudgementPopups(). */
  baseY = 0

  constructor() {
    this.label.anchor.set(0.5)
    this.container.addChild(this.label)
  }
}

/** Text + colour per tier — matches GameplayScreen.svelte's own mania judgement-tally labels
 *  (320/300/200/100/50/MISS) and skin/default/textureLibrary.ts's JUDGEMENT_COLOURS (mania tiers
 *  0/50/100/200/300/300g), so the popup reads as the same judgement system as the rest of the UI. */
const MANIA_JUDGEMENT_STYLE: Record<JudgementResult, { text: string; colour: number }> = {
  perfect: { text: '320', colour: 0xfff4c2 },
  great: { text: '300', colour: 0xffd93d },
  good: { text: '200', colour: 0x4ecdc4 },
  ok: { text: '100', colour: 0x1dd1a1 },
  meh: { text: '50', colour: 0x54a0ff },
  miss: { text: 'MISS', colour: 0xff6b6b },
}

// osu.Game.Rulesets.Mania/Skinning/Argon/ArgonNotePiece.cs: NOTE_HEIGHT=42, CORNER_RADIUS=3.4, in
// the same 1024x768 reference columns.ts's own VISUAL_COLUMN_WIDTH cites — halved (×0.5) for this
// project's 512x384 playfield the same way. Previous NOTE_HEIGHT (12) was well under half the
// official proportion, reading as a thin sliver rather than the chunky bar official actually draws
// — a real contributor to the "notes don't match the original design" visual-QA feedback this pass
// addresses, on top of the rounded corners CORNER_RADIUS now ports (see drawManiaNoteBody).
const NOTE_HEIGHT = 21
const NOTE_CORNER_RADIUS = 1.7
const COLUMN_PADDING = 2
/** Post-judgement visual lingering window — MISS only. A hit note's visual is released immediately
 *  at resolve time (resolveTap/resolveHoldTail's hideVisual() call, see its own doc: a real hit has
 *  no reason to keep scrolling toward/through the judgement line and off the visible stage). A
 *  missed note keeps its visual (and keeps being positioned every frame, update()'s active-note loop)
 *  for this long after its judgement so the player briefly sees what they missed, then it's released
 *  the same way. */
const DESPAWN_BUFFER_MS = 150
/** ManiaNoteVisual's bright leading-edge strip — official ArgonNotePiece's "Circle" bottom-highlight,
 *  height = CORNER_RADIUS*2, same 0.5 halving as NOTE_HEIGHT/NOTE_CORNER_RADIUS above. */
const NOTE_EDGE_HEIGHT = 3.4
/** Lighten fraction for the edge strip's own tint — bumped from a previous 0.65 so it reads as a
 *  distinctly bright "hit here" cap rather than blending into the body gradient's own lightened top
 *  (NOTE_ACCENT_LIGHTEN below, a much subtler +0.1) at a glance. */
const NOTE_EDGE_LIGHTEN = 0.8
/** ArgonNotePiece.onAccentChanged: `ColourInfo.GradientVertical(accent.Lighten(0.1f), accent)` — the
 *  body's own top-to-bottom gradient (drawManiaNoteBody), officially the *gradient's* far-from-line
 *  end lightened, its near-line end left raw. lightenColour()'s toward-white interpolation isn't
 *  osu!framework's own Lighten curve (same "same shape, not the exact formula" precedent as every
 *  other darken/lighten helper in this file), and this alone can't produce the near-white edge strip
 *  above — that's NOTE_EDGE_LIGHTEN's separate, much stronger, job. */
const NOTE_ACCENT_LIGHTEN = 0.1
/** Own addition, not an official ArgonNotePiece element: a hairline near-white stroke at the body's
 *  own far-from-line edge (opposite the bright `edge` cap), low alpha — a bevel-style "top rim
 *  catches the light" cue so the note reads as a solid raised block instead of a flat gradient
 *  rectangle. Kept deliberately subtle (thin, low alpha) — not a second full-strength highlight
 *  competing with `edge`'s own, much stronger, near-line one. */
const NOTE_BEVEL_HEIGHT = 1.4
const NOTE_BEVEL_ALPHA = 0.35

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
// Not an official constant — our own gap between the judgement line and whichever playfield edge
// it sits against (bottom for 'down', top for 'up'). Extracted so both directions share one
// number instead of two independent magic-20s.
const JUDGEMENT_LINE_MARGIN = 20

// --- Column colours (official osu.Game.Rulesets.Mania/Skinning/Argon/ManiaArgonSkinTransformer.cs's
// `getColourForLayout`) ------------------------------------------------------------------------
// Unconditionally the column colour source (see loadBeatmap()'s columnColours) — deliberately NOT
// gated on `options.skin` the way every other per-column tint in this file historically was. Mania
// column colour is its own official concept (LegacyManiaSkinConfiguration's ColumnColours / Argon's
// per-layout table below), entirely separate from `SkinSource.getComboColour()` — that's osu!std's
// hit-circle combo-colour cycle, which official mania never uses for its stage at all. Routing
// mania columns through `skin.getComboColour(column)` (this file's previous behaviour whenever
// `options.skin` was set — i.e. always, in the live app: App.svelte's resolveActiveSkin() never
// actually returns undefined) was the real reason columns read "dead": every column got some
// arbitrary slice of a generic 8-hue combo cycle with zero mania-specific structure (no special-
// column distinction, no per-key-count layout), not official's deliberately-designed six-hue-plus-
// special palette below. Known simplification, called out honestly: `SkinSource` doesn't expose a
// per-column mania colour lookup (no ColumnColours-equivalent), so a real loaded .osk skin's own
// custom mania colours still can't be read — every play uses this Argon table regardless of skin,
// which for the built-in default skin is strictly more accurate to official mania than the combo-
// colour cycle it replaces. Ported verbatim for columnCount 1..10 (every key count
// docs/ALGORITHMS.md §2.7's csToColumnCount realistically produces); an out-of-table count falls
// back to official's own fallback shape (IsSpecialColumn wins outright, else cycle the six hues by
// column%6 — argonColumnColour below).
const ARGON_YELLOW = 0xffc528
const ARGON_ORANGE = 0xfc6d01
const ARGON_PINK = 0xd5235a
const ARGON_PURPLE = 0xcb3cec
const ARGON_CYAN = 0x48c6ff
const ARGON_GREEN = 0x64c05c
const ARGON_SPECIAL = 0xa96aff

/** Index 0 = columnCount 1, index 9 = columnCount 10 — `getColourForLayout`'s `switch (stage.Columns)`
 *  cases 1-10, each inner array the official per-column-index colour list verbatim. */
const ARGON_COLUMN_LAYOUTS: readonly (readonly number[])[] = [
  [ARGON_YELLOW],
  [ARGON_GREEN, ARGON_CYAN],
  [ARGON_GREEN, ARGON_SPECIAL, ARGON_CYAN],
  [ARGON_YELLOW, ARGON_ORANGE, ARGON_PINK, ARGON_PURPLE],
  [ARGON_PINK, ARGON_ORANGE, ARGON_YELLOW, ARGON_GREEN, ARGON_CYAN],
  [ARGON_PINK, ARGON_ORANGE, ARGON_GREEN, ARGON_CYAN, ARGON_ORANGE, ARGON_PINK],
  [ARGON_PINK, ARGON_ORANGE, ARGON_PINK, ARGON_SPECIAL, ARGON_PINK, ARGON_ORANGE, ARGON_PINK],
  [ARGON_PURPLE, ARGON_PINK, ARGON_ORANGE, ARGON_GREEN, ARGON_CYAN, ARGON_ORANGE, ARGON_PINK, ARGON_PURPLE],
  [ARGON_PURPLE, ARGON_PINK, ARGON_ORANGE, ARGON_YELLOW, ARGON_SPECIAL, ARGON_YELLOW, ARGON_ORANGE, ARGON_PINK, ARGON_PURPLE],
  [ARGON_PURPLE, ARGON_PINK, ARGON_ORANGE, ARGON_YELLOW, ARGON_GREEN, ARGON_CYAN, ARGON_YELLOW, ARGON_ORANGE, ARGON_PINK, ARGON_PURPLE],
]

function argonColumnColour(column: number, columnCount: number, isSpecial: boolean): number {
  const layout = ARGON_COLUMN_LAYOUTS[columnCount - 1]
  if (layout) return layout[column]
  // Official fallback for >10 columns: IsSpecialColumn wins outright, else cycle six hues by index%6.
  if (isSpecial) return ARGON_SPECIAL
  const cycle = [ARGON_YELLOW, ARGON_ORANGE, ARGON_PINK, ARGON_PURPLE, ARGON_CYAN, ARGON_GREEN]
  return cycle[column % cycle.length]
}

/** Official ArgonColumnBackground: `background.Colour = colour.Darken(3).Opacity(0.8f)` — the
 *  column background is a darkened version of the column's OWN accent colour, not a neutral grey
 *  with a faint colour wash on top (this file's previous approach — two flat fills, a near-black
 *  grey plus a barely-visible 0.14-alpha tint — actively produced the "muddy/lifeless" look: low-
 *  alpha colour blended over neutral grey desaturates toward grey by construction). One fill,
 *  straight from columnColours, reads as genuinely coloured *and* stays dark/legible, and gives
 *  odd/even columns (and the special column) clearly distinct hues instead of shades of the same
 *  grey. Values aren't osu!framework's exact Darken/Opacity curve (not ported 1:1, just the same
 *  shape) — darkenColour()/rgbaString() below are this file's own simple RGB-multiply darken. */
const COLUMN_BG_DARKEN = 0.8
const COLUMN_BG_ALPHA = 0.92
/** Own addition, not an official value: background is a vertical gradient spanning COLUMN_BG_DARKEN
 *  ± this spread, rather than one flat fill at COLUMN_BG_DARKEN itself — darker at the spawn edge,
 *  slightly lighter at the judgement-line edge, for a small sense of depth without competing with
 *  the note/receptor layers above it for attention (kept small, see buildStaticStage()). */
const COLUMN_BG_DARKEN_SPREAD = 0.06

// --- Key-press visual feedback (official: osu.Game.Rulesets.Mania/Skinning/Argon/
// ArgonColumnBackground.cs + ArgonKeyArea.cs) -----------------------------------------------------
// Timings below are ported 1:1 from ArgonColumnBackground's OnPressed/OnReleased transforms. The
// glow itself is a real vertical gradient (pixi.js v8's FillGradient, 'local' texture space — see
// buildStaticStage()) — bright at the judgement-line edge, fading to fully transparent at the far
// edge, matching ArgonColumnBackground.backgroundOverlay's own GradientVertical. An earlier pass
// here used a flat uniform-alpha fill instead, reasoning Pixi Graphics had no cheap gradient fill —
// that reasoning was wrong (FillGradient exists, is cheap: built once, not per frame). A flat wash
// across half the column's *height* is a large, uniformly-bright additive area, and reads as a
// glary smear rather than light concentrated at the receptor — a real contributor to the "the whole
// thing looks blurry" visual-QA feedback this pass fixes.
const PRESS_FLASH_MS = 50 // backgroundOverlay.FadeTo(1, 50, OutQuint)
const PRESS_SETTLE_MS = 250 // .Then().FadeTo(0.5, 250, OutQuint)
const PRESS_SETTLE_ALPHA = 0.5
const RELEASE_FADE_MS = 250 // backgroundOverlay.FadeTo(0, 250, OutQuint)
const COLUMN_GLOW_PEAK_ALPHA = 0.6 // ArgonColumnBackground's brightColour = accent.Opacity(0.6f)

// --- Judgement-key visuals (own design, not a 1:1 official port — see this constants block's own
// citation trail elsewhere for why: user visual-QA asked for "not a box" and "less texture", not
// closer official fidelity). Three build-once layers per column, all driven every frame by the same
// pressIntensity(c, timeMs) curve above (update()'s key-press loop) — no event-driven texture swap
// left anywhere in this stage (that used to be applyReceptorVisual()'s job; removed along with the
// 'mania-key<col>[D]' loads it swapped between, see ManiaRulesetOptions.skin's doc for why every
// loaded bitmap in this stage got replaced with vector Graphics/FillGradient this pass):
//  1. `receptorGlow` — a vertical gradient pad (RECEPTOR_HEIGHT tall, this column's own colour,
//     bright at the judgement line fading to transparent at the far edge, additive) — "here's where
//     notes land," open-ended landing-zone glow rather than a closed rect outline (a stroked
//     rectangle around this exact area was the literal "just a box" this replaces).
//  2. `hintLine` — the sharp, thin (HINT_LINE_HEIGHT) bright line sitting exactly at the judgement
//     line, tinted a whitened version of the column colour (not plain white) so it still reads as
//     "this column" at a glance.
//  3. `hintLineGlow` — a soft, wider (HINT_GLOW_HEIGHT), low-alpha halo centred on the same line,
//     this column's raw colour, additive — the "hint line has its own small bloom" ArgonHitTarget
//     itself renders as a blurred sprite; this file has no blur filter, so a second, deliberately
//     soft-edged (large corner radius relative to its own height) Graphics rect stands in for it.
const RECEPTOR_HEIGHT = 26
const RECEPTOR_PAD_BASE_ALPHA = 0.4
const RECEPTOR_PAD_PEAK_ALPHA = 0.9
const HINT_LINE_HEIGHT = 3
const HINT_LINE_BASE_ALPHA = 0.45
const HINT_LINE_PEAK_ALPHA = 1
/** Whitened fraction for `hintLine`'s own tint (lightenColour) — bright enough to read as "the
 *  line", not so bright it washes out which column's colour it's carrying. */
const HINT_LINE_LIGHTEN = 0.55
const HINT_GLOW_HEIGHT = 16
const HINT_GLOW_BASE_ALPHA = 0.12
const HINT_GLOW_PEAK_ALPHA = 0.45
const STAGE_BAR_WIDTH = 6
/** Stage-frame side bars' own constant alpha — no more idle/loaded two-stage swap (see
 *  ManiaRulesetOptions.skin's doc), just one flat value for the build-once gradient Graphics. */
const STAGE_BAR_ALPHA = 0.5

// --- Hit explosion (official: osu.Game.Rulesets.Mania/UI/PoolableHitExplosion.cs's
// DURATION = 200, Skinning/Argon/ArgonHitExplosion.cs's colour/blend) ------------------------------
const EXPLOSION_MS = 200
const EXPLOSION_CORE_TO_WHITE = 0.8 // Interpolation.ValueAt(0.8, accentColour, Color4.White)
const EXPLOSION_GLOW_ALPHA = 0.35
/** How far the glow halo is allowed to bleed past the column's own edges — was 6px, tightened to
 *  keep the explosion visibly "confined to the column width" rather than spilling into neighbours,
 *  per visual-QA feedback (the *core* was always exactly column-width; only the soft outer glow
 *  overran it). */
const EXPLOSION_GLOW_PAD = 2

// --- Judgement popup (mirrors modes/osu/renderer.ts's JudgementVisual; official Stage.cs's
// `judgements` JudgementContainer<DrawableManiaJudgement>, simplified to plain pooled text — no
// skin texture backs a full mania judgement-piece animation here) ----------------------------------
const JUDGEMENT_POPUP_MS = 500
const JUDGEMENT_POPUP_POP_MS = 80
const JUDGEMENT_POPUP_DRIFT_PX = 10

// --- Hold-note "being held" pulse (official: Skinning/Default/DefaultBodyPiece.cs FadeColour-Loops
// while IsHitting is bound true; Skinning/Argon/ArgonHoldNoteHittingLayer.cs pulses the same way).
// Not a real tween loop — this file has none — just a per-frame sine sampled off timeMs directly,
// see positionVisual()'s note.holding branch. ---------------------------------------------------------
const HOLD_PULSE_PERIOD_MS = 440
const HOLD_PULSE_MIN_ALPHA = 0.55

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

/** Quintic ease-out, 0..1 in, 0..1 out — the curve every ArgonColumnBackground/ArgonKeyArea
 *  transform above uses (`Easing.OutQuint`). Clamps its own input so a backwards time jump (replay
 *  seek) can't produce a NaN/negative alpha. */
function outQuint(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return 1 - Math.pow(1 - c, 5)
}

function channelsOf(colour: number): { r: number; g: number; b: number } {
  return { r: (colour >> 16) & 0xff, g: (colour >> 8) & 0xff, b: colour & 0xff }
}

/** Linear RGB interpolation between two 0xRRGGBB colours — used for the hit explosion's
 *  accent-toward-white blend (official Interpolation.ValueAt). */
function mixColour(a: number, b: number, t: number): number {
  const ca = channelsOf(a)
  const cb = channelsOf(b)
  const r = Math.round(ca.r + (cb.r - ca.r) * t)
  const g = Math.round(ca.g + (cb.g - ca.g) * t)
  const bl = Math.round(ca.b + (cb.b - ca.b) * t)
  return (r << 16) | (g << 8) | bl
}

/** Multiplies each channel toward black — official ArgonColumnBackground's Colour4.Darken() shape
 *  (not its exact curve). `amount` 0..1: 0 = unchanged, 1 = black. */
function darkenColour(colour: number, amount: number): number {
  const { r, g, b } = channelsOf(colour)
  const k = 1 - clamp(amount, 0, 1)
  return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k)
}

/** Interpolates each channel toward white — used for the note bar's bright leading-edge strip. */
function lightenColour(colour: number, amount: number): number {
  const { r, g, b } = channelsOf(colour)
  const t = clamp(amount, 0, 1)
  const nr = Math.round(r + (255 - r) * t)
  const ng = Math.round(g + (255 - g) * t)
  const nb = Math.round(b + (255 - b) * t)
  return (nr << 16) | (ng << 8) | nb
}

/** `rgba(r,g,b,alpha)` CSS colour string for a 0xRRGGBB colour — FillGradient's colorStops take CSS
 *  colour strings, not Pixi's numeric ColorSource, so the column-glow gradient's per-stop alpha
 *  (baked into the stop itself, not the Graphics object's alpha — see buildStaticStage()'s doc)
 *  needs this rather than a plain hex int. */
function rgbaString(colour: number, alpha: number): string {
  const { r, g, b } = channelsOf(colour)
  return `rgba(${r},${g},${b},${alpha})`
}

/** Redraws a ManiaNoteVisual's `body` in local (0,0)-(w,h) space — official ArgonNotePiece's
 *  rounded-rect (NOTE_CORNER_RADIUS) filled with a top-to-bottom gradient (accent lightened by
 *  NOTE_ACCENT_LIGHTEN at the far-from-line end, raw accent at the near-line end, see
 *  NOTE_ACCENT_LIGHTEN's own doc). `up` picks which local end (0 = top, `h` = bottom) is actually
 *  judgement-line-facing — same convention positionVisual()'s edge-strip placement already uses, so
 *  the gradient's raw-accent end always lines up with the bright `edge` strip sitting on top of it.
 *  Caller (positionVisual) only invokes this when width/height/colour actually changed, not per
 *  frame — see ManiaNoteVisual's own doc for why. */
function drawManiaNoteBody(gfx: Graphics, w: number, h: number, colour: number, up: boolean): void {
  const light = rgbaString(lightenColour(colour, NOTE_ACCENT_LIGHTEN), 1)
  const raw = rgbaString(colour, 1)
  const gradient = new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 0, y: 1 },
    colorStops: up ? [{ offset: 0, color: raw }, { offset: 1, color: light }] : [{ offset: 0, color: light }, { offset: 1, color: raw }],
  })
  gfx.clear().roundRect(0, 0, w, h, NOTE_CORNER_RADIUS).fill(gradient)
  // Far-from-line bevel highlight — NOTE_BEVEL_HEIGHT's own doc. Same local-end convention as the
  // gradient stops above (far-from-line edge is local y=0 when !up, local y=h-bevelH when up), so
  // it always sits at the OPPOSITE end from where positionVisual() places the bright `edge` cap.
  const bevelH = Math.min(NOTE_BEVEL_HEIGHT, h)
  gfx.rect(0, up ? h - bevelH : 0, w, bevelH).fill({ color: 0xffffff, alpha: NOTE_BEVEL_ALPHA })
}

export class ManiaRuleset implements ModeRuleset {
  readonly id = 'mania' as const

  private readonly options: ManiaRulesetOptions

  private loaded = false
  private columnCount = 0
  private windows: ManiaHitWindows | null = null
  private hitEvents: HitEvent[] = []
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

  // --- Key-press visual state (landing-glow pad, column glow, judgement line + its halo) — see the
  // constants block above (Judgement-key visuals) for the officially-inspired-but-own-design shapes
  // this drives, and applyInput()/pressIntensity() for how it's read/written. All indexed by column,
  // all rebuilt in loadBeatmap(). No texture arrays left here at all — see ManiaRulesetOptions.skin's
  // doc for why every element in this stage went fully procedural this pass.
  private pressed: boolean[] = []
  private lastPressTime: number[] = []
  private lastReleaseTime: number[] = []
  private releaseStartIntensity: number[] = []
  private receptorGlow: Graphics[] = []
  private columnGlow: Graphics[] = []
  private hintLine: Sprite[] = []
  private hintLineGlow: Graphics[] = []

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
    // Always the Argon per-layout table, regardless of options.skin — see that constants block's
    // own doc for why mania column colour deliberately never routes through skin.getComboColour().
    this.columnColours = Array.from({ length: this.columnCount }, (_, c) => argonColumnColour(c, this.columnCount, this.isSpecial[c]))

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

    // Top-left anchor on `edge` regardless of scroll direction — positionVisual() computes the
    // top-left y explicitly for both 'down' and 'up' rather than relying on anchor to flip which
    // corner (x,y) refers to (ManiaNoteVisual's constructor sets this once, not per-acquire). `body`
    // is a Graphics always drawn in local (0,0)-(w,h) space (drawManiaNoteBody), positioned via
    // `.position.set` instead — no anchor concept to set up front. Release doesn't need to reset
    // bodyDrawn*/re-clear body: a stale drawing left over from whichever note last used this pooled
    // visual is harmless — positionVisual()'s bodyDrawn* guard always redraws it (a fresh note is
    // essentially guaranteed a different width/height/colour combo, and even in the rare case it
    // isn't, the identical geometry would look identical anyway) before it's ever shown again.
    this.visualPool = new ObjectPool<ManiaNoteVisual>(
      () => new ManiaNoteVisual(),
      (v) => {
        v.container.visible = false
        v.container.alpha = 1 // undo the hold-pulse/Hidden-fade alpha modulation (positionVisual())
        v.edge.tint = 0xffffff
        v.container.parent?.removeChild(v.container)
      },
    )

    this.explosionPool = new ObjectPool<ManiaExplosionVisual>(
      () => new ManiaExplosionVisual(),
      (v) => { v.container.alpha = 1 },
    )
    this.activeExplosions = []

    this.judgementPool = new ObjectPool<ManiaJudgementVisual>(
      () => new ManiaJudgementVisual(),
      (v) => { v.container.alpha = 1; v.container.scale.set(1) },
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

  /** Bottom-to-top: dark per-column-tinted base (subtle depth gradient), additive press-glow (real
   *  gradient), stage left/right borders, the judgement-key cluster (landing-glow pad → line halo →
   *  sharp judgement line, back-to-front), note layer, then the two event-driven overlay layers
   *  (explosions above notes, judgement popups above everything — official Column.cs proxies its hit
   *  explosions into TopLevelContainer for exactly this reason: a burst has to read as sitting *on*
   *  the note it just consumed). Every element here is Graphics/FillGradient or a Texture.WHITE
   *  Sprite, built once — no `Assets.load()` anywhere in this file any more, see
   *  ManiaRulesetOptions.skin's doc for why. */
  private buildStaticStage(): void {
    if (!this.playfield) return
    const up = this.scrollDirection === 'up'

    // Column background — official formula (see COLUMN_BG_DARKEN's doc) as a subtle vertical
    // gradient (COLUMN_BG_DARKEN_FAR/NEAR's own doc) rather than one flat fill: darker at the spawn
    // edge, a little lighter at the judgement-line edge, for a faint sense of depth. One Graphics per
    // column (not a single shared one) since each needs its own 'local' FillGradient bounds — same
    // reason columnGlow below is per-column. Positions/widths come from columnEdgeLeft/
    // columnVisualWidth (the narrow official-ratio layout, columns.ts's computeManiaColumnLayout) —
    // NOT a uniform PLAYFIELD_WIDTH/columnCount split, which used to stretch every column to fill the
    // whole 512-wide playfield.
    for (let c = 0; c < this.columnCount; c++) {
      const x = this.columnEdgeLeft[c]
      const w = this.columnVisualWidth[c]
      const colour = this.columnColours[c]
      const far = rgbaString(darkenColour(colour, COLUMN_BG_DARKEN + COLUMN_BG_DARKEN_SPREAD), COLUMN_BG_ALPHA)
      const near = rgbaString(darkenColour(colour, COLUMN_BG_DARKEN - COLUMN_BG_DARKEN_SPREAD), COLUMN_BG_ALPHA)
      const gradient = new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0, y: 1 },
        colorStops: up ? [{ offset: 0, color: near }, { offset: 1, color: far }] : [{ offset: 0, color: far }, { offset: 1, color: near }],
      })
      const bg = new Graphics()
      bg.rect(x, 0, w, PLAYFIELD_HEIGHT).fill(gradient)
      this.playfield.addChild(bg)
    }

    // Column press-glow overlay — official ArgonColumnBackground.backgroundOverlay: a real vertical
    // gradient now (pixi.js v8 FillGradient, 'local' texture space so its 0..1 stops map exactly
    // onto this rect's own bounds regardless of where it sits) — full alpha at the judgement-line
    // edge, fading to zero at the far edge, one Graphics per column, built once here. The per-frame
    // part is only ever the Graphics object's own .alpha (pressIntensity() in update()), same as
    // before — the gradient texture itself is never rebuilt per frame.
    const glowHeight = PLAYFIELD_HEIGHT / 2
    const glowY = up ? 0 : PLAYFIELD_HEIGHT - glowHeight
    this.columnGlow = []
    for (let c = 0; c < this.columnCount; c++) {
      const colour = this.columnColours[c]
      const bright = rgbaString(colour, 1)
      const dim = rgbaString(colour, 0)
      const gradient = new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0, y: 1 },
        // 'down': judgement line is at the bottom of this rect (glowY..glowY+glowHeight sits in the
        // playfield's bottom half) — bright stop at the local-space bottom (offset 1). 'up': line is
        // at the top — bright stop at the local-space top (offset 0).
        colorStops: up ? [{ offset: 0, color: bright }, { offset: 1, color: dim }] : [{ offset: 0, color: dim }, { offset: 1, color: bright }],
      })
      const g = new Graphics()
      g.rect(this.columnEdgeLeft[c], glowY, this.columnVisualWidth[c], glowHeight).fill(gradient)
      g.blendMode = 'add'
      g.alpha = 0
      this.playfield.addChild(g)
      this.columnGlow.push(g)
    }

    // Stage borders — official Stage's left/right frame, hugging the narrow centred stage
    // (stageLeft/stageWidth) rather than the full 512-wide playfield edges, so they read as framing
    // "this narrow strip is the mania stage" rather than the mostly-empty playfield either side of
    // it. Horizontal FillGradient (bright at the edge facing the stage, fading to transparent at the
    // outer edge), additive, one Graphics each — a thin glowing frame rather than the flat
    // translucent-white 'mania-stage-left'/'-right' texture this used to load (see
    // ManiaRulesetOptions.skin's doc for why every loaded bitmap here is gone).
    const leftGradient = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      colorStops: [{ offset: 0, color: 'rgba(255,255,255,0)' }, { offset: 1, color: 'rgba(255,255,255,1)' }],
    })
    const leftBar = new Graphics()
    leftBar.rect(0, 0, STAGE_BAR_WIDTH, PLAYFIELD_HEIGHT).fill(leftGradient)
    leftBar.position.set(this.stageLeft - STAGE_BAR_WIDTH, 0)
    leftBar.blendMode = 'add'
    leftBar.alpha = STAGE_BAR_ALPHA
    this.playfield.addChild(leftBar)

    const rightGradient = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      colorStops: [{ offset: 0, color: 'rgba(255,255,255,1)' }, { offset: 1, color: 'rgba(255,255,255,0)' }],
    })
    const rightBar = new Graphics()
    rightBar.rect(0, 0, STAGE_BAR_WIDTH, PLAYFIELD_HEIGHT).fill(rightGradient)
    rightBar.position.set(this.stageLeft + this.stageWidth, 0)
    rightBar.blendMode = 'add'
    rightBar.alpha = STAGE_BAR_ALPHA
    this.playfield.addChild(rightBar)

    // Judgement-key cluster, one per column, back-to-front (Judgement-key visuals constants doc) —
    // NOT a receptor rect/box: an open landing-glow pad, a soft halo, and a sharp line, all driven by
    // the same per-frame pressIntensity() curve in update() (no event-driven texture swap left at
    // all — that was applyReceptorVisual()'s job, removed this pass along with the 'mania-key<col>
    // [D]' loads it swapped between).
    const receptorY = up ? this.judgementLineY : this.judgementLineY - RECEPTOR_HEIGHT
    const hintY = up ? this.judgementLineY : this.judgementLineY - HINT_LINE_HEIGHT
    const glowLineY = up ? this.judgementLineY : this.judgementLineY - HINT_GLOW_HEIGHT
    this.receptorGlow = []
    this.hintLineGlow = []
    this.hintLine = []
    for (let c = 0; c < this.columnCount; c++) {
      const colour = this.columnColours[c]
      const bright = rgbaString(colour, 1)
      const dim = rgbaString(colour, 0)

      // 1. Landing-glow pad — vertical gradient, this column's own colour, bright at the judgement
      // line fading to transparent at the far edge. Same COLUMN_PADDING inset as the note sprites
      // (columnLeft/noteWidths), so it lines up exactly under where notes actually travel.
      const padGradient = new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0, y: 1 },
        colorStops: up ? [{ offset: 0, color: bright }, { offset: 1, color: dim }] : [{ offset: 0, color: dim }, { offset: 1, color: bright }],
      })
      const pad = new Graphics()
      pad.rect(0, 0, this.noteWidths[c], RECEPTOR_HEIGHT).fill(padGradient)
      pad.position.set(this.columnLeft[c], receptorY)
      pad.blendMode = 'add'
      pad.alpha = RECEPTOR_PAD_BASE_ALPHA
      this.playfield.addChild(pad)
      this.receptorGlow.push(pad)

      // 2. Line halo — a soft, wider, low-alpha backing centred on the judgement line, giving the
      // sharp line below its own small bloom (official ArgonHitTarget renders as a blurred sprite;
      // this file has no blur filter, so a second, softer-edged Graphics rect stands in for it).
      const glow = new Graphics()
      glow.roundRect(0, 0, this.columnVisualWidth[c], HINT_GLOW_HEIGHT, HINT_GLOW_HEIGHT / 2).fill(colour)
      glow.position.set(this.columnEdgeLeft[c], glowLineY)
      glow.blendMode = 'add'
      glow.alpha = HINT_GLOW_BASE_ALPHA
      this.playfield.addChild(glow)
      this.hintLineGlow.push(glow)

      // 3. The judgement line itself — sharp, thin, whitened per-column tint (HINT_LINE_LIGHTEN),
      // sitting on top of both glows above so it always reads as the crisp foreground anchor.
      const line = new Sprite(Texture.WHITE)
      line.tint = lightenColour(colour, HINT_LINE_LIGHTEN)
      line.blendMode = 'add'
      line.alpha = HINT_LINE_BASE_ALPHA
      line.position.set(this.columnEdgeLeft[c], hintY)
      line.width = this.columnVisualWidth[c]
      line.height = HINT_LINE_HEIGHT
      this.playfield.addChild(line)
      this.hintLine.push(line)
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

  /** 0..1 "how lit up is this column right now" — drives the column glow's alpha and the hint
   *  line's brightening. Ported timings: PRESS_FLASH_MS/PRESS_SETTLE_MS/RELEASE_FADE_MS (see the
   *  constants block's ArgonColumnBackground citation). Runs on the same real-timeMs domain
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
    const colW = this.columnVisualWidth[column]
    const accent = this.columnColours[column]
    const coreColour = mixColour(accent, 0xffffff, EXPLOSION_CORE_TO_WHITE)
    const height = NOTE_HEIGHT + 8
    const v = this.explosionPool.acquire()
    v.core.clear().roundRect(0, -height / 2, colW, height, 4).fill({ color: coreColour, alpha: 1 })
    v.glow.clear()
      .roundRect(-EXPLOSION_GLOW_PAD, -height / 2 - EXPLOSION_GLOW_PAD, colW + EXPLOSION_GLOW_PAD * 2, height + EXPLOSION_GLOW_PAD * 2, 6)
      .fill({ color: accent, alpha: EXPLOSION_GLOW_ALPHA })
    v.container.position.set(this.columnEdgeLeft[column], this.judgementLineY)
    v.container.alpha = 1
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
    v.baseY = this.judgementLineY
    // Visual column centre (columnEdgeLeft/columnVisualWidth), not columns.ts's columnCenterX() —
    // that's the FORMAT x-encoding's centre, valid in the old uniform-width space, not the narrow
    // centred on-screen layout this popup actually renders in.
    const centreX = this.columnEdgeLeft[column] + this.columnVisualWidth[column] / 2
    v.container.position.set(centreX, v.baseY)
    v.container.alpha = 1
    v.container.scale.set(1.2)
    v.bornAt = timeMs
    this.judgementLayer.addChild(v.container)
    this.activeJudgements.push(v)
  }

  private tickExplosions(timeMs: number): void {
    if (!this.explosionLayer || !this.explosionPool) return
    for (let i = this.activeExplosions.length - 1; i >= 0; i--) {
      const v = this.activeExplosions[i]
      const t = (timeMs - v.bornAt) / EXPLOSION_MS
      if (!(t < 1) || t < 0) {
        this.explosionLayer.removeChild(v.container)
        this.explosionPool.release(v)
        this.activeExplosions[i] = this.activeExplosions[this.activeExplosions.length - 1]
        this.activeExplosions.pop()
        continue
      }
      // FadeOutFromOne(DURATION, Easing.Out), approximated as a quadratic ease-out fade (fast at
      // first, tapering — the same shape OutQuad gives a fade, without pulling in the full easing
      // helper set modes/osu/renderer.ts defines for its own, much larger, animation surface).
      const eased = 1 - t
      v.container.alpha = eased * eased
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
      v.container.alpha = 1 - t
      v.container.position.y = v.baseY - JUDGEMENT_POPUP_DRIFT_PX * t
      const pop = clamp(elapsed / JUDGEMENT_POPUP_POP_MS, 0, 1)
      v.container.scale.set(1.2 - 0.2 * pop)
    }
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
      // Body colour is baked into its gradient fill, not a .tint — see drawManiaNoteBody's doc.
      // positionVisual()'s bodyDrawn* guard draws it the first time this pooled visual is
      // (re)positioned below, in this same update() call — no skin-texture request either way, see
      // ManiaNoteVisual's doc comment.
      const colour = this.columnColours[note.column]
      v.edge.tint = lightenColour(colour, NOTE_EDGE_LIGHTEN)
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

    // Key-press visual feedback — every layer here (column glow, landing-glow pad, line halo,
    // judgement line) rides the same continuous pressIntensity() decay curve, ticked per frame; no
    // event-driven texture swap left anywhere (that used to be applyReceptorVisual()'s job — see
    // ManiaRulesetOptions.skin's doc for why it and every other loaded bitmap in this stage are gone).
    for (let c = 0; c < this.columnCount; c++) {
      const intensity = this.pressIntensity(c, timeMs)
      if (this.columnGlow[c]) this.columnGlow[c].alpha = intensity * COLUMN_GLOW_PEAK_ALPHA
      if (this.receptorGlow[c]) this.receptorGlow[c].alpha = RECEPTOR_PAD_BASE_ALPHA + intensity * (RECEPTOR_PAD_PEAK_ALPHA - RECEPTOR_PAD_BASE_ALPHA)
      if (this.hintLineGlow[c]) this.hintLineGlow[c].alpha = HINT_GLOW_BASE_ALPHA + intensity * (HINT_GLOW_PEAK_ALPHA - HINT_GLOW_BASE_ALPHA)
      if (this.hintLine[c]) this.hintLine[c].alpha = HINT_LINE_BASE_ALPHA + intensity * (HINT_LINE_PEAK_ALPHA - HINT_LINE_BASE_ALPHA)
    }

    this.tickExplosions(timeMs)
    this.tickJudgementPopups(timeMs)
  }

  /** Direction-aware note placement. `virtualNow` and `note.virtualStartMs`/`virtualEndMs` are real
   *  ms already run through the green-line SV integral (scrollSegments.ts — PARITY.md #9): the
   *  integral lives entirely in *which time values* get subtracted here, so the single
   *  `this.pixelsPerMs` scalar the #4/MSCROLL batch introduced and the up/down sign flip below are
   *  both untouched from before #9 — this method's y/height algebra is byte-for-byte the same as
   *  when it drove a single Sprite; it now also positions the bright edge strip off the same
   *  values, but the geometry it computes for the bar itself hasn't changed at all. Also owns the
   *  visual's alpha (hold-pulse × Hidden-fade, see the method's tail) and the body's own redraw
   *  (drawManiaNoteBody, only when its drawn width/height/colour actually changed) — `timeMs` (real,
   *  not `virtualNow`) is only ever used for the pulse's sine, same real-ms domain the constant's
   *  own doc already specifies. */
  private positionVisual(note: ManiaNoteState, virtualNow: number, timeMs: number): void {
    const v = note.visual
    if (!v) return
    const x = this.columnLeft[note.column]
    const w = this.noteWidths[note.column]
    v.edge.x = x
    v.edge.width = w

    const up = this.scrollDirection === 'up'
    // Pixel Y of the point that aligns with the judgement line exactly at note-virtual-time `t`.
    // 'down' is the pre-existing algebra verbatim (`judgementLineY - (t - virtualNow) *
    // pixelsPerMs`); 'up' is the same shape with the sign flipped, since a not-yet-due note must
    // render on the far side of the line from the direction it's travelling toward (below the
    // line, not above it).
    const leadingEdge = (t: number): number =>
      up ? this.judgementLineY + (t - virtualNow) * this.pixelsPerMs : this.judgementLineY - (t - virtualNow) * this.pixelsPerMs

    let y: number
    let height: number
    let headEdge: number
    if (note.kind === 'tap') {
      headEdge = leadingEdge(note.virtualStartMs)
      // 'down': headEdge is the bottom (leading) edge, bar spans upward from it — the old
      // bottom-left-anchor rect [headEdge-NOTE_HEIGHT, headEdge] verbatim, just expressed with a
      // top-left anchor now. 'up': headEdge is the top (leading) edge, bar spans downward.
      y = up ? headEdge : headEdge - NOTE_HEIGHT
      height = NOTE_HEIGHT
    } else {
      headEdge = note.holding ? this.judgementLineY : leadingEdge(note.virtualStartMs)
      const tailEdge = leadingEdge(note.virtualEndMs)
      height = Math.max(NOTE_HEIGHT, up ? tailEdge - headEdge : headEdge - tailEdge)
      y = up ? headEdge : headEdge - height
    }
    v.body.position.set(x, y)
    // drawManiaNoteBody draws in local (0,0)-(w,height) space, so a redraw is only needed when one
    // of those three actually changed since last drawn — never just because `y` (i.e. scroll
    // position) moved, which is every frame for every on-screen note. In practice this fires once at
    // spawn (bodyDrawn* start at NaN, guaranteed to mismatch) and, for a hold note, once per frame
    // only while `holding` is true (the only case `height` keeps changing after spawn).
    const colour = this.columnColours[note.column]
    if (v.bodyDrawnWidth !== w || v.bodyDrawnHeight !== height || v.bodyDrawnColour !== colour) {
      drawManiaNoteBody(v.body, w, height, colour, up)
      v.bodyDrawnWidth = w
      v.bodyDrawnHeight = height
      v.bodyDrawnColour = colour
    }

    // Bright leading-edge strip — always at whichever end of the bar is the "headEdge" side (the
    // end closest to being judged): the bottom of the bar for 'down' scroll, the top for 'up',
    // which is exactly `y` itself for 'up' and `y + height` for 'down'. True for taps and holds
    // alike since headEdge is computed the same way (judgement-line-relative) in both branches
    // above.
    const edgeHeight = Math.min(NOTE_EDGE_HEIGHT, height)
    v.edge.height = edgeHeight
    v.edge.y = up ? y : y + height - edgeHeight

    // Hold-note "being held" pulse — official DefaultBodyPiece/ArgonHoldNoteHittingLayer loop a
    // brightness pulse for as long as IsHitting stays bound true; this file has no tween loop, so
    // it's sampled directly off timeMs with a sine (see HOLD_PULSE_PERIOD_MS's doc comment). Reset
    // to full alpha as soon as the note stops being an actively-held hold (covers both "never was a
    // hold" and "was released/judged") rather than only touching it conditionally, so a note can
    // never get stuck at a mid-pulse alpha.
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

    if (note.kind === 'hold' && note.holding && !note.tailJudged && timeMs > note.endTime + windows.miss) {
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
    if (!note || note.headJudged) return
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
    // Release outside every tolerance (e.g. letting go immediately after pressing) still ends
    // the hold — it just can't be judged by tier, so it forces a Miss on the tail.
    const result = judgeOffset(timeMs - note.endTime, windows) ?? 'miss'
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

    this.receptorGlow = []
    this.columnGlow = []
    this.hintLine = []
    this.hintLineGlow = []
    this.pressed = []
    this.lastPressTime = []
    this.lastReleaseTime = []
    this.releaseStartIntensity = []
    this.isSpecial = []

    this.loaded = false
    this.windows = null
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
