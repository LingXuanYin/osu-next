// osu!catch ModeRuleset. Purely positional judgement (docs/ALGORITHMS.md §1.4 — no timing
// windows exist in this mode at all): a fruit/droplet/tiny droplet is caught iff the catcher's
// centre X is within ±catchWidth/2 of the object's X at the instant it reaches the catch line.
//
// SPEC.md #3: judgement reads AudioClock time only (the `timeMs` passed into `update`), never a
// rAF timestamp. Falling objects/catcher/trails are pooled via engine/ObjectPool so steady-state
// play allocates zero new sprites per frame.
//
// re-texture pass (team lead 2026-07-22, "改回用贴图 + 高效批处理"): the real-hardware bottleneck is
// draw-call count, not JS. Each independent Graphics is its own draw call (Pixi v8 can't batch
// across separate GraphicsContexts), so N falling fruit == N draw calls. The fix — exactly what
// osu!lazer's legacy catch skin does (osu.Game.Rulesets.Catch/Skinning/Legacy/
// LegacyCatchHitObjectPiece.cs) — is a Sprite per object drawn from a *shared white/greyscale base
// texture* (skin.getTextureUrl('fruit'|'droplet'|'banana'|'catcher')), tinted at runtime with the
// combo colour via Sprite.tint: all fruit share one base texture, so Pixi batches them into a
// single draw call, and the tint reproduces the combo-colour cycle without a per-colour texture.
// LegacyCatchHitObjectPiece does precisely this: `colouredSprite.Colour = AccentColour` over a
// white base texture. The old texture path (removed in the de-texture checkpoint) had a real bug we
// do NOT reintroduce: it ignored colourFor() and instead cycled 4 pre-baked fruit colours by kind
// name — here the Sprite is tinted with colourFor()'s own combo colour, so it's byte-for-byte the
// same colour the Graphics fallback would paint. Each object keeps a flat Graphics `body` as the
// guaranteed fallback (drawn only until the async-loaded texture resolves, then hidden — zero draw
// calls once the Sprite is up), so a skinless caller still sees correctly-coloured fruit.
//
// What stays procedural (matching osu!lazer's *default* skin, which draws these without a texture):
// the HyperBorderPiece warning ring (Skinning/Default/HyperBorderPiece.cs — a plain Circle) and the
// DefaultHitExplosion catch burst — both rare/transient, so their draw-call cost is negligible.
import { Assets, Container, Graphics, Sprite, type Texture } from 'pixi.js'
import type { Beatmap } from '../../beatmap/types'
import type { AudioClock } from '../../engine/AudioClock'
import { ObjectPool } from '../../engine/ObjectPool'
import type { SkinSource } from '../../skin/types'
import type { SamplePlayer } from '../../audio/SamplePlayer'
import type { HitEvent, InputEvent, JudgementResult, ModeRuleset, ScoreState } from '../shared/Ruleset'
import {
  BASE_DASH_SPEED,
  BASE_WALK_SPEED,
  CATCHER_Y,
  HYPER_DASH_COLOUR,
  HYPER_DASH_TRANSITION_DURATION_MS,
  PLAYFIELD_HEIGHT,
  PLAYFIELD_WIDTH,
  SPAWN_Y,
  arToPreemptMs,
  catchWidth,
  catcherPlateWidth,
  clampCatcherX,
  fruitScale,
} from './geometry'
import { type CatchObject, type CatchObjectKind, convertBeatmapToCatchObjects } from './convert'
import { type CatchHealthParams, clamp01, computeCatchHealthParams, judgementHealthDelta } from './health'
import {
  comboScoreChange,
  computeAccuracy,
  computeMaximumComboPortion,
  computeTinyDropletRatio,
  computeTotalScore,
  maxBaseScoreForKind,
} from './scoring'
import { CatcherInputController, DEFAULT_CATCH_KEYMAP, type CatchActionName } from './input'
import { modSelection } from '../../difficulty/modSelection.svelte'
import { generateCatchAutoplayFrames } from './CatchAutoGenerator'
import type { ReplayFrame } from '../../replay/types'

const DEFAULT_COMBO_COLOURS = [0xff6b6b, 0x6bc7ff, 0x8ee68e, 0xffd76b, 0xd68eff]
const DROPLET_COLOUR = 0x9fd8ff
const TINY_DROPLET_COLOUR = 0xcdeeff
/** Banana.getBananaColour's 3-colour palette — bananas are deliberately NOT tinted by the
 *  beatmap's combo-colour cycle (see colourFor's banana branch). */
const BANANA_COLOURS = [0xfff000, 0xffc000, 0xd6dd1c]
/** Catcher plate's base (non-hyperdashing) fill colour — see redrawCatcher/currentCatcherColour. */
const CATCHER_BASE_COLOUR = 0xf2f2f2

// -- Plate-stack (P0 audit finding: caught fruit never piled up on the plate) --------------------
/** Catcher.cs `caught_fruit_scale_adjust`: caught objects shrink to half size once placed. */
const CAUGHT_SCALE_ADJUST = 0.5
/** Catcher.cs `computePositionInStack`'s `10 / CatchHitObject.OBJECT_RADIUS` (OBJECT_RADIUS=64). */
const STACK_LENIENCE_ADJUST = 10 / 64
/** Safety cap on computePositionInStack's overlap-avoidance search — official's loop has no
 *  explicit bound (it relies on LastInCombo clearing the plate constantly in real play); this only
 *  guards against a pathological pile spinning forever. */
const STACK_PLACEMENT_GUARD = 64
/** Defensive cap on total stacked objects — see catchOntoPlate's doc for why this should never
 *  actually trigger in ordinary play (LastInCombo clears the plate long before this). */
const MAX_STACK_SIZE = 120
/** Vertical offset (px, upward) from CATCHER_Y that the pile's local origin sits at — roughly the
 *  plate's top surface (the trapezoid in redrawCatcher/drawCatcherShape peaks at y=-18). */
const PLATE_STACK_Y_OFFSET = 16
/** Catcher.cs `Drop()`: `MoveToY(+75, 750, InSine)` + `FadeOut(750)`. */
const PLATE_DROP_MS = 750
const PLATE_DROP_DISTANCE_PX = 75
/** Catcher.cs `Explode()`, simplified to one continuous sine arc over the same total duration
 *  instead of the original's two-phase OutSine-up/InSine-down `MoveToY` sequence — see clearPlate's
 *  doc comment. `MoveToX(+originalX*6, 1000)` is kept as-is. */
const PLATE_EXPLODE_MS = 1000
const PLATE_EXPLODE_ARC_PX = 50
const PLATE_EXPLODE_X_MULT = 6

// -- Hit/miss visual distinction (P0 audit finding) -----------------------------------------------
/** DefaultHitExplosion's ~400ms additive glow burst, reimplemented as a single Graphics circle —
 *  a one-shot particle effect with no established skin element to load in the first place, so this
 *  was never texture-backed even before this file's texture-audit pass (see header note). */
const HIT_BURST_MS = 400
const HIT_BURST_RADIUS_PX = 10
const HIT_BURST_GROWTH = 1.6
const HIT_BURST_PEAK_ALPHA = 0.85
/** Catcher.cs `CurrentState = Fail` reimagined without animation frames: a brief squash + reddish
 *  tint pulse on the catcher itself, clearly distinct from both "no reaction" (hit) and the
 *  white<->red hyperdash fade (which is driven by hyperDashModifier, not judgement results). */
const FAIL_FLASH_MS = 400
const FAIL_FLASH_PEAK = 0.75
const FAIL_SQUASH_DEPTH = 0.3
const FAIL_FLASH_COLOUR = 0x8a2020

// -- Dash/hyperdash trail (P0 audit finding: no CatcherTrail-equivalent at all) -------------------
const TRAIL_SPAWN_INTERVAL_MS = 25
const TRAIL_FADE_MS = 350
const HYPER_TRAIL_FADE_MS = 500
const MAX_TRAILS = 30
const TRAIL_MOVE_EPSILON_PX = 0.05

// -- Smaller P1/P2 touch-ups ----------------------------------------------------------------------
/** VisualDirection flip threshold — ignores float jitter from clampCatcherX/interpolation so the
 *  catcher doesn't flicker its facing while genuinely stationary. */
const FACING_EPSILON_PX = 0.01
/** How far past CATCHER_Y (in addition to PLAYFIELD_HEIGHT) a missed object falls before being
 *  released — DroppedObjectContainer-equivalent, see the "active" interpolation loop in update(). */
const MISS_FALL_MARGIN_PX = 40
/** DrawableDroplet's continuous fall-spin, applied on top of the initial per-object tilt below. */
const DROPLET_SPIN_RAD_PER_MS = 0.003

// -- HD (Hidden) mod (catch HD previously had no effect at all — mods was never threaded in) ------
/** CatchModHidden.cs: `fade_out_offset_multiplier = 0.6` / `fade_out_duration_multiplier = 0.44`,
 *  both multiplying the object's own TimePreempt (this.preemptMs — CatchHitObject.TimePreempt has
 *  no per-kind override, so the same beatmap-wide preempt applies to fruit/droplet/tinyDroplet/
 *  banana alike, exactly like this file's own this.preemptMs already does). `fadeOutHitObject`
 *  starts the fade at `StartTime - TimePreempt*0.6` and reaches alpha 0 by
 *  `StartTime - TimePreempt*(0.6-0.44)` = `StartTime - TimePreempt*0.16` later, i.e. well before the
 *  object ever reaches the catch line — see hdFadeOutAlpha's doc. Mirrors modes/osu/renderer.ts's
 *  own HD_FADE_IN_MULTIPLIER/HD_FADE_OUT_MULTIPLIER naming for its distinct OsuModHidden.cs pair. */
