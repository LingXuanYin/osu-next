// osu!taiko ModeRuleset implementation.
//
// Rendering: procedural PixiJS Graphics only (no ripped skin assets, per project rules) — don/kat
// hit circles distinguished by fill colour, "big"/finisher notes drawn larger, drumrolls as a
// scrolling bar you tap through, spinners as a shake-to-fill ring. All gameplay sprites are
// acquired/released through ObjectPool (SPEC.md #3) and mutated in place per frame (position/
// alpha/scale only) — no `new Graphics()` in the steady-state update() path.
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
//   - texture-audit pass (team lead 2026-07-22, "命中的数字不要有贴图" + global sweep): don/kat notes,
//     drumrolls and the input drum used to load real skin textures ('taikohitcircle'/'taiko-drum-
//     outer'/...) and swap them in OVER this file's own "always-drawn Graphics fallback" the moment
//     one resolved -- which, since the default skin resolves every one of those names to a rasterised
//     SVG (skin/default/resolveTexture.ts), it always did in practice. That silently contradicted
//     this header's own "procedural PixiJS Graphics only" claim, and a rasterised texture gets
//     visibly soft once the playfield's real letterbox scale stretches it further (engine/PixiApp.ts
//     resize()). All skin-texture loading (loadTexture/Assets.load, every `sprite`/`outerSprite`/
//     `innerSprite` field) is removed below; the Graphics body is now the only visual, same as it
//     always claimed to be.
import { Container, Graphics, Text } from 'pixi.js'
import type { Beatmap, TimingPoint } from '../../beatmap/types'
import { ObjectPool } from '../../engine/ObjectPool'
import { attachTaikoStageTransform, PLAYFIELD_WIDTH } from '../../engine/PixiApp'
import type { SkinSource } from '../../skin/types'
import type { SamplePlayer } from '../../audio/SamplePlayer'
import type { HitEvent, InputEvent, JudgementResult, ModeRuleset, ScoreState } from '../shared/Ruleset'
import { convertTaikoBeatmap } from './convert'
import { AccumulatingHealthProcessor } from './health'
import { computeTaikoHitWindows, judgeTaikoTiming, type TaikoHitWindows } from './hitWindows'
import { getBaseScore, TaikoScoreProcessor } from './scoring'
import type { TaikoBarLine, TaikoDrumroll, TaikoHit, TaikoHitType, TaikoObject, TaikoSpinner } from './types'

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
const DRUM_FLASH_SHRINK = 0.08

const EXPLOSION_DURATION_MS = 600

const DRUMROLL_IDLE_COLOUR = 0xd9b84f
const DRUMROLL_IDLE_BIG_COLOUR = 0xd98a4f
const DRUMROLL_ENGAGED_COLOUR = 0xfff0b0
const DRUMROLL_ENGAGED_BIG_COLOUR = 0xffd59a

const KIAI_WASH_COLOUR = 0xffd54f
const KIAI_WASH_PEAK_ALPHA = 0.25
const KIAI_TRANSITION_MS = 400

type DrumAction = 'don1' | 'don2' | 'kat1' | 'kat2'

function isDrumAction(action: string): action is DrumAction {
  return action === 'don1' || action === 'don2' || action === 'kat1' || action === 'kat2'
}

// Each pooled visual is a flat-colour Graphics "body" — the ONLY visual now (see this file's own
// texture-audit header note: this used to also carry an initially-hidden Sprite that swapped in
// once/if the skin resolved a real texture, which in practice was always, silently overriding this
// comment's "flat-colour Graphics" claim). `container` is what gets positioned/added to the stage;
// `token` is kept even though nothing async writes through it any more, matching every other pooled
// visual's field shape in this file.
class NoteVisual {
  readonly container = new Container()
  readonly body = new Graphics()
  token = 0
  constructor() {
    this.container.addChild(this.body)
  }
}

