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
  /** Optional skin source (see modes/registry.ts). Read for every gameplay-object texture in this
   *  stage: notes (`mania-note{col}` / `H`/`L`/`T`), receptor keys (`mania-key{col}` / `D`) and the
   *  stage frame bars (`mania-stage-left`/`-right`), all fetched via `getTextureUrl()` + `Assets.load`
   *  (loadStageTextures()). Every note/key across all columns shares ONE base texture per part and is
   *  distinguished only by `.tint` — that shared base texture is what lets pixi batch hundreds of
   *  notes into a handful of draw calls, the whole reason this pass moved off per-note procedural
   *  Graphics (each independent gradient fill was its own un-batchable draw call — a 97%-render CPU
   *  profile on real hardware). The default skin now rasterises its SVG sources at 2.5× (svgShapes.ts
   *  RASTER_SCALE), so a note magnified by the playfield letterbox stays crisp. Column colour is still
   *  never read from `skin.getComboColour()` — see argonColumnColour()'s own doc for why (mania column
   *  colour is its own official concept, and columnColours[] is the tint source here). */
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

/** A note's on-screen visual — skin-texture Sprites, following official legacy mania's three-piece
 *  layout (osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyNotePiece + LegacyBodyPiece):
 *    - `head`  — the tap note (`mania-note{col}`), or a hold's near-the-judgement-line cap
 *      (`mania-note{col}H`, its own distinct request — see noteHoldHeadTex's doc) — both resolve to
 *      the same rounded base texture in the default skin, so every tap head still shares one base
 *      texture across all columns and batches into a single draw call.
 *    - `body`  — a hold's stretched middle, `mania-note{col}L`, sized to span head→tail every frame.
 *    - `tail`  — a hold's far cap, `mania-note{col}T`, vertically flipped so its rounded end faces
 *      away from the judgement line for the current scroll direction.
 *  `body`/`tail` stay `visible = false` for tap notes (invisible children are skipped by pixi's
 *  batcher, so a tap-heavy section still batches into one draw call). All three share ONE base
 *  texture per part across every column — the per-column Argon colour is applied as `.tint`
 *  (noteTint()), exactly like a real legacy skin tints a near-white note image with its ColumnColours,
 *  which is what keeps every note batchable (shared base texture) instead of one draw call each. No
 *  per-note Graphics/FillGradient redraw any more (that was the pre-texture procedural approach and
 *  the source of the draw-call blow-up the texture pass fixes); the steady-state path only ever
 *  nudges Sprite transform/tint/alpha. */
class ManiaNoteVisual {
  readonly container = new Container()
  readonly body = new Sprite()
  readonly tail = new Sprite()
  readonly head = new Sprite()

  constructor() {
    this.body.anchor.set(0, 0)
    this.tail.anchor.set(0, 0)
    this.head.anchor.set(0, 0)
    // body behind, tail next, head on top — the near-line cap always reads as the crisp foreground.
    this.container.addChild(this.body, this.tail, this.head)
  }
}

/** Hit explosion at the judgement line — a port of Argon's ArgonHitExplosion as a DIRECTIONAL light
 *  burst: a mostly-white core light column (accent colour blended 80% toward white, additive) plus a
 *  wider accent glow and a few short particle streaks, all shooting AWAY from the judgement line (up
 *  the column for down-scroll, down for up-scroll) and expanding as they fade out over
 *  PoolableHitExplosion's 200ms DURATION. Geometry is redrawn on every acquire (spawnExplosion) — not
 *  per frame — same "Graphics content is cheap to redraw at spawn time, only alpha/scale move in the
 *  steady-state path" shape as taiko's drawNoteGraphics/drawDrumrollGraphics; the tick only fades and
 *  expands the container transform. */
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
 *  bitmap judgement-piece: the user asked judgement numbers specifically NOT read as a pixel texture). */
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
    // Bake the popup at a fixed high resolution so the number stays crisp under playfield magnification
    // (see TEXT_RESOLUTION). Set once at (re)config/spawn time — the value is constant, so the pooled
    // instance keeps it across reuse.
    this.label.resolution = TEXT_RESOLUTION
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