const HD_FADE_OUT_OFFSET_MULTIPLIER = 0.6
const HD_FADE_OUT_DURATION_MULTIPLIER = 0.44

class CatchObjectVisual {
  readonly container = new Container()
  /** Guaranteed fallback: a flat combo-coloured circle, drawn from spawn until `sprite`'s async
   *  skin texture resolves (then hidden — see acquireVisual). Survives a skinless caller. */
  readonly body = new Graphics()
  /** The real visual: a Sprite of the shared white/greyscale skin texture ('fruit'/'droplet'/
   *  'banana'), tinted with colourFor()'s combo colour — the whole point of this file's re-texture
   *  pass (shared base texture => Pixi batches every falling object into one draw call). Mirrors
   *  LegacyCatchHitObjectPiece.cs's colouredSprite (`Colour = AccentColour`). */
  readonly sprite = new Sprite()
  /** HyperBorderPiece-equivalent (Skinning/Default/HyperBorderPiece.cs): a static, non-animated
   *  additive red ring shown for the object's entire visible lifetime iff it's itself a hyperdash
   *  source (obj.hyperDashTarget != null) — warns the player, while it's still falling, that
   *  catching it requires hyperdashing to the next object. Always drawn alongside `body`, binary
   *  visible on/off, no fade. */
  readonly hyperRing = new Graphics()
  token = 0
  /** Set true instead of releasing the visual the instant a combo-affecting object is missed — the
   *  "active" interpolation loop in update() keeps carrying it past the catch line at the same fall
   *  speed instead of vanishing (audit finding: missed fruit used to disappear on the spot). */
  missed = false
  /** Deterministic initial fall-tilt (audit finding: falling objects never tilted), radians, set
   *  once per spawn in acquireVisual; droplets/tinyDroplets add a small continuous spin on top of
   *  this base value each frame — see update()'s per-object interpolation loop. */
  tiltBaseRad = 0
  constructor() {
    this.sprite.visible = false
    this.sprite.anchor.set(0.5)
    this.hyperRing.visible = false
    this.hyperRing.blendMode = 'add'
    // body under sprite under hyperRing: fallback below the textured sprite, warning ring on top.
    this.container.addChild(this.body, this.sprite, this.hyperRing)
  }
}

function resetCatchVisual(v: CatchObjectVisual): void {
  v.token++
  v.container.visible = false
  v.container.alpha = 1
  v.container.scale.set(1)
  v.container.rotation = 0
  v.missed = false
  v.tiltBaseRad = 0
  v.body.visible = true
  v.sprite.visible = false
  v.sprite.tint = 0xffffff
  v.sprite.alpha = 1
  v.hyperRing.visible = false
  v.container.parent?.removeChild(v.container)
}

/** Drains and destroys every idle (released-but-pooled) visual — a released visual is detached
 *  from the stage but its Graphics/Sprite (GPU textures/geometry) are still alive until this runs;
 *  JS GC alone never reclaims them. Active visuals (the `active` map), stacked visuals (the
 *  `caughtStack` plate pile) and dropped visuals (the `droppedStack` drop/explode animation) are
 *  separate, already-on-stage sets the caller must destroy itself (see CatchRuleset.dispose()). */
function destroyVisualPool(pool: ObjectPool<CatchObjectVisual>): void {
  let remaining = pool.pooledCount
  while (remaining-- > 0) pool.acquire().container.destroy({ children: true })
}

/** A pooled, non-animated snapshot of the catcher's own shape — CatcherTrail.cs's dash/hyperdash
 *  trail equivalent (audit finding: no trail at all). Additive-blended so overlapping trails read
 *  as glowing light rather than painting over each other. */
class CatcherTrailVisual {
  /** CatcherTrail.cs is literally a Sprite of the catcher body texture — so is this: a shared
   *  'catcher' texture, additively blended, tinted white (dash) or red (hyperdash). Every trail
   *  shares that one base texture, so the whole afterimage stream batches into one draw call. */
  readonly sprite = new Sprite()
  bornMs = 0
  hyper = false
  constructor() {
    this.sprite.anchor.set(0.5, 1) // bottom-centre, matching the catcher's own anchor
    this.sprite.blendMode = 'add'
    this.sprite.visible = false
  }
}

function resetTrailVisual(v: CatcherTrailVisual): void {
  v.sprite.alpha = 1
  v.sprite.scale.set(1)
  v.sprite.tint = 0xffffff
  v.sprite.visible = false
  v.sprite.parent?.removeChild(v.sprite)
}

/** DefaultHitExplosion-equivalent (audit finding: hit and miss looked identical) — a short additive
 *  glow burst tinted to the caught object's own colour, spawned at the catch point. */
class HitBurstVisual {
  readonly graphic = new Graphics()
  bornMs = 0
  constructor() {
    this.graphic.blendMode = 'add'
    this.graphic.visible = false
  }
}

function resetBurstVisual(v: HitBurstVisual): void {
  v.graphic.clear()
  v.graphic.alpha = 1
  v.graphic.scale.set(1)
  v.graphic.visible = false
  v.graphic.parent?.removeChild(v.graphic)
}

interface Rgb { r: number; g: number; b: number }

function rgbToHex(c: Rgb): number {
  return (c.r << 16) | (c.g << 8) | c.b
}

function hexToRgb(hex: number): Rgb {
  return { r: (hex >> 16) & 0xff, g: (hex >> 8) & 0xff, b: hex & 0xff }
}

function lerpRgb(from: Rgb, to: Rgb, t: number): Rgb {
  return { r: from.r + (to.r - from.r) * t, g: from.g + (to.g - from.g) * t, b: from.b + (to.b - from.b) * t }
}

/**
 * RX (Relax) — linear interpolation between `frames` (precomputed once per loadBeatmap() by
 * `generateCatchAutoplayFrames`, the exact same generator this project's Autoplay feature already
 * uses), clamped to the first/last frame outside the recorded range. Deliberately a standalone copy
 * of replay/player.ts's `ReplayPlayer.getCursorPosition` rather than an import of that class: RX only
 * needs the pure interpolation half (never `applyInput`/key-bit dispatch, which catch's RX doesn't
 * use at all — see `advanceCatcher`'s own doc on why `cursorSource` alone is a full "one-vote veto"
 * over the walk/dash speed model, with nothing left for RX to drive through key events), so
 * constructing a whole `ReplayPlayer` (which expects a full `ReplayData`, key bits, etc.) here would
 * be more machinery than the one method this actually needs.
 */
function interpolateFrames(frames: readonly ReplayFrame[], timeMs: number): { x: number; y: number } {
  const first = frames[0]
  if (timeMs <= first.timeMs) return { x: first.x, y: first.y }
  const last = frames[frames.length - 1]
  if (timeMs >= last.timeMs) return { x: last.x, y: last.y }
  let lo = 0
  let hi = frames.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (frames[mid].timeMs <= timeMs) lo = mid
    else hi = mid
  }
  const a = frames[lo]
  const b = frames[hi]
  const span = b.timeMs - a.timeMs
  const t = span > 0 ? (timeMs - a.timeMs) / span : 0
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/** osu-framework's `Easing.OutQuint` — mirror of modes/osu/renderer.ts's own local copy (see that
 *  file's header note on why every mode keeps its own tiny easing copies rather than sharing one). */
function outQuint(t: number): number {
  const u = 1 - t
  return 1 - u * u * u * u * u
}

/** osu-framework's `Easing.InSine` — used by clearPlate's 'drop' animation (Catcher.cs `Drop()`'s
 *  `MoveToY(.., 750, InSine)`). */
function inSine(t: number): number {
  return 1 - Math.cos((t * Math.PI) / 2)
}

/** The catcher plate's trapezoid geometry, shared between the main catcher (redrawCatcher) and
 *  every dash/hyperdash trail snapshot (spawnTrail) so a trail actually reads as "an afterimage of
 *  the catcher" rather than a generic blob. */
function drawCatcherShape(g: Graphics, halfWidth: number, colour: number, alpha = 0.95): void {
  g.clear()
  g.moveTo(-halfWidth, 0)
    .lineTo(halfWidth, 0)
    .lineTo(halfWidth * 0.55, -18)
    .lineTo(-halfWidth * 0.55, -18)
    .closePath()
    .fill({ color: colour, alpha })
}

/** DrawableFruit.UpdateInitialTransforms's random `±20deg` initial fall-tilt (audit finding),
 *  hashed off the object's own time rather than Math.random() so the same beatmap always tilts its
 *  objects the same way (no desync between a play and its own replay watch — see convert.ts's
 *  mulberry32 doc for the same concern applied to banana showers). */
function fallTiltRad(timeMs: number): number {
  const seed = Math.sin(timeMs * 12.9898) * 43758.5453
  const frac = seed - Math.floor(seed)
  return (frac - 0.5) * ((40 * Math.PI) / 180)
}

function visualRadius(kind: CatchObjectKind, fruitBaseRadius: number): number {
  switch (kind) {
    case 'fruit': return Math.max(4, fruitBaseRadius)
    case 'droplet': return Math.max(3, fruitBaseRadius * 0.5)
    case 'tinyDroplet': return Math.max(2, fruitBaseRadius * 0.28)
    case 'banana': return Math.max(4, fruitBaseRadius * 0.8)
  }
}