class DrumrollVisual {
  readonly container = new Container()
  readonly body = new Graphics()
  token = 0
  constructor() {
    this.container.addChild(this.body)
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

/** Always-visible left-edge drum icon (P0 audit finding: no drum was rendered at all) — two halves
 *  (left/right), each a rim (kat, outer) + centre (don, inner) Graphics half-disc, matching
 *  DefaultInputDrum.cs's "two TaikoHalfDrum, each an outer rim sprite + inner centre sprite" shape.
 *  Not pooled: one-shot per loadBeatmap, torn down with the rest of staticLayer, same as the old
 *  laneBg/receptor Graphics. Used to also carry outerSprite/innerSprite skin-texture Sprites layered
 *  *behind* these quadrants (so removing them changes nothing visible -- they were always fully
 *  hidden by the opaque Graphics drawn on top, see this file's texture-audit header note). */
class DrumVisual {
  readonly container = new Container()
  readonly leftRim = new Graphics()
  readonly rightRim = new Graphics()
  readonly leftCentre = new Graphics()
  readonly rightCentre = new Graphics()
  readonly outline = new Graphics()
  constructor() {
    this.container.addChild(this.leftRim, this.rightRim, this.leftCentre, this.rightCentre, this.outline)
  }
}

interface ActiveVisual {
  obj: TaikoObject
  visual: TaikoVisual
  judgedAtMs: number | null
  judgedComboValue: number
  judgedBaseValue: number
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

// Flat, matte fill only — no rim-light stroke (team lead 2026-07-22: the previous white outline on
// "big" notes read as a glossy/3D sphere in screenshots; ppy/osu's actual DrawableHit is a flat
// solid-colour circle, distinguished as "big" purely by size, never by an added highlight ring).
function drawNoteGraphics(gfx: Graphics, colour: number, big: boolean): void {
  gfx.clear()
  const radius = big ? BIG_NOTE_RADIUS : NOTE_RADIUS
  gfx.circle(0, 0, radius).fill(colour)
}

/** Draws the drumroll body once in flat white; the actual idle/engaged colour (see
 *  DRUMROLL_*_COLOUR / tickDrumroll's rolling-glow) is applied via `.tint`, never by re-clearing
 *  and redrawing this geometry — width/height don't change after a drumroll is configured, only
 *  its colour does, once per active frame. */
function drawDrumrollGraphics(gfx: Graphics, widthPx: number, height: number): void {
  gfx.clear()
  gfx.roundRect(0, -height / 2, Math.max(4, widthPx), height, height / 2).fill({ color: 0xffffff, alpha: 0.85 })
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

/** Half-disc "pie" shape centred on the Graphics' own local (0,0) — used for both the drum's
 *  4 quadrants (see createDrumVisual) and nothing else. `side` picks which half of the circle
 *  (mirrors DefaultInputDrum.cs's left/right TaikoHalfDrum split). */
function drawHalfDisc(gfx: Graphics, side: 'left' | 'right', radius: number, colour: number): void {
  gfx.clear()
  const start = side === 'left' ? Math.PI / 2 : -Math.PI / 2
  const end = side === 'left' ? (3 * Math.PI) / 2 : Math.PI / 2
  gfx.moveTo(0, 0).arc(0, 0, radius, start, end).lineTo(0, 0).fill({ color: colour, alpha: 1 })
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
  /** Accepted for API symmetry with modes/registry.ts (which passes the same `skin` to every
   *  ModeRuleset uniformly) but otherwise unused: don/kat colours are ALWAYS the fixed DON_COLOUR/
   *  KAT_COLOUR constants regardless of skin (ppy/osu#29530: there is no supported skin.ini way to
   *  customize these two colours in either stable or lazer — they are not read from the skin's
   *  Combo colour slots, unlike this port's previous behaviour), and every note/drumroll/drum visual
   *  is plain Graphics now — see this file's texture-audit header note for why the skin-texture-swap
   *  machinery that used to read this option was removed. */
  skin?: SkinSource
  samplePlayer?: SamplePlayer
  /** Selected mod acronyms (osu.OsuRuleset.ts's OsuRulesetOptions.mods vocabulary — 'HD', ...).
   *  Optional, defaults to `[]` (nomod) so existing call sites that haven't been updated to pass
   *  this still build and play unmodded. Only 'HD' (TaikoModHidden) has any effect below; every
   *  other value is silently ignored. */
  mods?: readonly string[]
}

export class TaikoRuleset implements ModeRuleset {
  readonly id = 'taiko' as const

  private readonly samplePlayer?: SamplePlayer
  private readonly mods: readonly string[]
  /** TaikoModHidden.cs — cached once from `mods` since it never changes mid-play. */
  private readonly hidden: boolean

  private root: Container | null = null
  private objectLayer: Container | null = null
  private staticLayer: Container | null = null
  private barLineLayer: Container | null = null
  private explosionLayer: Container | null = null
  private laneBg: Graphics | null = null
  private kiaiWash: Graphics | null = null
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
    // options.skin is accepted-but-unused: modes/registry.ts passes the same `skin` to every
    // ModeRuleset uniformly, but taiko no longer loads any skin texture (see this file's texture-
    // audit header note) and don/kat colours are fixed constants regardless of skin (see
    // TaikoRulesetOptions.skin's own doc comment), so there is nothing left here to read it for.
    this.samplePlayer = options.samplePlayer
    this.mods = options.mods ?? []
    this.hidden = this.mods.includes('HD')
  }

  loadBeatmap(beatmap: Beatmap, stage: Container): void {
    this.resetGameplayState()

    // Replaces a cached `beatmap.general.sampleSet`: the bank / sampleIndex / volume of every note
    // now come from the SampleControlPoint governing that note's own time (docs/AUDIO.md §1.7),
    // which is what makes a mapper's hitsound arrangement audible at all (硬伤 #4).
    this.samplePlayer?.setBeatmap(beatmap)
    const converted = convertTaikoBeatmap(beatmap)
    this.objects = converted.objects
    this.spawnIndex = 0
    this.allObjectsFinished = false
    this.hitCounts = {}
    this.hitEvents = []
    this.pendingBigHit = null

    this.barLines = converted.barLines
    this.barLineSpawnIndex = 0
    this.timingPoints = beatmap.timingPoints

    this.hitWindows = computeTaikoHitWindows(beatmap.difficulty.overallDifficulty)
    // Taiko only ever awards Great/Ok (docs/ALGORITHMS.md Part 1.3) — miss is deliberately
    // excluded, see ScoreState.hitWindowsMs's own doc.
    this.hitWindowsMs = { great: this.hitWindows.great, ok: this.hitWindows.ok }
    this.scoreProcessor = new TaikoScoreProcessor(this.objects)
    this.healthProcessor = new AccumulatingHealthProcessor(beatmap.difficulty.hpDrainRate, converted.hitObjectCount)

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
    this.receptor = new Graphics().circle(0, 0, BIG_NOTE_RADIUS + 6).stroke({ width: 3, color: 0xffffff, alpha: 0.8 })
    this.drum = this.createDrumVisual()
    this.staticLayer.addChild(this.laneBg, this.kiaiWash, this.receptor, this.drum.container)

    // Real screen dimensions aren't known until PixiApp's letterbox-cancelling transform is
    // attached (see engine/PixiApp.ts's attachTaikoStageTransform doc) — this both installs that
    // transform on `this.root` and synchronously runs layoutStatic() once with the real current
    // canvas size, finishing the width/height-dependent half of the setup above (full-width lane
    // background, receptor/drum position, scroll-speed calibration).
    this.taikoTransformDispose = attachTaikoStageTransform(stage, this.root, (w, h) => this.layoutStatic(w, h))
  }

  /** Real-px layout, recomputed on every canvas resize — see attachTaikoStageTransform's call site
   *  above and this file's header note on the real-screen-px coordinate space. */
  private layoutStatic(screenWidth: number, screenHeight: number): void {
    this.bandHeight = Math.min(BAND_HEIGHT_MAX, Math.max(BAND_HEIGHT_MIN, screenHeight * BAND_HEIGHT_FRACTION))
    this.bandTop = TOP_HUD_CLEARANCE
    this.laneY = this.bandTop + this.bandHeight / 2
    this.visualScale = screenWidth / PLAYFIELD_WIDTH

    this.laneBg?.clear().rect(0, this.bandTop, screenWidth, this.bandHeight).fill({ color: 0x101018, alpha: 0.55 })
    this.kiaiWash?.clear().rect(0, this.bandTop, screenWidth, this.bandHeight).fill({ color: KIAI_WASH_COLOUR })
    this.receptor?.position.set(HIT_X, this.laneY)
    this.drum?.container.position.set(DRUM_CENTER_X, this.laneY)
    for (const bl of this.activeBarLines) drawBarLineGraphics(bl.visual.line, bl.major, this.bandHeight)
  }

  /** Builds the always-visible left-edge drum icon: 4 flashable procedural half-discs (rim=kat
   *  outer, centre=don inner, per side). Used to also load real skin textures layered behind these
   *  quadrants — removed (see this file's texture-audit header note); the quadrants were always
   *  fully opaque, so nothing behind them was ever visible either way. */
  private createDrumVisual(): DrumVisual {
    const v = new DrumVisual()
    v.outline.circle(0, 0, DRUM_RADIUS + 3).stroke({ width: 3, color: 0xffffff, alpha: 0.5 })
    drawHalfDisc(v.leftRim, 'left', DRUM_RADIUS, KAT_COLOUR)
    drawHalfDisc(v.rightRim, 'right', DRUM_RADIUS, KAT_COLOUR)
    drawHalfDisc(v.leftCentre, 'left', DRUM_INNER_RADIUS, DON_COLOUR)
    drawHalfDisc(v.rightCentre, 'right', DRUM_INNER_RADIUS, DON_COLOUR)
    v.leftRim.alpha = DRUM_IDLE_ALPHA
    v.rightRim.alpha = DRUM_IDLE_ALPHA
    v.leftCentre.alpha = DRUM_IDLE_ALPHA
    v.rightCentre.alpha = DRUM_IDLE_ALPHA
    return v
  }

  update(timeMs: number): void {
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
      return { obj, visual: v, judgedAtMs: null, judgedComboValue: 0, judgedBaseValue: 0 }
    }
    if (obj.kind === 'drumroll') {
      const v = this.drumrollPool.acquire()
      this.configureDrumrollVisual(v, obj)
      v.container.visible = true
      this.objectLayer?.addChild(v.container)
      return { obj, visual: v, judgedAtMs: null, judgedComboValue: 0, judgedBaseValue: 0 }
    }
    const v = this.spinnerPool.acquire()
    this.configureSpinnerVisual(v, obj)
    v.container.visible = true
    this.objectLayer?.addChild(v.container)
    return { obj, visual: v, judgedAtMs: null, judgedComboValue: 0, judgedBaseValue: 0 }
  }

  private configureNoteVisual(v: NoteVisual, obj: TaikoHit): void {
    const colour = this.noteColour(obj.hitType)
    drawNoteGraphics(v.body, colour, obj.big)
    v.body.visible = true
  }

  private configureDrumrollVisual(v: DrumrollVisual, obj: TaikoDrumroll): void {
    const widthPx = Math.max(4, (obj.endTime - obj.time) * obj.pxPerMs * this.visualScale)
    const height = (obj.big ? BIG_NOTE_RADIUS : NOTE_RADIUS) * 2
    const idleColour = obj.big ? DRUMROLL_IDLE_BIG_COLOUR : DRUMROLL_IDLE_COLOUR
    drawDrumrollGraphics(v.body, widthPx, height)
    v.body.visible = true
    v.body.tint = idleColour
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
    v.body.tint = colour
    return true
  }

  private tickSpinner(item: ActiveVisual, obj: TaikoSpinner, timeMs: number): boolean {
    if (timeMs > obj.endTime) {
      obj.finalized = true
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

    if (result !== 'miss' && obj.big) {
      item.judgedComboValue = this.scoreProcessor.combo
      item.judgedBaseValue = getBaseScore(result)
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
   */
  private tryUpgradeToStrong(hitType: TaikoHitType, action: string, timeMs: number): boolean {
    const pending = this.pendingBigHit
    if (!pending || pending.action === action) return false
    if (timeMs - pending.timeMs > SIMULTANEOUS_BIG_WINDOW_MS) return false
    const obj = pending.item.obj
    if (obj.kind !== 'hit' || !obj.big || obj.strong || obj.result === 'miss' || obj.hitType !== hitType) return false

    obj.strong = true
    this.scoreProcessor.upgradeToStrong(pending.item.judgedBaseValue, pending.item.judgedComboValue)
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
      this.healthProcessor.applyResult(obj.big ? 'bigTick' : 'tick')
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
      this.scoreProcessor.recordSpinnerTick()
      this.healthProcessor.applyResult('spinnerTick')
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

  // --- Input drum flash (P0 fix): judgement-independent per-quadrant press feedback. Values are
  // mutated (alpha/scale only) every frame, never redrawn — see applyQuadrant's own doc. ------------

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
   *  animate as elapsed-since" shape as animateJudged above) — mutates alpha/scale only, never
   *  redraws the quadrant's geometry, matching modes/mania/ManiaRuleset.ts's pressIntensity()
   *  convention for continuous per-frame press feedback. */
  private applyQuadrant(gfx: Graphics, action: DrumAction, timeMs: number): void {
    const pressedAt = this.drumPressAtMs[action]
    const t = pressedAt === null ? 1 : Math.min(1, Math.max(0, (timeMs - pressedAt) / DRUM_FLASH_MS))
    gfx.alpha = DRUM_IDLE_ALPHA + (1 - DRUM_IDLE_ALPHA) * (1 - t)
    gfx.scale.set(1 - DRUM_FLASH_SHRINK * (1 - t))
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
    this.root?.parent?.removeChild(this.root)
    this.root?.destroy({ children: true })
    this.root = null
    this.objectLayer = null
    this.staticLayer = null
    this.barLineLayer = null
    this.explosionLayer = null
    this.laneBg = null
    this.kiaiWash = null
    this.receptor = null
    this.drum = null
    this.drumPressAtMs = { don1: null, don2: null, kat1: null, kat2: null }
    this.kiaiState = { active: false, changedAtMs: -Infinity }
    this.kiaiActive = false
  }

  /** Full scene-exit teardown (SPEC.md #3): also drains + destroys pooled visuals so repeated enter/exit doesn't grow memory. */
  dispose(): void {
    this.resetGameplayState()
    destroyVisualPool(this.notePool)
    destroyVisualPool(this.drumrollPool)
    destroyVisualPool(this.spinnerPool)
    destroyVisualPool(this.barLinePool)
    destroyVisualPool(this.explosionPool)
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