// osu.Game.Rulesets.Mania/Skinning/Argon/ArgonNotePiece.cs: NOTE_HEIGHT=42, in the same 1024x768
// reference columns.ts's own VISUAL_COLUMN_WIDTH cites — halved (×0.5) for this project's 512x384
// playfield the same way. This is the height of a tap note and of each cap (head/tail) of a hold;
// a hold's stretched middle (`body` sprite) fills whatever remains between the two caps. Roughly
// matches the note base texture's own 2:1 (64×32 authored) aspect against a typical column width,
// so the Sprite scales with minimal distortion (LegacyNotePiece scales the note image to the column
// width; we keep a fixed pixel height instead of the square default so dense stacks stay readable).
const NOTE_HEIGHT = 21
/** Corner radius (px) baked into the head/tail cap textures, expressed in NOTE_HEIGHT units: the cap
 *  SVG rounds its corners at radius 10 over a 32-tall viewBox, so a cap scaled to NOTE_HEIGHT rounds
 *  at NOTE_HEIGHT*(10/32). Used to inset the stretched middle `body` sprite of a hold note by this
 *  much at each end (positionVisual's hold branch) so the body's square rx=0 corners tuck UNDER the
 *  caps' rounded notches instead of squaring off the hold silhouette behind them. The caps overlap
 *  the inset body (spanLen >= NOTE_HEIGHT keeps the inset < half the span, so no gap/seam appears). */
const CAP_CORNER_PX = NOTE_HEIGHT * (10 / 32)
const COLUMN_PADDING = 2
/** The `mania-note{col}` base texture's own baked fill colour (skin/default: MANIA_COLUMN_COLOURS.
 *  normalA, what `mania-note1` resolves to — this file always requests column "1" as the neutral base
 *  and tints per column). noteTint() divides the desired Argon colour by this so the tinted result
 *  reads as the true Argon colour rather than a blue-shifted version of it (the base is near-white but
 *  not pure white). */
const NOTE_TEX_BASE = 0xdfe7ff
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

// --- Judgement-key visuals — three layers per column, driven every frame by the same
// pressIntensity(c, timeMs) curve above (update()'s key-press loop):
//  1. `keySprites` — the receptor KEY, a `mania-key{col}` (idle) / `mania-key{col}D` (pressed) skin
//     texture spanning the column width at the judgement line, tinted this column's Argon colour.
//     update() swaps its idle/pressed texture on press (official LegacyKeyArea/ArgonKeyArea swap the
//     same KeyImage/KeyImageDown pair) and lifts its alpha between RECEPTOR_PAD_BASE/PEAK_ALPHA.
//  2. `hintLine` — the sharp, thin (HINT_LINE_HEIGHT) bright line sitting exactly at the judgement
//     line, tinted a whitened version of the column colour (not plain white) so it still reads as
//     "this column" at a glance. A Texture.WHITE Sprite (all columns share that base → they batch).
//  3. `hintLineGlow` — a soft, wider (HINT_GLOW_HEIGHT), low-alpha halo centred on the same line,
//     this column's raw colour, additive — the "hint line has its own small bloom" ArgonHitTarget
//     itself renders as a blurred sprite; this file has no blur filter, so a soft-edged Graphics
//     rect stands in for it. Kept procedural: a handful of static per-column shapes whose only
//     per-frame change is `.alpha`, not the per-object draw-call hotspot the scrolling notes were.
const RECEPTOR_HEIGHT = 26
const RECEPTOR_PAD_BASE_ALPHA = 0.7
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
/** Stage-frame side bars' own constant alpha — one flat value for the `mania-stage-left`/`-right`
 *  Sprites (loadStageTextures). */
const STAGE_BAR_ALPHA = 0.85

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
/** How far (px) past a note's own height the directional light column reaches away from the
 *  judgement line — the Argon ArgonHitExplosion reads as a burst shooting UP the column (down-scroll)
 *  / DOWN the column (up-scroll), not a note-sized centred pad. */
const EXPLOSION_REACH = 20
/** Starting y-scale of the light column at spawn; the tick eases it toward 1 as it fades, so the
 *  burst visibly EXPANDS away from the line. Pure container-transform animation (no per-frame Graphics
 *  rebuild) — geometry is baked once at acquire. */
const EXPLOSION_EXPAND_FROM = 0.6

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