/** Logical skin element name for a catch object's Sprite. Deliberately ONE base texture per kind
 *  (not the old per-combo-colour 'fruit-apple'/'-orange'/... cycling): all fruit resolve the same
 *  'fruit' element and are distinguished purely by Sprite.tint = colourFor(), so they share a single
 *  base texture and batch into one draw call — that shared-texture batching is the entire point of
 *  the re-texture pass (see file header). tinyDroplet reuses 'droplet' (no distinct element; smaller
 *  sprite + lighter tint). The requested texture is expected to be white/greyscale so the combo
 *  tint reads true — same authoring contract as osu!standard's tintable hitcircle. */
function textureNameFor(kind: CatchObjectKind): string {
  switch (kind) {
    case 'fruit': return 'fruit'
    case 'droplet': return 'droplet'
    case 'tinyDroplet': return 'droplet'
    case 'banana': return 'banana'
  }
}

export interface CatchRulesetOptions {
  /** Required (unlike the other three modes, which only ever read time through update()'s timeMs
   *  argument) because CatcherInputController's arrow-key handlers are real async DOM listeners
   *  outside that loop and need somewhere to read "now" from for replay-recording timestamps —
   *  same reason osu!'s CursorInput needs one. modes/registry.ts already threads this through from
   *  CreateRulesetOptions.clock; it just wasn't forwarded here before. */
  clock: AudioClock
  /** Optional skin source (see modes/registry.ts). Two uses: (1) when the beatmap doesn't define
   *  its own combo colours, fruit colours come from the skin's combo-colour slots instead of the
   *  hardcoded DEFAULT_COMBO_COLOURS fallback below; (2) getTextureUrl() resolves the shared
   *  'fruit'/'droplet'/'banana'/'catcher' Sprite textures (see this file's header note). Absent skin
   *  => every visual falls back to its flat Graphics, still combo-coloured via colourFor(). */
  skin?: SkinSource
  samplePlayer?: SamplePlayer
  /** Rebindable left/right/dash keymap (modes/catch/input.ts's DEFAULT_CATCH_KEYMAP, settingsKeys.ts's
   *  KEYMAP_CATCH_KEY, Settings.svelte's catch rebind UI) — threaded straight through to
   *  CatcherInputController. Defaults to DEFAULT_CATCH_KEYMAP when omitted, so every existing
   *  caller that hasn't been updated to read the user's saved override still gets the exact same
   *  keys as before this option existed. */
  keymap?: Record<string, CatchActionName>
  /** Selected mod acronyms (difficulty/modSelection.svelte.ts's vocabulary — 'HD', 'RX', ...).
   *  Optional, mirroring modes/osu/OsuRuleset.ts's OsuRulesetOptions.mods: when omitted, loadBeatmap()
   *  reads the shared modSelection store directly, so a caller that hasn't been updated to pass this
   *  explicitly still gets a correctly-modded play instead of a silently-nomod one. 'HD' and 'RX'
   *  (Relax — see loadBeatmap's own `cursorSource` doc) have an effect below; every other value is
   *  silently ignored (MR/RD's catch transforms already run one layer up, in
   *  difficulty/applyMods.ts, before this ruleset ever sees the beatmap). */
  mods?: readonly string[]
}

export class CatchRuleset implements ModeRuleset {
  readonly id = 'catch' as const

  private readonly clock: AudioClock
  private readonly skin?: SkinSource
  private readonly samplePlayer?: SamplePlayer
  private readonly keymap: Record<string, CatchActionName>
  /** Explicit mods passed via CatchRulesetOptions, or null to fall back to the shared modSelection
   *  store at each loadBeatmap() — see CatchRulesetOptions.mods's own doc comment. */
  private readonly explicitMods: readonly string[] | null
  /** selectedMods -> HD wiring, re-read at each loadBeatmap() (not just the constructor) so a mod
   *  reselected between plays on a reused ruleset instance still takes effect — same freshness as
   *  every other per-play field loadBeatmap() resets. Purely visual/plate-stacking: never read by
   *  judge()'s score/combo/health/hyperdash math below. */
  private hiddenMod = false
  /** URL -> in-flight/resolved Assets.load promise, so the shared 'fruit'/'droplet'/'banana'/
   *  'catcher' textures are each fetched exactly once and reused across every object and replay. */
  private readonly textureCache = new Map<string, Promise<Texture>>()
  /** See ModeRuleset.setInputEventListener — mutable so GameplayScreen can attach/detach a
   *  ReplayRecorder after this ruleset (and its CatcherInputController) is already constructed. */
  private onInputEvent: ((event: InputEvent) => void) | null = null

  private stage: Container | null = null
  private input: CatcherInputController | null = null
  private pool: ObjectPool<CatchObjectVisual> | null = null
  private catcherGraphic: Graphics | null = null
  /** The catcher's textured Sprite ('catcher' element), tinted white<->red on hyperdash exactly like
   *  Catcher.cs's FadeColour. Swaps in over catcherGraphic once loaded (catcherGraphic then hidden). */
  private catcherSprite: Sprite | null = null
  /** The scale magnitude the 'catcher' texture resolved to for plateWidthPx (snapshotted once in the
   *  load callback) so redrawCatcher can compose the VisualDirection flip + miss-flash squash onto
   *  scale without re-deriving it every frame — and so trail sprites (same texture, same width)
   *  reuse it directly instead of recomputing. */
  private catcherSpriteBaseScale = 1
  /** The resolved 'catcher' Texture, shared by both catcherSprite and every CatcherTrailVisual. Null
   *  until loaded — spawnTrail skips until it's ready (trails can't precede the catcher anyway). */
  private catcherTexture: Texture | null = null
  /** Caught fruit/droplet/tinyDroplet/banana pile on the plate — caughtObjectContainer-equivalent
   *  (audit finding: nothing ever piled up here at all). Reparented under this every frame at
   *  (catcherX, CATCHER_Y - PLATE_STACK_Y_OFFSET) so the whole pile rides along with the catcher,
   *  same as official's Catcher-child caughtObjectContainer. */
  private caughtStackContainer: Container | null = null
  /** Dash/hyperdash afterimage layer — CatcherTrailDisplay-equivalent (audit finding: no trail at
   *  all). Added to `stage` before the catcher itself so trails always draw behind it. */
  private trailLayer: Container | null = null
  /** Hit-explosion burst layer — HitExplosionContainer-equivalent. Added after the catcher so a
   *  burst always draws on top of it, matching Catcher.cs's own child ordering. */
  private burstLayer: Container | null = null
  private trailPool: ObjectPool<CatcherTrailVisual> | null = null
  private burstPool: ObjectPool<HitBurstVisual> | null = null

  private objects: CatchObject[] = []
  private breaks: Array<{ start: number; end: number }> = []
  private comboColours: number[] = DEFAULT_COMBO_COLOURS
  private preemptMs = 800
  private catchWidthPx = 85.4
  private plateWidthPx = 106.75
  private fruitBaseRadius = 12
  private hp = 5

  private judgeCursor = 0
  private spawnCursor = 0
  private active = new Map<number, CatchObjectVisual>()
  /** The plate pile — see caughtStackContainer's doc. `offsetX`/`offsetY` are relative to the
   *  container's own (catcher-relative) origin, exactly as Catcher.cs's computePositionInStack
   *  positions are relative to the catcher's own X. */
  private caughtStack: Array<{ visual: CatchObjectVisual; offsetX: number; offsetY: number }> = []
  /** The plate's Drop()/Explode() overflow — reparented onto `stage` directly (no longer following
   *  the catcher) the moment clearPlate() fires; see clearPlate/updateDroppedStack. */
  private droppedStack: Array<{
    visual: CatchObjectVisual
    mode: 'drop' | 'explode'
    startMs: number
    startX: number
    startY: number
    explodeOffsetX: number
  }> = []
  private activeTrails: CatcherTrailVisual[] = []
  private activeBursts: HitBurstVisual[] = []
  private lastTrailSpawnMs = -Infinity
  /** AudioClock time of the last non-banana miss — drives redrawCatcher's squash+tint reaction (see
   *  missFlashIntensity). `-Infinity` reads as "never", same idiom as hyperDashColourStartMs below. */
  private lastMissFlashMs = -Infinity
  /** Catcher.cs `VisualDirection`: which way the catcher is currently facing, followed from the
   *  catcher's own movement direction (see update()'s facing-flip block). */
  private facing: 1 | -1 = 1

  private catcherX = PLAYFIELD_WIDTH / 2
  private lastTimeMs = 0
  /** Replay-watch/Autoplay position override — see modes/shared/Ruleset.ts's
   *  ModeRuleset.setExternalCursorPosition and advanceCatcher's own doc below. Cleared by every
   *  loadBeatmap() (like every other per-play field); the caller (replay/player.ts's
   *  ReplayPlayer.attach()) re-wires it immediately after, same ordering CursorInput relies on for
   *  osu!. */
  private cursorSource: ((timeMs: number) => { x: number; y: number }) | null = null

  // Hyperdash state machine — Catcher.cs's hyperDashModifier/hyperDashDirection/
  // hyperDashTargetPosition/lastHyperDashStartTime, driven by judge()'s OnNewResult-equivalent
  // hook and consumed by advanceCatcher/correctHyperDashOvershoot. See CatchRuleset.ts's own
  // setHyperDashState doc for the exact on/off semantics.
  private hyperDashModifier = 1
  private hyperDashDirection: -1 | 0 | 1 = 0
  private hyperDashTargetX = 0
  /** Catcher.cs `lastHyperDashStartTime`: null when not hyperdashing; the AudioClock time
   *  hyperdash was last (re)activated, used by judge()'s same-frame dedupe guard. */
  private lastHyperDashStartClockTimeMs: number | null = null
  /** `timeMs` from the current update() call — judge()'s dedupe guard and setHyperDashState's
   *  `Time.Current` both read this rather than taking it as a parameter, mirroring how Catcher.cs
   *  reads the framework's ambient `Time.Current` from anywhere. */
  private currentBatchTimeMs = 0

  // Catcher plate colour transition (white<->red on hyperdash on/off) — Catcher.cs's FadeColour,
  // reimplemented as an absolute-time transform (see modes/osu/renderer.ts's transformAt doc for
  // why absolute-time beats per-frame convergence) rather than a Pixi Tween.
  private hyperDashColourFrom: Rgb = hexToRgb(CATCHER_BASE_COLOUR)
  private hyperDashColourStartMs = -Infinity
  private hyperDashTransitionToRed = false

  private combo = 0
  private maxCombo = 0
  private comboPortion = 0
  private maximumComboPortion = 1
  private tinyDropletsHit = 0
  private totalTinyDroplets = 0
  private tinyDropletRatio = 0
  private bonus = 0
  private currentBaseScore = 0
  private currentMaxBaseScore = 0
  private hitCounts: Partial<Record<JudgementResult, number>> = {}
  /** Always empty: osu!catch has no timing windows at all
   *  (`CatchHitObject.CreateHitWindows() => HitWindows.Empty`, ppy/osu `CatchHitObject.cs:184`) —
   *  no `CatchHitWindows` subclass exists upstream either. This is the official behaviour, not a
   *  gap to fill in later: `judge()` below never pushes to either field. */
  private hitEvents: HitEvent[] = []
  private hitWindowsMs: Partial<Record<JudgementResult, number>> = {}

  private health = 1
  private healthParams: CatchHealthParams = { testDrop: 0, hpMultiplierNormal: 1 }
  /** HealthProcessor.HasFailed (osu.Game/Rulesets/Scoring/HealthProcessor.cs) — one-shot latch, set
   *  the instant health first reaches ~0 and never cleared by a later recovery. CatchHealthProcessor
   *  overrides CheckDefaultFailCondition to skip the check entirely for SmallTickMiss (tiny droplet
   *  miss) and BananaShower judgements — not reimplemented as an explicit skip here because it's
   *  already true by construction: `judgementHealthDelta()` (health.ts) returns exactly 0 for a
   *  tiny-droplet miss and only ever a positive delta for a banana hit, so neither kind can ever be
   *  the judgement that first drives health to <=0. Whichever *other* judgement (or passive drain)
   *  actually crosses zero is what latches this, exactly as upstream. */
  private _hasFailed = false

  constructor(options: CatchRulesetOptions) {
    this.clock = options.clock
    this.skin = options.skin
    this.samplePlayer = options.samplePlayer
    this.keymap = options.keymap ?? DEFAULT_CATCH_KEYMAP
    this.explicitMods = options.mods ?? null
  }

  loadBeatmap(beatmap: Beatmap, stage: Container): void {
    this.dispose()
    this.stage = stage
    this.breaks = beatmap.breaks
    this.hp = beatmap.difficulty.hpDrainRate
    // See CatchRulesetOptions.mods's doc comment for why this reads explicitMods ?? the shared store
    // rather than requiring every caller to already pass mods explicitly.
    const mods = this.explicitMods ?? modSelection.selectedForMode('catch')
    this.hiddenMod = mods.includes('HD')
    // Replaces a cached `beatmap.general.sampleSet`: every caught fruit now resolves its bank /
    // sampleIndex / volume from the SampleControlPoint governing its own time (docs/AUDIO.md §1.7),
    // so a mapper's volume ramps and bank switches are audible instead of discarded (硬伤 #4).
    this.samplePlayer?.setBeatmap(beatmap)
    this.comboColours = beatmap.comboColours.length > 0
      ? beatmap.comboColours.map((c) => (c.r << 16) | (c.g << 8) | c.b)
      : this.skin
        ? Array.from({ length: DEFAULT_COMBO_COLOURS.length }, (_, i) => rgbToHex(this.skin!.getComboColour(i)))
        : DEFAULT_COMBO_COLOURS

    this.preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
    this.catchWidthPx = catchWidth(beatmap.difficulty.circleSize)
    this.plateWidthPx = catcherPlateWidth(beatmap.difficulty.circleSize)
    this.fruitBaseRadius = 12 * fruitScale(beatmap.difficulty.circleSize)

    this.objects = convertBeatmapToCatchObjects(beatmap)
    this.totalTinyDroplets = this.objects.filter((o) => o.kind === 'tinyDroplet').length
    this.tinyDropletRatio = computeTinyDropletRatio(this.objects)
    this.maximumComboPortion = computeMaximumComboPortion(this.objects)
    this.healthParams = computeCatchHealthParams(this.hp, this.objects, this.breaks)

    this.judgeCursor = 0
    this.spawnCursor = 0
    this.active.clear()
    this.caughtStack = []
    this.droppedStack = []
    this.activeTrails = []
    this.activeBursts = []
    this.lastTrailSpawnMs = -Infinity
    this.lastMissFlashMs = -Infinity
    this.facing = 1
    this.catcherSpriteBaseScale = 1
    this.catcherTexture = null
    this.combo = 0
    this.maxCombo = 0
    this.comboPortion = 0
    this.tinyDropletsHit = 0
    this.bonus = 0
    this.currentBaseScore = 0
    this.currentMaxBaseScore = 0
    this.hitCounts = {}
    this.health = 1
    this._hasFailed = false
    this.catcherX = PLAYFIELD_WIDTH / 2
    // RX (Relax) — a live play's `cursorSource` is otherwise only ever wired externally, by
    // replay/player.ts's ReplayPlayer.attach() (watch mode) or GameplayScreen's Autoplay path,
    // neither of which run for a genuine live play (see `advanceCatcher`'s own doc for why
    // `cursorSource` is a full veto over the walk/dash speed model either way — RX needs nothing
    // more than plugging its own generated position stream into that exact same seam). A later
    // `setExternalCursorPosition` call (replay/Autoplay watch — see replay/player.ts's `attach()`,
    // which always runs after `loadBeatmap()`) correctly overrides this: RX only ever engages here
    // for the actual live-play path, exactly as intended (App.svelte's startReplayWatch never passes
    // 'RX' in `mods` at all — session.mods is hardcoded to `[]` there).
    const rxFrames = mods.includes('RX') ? generateCatchAutoplayFrames(beatmap) : []
    this.cursorSource = rxFrames.length > 0 ? (t) => interpolateFrames(rxFrames, t) : null
    this.lastTimeMs = this.objects.length > 0 ? this.objects[0].time - this.preemptMs : 0
    this.hyperDashModifier = 1
    this.hyperDashDirection = 0
    this.hyperDashTargetX = 0
    this.lastHyperDashStartClockTimeMs = null
    this.currentBatchTimeMs = this.lastTimeMs
    this.hyperDashColourFrom = hexToRgb(CATCHER_BASE_COLOUR)
    this.hyperDashColourStartMs = -Infinity
    this.hyperDashTransitionToRed = false

    this.pool = new ObjectPool<CatchObjectVisual>(() => new CatchObjectVisual(), resetCatchVisual, 32)
    this.trailPool = new ObjectPool<CatcherTrailVisual>(() => new CatcherTrailVisual(), resetTrailVisual, 8)
    this.burstPool = new ObjectPool<HitBurstVisual>(() => new HitBurstVisual(), resetBurstVisual, 8)
    this.input = new CatcherInputController(this.clock, this.keymap, (event) => this.onInputEvent?.(event))

    // Layer order (back to front): dash/hyperdash trails, the plate pile, the catcher itself, then
    // hit-explosion bursts on top — mirrors Catcher.cs's own InternalChildren ordering. Falling
    // objects (acquireVisual) are added to `stage` afterwards as they spawn, so they draw above all
    // of this — same as before this pass.
    this.trailLayer = new Container()
    this.caughtStackContainer = new Container()
    stage.addChild(this.trailLayer, this.caughtStackContainer)

    this.catcherGraphic = new Graphics()
    this.catcherSprite = new Sprite()
    this.catcherSprite.visible = false
    this.catcherSprite.anchor.set(0.5, 1) // bottom-centre, matching the fallback trapezoid's base at y=0
    stage.addChild(this.catcherGraphic, this.catcherSprite)
    // Catcher.cs's SkinnableCatcher body: a 'catcher' Sprite tinted white/red on hyperdash. Swaps in
    // over the Graphics trapezoid once resolved; also stashes catcherTexture for the trail afterimages.
    this.loadTexture('catcher', (tex) => {
      if (!this.catcherSprite) return
      this.catcherTexture = tex
      this.catcherSprite.texture = tex
      this.catcherSprite.width = this.plateWidthPx
      this.catcherSprite.height = this.plateWidthPx * (tex.height / tex.width)
      // Snapshot the magnitude .width/.height just established, so redrawCatcher/spawnTrail can
      // compose the facing flip + miss-flash squash onto scale without re-deriving it.
      this.catcherSpriteBaseScale = this.catcherSprite.scale.x
      this.catcherSprite.visible = true
      if (this.catcherGraphic) this.catcherGraphic.visible = false
    })

    this.burstLayer = new Container()
    stage.addChild(this.burstLayer)

    this.redrawCatcher(this.currentBatchTimeMs)
  }