/** The `.tint` a note/receptor Sprite needs so a near-white base texture (NOTE_TEX_BASE) displays as
 *  `colour`. pixi multiplies texture pixels by the tint, so a base that isn't pure white would shift
 *  every column's Argon colour (blue-ward, here); dividing the desired colour by the base's own
 *  channels (clamped to 0xff) cancels that shift, so the on-screen note reads as the true Argon
 *  colour. This is the same idea as a legacy skin tinting a white note image with its ColumnColours,
 *  just corrected for the default skin's base not being pure white. */
function noteTint(colour: number): number {
  const c = channelsOf(colour)
  const base = channelsOf(NOTE_TEX_BASE)
  const r = base.r ? Math.min(255, Math.round((c.r * 255) / base.r)) : 255
  const g = base.g ? Math.min(255, Math.round((c.g * 255) / base.g)) : 255
  const b = base.b ? Math.min(255, Math.round((c.b * 255) / base.b)) : 255
  return (r << 16) | (g << 8) | b
}

/** Positions a top-left-anchored (anchor 0,0) note-piece Sprite so it occupies the pixel rect
 *  [x, topY]–[x+w, topY+h], scaling the shared base texture to that size (never touching its
 *  aspect-preserving batch-ability — every column's piece is the same base texture at a different
 *  scale/tint). `flipV` mirrors the sprite vertically in place (used for a hold's far `tail` cap so
 *  its rounded end always faces away from the judgement line): with anchor (0,0) a negative y-scale
 *  draws upward from the anchor, so the anchor is moved to the rect's bottom edge to keep the
 *  occupied rect unchanged. Only ever nudges transform — no per-frame geometry rebuild. */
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
  /** Receptor key per column — `mania-key{col}` (idle) / `mania-key{col}D` (pressed) texture, tinted
   *  per Argon column. update()'s key-press loop swaps its texture on press; replaces the old
   *  procedural landing-glow pad. */
  private keySprites: Sprite[] = []
  private columnGlow: Graphics[] = []
  private hintLine: Sprite[] = []
  private hintLineGlow: Graphics[] = []
  /** Stage left/right frame bars — `mania-stage-left`/`-right` Sprites, index 0/1 respectively (each
   *  requests its own element name — see loadStageTextures()'s doc — though both resolve to the same
   *  base texture in the default skin, so the two bars still batch together there). Textures land
   *  asynchronously (loadStageTextures). */
  private stageBarSprites: Sprite[] = []

  // --- Shared gameplay-object base textures (loadStageTextures) — ONE per note/key part across every
  // column; the per-column Argon colour is applied as Sprite.tint, so all notes/keys stay batchable.
  // Start EMPTY and are swapped in when Assets.load resolves; positionVisual()/update() re-assign the
  // shared texture every frame (a same-reference no-op once loaded) so a note spawned before its
  // texture arrived heals automatically. `textureGen` guards a late Assets.load resolution from
  // writing into a since-disposed/reloaded stage.
  private noteHeadTex: Texture = Texture.EMPTY
  /** A hold's head cap specifically (`mania-note{col}H`, LegacyNotePiece's HoldNoteHeadImage lookup)
   *  — requested separately from noteHeadTex (the no-suffix NoteImage lookup a tap note uses) so a
   *  real imported skin with genuinely distinct tap/hold-head art renders correctly; the default skin
   *  happens to resolve both to the same bytes (see loadStageTextures()'s doc), so this costs nothing
   *  extra there. Falls back to noteHeadTex if unset (skin/element absent) via positionVisual()'s own
   *  `|| this.noteHeadTex`. */
  private noteHoldHeadTex: Texture = Texture.EMPTY
  private noteBodyTex: Texture = Texture.EMPTY
  private noteTailTex: Texture = Texture.EMPTY
  private keyUpTex: Texture = Texture.EMPTY
  private keyDownTex: Texture = Texture.EMPTY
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
        v.tail.scale.y = Math.abs(v.tail.scale.y) // undo the down-scroll tail flip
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
   *  gradient), stage left/right border Sprites, the judgement-key cluster (receptor-key sprite →
   *  line halo → sharp judgement line, back-to-front), note layer, then the two event-driven overlay
   *  layers (explosions above notes, judgement popups above everything — official Column.cs proxies
   *  its hit explosions into TopLevelContainer for exactly this reason: a burst has to read as
   *  sitting *on* the note it just consumed). Every element is built once here; the skin-texture
   *  Sprites (keys, stage bars) are created EMPTY and filled asynchronously by loadStageTextures(),
   *  while the column background / press-glow / hint halo stay procedural (few, static, alpha-only). */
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

    // Stage borders — official Stage's left/right frame (`mania-stage-left`/`-right`), hugging the
    // narrow centred stage (stageLeft/stageWidth) rather than the full 512-wide playfield edges, so
    // they read as framing "this narrow strip is the mania stage". Each side requests its own element
    // name (loadStageTextures) rather than sharing one lookup — the default skin happens to resolve
    // both to the same bar image (so they still batch together there), but a real imported skin
    // supplying genuinely distinct left/right art renders correctly too. Created EMPTY here,
    // sized/assigned once Assets.load resolves.
    // Additive blend so the (deliberately low-opacity, 12% white) bar texture reads as a subtle
    // glowing frame edge against the dark stage rather than a near-invisible grey strip.
    this.stageBarSprites = []
    const leftBar = new Sprite()
    leftBar.position.set(this.stageLeft - STAGE_BAR_WIDTH, 0)
    leftBar.alpha = STAGE_BAR_ALPHA
    leftBar.blendMode = 'add'
    this.playfield.addChild(leftBar)
    this.stageBarSprites.push(leftBar)

    const rightBar = new Sprite()
    rightBar.position.set(this.stageLeft + this.stageWidth, 0)
    rightBar.alpha = STAGE_BAR_ALPHA
    rightBar.blendMode = 'add'
    this.playfield.addChild(rightBar)
    this.stageBarSprites.push(rightBar)

    // Judgement-key cluster, one per column, back-to-front: the receptor KEY (skin texture), a soft
    // halo, and a sharp judgement line. The key uses `mania-key{col}` (idle) / `mania-key{col}D`
    // (pressed) — one shared base texture across every column, tinted per Argon column; update()'s
    // key-press loop swaps its texture and lifts its alpha on press (official LegacyKeyArea/
    // ArgonKeyArea swap the same KeyImage/KeyImageDown pair). The halo and line stay procedural (a
    // handful of static per-column Graphics whose only per-frame change is `.alpha` — not a draw-call
    // hotspot the way the scrolling notes were).
    const receptorY = up ? this.judgementLineY : this.judgementLineY - RECEPTOR_HEIGHT
    const hintY = up ? this.judgementLineY : this.judgementLineY - HINT_LINE_HEIGHT
    const glowLineY = up ? this.judgementLineY : this.judgementLineY - HINT_GLOW_HEIGHT
    this.keySprites = []
    this.hintLineGlow = []
    this.hintLine = []
    for (let c = 0; c < this.columnCount; c++) {
      const colour = this.columnColours[c]

      // 1. Receptor key — skin texture spanning the full column width at the judgement line, tinted
      // this column's Argon colour. Texture (idle/pressed) is assigned + sized in update() once
      // Assets.load resolves; here it's just positioned/tinted/parented.
      const key = new Sprite()
      key.anchor.set(0, 0)
      // Same base-corrected tint as the notes (the key texture shares the notes' near-white base),
      // so a column's key reads as the exact same Argon colour as the notes falling into it.
      key.tint = noteTint(colour)
      key.alpha = RECEPTOR_PAD_BASE_ALPHA
      key.position.set(this.columnEdgeLeft[c], receptorY)
      this.playfield.addChild(key)
      this.keySprites.push(key)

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

  /** Kicks off the async `Assets.load()` for every gameplay-object base texture this stage needs —
   *  ONE per note/key part (column "1" is requested as the neutral base; the per-column Argon colour
   *  is applied as `.tint`, so all notes/keys share these base textures and batch). Results land into
   *  the shared-texture fields (positionVisual()/update() re-read them every frame, so a note spawned
   *  before its texture arrived heals as soon as it does). `textureGen` (bumped by every dispose())
   *  discards a resolution that arrives after this stage was torn down or reloaded. All names go
   *  through the skin's own forgiving matcher (resolveTexture.ts); a null URL (skin absent / element
   *  unmatched) simply leaves that field EMPTY — the corresponding Sprites render nothing rather than
   *  crashing. Tap notes and a hold's head cap, and the left/right stage bars, each request their own
   *  official element name (NoteImage vs HoldNoteHeadImage; 'mania-stage-left' vs '-right') rather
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
    load('mania-key1', (t) => { this.keyUpTex = t })
    load('mania-key1D', (t) => { this.keyDownTex = t })
    load('mania-stage-left', (t) => {
      const left = this.stageBarSprites[0]
      if (left) { left.texture = t; left.width = STAGE_BAR_WIDTH; left.height = PLAYFIELD_HEIGHT }
    })
    load('mania-stage-right', (t) => {
      const right = this.stageBarSprites[1]
      if (right) { right.texture = t; right.width = STAGE_BAR_WIDTH; right.height = PLAYFIELD_HEIGHT }
    })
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
    // Directional burst: the light shoots AWAY from the judgement line — up the column for down-scroll
    // (line at the bottom → negative y), down for up-scroll (line at the top → positive y). `dir` is
    // the sign of that away-axis in screen space; the container origin sits on the line, so every piece
    // is drawn from y=0 out to `dir * len`. All geometry is baked here at acquire — the steady-state
    // tick only fades/expands the container transform (no per-frame Graphics rebuild).
    const dir = this.scrollDirection === 'up' ? 1 : -1
    const len = NOTE_HEIGHT + EXPLOSION_REACH
    const v = this.explosionPool.acquire()

    // Bright near-white core: a slim column reaching `len` px away from the line.
    const coreW = colW * 0.5
    const coreX = (colW - coreW) / 2
    v.core.clear()
      .roundRect(coreX, dir < 0 ? -len : 0, coreW, len, coreW * 0.5)
      .fill({ color: coreColour, alpha: 0.95 })
    // A few short particle streaks scattered across the column, each shooting away from the line by a
    // random fraction of the core length (baked once here, so the scatter is fixed for this burst).
    for (let p = 0; p < 3; p++) {
      const pw = colW * (0.05 + Math.random() * 0.05)
      const px = colW * (0.12 + Math.random() * 0.76) - pw / 2
      const plen = len * (0.45 + Math.random() * 0.55)
      v.core.roundRect(px, dir < 0 ? -plen : 0, pw, plen, pw * 0.5).fill({ color: coreColour, alpha: 0.7 })
    }
    // Soft accent glow: wider, dimmer, reaching a touch past the column edges and slightly further out.
    const glowLen = len + EXPLOSION_GLOW_PAD * 2
    v.glow.clear()
      .roundRect(-EXPLOSION_GLOW_PAD, dir < 0 ? -glowLen : 0, colW + EXPLOSION_GLOW_PAD * 2, glowLen, colW * 0.3)
      .fill({ color: accent, alpha: EXPLOSION_GLOW_ALPHA })

    v.container.position.set(this.columnEdgeLeft[column], this.judgementLineY)
    v.container.alpha = 1
    v.container.scale.set(1, EXPLOSION_EXPAND_FROM)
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
      // Expand the directional light column away from the line as it fades (transform-only, geometry
      // stays baked). Origin is on the judgement line, so growing y-scale pushes the far end outward.
      v.container.scale.y = EXPLOSION_EXPAND_FROM + (1 - EXPLOSION_EXPAND_FROM) * t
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
      // Per-column Argon colour as a shared-base-texture tint (noteTint's own doc) — set once at
      // spawn, not per frame; positionVisual() assigns the shared textures + geometry below in this
      // same update() call. All three pieces carry the same tint so head/body/tail read as one note.
      const tint = noteTint(this.columnColours[note.column])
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

    // Key-press visual feedback — the receptor key swaps its idle/pressed skin texture (like official
    // LegacyKeyArea/ArgonKeyArea) and lifts alpha on press; the column glow, line halo and judgement
    // line ride the same continuous pressIntensity() decay curve, ticked per frame.
    for (let c = 0; c < this.columnCount; c++) {
      const intensity = this.pressIntensity(c, timeMs)
      if (this.columnGlow[c]) this.columnGlow[c].alpha = intensity * COLUMN_GLOW_PEAK_ALPHA
      const key = this.keySprites[c]
      if (key) {
        // Swap idle↔pressed skin texture (same base dims, so scale stays valid across the swap) and
        // size to the column the first frame a non-EMPTY texture is available. EMPTY (pre-load) is
        // skipped so the key simply isn't drawn until its texture arrives.
        const tex = this.pressed[c] ? this.keyDownTex : this.keyUpTex
        if (tex !== Texture.EMPTY) {
          key.texture = tex
          key.width = this.columnVisualWidth[c]
          key.height = RECEPTOR_HEIGHT
        }
        key.alpha = RECEPTOR_PAD_BASE_ALPHA + intensity * (RECEPTOR_PAD_PEAK_ALPHA - RECEPTOR_PAD_BASE_ALPHA)
      }
      if (this.hintLineGlow[c]) this.hintLineGlow[c].alpha = HINT_GLOW_BASE_ALPHA + intensity * (HINT_GLOW_PEAK_ALPHA - HINT_GLOW_BASE_ALPHA)
      if (this.hintLine[c]) this.hintLine[c].alpha = HINT_LINE_BASE_ALPHA + intensity * (HINT_LINE_PEAK_ALPHA - HINT_LINE_BASE_ALPHA)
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
   *  Graphics bar). Taps show only the `head` cap; holds show `head` (near-line cap) + `body`
   *  (stretched middle) + `tail` (far cap, vertically flipped for 'down' so its rounded end faces
   *  outward), following official legacy mania's three-piece layout. Also owns the visual's alpha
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
    // never shows nothing just because the more specific request hasn't resolved yet.
    v.head.visible = true
    v.head.texture = note.kind === 'tap' ? this.noteHeadTex : (this.noteHoldHeadTex !== Texture.EMPTY ? this.noteHoldHeadTex : this.noteHeadTex)

    let headEdge: number
    if (note.kind === 'tap') {
      v.body.visible = false
      v.tail.visible = false
      headEdge = leadingEdge(note.virtualStartMs)
      // 'down': headEdge is the bottom (leading) edge, cap occupies [headEdge-NOTE_HEIGHT, headEdge].
      // 'up': headEdge is the top edge, cap occupies [headEdge, headEdge+NOTE_HEIGHT].
      placePiece(v.head, x, up ? headEdge : headEdge - NOTE_HEIGHT, w, NOTE_HEIGHT, false)
    } else {
      v.body.visible = true
      v.tail.visible = true
      v.body.texture = this.noteBodyTex
      v.tail.texture = this.noteTailTex
      headEdge = note.holding ? this.judgementLineY : leadingEdge(note.virtualStartMs)
      const tailEdge = leadingEdge(note.virtualEndMs)
      // Minimum-length clamp so a zero/near-zero hold still reads as a bar rather than collapsing.
      const spanLen = Math.max(NOTE_HEIGHT, Math.abs(headEdge - tailEdge))
      if (up) {
        // Near end = top (headEdge), far end = bottom (headEdge + spanLen). Body is inset by the cap
        // corner radius at both ends so the caps' rounded ends — not the body's square corners —
        // form the hold's outline (see CAP_CORNER_PX).
        placePiece(v.body, x, headEdge + CAP_CORNER_PX, w, spanLen - 2 * CAP_CORNER_PX, false)
        placePiece(v.head, x, headEdge, w, NOTE_HEIGHT, false)
        placePiece(v.tail, x, headEdge + spanLen - NOTE_HEIGHT, w, NOTE_HEIGHT, false)
      } else {
        // Near end = bottom (headEdge), far end = top (headEdge - spanLen). Tail flipped so its
        // rounded cap points up, away from the judgement line below.
        const top = headEdge - spanLen
        // Body inset by the cap corner radius at both ends so the caps' rounded ends form the
        // outline (see CAP_CORNER_PX).
        placePiece(v.body, x, top + CAP_CORNER_PX, w, spanLen - 2 * CAP_CORNER_PX, false)
        placePiece(v.head, x, headEdge - NOTE_HEIGHT, w, NOTE_HEIGHT, false)
        placePiece(v.tail, x, top, w, NOTE_HEIGHT, true)
      }
    }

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
    // Bump the texture generation so any still-in-flight Assets.load() resolution (loadStageTextures)
    // is discarded instead of writing a texture into a torn-down stage. Shared base textures
    // themselves are Assets-managed and intentionally NOT destroyed (they're reused next play, and
    // the pooled Sprites below destroy with `{children:true}` only — never `{texture:true}` — so a
    // shared base texture is never freed out from under another Sprite still holding it).
    this.textureGen++
    this.noteHeadTex = Texture.EMPTY
    this.noteHoldHeadTex = Texture.EMPTY
    this.noteBodyTex = Texture.EMPTY
    this.noteTailTex = Texture.EMPTY
    this.keyUpTex = Texture.EMPTY
    this.keyDownTex = Texture.EMPTY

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

    this.keySprites = []
    this.stageBarSprites = []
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