  /** Fire-and-forget skin-texture resolve + Assets.load, cached per URL so each shared texture loads
   *  once. The optional token guard (a pooled visual's `token`, re-read via getToken at apply time)
   *  drops a stale async result if the pooled object was recycled to a different object before the
   *  texture arrived — same pattern osu!'s renderer uses. No skin / unresolved name => no-op, and the
   *  Graphics fallback keeps showing. */
  private loadTexture(name: string, apply: (tex: Texture) => void, token?: number, getToken?: () => number): void {
    if (!this.skin) return
    const url = this.skin.getTextureUrl(name)
    if (!url) return
    let promise = this.textureCache.get(url)
    if (!promise) {
      promise = Assets.load(url) as Promise<Texture>
      this.textureCache.set(url, promise)
    }
    promise
      .then((tex) => {
        if (token === undefined || getToken?.() === token) apply(tex)
      })
      .catch(() => { /* fall back to the flat Graphics already on screen */ })
  }

  update(timeMs: number): void {
    if (!this.stage || !this.pool || !this.input) return
    this.currentBatchTimeMs = timeMs

    const rawSpan = timeMs - this.lastTimeMs
    const dtMs = Math.max(0, Math.min(200, rawSpan)) // clamp against large seeks for HP/movement stability
    const catcherXBefore = this.catcherX
    this.advanceCatcher(dtMs, timeMs)
    const catcherXAfter = this.catcherX

    // Catcher.cs `VisualDirection` follows movement direction (audit finding) -- only updated on a
    // real, non-jitter displacement; holding still (or a replay position sampler reporting the same
    // X twice) keeps whichever way the catcher was already facing, exactly as a stationary sprite
    // wouldn't flip for no reason.
    if (catcherXAfter > catcherXBefore + FACING_EPSILON_PX) this.facing = 1
    else if (catcherXAfter < catcherXBefore - FACING_EPSILON_PX) this.facing = -1

    this.maybeSpawnTrail(timeMs, catcherXBefore, catcherXAfter)

    while (this.judgeCursor < this.objects.length && this.objects[this.judgeCursor].time <= timeMs) {
      const obj = this.objects[this.judgeCursor]
      const frac = rawSpan > 0 ? Math.min(1, Math.max(0, (obj.time - this.lastTimeMs) / rawSpan)) : 1
      const catcherXAtObjectTime = catcherXBefore + (catcherXAfter - catcherXBefore) * frac
      this.judge(this.judgeCursor, obj, catcherXAtObjectTime)
      this.judgeCursor++
    }

    while (this.spawnCursor < this.objects.length && this.objects[this.spawnCursor].time - this.preemptMs <= timeMs) {
      this.spawn(this.spawnCursor)
      this.spawnCursor++
    }

    for (const [index, entry] of this.active) {
      const obj = this.objects[index]
      const rawT = (timeMs - (obj.time - this.preemptMs)) / this.preemptMs
      // CatchModHidden's fade-out — see hdFadeOutAlpha's doc. Computed unconditionally on obj.time/
      // timeMs (not rawT/missed state) so a still-falling *and* an already-missed-but-still-carried
      // object (the branch just below) both settle to the exact same alpha=0 once past the fade
      // window, matching upstream's absolute-time BeginAbsoluteSequence rather than this file's own
      // catch-line-relative rawT. No-op (container.alpha stays the resetCatchVisual default of 1)
      // whenever hiddenMod is false, so nomod play is byte-for-byte unchanged.
      if (this.hiddenMod) entry.container.alpha = this.hdFadeOutAlpha(obj.time, timeMs)
      if (entry.missed) {
        // DroppedObjectContainer-equivalent (audit finding): a missed object keeps falling past the
        // catch line at the same speed instead of vanishing on the spot, until it's fully off-screen.
        const y = SPAWN_Y + (CATCHER_Y - SPAWN_Y) * rawT
        entry.container.position.set(obj.x, y)
        if (y > PLAYFIELD_HEIGHT + MISS_FALL_MARGIN_PX) {
          this.releaseVisual(entry)
          this.active.delete(index)
        }
        continue
      }
      const t = Math.min(1, Math.max(0, rawT))
      entry.container.position.set(obj.x, SPAWN_Y + (CATCHER_Y - SPAWN_Y) * t)
      if (obj.kind === 'droplet' || obj.kind === 'tinyDroplet') {
        // DrawableDroplet's continuous fall-spin, on top of the initial tilt set in acquireVisual.
        entry.container.rotation = entry.tiltBaseRad + rawT * this.preemptMs * DROPLET_SPIN_RAD_PER_MS
      }
    }

    this.caughtStackContainer?.position.set(this.catcherX, CATCHER_Y - PLATE_STACK_Y_OFFSET)
    this.updateDroppedStack(timeMs)
    this.updateTrails(timeMs)
    this.updateBursts(timeMs)

    if (this.shouldDrain(timeMs)) {
      this.health = clamp01(this.health - this.healthParams.testDrop * dtMs)
      if (this.health <= 0) this._hasFailed = true
    }

    this.redrawCatcher(timeMs)
    this.lastTimeMs = timeMs
    this.exposeCatcherXForTests()
  }

  /** Test-only observability hook, same "observe from outside, zero app-behaviour change" pattern
   *  as GameplayScreen.svelte's own `window.__owScoreState` (see that hook's doc for the full
   *  rationale) — lets tests/catch-dash-speed.spec.ts read the catcher's authoritative logical X
   *  (not a screen pixel, so it's exact) after driving real keyboard input, without needing a new
   *  Pixi-scene-graph inspection path. Inert for real play: one extra property write per frame that
   *  no in-app code ever reads. */
  private exposeCatcherXForTests(): void {
    ;(window as unknown as { __owCatchCatcherX?: number }).__owCatchCatcherX = this.catcherX
  }

  applyInput(event: InputEvent): void {
    this.input?.setDiscreteAction(event.action, event.down)
  }

  /** See ModeRuleset.setInputEventListener. Reported actions are 'left'/'right'/'dash' (arrow-key
   *  and Shift transitions only — continuous pointer movement has no discrete event, see
   *  modes/catch/input.ts's CatcherInputController doc). */
  setInputEventListener(listener: ((event: InputEvent) => void) | null): void {
    this.onInputEvent = listener
  }

  /** See ModeRuleset.getCursorPosition — the catcher's own position stands in for "cursor" here. */
  getCursorPosition(): { x: number; y: number } {
    return { x: this.catcherX, y: CATCHER_Y }
  }

  /** See ModeRuleset.setExternalCursorPosition. */
  setExternalCursorPosition(sampler: ((timeMs: number) => { x: number; y: number }) | null): void {
    this.cursorSource = sampler
  }

  getScoreState(): Readonly<ScoreState> {
    const score = computeTotalScore({
      comboPortion: this.comboPortion,
      maximumComboPortion: this.maximumComboPortion,
      tinyDropletsHit: this.tinyDropletsHit,
      totalTinyDroplets: this.totalTinyDroplets,
      tinyDropletRatio: this.tinyDropletRatio,
      bonus: this.bonus,
    })
    return {
      score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      health: this.health,
      hitCounts: { ...this.hitCounts },
      accuracy: computeAccuracy(this.currentBaseScore, this.currentMaxBaseScore),
      hasFailed: this._hasFailed,
      hitEvents: this.hitEvents,
      hitWindowsMs: this.hitWindowsMs,
    }
  }

  dispose(): void {
    this.input?.dispose()
    this.input = null

    if (this.catcherGraphic) {
      this.stage?.removeChild(this.catcherGraphic)
      this.catcherGraphic.destroy()
      this.catcherGraphic = null
    }
    if (this.catcherSprite) {
      this.stage?.removeChild(this.catcherSprite)
      // default destroy() leaves the shared, Assets-managed 'catcher' texture intact for the next play
      this.catcherSprite.destroy()
      this.catcherSprite = null
    }
    this.catcherTexture = null

    for (const entry of this.active.values()) {
      this.stage?.removeChild(entry.container)
      entry.container.destroy({ children: true })
    }
    this.active.clear()
    if (this.pool) destroyVisualPool(this.pool)
    this.pool = null

    // caughtStack's visuals are torn down via caughtStackContainer.destroy({ children: true })
    // below (they're still parented under it); droppedStack's were reparented onto `stage` directly
    // by clearPlate() and need their own explicit teardown.
    this.caughtStack = []
    for (const entry of this.droppedStack) {
      this.stage?.removeChild(entry.visual.container)
      entry.visual.container.destroy({ children: true })
    }
    this.droppedStack = []

    for (const v of this.activeTrails) v.sprite.destroy()
    this.activeTrails = []
    if (this.trailPool) {
      let remaining = this.trailPool.pooledCount
      while (remaining-- > 0) this.trailPool.acquire().sprite.destroy()
    }
    this.trailPool = null

    for (const v of this.activeBursts) v.graphic.destroy()
    this.activeBursts = []
    if (this.burstPool) {
      let remaining = this.burstPool.pooledCount
      while (remaining-- > 0) this.burstPool.acquire().graphic.destroy()
    }
    this.burstPool = null

    if (this.trailLayer) { this.stage?.removeChild(this.trailLayer); this.trailLayer.destroy({ children: true }); this.trailLayer = null }
    if (this.caughtStackContainer) { this.stage?.removeChild(this.caughtStackContainer); this.caughtStackContainer.destroy({ children: true }); this.caughtStackContainer = null }
    if (this.burstLayer) { this.stage?.removeChild(this.burstLayer); this.burstLayer.destroy({ children: true }); this.burstLayer = null }

    this.stage = null
    this.objects = []
  }

  // -- internals --------------------------------------------------------

  /**
   * `CatcherArea.Update()`: `SetCatcherPosition(replayState?.CatcherX ?? Catcher.X +
   * Catcher.Speed*direction*elapsed)` — a replay/Autoplay/RX position is a one-vote veto, not a
   * suggestion blended with the walk/dash speed model: when `cursorSource` is wired, the entire
   * keyboardDirection branch below is skipped, exactly matching official's `??` (only falls back
   * to speed integration when no replay position exists at all). This is why `cursorSource` is
   * checked first and returns early.
   *
   * Without `cursorSource` (i.e. ordinary, non-RX play), official's default path is keyboard-only:
   * mouse control of the catcher is exclusively a Relax-mod feature
   * (`CatchModRelax.MouseInputHelper.OnMouseMove` is the only code path that ever feeds mouse X
   * into `CatcherArea.SetCatcherPosition`) — `CatcherArea.Update()` itself never reads a live
   * pointer position. This port previously also snapped the catcher straight to the raw pointer X
   * whenever no left/right key was held, in *every* normal (non-RX) play — an always-on,
   * unlimited-precision Relax mod that trivialised dash/hyperdash timing (audit finding,
   * confirmed_bug) — so when no key is held the catcher below now simply holds its current X,
   * exactly like official's `currentDirection == 0` case.
   */
  private advanceCatcher(dtMs: number, timeMs: number): void {
    if (!this.input) return
    if (this.cursorSource) {
      this.catcherX = clampCatcherX(this.cursorSource(timeMs).x)
      return
    }
    const dir = this.input.keyboardDirection
    if (dir !== 0) {
      const speed = (this.input.dashHeld ? BASE_DASH_SPEED : BASE_WALK_SPEED) * this.hyperDashModifier
      this.catcherX = clampCatcherX(this.catcherX + dir * speed * dtMs)
    }
    // Catcher.cs Update()'s overshoot snap runs every frame regardless of input source; the
    // cursorSource branch above returns early instead (a replay/Autoplay/RX position is a one-vote
    // veto with nothing of "ours" left to overshoot-correct — see this method's header doc).
    this.correctHyperDashOvershoot()
  }

  /**
   * Catcher.cs Update()'s overshoot correction: once the catcher reaches or passes
   * `hyperDashTargetX` in the direction it was hyperdashing, snap exactly onto the target and turn
   * hyperdash off — prevents a fast hyperdash speed from carrying the catcher past the fruit it was
   * aimed at.
   */
  private correctHyperDashOvershoot(): void {
    if (
      (this.hyperDashDirection > 0 && this.hyperDashTargetX < this.catcherX) ||
      (this.hyperDashDirection < 0 && this.hyperDashTargetX > this.catcherX)
    ) {
      this.catcherX = this.hyperDashTargetX
      this.setHyperDashState()
    }
  }

  /**
   * Catcher.cs `SetHyperDashState(modifier, targetPosition)`. Off-branch (`modifier<=1`, the
   * default, or the catcher already sitting exactly on `targetX`) resets to plain walk/dash speed;
   * on-branch multiplies `Speed` by `modifier` and records the direction/target
   * `correctHyperDashOvershoot` watches for. `wasHyperDashing`/`isHyperDashing` bracket the colour
   * transition kick to only fire on an actual on/off *flip* (Catcher.cs's own `wasHyperDashing`
   * guard) — re-targeting mid-hyperdash to a *further* object without ever turning off doesn't
   * restart the fade.
   */
  private setHyperDashState(modifier = 1, targetX = -1): void {
    const wasHyperDashing = this.hyperDashModifier !== 1
    if (modifier <= 1 || this.catcherX === targetX) {
      this.hyperDashModifier = 1
      this.hyperDashDirection = 0
      this.lastHyperDashStartClockTimeMs = null
    } else {
      this.hyperDashModifier = modifier
      this.hyperDashDirection = targetX > this.catcherX ? 1 : -1
      this.hyperDashTargetX = targetX
      this.lastHyperDashStartClockTimeMs = this.currentBatchTimeMs
    }
    const isHyperDashing = this.hyperDashModifier !== 1
    if (isHyperDashing !== wasHyperDashing) this.beginColourTransition(isHyperDashing)
  }

  /** Catcher.cs `FadeColour(hyperDashing?Red:White, HYPER_DASH_TRANSITION_DURATION, OutQuint)`,
   *  reimplemented as an absolute-time transform (captures the colour *at the moment of the flip*
   *  as the new fade's starting point, so a flip mid-fade doesn't jump). */
  private beginColourTransition(toRed: boolean): void {
    this.hyperDashColourFrom = this.currentCatcherColour(this.currentBatchTimeMs)
    this.hyperDashColourStartMs = this.currentBatchTimeMs
    this.hyperDashTransitionToRed = toRed
  }

  private currentCatcherColour(timeMs: number): Rgb {
    const t = outQuint(clamp01((timeMs - this.hyperDashColourStartMs) / HYPER_DASH_TRANSITION_DURATION_MS))
    const target = this.hyperDashTransitionToRed ? hexToRgb(HYPER_DASH_COLOUR) : hexToRgb(CATCHER_BASE_COLOUR)
    return lerpRgb(this.hyperDashColourFrom, target, t)
  }

  private shouldDrain(timeMs: number): boolean {
    if (this.objects.length === 0) return false
    if (timeMs < this.objects[0].time - this.preemptMs || timeMs > this.objects[this.objects.length - 1].time) return false
    return !this.breaks.some((b) => timeMs >= b.start && timeMs <= b.end)
  }

  private judge(index: number, obj: CatchObject, catcherXAtTime: number): void {
    const hit = Math.abs(obj.x - catcherXAtTime) <= this.catchWidthPx / 2

    if (obj.affectsCombo) {
      if (hit) {
        this.combo++
        this.maxCombo = Math.max(this.maxCombo, this.combo)
        this.comboPortion += comboScoreChange(obj.kind === 'fruit' ? 'fruit' : 'droplet', this.combo)
        if (obj.kind === 'fruit') {
          this.hitCounts.great = (this.hitCounts.great ?? 0) + 1
          // Droplets/tiny droplets are the synthesized "continuous trail" filler between real
          // fruit (see convert.ts) — deliberately silent, same as slider ticks elsewhere.
          //
          // `samples` is null because CatchObject doesn't retain the source HitObject's HitSample
          // (droplets aren't 1:1 with source objects at all), so per-object overrides can't apply;
          // the control point at the fruit's own time still does, which is the part that was
          // previously missing entirely. Widening CatchObject is a convert.ts change, outside this
          // change's file ownership — reported rather than done.
          this.samplePlayer?.playHitSound({ normal: true, whistle: false, finish: false, clap: false }, null, obj.time)
        } else {
          // P1 audio fix (audit finding: juice-stream droplets were entirely silent) — droplet
          // catches now get an audible, fixed-normal hitsound too instead of leaving the whole
          // mid-stream trail silent. Same "no per-object samples" caveat as fruit above.
          this.samplePlayer?.playHitSound({ normal: true, whistle: false, finish: false, clap: false }, null, obj.time)
        }
      } else {
        this.combo = 0
        if (obj.kind === 'fruit') this.hitCounts.miss = (this.hitCounts.miss ?? 0) + 1
      }
    } else if (obj.kind === 'tinyDroplet' && hit) {
      this.tinyDropletsHit++
    } else if (obj.kind === 'banana' && hit) {
      this.bonus += maxBaseScoreForKind('banana')
    }

    // Catcher.cs OnNewResult, hyperdash activation. TinyDroplet/banana never reach here (upstream's
    // TinyDroplet early-`return` + banana simply not being a palpableObject at all — see
    // convert.ts's computeHyperDashTargets doc), so this can never affect judgement/scoring math
    // above, only catcherX's future speed.
    if (obj.kind === 'fruit' || obj.kind === 'droplet') {
      // Same-frame dedupe (Catcher.cs's `lastHyperDashStartTime != Time.Current` guard): once a
      // hyperdash is newly activated this update() batch, further same-batch judged objects don't
      // re-touch hyperdash state, hit or miss.
      if (this.lastHyperDashStartClockTimeMs !== this.currentBatchTimeMs) {
        if (hit && obj.hyperDashTarget) {
          const target = obj.hyperDashTarget
          const timeDifference = target.time - obj.time
          const positionDifference = target.x - catcherXAtTime
          const velocity = positionDifference / Math.max(1, timeDifference - 1000 / 60)
          this.setHyperDashState(Math.abs(velocity) / BASE_DASH_SPEED, target.x)
        } else {
          this.setHyperDashState()
        }
      }
    }

    // ScoreProcessor.ApplyResultInternal: only accumulates into currentBaseScore/
    // currentMaximumBaseScore when `result.Type(.MaxResult).AffectsAccuracy()`, and
    // `AffectsAccuracy` is `IsScorable(result) && !IsBonus(result)` — `IsBonus` is true for
    // LargeBonus (banana), so bananas never move accuracy in official, only the flat bonus score
    // (`this.bonus` above). Previously this let missed/caught bananas move computed accuracy,
    // which official never does (audit finding, confirmed_bug).
    if (obj.kind !== 'banana') {
      this.currentBaseScore += hit ? maxBaseScoreForKind(obj.kind) : 0
      this.currentMaxBaseScore += maxBaseScoreForKind(obj.kind)
    }

    this.health = clamp01(this.health + judgementHealthDelta(this.hp, obj.kind, hit, this.healthParams.hpMultiplierNormal))
    if (this.health <= 0) this._hasFailed = true

    // ---- Everything below reads `hit`/`obj` computed above but is purely presentational: none of
    // it feeds back into score/combo/health/hyperdash state (P0 audit findings). ----

    if (hit) {
      this.spawnHitBurst(catcherXAtTime, this.colourFor(obj), this.currentBatchTimeMs)
    } else if (obj.kind !== 'banana') {
      // Catcher.cs: `else if (hitObject is not Banana) CurrentState = Fail` — a missed banana
      // doesn't flash the catcher (bananas are bonus-only; official excludes them from Fail too).
      this.lastMissFlashMs = this.currentBatchTimeMs
    }

    const entry = this.active.get(index)
    if (entry) {
      if (hit) {
        this.catchOntoPlate(entry, obj)
        this.active.delete(index)
      } else {
        // Left in `active`, not released — update()'s per-object interpolation loop keeps carrying
        // it past the catch line at the same fall speed instead of vanishing (audit finding).
        entry.missed = true
      }
    }

    // Catcher.cs: `if (LastInCombo) { if (ShouldExplodeFor(result)) Explode(); else Drop(); }`.
    // Approximated here via a comboColourIndex change (this repo's CatchObject has no dedicated
    // LastInCombo flag — see convert.ts) to detect "this is the last object of its combo group":
    // every group boundary empties whatever's piled on the plate, exploding it outward on a hit or
    // dropping it straight down on a miss. Gated to affectsCombo (fruit/droplet) objects, matching
    // official's combo grouping being driven by real (non-filler) hit objects.
    if (obj.affectsCombo) {
      const isLastInGroup = index === this.objects.length - 1 || this.objects[index + 1].comboColourIndex !== obj.comboColourIndex
      if (isLastInGroup) this.clearPlate(hit ? 'explode' : 'drop', this.currentBatchTimeMs)
    }
  }

  private spawn(index: number): void {
    const obj = this.objects[index]
    const visual = this.acquireVisual(obj)
    visual.container.position.set(obj.x, SPAWN_Y)
    this.active.set(index, visual)
  }

  private acquireVisual(obj: CatchObject): CatchObjectVisual {
    const v = this.pool!.acquire()
    v.container.visible = true
    v.container.scale.set(1)
    const radius = visualRadius(obj.kind, this.fruitBaseRadius)
    const color = this.colourFor(obj)
    const bodyAlpha = obj.kind === 'fruit' ? 1 : 0.85
    v.body.clear()
    v.body.circle(0, 0, radius).fill({ color, alpha: bodyAlpha })
    v.body.visible = true
    // The textured Sprite swaps in over the Graphics fallback once resolved, tinted with the SAME
    // colourFor() colour the fallback paints (LegacyCatchHitObjectPiece.cs: colouredSprite.Colour =
    // AccentColour). All fruit share one 'fruit' base texture => Pixi batches them; the tint alone
    // carries the combo colour. Sized to the gameplay radius, mirroring the fallback circle.
    v.sprite.visible = false
    v.sprite.tint = color
    v.sprite.alpha = bodyAlpha
    const spriteToken = v.token
    this.loadTexture(textureNameFor(obj.kind), (tex) => {
      v.sprite.texture = tex
      v.sprite.width = radius * 2
      v.sprite.height = radius * 2
      v.sprite.visible = true
      v.body.visible = false
    }, spriteToken, () => v.token)
    v.hyperRing.clear()
    if (obj.hyperDashTarget) v.hyperRing.circle(0, 0, radius + 3).stroke({ width: 3, color: HYPER_DASH_COLOUR, alpha: 0.45 })
    v.hyperRing.visible = obj.hyperDashTarget != null
    // DrawableFruit.UpdateInitialTransforms's random ±20deg tilt (audit finding: falling objects
    // never tilted) — deterministic off the object's own time, see fallTiltRad's doc.
    v.tiltBaseRad = fallTiltRad(obj.time)
    v.container.rotation = v.tiltBaseRad
    if (!v.container.parent) this.stage!.addChild(v.container)
    return v
  }

  private releaseVisual(v: CatchObjectVisual): void {
    v.container.parent?.removeChild(v.container)
    this.pool!.release(v)
  }

  private colourFor(obj: CatchObject): number {
    switch (obj.kind) {
      case 'fruit': return this.comboColours[obj.comboColourIndex % this.comboColours.length]
      case 'droplet': return DROPLET_COLOUR
      case 'tinyDroplet': return TINY_DROPLET_COLOUR
      // Banana.getBananaColour: bananas get their own independent 3-colour palette rather than the
      // beatmap's combo-colour cycle, varied deterministically per banana (hashed off its own,
      // per-banana-unique time) rather than via Math.random() — see convert.ts's mulberry32 doc for
      // why determinism matters here (replay-watch visual parity).
      case 'banana': return BANANA_COLOURS[Math.abs(Math.round(obj.time)) % BANANA_COLOURS.length]
    }
  }

  // -- HD (Hidden) mod ------------------------------------------------------------------------------

  /** CatchModHidden.cs `fadeOutHitObject`: `offset = TimePreempt*0.6`, `duration = offset -
   *  TimePreempt*0.44`, fade begins at `StartTime - offset` and runs linearly to alpha 0 over
   *  `duration` (official's `FadeOut(duration)` passes no Easing, defaulting to `Easing.None` —
   *  linear). Absolute-time, exactly like upstream's `BeginAbsoluteSequence`, rather than derived
   *  from update()'s catch-line-relative `rawT`, so it agrees with the caller regardless of whether
   *  the object is still approaching or already past the catch line (see update()'s call site doc). */
  private hdFadeOutAlpha(objTimeMs: number, timeMs: number): number {
    const offsetMs = this.preemptMs * HD_FADE_OUT_OFFSET_MULTIPLIER
    const durationMs = offsetMs - this.preemptMs * HD_FADE_OUT_DURATION_MULTIPLIER
    return 1 - clamp01((timeMs - (objTimeMs - offsetMs)) / Math.max(1, durationMs))
  }

  // -- Plate stack: caught objects pile up on the plate instead of vanishing (P0 audit finding) ----

  /** Catcher.cs `OnNewResult`'s `placeCaughtObject` + `computePositionInStack`: a caught object
   *  stops falling and instead shrinks onto the catcher's plate at a jittered, overlap-avoiding
   *  position that visibly piles up the longer a catch streak runs uninterrupted. Ownership of the
   *  visual moves from `active`'s per-object falling animation to `caughtStack`'s plate-relative
   *  pile; it's released back to the pool only once clearPlate() later drops/explodes it off. */
  private catchOntoPlate(v: CatchObjectVisual, obj: CatchObject): void {
    if (!this.caughtStackContainer) return
    if (this.hiddenMod) {
      // CatchModHidden.cs: `catchPlayfield.Catcher.CatchFruitOnPlate = false` — Catcher.cs's
      // OnNewResult only calls placeCaughtObject when that flag is set, so HD never piles caught
      // fruit onto the plate at all. Without this, an HD-faded (alpha 0 by hdFadeOutAlpha) catch
      // would either sit invisibly in the pile forever, or — worse — pop back to visible when
      // clearPlate()'s drop/explode animation later drives its alpha from 1 back down to 0.
      this.releaseVisual(v)
      return
    }
    v.hyperRing.visible = false // no longer a "hyperdash to reach me" warning once actually caught
    const radius = visualRadius(obj.kind, this.fruitBaseRadius)
    const offset = this.computeStackOffset(radius)
    v.container.scale.set(CAUGHT_SCALE_ADJUST)
    v.container.rotation = 0
    v.container.position.set(offset.x, offset.y)
    this.caughtStackContainer.addChild(v.container)
    this.caughtStack.push({ visual: v, offsetX: offset.x, offsetY: offset.y })
    if (this.caughtStack.length > MAX_STACK_SIZE) {
      // Defensive cap only — see MAX_STACK_SIZE's doc. Evicted silently (no drop/explode flourish),
      // since this should never actually trigger in ordinary play.
      const oldest = this.caughtStack.shift()!
      this.releaseVisual(oldest.visual)
    }
  }

  /** Catcher.cs `computePositionInStack`, ported: nudge away (small random X jitter, small upward Y
   *  step) from every already-stacked item within `checkDistance`, repeating until clear — the
   *  repeated Y-nudges are what make a dense run of catches read as a rising pile rather than a flat
   *  scatter. `STACK_PLACEMENT_GUARD` bounds the search (see its own doc). */
  private computeStackOffset(displayRadius: number): { x: number; y: number } {
    const adjustedRadius = displayRadius * STACK_LENIENCE_ADJUST
    const checkDistanceSq = adjustedRadius * adjustedRadius
    let x = 0
    let y = 0
    let guard = 0
    while (
      guard++ < STACK_PLACEMENT_GUARD &&
      this.caughtStack.some((s) => (s.offsetX - x) ** 2 + (s.offsetY - y) ** 2 < checkDistanceSq)
    ) {
      x += (Math.random() * 2 - 1) * adjustedRadius
      y -= Math.random() * 5
    }
    return { x, y }
  }

  /** Catcher.cs `Drop()`/`Explode()`, triggered at the same moment official does — see judge()'s
   *  LastInCombo-approximation doc for the trigger condition. A hit boundary explodes the pile
   *  outward; a miss boundary drops it straight down and fades it — either way the plate visibly
   *  empties, which is official's actual answer to "how does the fruit tower ever go away". */
  private clearPlate(mode: 'drop' | 'explode', timeMs: number): void {
    if (this.caughtStack.length === 0 || !this.stage) return
    for (const entry of this.caughtStack) {
      const absoluteX = this.catcherX + entry.offsetX
      const absoluteY = CATCHER_Y - PLATE_STACK_Y_OFFSET + entry.offsetY
      entry.visual.container.position.set(absoluteX, absoluteY)
      // Reparented off the catcher-relative pile onto the fixed stage, so it no longer rides along
      // with catcher movement while it drops/explodes (matches official moving it from
      // caughtObjectContainer to droppedObjectTarget).
      this.stage.addChild(entry.visual.container)
      this.droppedStack.push({
        visual: entry.visual,
        mode,
        startMs: timeMs,
        startX: absoluteX,
        startY: absoluteY,
        explodeOffsetX: entry.offsetX,
      })
    }
    this.caughtStack.length = 0
  }

  /** Advances every dropped/exploded plate item's animation and releases it once finished. Explode
   *  is simplified to one continuous sine arc (up then back down) over the total duration rather
   *  than official's two-phase OutSine-up/InSine-down `MoveToY` sequence — see PLATE_EXPLODE_ARC_PX's
   *  doc. `MoveToX(+originalX*6, 1000)` is kept as-is (PLATE_EXPLODE_X_MULT). */
  private updateDroppedStack(timeMs: number): void {
    for (let i = this.droppedStack.length - 1; i >= 0; i--) {
      const d = this.droppedStack[i]
      const durationMs = d.mode === 'drop' ? PLATE_DROP_MS : PLATE_EXPLODE_MS
      const t = (timeMs - d.startMs) / durationMs
      if (!(t < 1) || t < 0) {
        this.releaseVisual(d.visual)
        this.droppedStack[i] = this.droppedStack[this.droppedStack.length - 1]
        this.droppedStack.pop()
        continue
      }
      if (d.mode === 'drop') {
        d.visual.container.position.set(d.startX, d.startY + PLATE_DROP_DISTANCE_PX * inSine(t))
      } else {
        d.visual.container.position.set(
          d.startX + d.explodeOffsetX * PLATE_EXPLODE_X_MULT * t,
          d.startY - PLATE_EXPLODE_ARC_PX * Math.sin(Math.PI * t),
        )
      }
      d.visual.container.alpha = 1 - t
    }
  }

  // -- Hit/miss visual distinction (P0 audit finding) -----------------------------------------------

  private spawnHitBurst(x: number, colour: number, timeMs: number): void {
    if (!this.burstPool || !this.burstLayer) return
    const v = this.burstPool.acquire()
    v.bornMs = timeMs
    v.graphic.clear()
    v.graphic.circle(0, 0, HIT_BURST_RADIUS_PX).fill({ color: colour, alpha: 0.9 })
    v.graphic.position.set(x, CATCHER_Y - PLATE_STACK_Y_OFFSET)
    v.graphic.scale.set(1)
    v.graphic.alpha = HIT_BURST_PEAK_ALPHA
    v.graphic.visible = true
    if (!v.graphic.parent) this.burstLayer.addChild(v.graphic)
    this.activeBursts.push(v)
  }

  private updateBursts(timeMs: number): void {
    for (let i = this.activeBursts.length - 1; i >= 0; i--) {
      const v = this.activeBursts[i]
      const t = (timeMs - v.bornMs) / HIT_BURST_MS
      if (!(t < 1) || t < 0) {
        this.burstLayer?.removeChild(v.graphic)
        this.burstPool?.release(v)
        this.activeBursts[i] = this.activeBursts[this.activeBursts.length - 1]
        this.activeBursts.pop()
        continue
      }
      v.graphic.scale.set(1 + HIT_BURST_GROWTH * outQuint(clamp01(t)))
      v.graphic.alpha = HIT_BURST_PEAK_ALPHA * (1 - t)
    }
  }

  /** Decaying 1->0 intensity since the last non-banana miss, `0` once FAIL_FLASH_MS has elapsed (or
   *  no miss has ever happened) — drives redrawCatcher's squash+tint reaction. */
  private missFlashIntensity(timeMs: number): number {
    if (this.lastMissFlashMs === -Infinity) return 0
    const elapsed = timeMs - this.lastMissFlashMs
    if (elapsed < 0 || elapsed > FAIL_FLASH_MS) return 0
    return 1 - outQuint(clamp01(elapsed / FAIL_FLASH_MS))
  }

  // -- Dash/hyperdash trail (P0 audit finding) -------------------------------------------------------

  /** Spawns a trail snapshot at most once every TRAIL_SPAWN_INTERVAL_MS, and only while dashing (or
   *  hyperdashing) AND actually moving — holding Shift against a playfield wall shouldn't leave a
   *  trail of stationary afterimages. */
  private maybeSpawnTrail(timeMs: number, xBefore: number, xAfter: number): void {
    const dashing = this.input?.dashHeld ?? false
    const hyper = this.hyperDashModifier !== 1
    if (!dashing && !hyper) return
    if (Math.abs(xAfter - xBefore) < TRAIL_MOVE_EPSILON_PX) return
    if (timeMs - this.lastTrailSpawnMs < TRAIL_SPAWN_INTERVAL_MS) return
    this.lastTrailSpawnMs = timeMs
    this.spawnTrail(xAfter, hyper, timeMs)
  }

  private spawnTrail(x: number, hyper: boolean, timeMs: number): void {
    // No textured trail before the catcher texture has resolved — a trail can't precede the catcher
    // it's an afterimage of, and catcherSpriteBaseScale isn't valid until then.
    if (!this.trailPool || !this.trailLayer || !this.catcherTexture) return
    const v = this.trailPool.acquire()
    v.bornMs = timeMs
    v.hyper = hyper
    const peak = hyper ? 0.55 : 0.4
    v.sprite.texture = this.catcherTexture
    // CatcherTrail tinting: red afterimage while hyperdashing, plain catcher colour otherwise —
    // the same white<->red the catcher body itself uses (Catcher.cs FadeColour).
    v.sprite.tint = hyper ? HYPER_DASH_COLOUR : CATCHER_BASE_COLOUR
    v.sprite.position.set(x, CATCHER_Y)
    // Reuse the catcher's own resolved base scale (same texture, same plate width) + facing flip.
    v.sprite.scale.set(this.catcherSpriteBaseScale * this.facing, this.catcherSpriteBaseScale)
    v.sprite.alpha = peak
    v.sprite.visible = true
    if (!v.sprite.parent) this.trailLayer.addChild(v.sprite)
    this.activeTrails.push(v)
    if (this.activeTrails.length > MAX_TRAILS) {
      const oldest = this.activeTrails.shift()!
      this.trailLayer.removeChild(oldest.sprite)
      this.trailPool.release(oldest)
    }
  }

  /** CatcherTrail.cs: `FadeTo(peak).FadeOut(duration, OutQuint)` — hyperdash trails fade slower
   *  (longer, more dramatic afterimage) than a plain dash trail. */
  private updateTrails(timeMs: number): void {
    for (let i = this.activeTrails.length - 1; i >= 0; i--) {
      const v = this.activeTrails[i]
      const fadeMs = v.hyper ? HYPER_TRAIL_FADE_MS : TRAIL_FADE_MS
      const t = (timeMs - v.bornMs) / fadeMs
      if (!(t < 1) || t < 0) {
        this.trailLayer?.removeChild(v.sprite)
        this.trailPool?.release(v)
        this.activeTrails[i] = this.activeTrails[this.activeTrails.length - 1]
        this.activeTrails.pop()
        continue
      }
      const peak = v.hyper ? 0.55 : 0.4
      v.sprite.alpha = peak * (1 - outQuint(clamp01(t)))
    }
  }

  private redrawCatcher(timeMs: number): void {
    if (!this.catcherGraphic) return
    const g = this.catcherGraphic
    const halfWidth = this.plateWidthPx / 2
    const missIntensity = this.missFlashIntensity(timeMs)
    const squashY = 1 - FAIL_SQUASH_DEPTH * missIntensity
    let colour = rgbToHex(this.currentCatcherColour(timeMs))
    if (missIntensity > 0) {
      colour = rgbToHex(lerpRgb(hexToRgb(colour), hexToRgb(FAIL_FLASH_COLOUR), missIntensity * FAIL_FLASH_PEAK))
    }
    drawCatcherShape(g, halfWidth, colour)
    g.position.set(this.catcherX, CATCHER_Y)
    // VisualDirection flip (audit finding) + miss-flash squash, composed onto scale together —
    // load-bearing on the (asymmetric) catcher texture, invisible on the symmetric Graphics fallback.
    g.scale.set(this.facing, squashY)
    if (this.catcherSprite) {
      // Same tint (Catcher.cs FadeColour white<->red, plus miss-flash) and same flip+squash as the
      // fallback, composed onto the resolved base scale.
      this.catcherSprite.position.set(this.catcherX, CATCHER_Y)
      this.catcherSprite.tint = colour
      this.catcherSprite.scale.set(this.catcherSpriteBaseScale * this.facing, this.catcherSpriteBaseScale * squashY)
    }
  }
}
