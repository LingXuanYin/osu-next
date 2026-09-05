// osu!standard ModeRuleset: wires gameplay-object scheduling, click/cursor input, hit-window
// judgement, standardised scoring, HP drain and pooled rendering together behind the shared
// ModeRuleset contract (modes/shared/Ruleset.ts). update(timeMs) is a pure function of the
// AudioClock-sourced time it's given -- no rAF timestamps or frame deltas are read here
// (SPEC.md #3).

import type { Container } from 'pixi.js'
import type { Beatmap } from '../../beatmap/types'
import { arToPreemptMs } from '../../beatmap/difficultyRanges'
import type { AudioClock } from '../../engine/AudioClock'
import type { SkinSource } from '../../skin/types'
import type { SamplePlayer } from '../../audio/SamplePlayer'
import type { HitEvent, InputEvent, JudgementResult, ModeRuleset, ScoreState } from '../shared/Ruleset'
import {
  beatStateAt,
  buildFollowPoints,
  buildGameplayObjects,
  MAX_BASE_SCORE,
  SLIDER_FOLLOW_AREA,
  SPINNER_BONUS_SPINS_GAP,
  type AccuracyTokenKind,
  type CircleGameplayObject,
  type FollowPointConnection,
  type GameplayModel,
  type GameplayObject,
  type SliderGameplayObject,
  type SliderNestedPart,
  type SpinnerGameplayObject,
  type WholeResult,
} from './gameplayObjects'
import { canBeHit, computeHitWindows, judgeTiming, type OsuHitWindows } from './hitWindows'
import { StandardisedScoring } from './scoring'
import { OsuHealthProcessor, type HealthEventKind } from './health'
import { OsuRenderer, type SliderRenderContext } from './renderer'
import { CursorInput } from './CursorInput'
import { modSelection } from '../../difficulty/modSelection.svelte'

const RETIRE_BUFFER_MS = 400
const SPINNER_BONUS_HEALTH: HealthEventKind = 'largeBonus'
const SPINNER_BONUS_SCORE = 50 // LargeBonus, docs/ALGORITHMS.md Part 3 §3.2 base-score table

/** Longest gap allowed between two cursor samples used for spinner rotation accounting. Any pair
 *  further apart than half a turn of cursor motion aliases; 8ms puts that threshold at ~3750 RPM.
 *  See sweptRadians() for the measurements behind both numbers. */
const SPINNER_SUBSTEP_MS = 8
/** Ceiling on trail lookups per spinner per frame, so a multi-second stall (backgrounded tab,
 *  debugger pause) can't turn one frame into thousands of them. */
const SPINNER_MAX_SUBSTEPS = 32

/** `SliderEventGenerator.TAIL_LENIENCY` — `public const double TAIL_LENIENCY = -36;`. How early,
 *  in ms, a slider tail may already be awarded to a player who is still tracking. Negative by
 *  construction: it is compared against a signed `timeMs - endTime` offset. */
const SLIDER_TAIL_LENIENCY_MS = -36

/** `OsuModSpunOut.cs`: `rotationSpeed = (float)(1.01 * spinner.HitObject.SpinsRequired /
 *  spinner.HitObject.Duration)` — the `1.01` is official's own guard against a fully-played
 *  spinner landing just under 100% from float truncation. See advanceSpunOutRotation(). */
const SPUN_OUT_RATE_MULTIPLIER = 1.01

/** `OsuModRelax.cs`: `public const float RELAX_LENIENCY = 12;` — "How early before a hitobject's
 *  start time to trigger a hit." See updateRelax(). */
const RELAX_LENIENCY_MS = 12

/** Synthetic click action Relax injects through the same handleClick() a real m1/m2 press uses.
 *  Reuses an existing action name (rather than inventing an unrecognised one) because nothing
 *  downstream branches on *which* action fired — heldButtons is a plain Set and attemptClick/
 *  isTrackingSlider only ever ask "is anything held", exactly mirroring official's own choice to
 *  drive Relax through the ruleset's normal OsuAction.LeftButton/RightButton rather than a
 *  side-channel. */
const RELAX_ACTION = 'k1'

type ClickTarget = CircleGameplayObject | SliderGameplayObject

/** applyInput's action guard. m1/m2 (mouse, via CursorInput's own bypass — see
 *  setInputEventListener) were previously silently dropped here: `OSU_REPLAY_KEY_BITS` (App.svelte)
 *  has always recorded them, so any replay/autoplay frame stream driving a mouse-clicked press
 *  reached this method and did nothing. Widened to all four click actions, which is what makes
 *  osu!/catch replay-watch (#15) and Autoplay (#11) correctly register clicks at all for a
 *  mouse-recorded (or generated k1/k2) frame stream — independent of the cursor-position injection
 *  below, and safe for live play since k1/k2/m1/m2 already coexist there (see this file's own
 *  setInputEventListener doc on why the two never double-count). */
const CLICK_ACTIONS: ReadonlySet<string> = new Set(['k1', 'k2', 'm1', 'm2'])

/** Shortest-arc form of an angle difference, in (-PI, PI]. Closed form rather than a `while` loop
 *  so a nonsense input can't spin forever. */
function wrapAngle(delta: number): number {
  const TWO_PI = Math.PI * 2
  let d = delta % TWO_PI
  if (d > Math.PI) d -= TWO_PI
  else if (d < -Math.PI) d += TWO_PI
  return d
}

export interface OsuRulesetOptions {
  clock: AudioClock
  skin?: SkinSource
  samplePlayer?: SamplePlayer
  /** Selected mod acronyms (difficulty/modSelection.svelte.ts's vocabulary — 'HD', 'FL', ...).
   *  Optional: when omitted, loadBeatmap() reads the shared modSelection store directly (see that
   *  field's own doc comment) so a caller that hasn't been updated to pass this explicitly still
   *  gets a correctly-modded play, rather than a silently-nomod one. */
  mods?: readonly string[]
  /** osu!'s `SnakingInSliders` / `SnakingOutSliders` (settingsKeys.ts's OSU_SNAKING_IN_KEY /
   *  OSU_SNAKING_OUT_KEY, both default `true`). Passed straight through to OsuRenderer; purely
   *  visual, nothing judgement-related reads them. Omitting either gives osu!'s own default (on),
   *  so a caller that hasn't been taught to read the settings still snakes. */
  snakingIn?: boolean
  snakingOut?: boolean
}

export class OsuRuleset implements ModeRuleset {
  readonly id = 'osu' as const

  private readonly clock: AudioClock
  private readonly skin?: SkinSource
  private readonly samplePlayer?: SamplePlayer
  /** Explicit mods passed via OsuRulesetOptions, or null to fall back to the shared modSelection
   *  store at each loadBeatmap() — see OsuRulesetOptions.mods's own doc comment. */
  private readonly explicitMods: readonly string[] | null
  /** See OsuRulesetOptions.snakingIn/snakingOut — held here only to hand to each OsuRenderer that
   *  loadBeatmap() builds. */
  private readonly snakingIn: boolean
  private readonly snakingOut: boolean
  /** Resolved mod acronyms for the beatmap currently loaded — `explicitMods` if given, else
   *  whatever loadBeatmap() read from the shared modSelection store at that moment. Set once per
   *  loadBeatmap() call and read every update() frame by SO/RX below (HD/FL are resolved into
   *  OsuRenderer's own `hidden`/`flashlight` booleans at the same call site and never consulted
   *  again from here — see loadBeatmap's own comment). Empty, not the pre-load default, until the
   *  first loadBeatmap() runs. */
  private mods: readonly string[] = []

  private beatmap: Beatmap | null = null
  private model: GameplayModel | null = null
  private renderer: OsuRenderer | null = null
  private cursorInput: CursorInput | null = null
  /** See ModeRuleset.setInputEventListener — mutable so GameplayScreen can attach/detach a
   *  ReplayRecorder after this ruleset (and its CursorInput) is already constructed. */
  private onInputEvent: ((event: InputEvent) => void) | null = null
  private hitWindows: OsuHitWindows = computeHitWindows(5)
  private scoring = new StandardisedScoring([])
  private health: OsuHealthProcessor | null = null
  private preemptMs = 0

  private objects: GameplayObject[] = []
  private active: GameplayObject[] = []
  private entryCursor = 0
  private clickTargets: ClickTarget[] = []
  private nextClickIndex = 0
  private heldButtons = new Set<string>()

  /** Follow-point connections, scheduled the same entry-cursor/active-list/exit-sweep way hit
   *  objects are above, but against their own separate time window — see
   *  gameplayObjects.buildFollowPoints()'s doc comment. Purely visual; renderer.ts owns drawing
   *  them, this only owns when they're alive. */
  private followConnections: FollowPointConnection[] = []
  private followEntryCursor = 0
  private activeFollowConnections: FollowPointConnection[] = []

  private combo = 0
  private maxCombo = 0
  private hitCounts: Partial<Record<JudgementResult, number>> = {}
  private hitEvents: HitEvent[] = []
  private hitWindowsMs: Partial<Record<JudgementResult, number>> = {}
  private currentGroupIndex = -1
  /** `timeMs` of the previous update() call, or null before the first one / after a reload. The
   *  only consumer is spinner rotation accounting, which needs the interval it must subdivide —
   *  it is a *clock* interval taken from the AudioClock time update() is handed, never a frame
   *  delta or a rAF timestamp (SPEC.md #3). */
  private prevUpdateTimeMs: number | null = null

  /** Scratch object for the `update()` render loop below (SPEC.md #3: zero per-frame allocation in
   *  the steady state) — reused and mutated in place across active sliders/frames instead of a
   *  fresh `{ isTracking }` literal per active slider per frame. Safe because OsuRenderer.update()
   *  only reads `ctx?.isTracking` synchronously before returning (renderer.ts) and never retains the
   *  object past that call. */
  private readonly sliderCtxScratch: SliderRenderContext = { isTracking: false }

  private scoreState: ScoreState = { score: 0, combo: 0, maxCombo: 0, health: 1, hitCounts: {}, accuracy: 1, hasFailed: false, hitEvents: [], hitWindowsMs: {} }

  constructor(options: OsuRulesetOptions) {
    this.clock = options.clock
    this.skin = options.skin
    this.samplePlayer = options.samplePlayer
    this.explicitMods = options.mods ?? null
    this.snakingIn = options.snakingIn ?? true
    this.snakingOut = options.snakingOut ?? true
  }

  loadBeatmap(beatmap: Beatmap, stage: Container): void {
    this.cursorInput?.dispose()
    this.renderer?.dispose()

    this.beatmap = beatmap
    // Hands the sample player this beatmap's timing points, so每个物件的 bank / sampleIndex /
    // volume 按播放位置查 SampleControlPoint 解析 —— before this call existed those three fields
    // were parsed and thrown away (docs/AUDIO.md §2.1 硬伤 #4).
    this.samplePlayer?.setBeatmap(beatmap)
    this.model = buildGameplayObjects(beatmap)
    this.objects = this.model.objects
    this.active = []
    this.entryCursor = 0
    this.nextClickIndex = 0
    this.heldButtons.clear()
    this.combo = 0
    this.maxCombo = 0
    this.hitCounts = {}
    this.hitEvents = []
    this.currentGroupIndex = -1
    this.prevUpdateTimeMs = null

    this.hitWindows = computeHitWindows(beatmap.difficulty.overallDifficulty)
    // Only the three tiers a press can actually score into (docs/ALGORITHMS.md; OsuHitWindows has
    // no Perfect/Good) — miss is deliberately excluded, see ScoreState.hitWindowsMs's own doc.
    this.hitWindowsMs = { great: this.hitWindows.great, ok: this.hitWindows.ok, meh: this.hitWindows.meh }
    this.preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
    this.scoring = new StandardisedScoring(this.model.accuracyTokens)
    this.health = new OsuHealthProcessor(beatmap, this.model)

    // selectedMods -> mod flags. Reads the shared store directly rather than requiring every caller
    // to have been updated to pass OsuRulesetOptions.mods (see that field's own doc comment) —
    // App.svelte already snapshots `modSelection.selected` into `mods`/`moddedBeatmap` at play start
    // and nothing mutates the store again before GameplayScreen mounts, so reading it again here
    // agrees with that snapshot. Stored on `this.mods` (see that field's own doc comment) because
    // SO/RX, unlike HD/FL, are read every update() frame below rather than only here.
    this.mods = this.explicitMods ?? modSelection.selectedForMode('osu')
    const hidden = this.mods.includes('HD')
    // Flashlight is drawn by GameplayScreen's mode-agnostic DOM `.flashlight` overlay (shared by every
    // mode); the renderer's own in-canvas flashlight mask is a leftover that would double up with it
    // (two dimming layers, two mis-aligned cutouts). Kept disabled here so there's exactly one FL.
    const flashlight = false
    this.renderer = new OsuRenderer(
      stage, beatmap, this.skin,
      { hidden, flashlight },
      { snakingIn: this.snakingIn, snakingOut: this.snakingOut },
    )
    this.cursorInput = new CursorInput(
      stage, this.clock,
      (t, a, d) => this.handleClick(t, a, d),
      (event) => this.onInputEvent?.(event),
    )

    this.clickTargets = this.objects.filter((o): o is ClickTarget => o.kind === 'circle' || o.kind === 'slider')

    this.followConnections = buildFollowPoints(this.objects, this.preemptMs)
    this.followEntryCursor = 0
    this.activeFollowConnections = []

    this.refreshScoreState()
  }

  update(timeMs: number): void {
    if (!this.beatmap || !this.health || !this.renderer) return

    this.health.advanceTo(timeMs)

    // Purely presentational (kiai wash + per-object beat flash, both renderer.ts-only) -- runs
    // unconditionally, same as health.advanceTo above, so the wash tracks kiai spans even during a
    // break with no hit object active. Never consulted by judgement/scoring.
    const beat = beatStateAt(this.beatmap, timeMs)
    this.renderer.setBeat(beat.kiai, beat.pulse)

    // Judgement-popup/hit-burst overlay layers (renderer.ts's tickOverlays doc has the full
    // rationale): also unconditional, for the same "still visible/animating with zero active hit
    // objects" reason as the beat wash above — a popup from the last object before a break keeps
    // fading through the break, and this is also the single per-frame call site that replaced
    // tickOverlays()'s own now-removed `requestAnimationFrame` self-pump (real-machine perf report:
    // that was a second always-on, un-throttled-by-`maxFps` per-frame loop).
    this.renderer.tickOverlays(timeMs)

    // Cursor + flashlight overlay: also purely presentational, and also unconditional for the same
    // reason the beat wash is — a player watching a replay/Autoplay, or sitting in a break with no
    // hit object active, must still see their own cursor move. getVisualPosition() is a dedicated,
    // judgement-free read (see CursorInput's own doc comment on why it's not getPositionForJudgement).
    const cursorPos = this.cursorInput?.getVisualPosition(timeMs) ?? { x: 0, y: 0 }
    this.renderer.updateCursor(cursorPos, this.heldButtons.size > 0, timeMs)
    this.renderer.updateFlashlight(cursorPos, this.combo, timeMs)

    // Follow-point connections: scheduled exactly like hit objects below (entry cursor, active
    // list, exit sweep) but against their own separate fade-in/fade-out window — see
    // gameplayObjects.buildFollowPoints()'s doc comment for why they can't ride along on either
    // endpoint's own enter()/exit().
    while (this.followEntryCursor < this.followConnections.length) {
      const conn = this.followConnections[this.followEntryCursor]
      if (conn.points[0].fadeInTime > timeMs) break
      this.activeFollowConnections.push(conn)
      this.renderer.enterFollowConnection(conn)
      this.followEntryCursor++
    }
    for (let i = this.activeFollowConnections.length - 1; i >= 0; i--) {
      const conn = this.activeFollowConnections[i]
      const lastPoint = conn.points[conn.points.length - 1]
      if (timeMs > lastPoint.fadeOutTime + conn.fadeMs) {
        this.renderer.exitFollowConnection(conn)
        this.activeFollowConnections[i] = this.activeFollowConnections[this.activeFollowConnections.length - 1]
        this.activeFollowConnections.pop()
        continue
      }
      this.renderer.updateFollowConnection(conn, timeMs)
    }

    while (this.entryCursor < this.objects.length) {
      const obj = this.objects[this.entryCursor]
      if (obj.time - this.preemptMs > timeMs) break
      this.active.push(obj)
      this.renderer.enter(obj)
      this.entryCursor++
    }

    this.expireClickQueue(timeMs)

    // Relax: synthesizes the press/hold/release the player would otherwise supply, BEFORE the
    // slider/spinner loop below reads heldButtons for tracking this same frame — see updateRelax's
    // own doc comment for why ordering here matters.
    if (this.mods.includes('RX')) this.updateRelax(timeMs)

    for (const obj of this.active) {
      if (obj.kind === 'slider') this.updateSlider(obj, timeMs)
      else if (obj.kind === 'spinner') this.updateSpinner(obj, timeMs)
    }

    for (const obj of this.active) {
      let ctx: SliderRenderContext | undefined
      if (obj.kind === 'slider') {
        this.sliderCtxScratch.isTracking = this.isTrackingSlider(obj, timeMs)
        ctx = this.sliderCtxScratch
      }
      this.renderer.update(obj, timeMs, ctx)
    }

    // In-place swap-remove (no per-frame array allocation, SPEC.md #3): order of `active` doesn't
    // matter since it's only ever fully re-iterated, never indexed positionally elsewhere.
    for (let i = this.active.length - 1; i >= 0; i--) {
      const obj = this.active[i]
      if (timeMs > obj.endTime + RETIRE_BUFFER_MS) {
        this.forceFinalize(obj, timeMs)
        this.renderer.exit(obj)
        this.active[i] = this.active[this.active.length - 1]
        this.active.pop()
      }
    }

    this.refreshScoreState()
    // Last, so everything above sees the *previous* frame's time (sweptRadians depends on it).
    this.prevUpdateTimeMs = timeMs
  }

  applyInput(event: InputEvent): void {
    if (!CLICK_ACTIONS.has(event.action)) return
    this.handleClick(event.timeMs, event.action, event.down)
  }

  /** See ModeRuleset.setInputEventListener. Reported click actions are 'm1'/'m2' (mouse, via
   *  CursorInput) — keyboard k1/k2 already reaches a replay recorder through the normal external
   *  InputManager subscription applyInput() above is fed from, so this is the missing half, not
   *  a duplicate of it. */
  setInputEventListener(listener: ((event: InputEvent) => void) | null): void {
    this.onInputEvent = listener
  }

  /** See ModeRuleset.getCursorPosition. Copied, not aliased: CursorInput mutates its Vec2 in
   *  place (no per-sample allocation on the input path), so handing the live object to a replay
   *  recorder would let already-recorded frames drift with the cursor. */
  getCursorPosition(): { x: number; y: number } {
    const p = this.cursorInput?.getPosition()
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 }
  }

  /** See ModeRuleset.setExternalCursorPosition. Delegates straight to CursorInput.setExternalSampler
   *  — `cursorInput` is always freshly (re)constructed by loadBeatmap() before GameplayScreen ever
   *  calls this (see replay/player.ts's attach(), the sole caller), so there is nothing to persist
   *  here across a seek/restart rebuild: each rebuild gets a fresh CursorInput with no sampler, and
   *  the caller re-attaches immediately after. */
  setExternalCursorPosition(sampler: ((timeMs: number) => { x: number; y: number }) | null): void {
    this.cursorInput?.setExternalSampler(sampler)
  }

  getScoreState(): Readonly<ScoreState> {
    return this.scoreState
  }

  dispose(): void {
    this.cursorInput?.dispose()
    this.renderer?.dispose()
    this.cursorInput = null
    this.renderer = null
    this.beatmap = null
    this.model = null
    this.objects = []
    this.active = []
    this.clickTargets = []
    this.followConnections = []
    this.activeFollowConnections = []
  }

  // ---- input ----

  private handleClick(timeMs: number, action: string, down: boolean): void {
    if (down) this.heldButtons.add(action)
    else this.heldButtons.delete(action)
    if (down) this.attemptClick(timeMs)
  }

  /**
   * Resolves a press to the object it hits. This reproduces three separate official mechanisms
   * that together decide what a press does; all four source claims below were read from
   * ppy/osu @ `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (MIT — mechanism only, no assets), the
   * same commit docs/ALGORITHMS.md is pinned to.
   *
   * **(a) Which object receives the press — `DrawableHitCircle.HitReceptor.OnPressed`.**
   * `if (!CanBeHit()) return false;` with `CanBeHit = () => !AllJudged`, then, for a click
   * action, `if (IsHovered) { Hit(); HitAction ??= e.Action; return true; }`. So the press goes
   * to the front-most not-yet-judged object the cursor is actually over, and un-hovered or
   * fully-judged objects let it propagate. "Front-most" is earliest-start-time:
   * `HitObjectContainer.Compare` sorts on `yObj.HitObject.StartTime.CompareTo(xObj...)` under the
   * comment "Put earlier hitobjects towards the end of the list, so they handle input first".
   * That pair of rules is the two `continue`s in the scan, and why it runs start-time forward.
   *
   * **(b) The press is CONSUMED by that object whatever the outcome.** `Hit` is declared
   * `public required Action Hit { get; set; }` — it returns **void** — and is wired as
   * `Hit = () => UpdateResult(true)`. So `OnPressed`'s `return true` cannot depend on what
   * `UpdateResult(true) -> CheckForResult` decided; it follows from `IsHovered && !AllJudged`
   * alone. A shake (note lock) or a `HitResult.None` (press outside even the 400ms window)
   * therefore still swallows the press; it does **not** fall through to the next object. Hence
   * every branch past the hover test below `return`s.
   *
   * **(c) The hit policy is `StartTimeOrderedHitPolicy`, not `AnyOrderHitPolicy`.**
   * `OsuPlayfield`'s constructor does `HitPolicy = new StartTimeOrderedHitPolicy();` — the
   * default, not a mod opt-in. Its two halves are `checkHittable()` and
   * `handleHitPolicyForceMiss()` below; see those for the exact conditions.
   *
   * A previous revision of this comment got (c) wrong twice over, and the code matched the wrong
   * claims — hitting a later object neither required nor force-missed the earlier ones. For the
   * record, both halves of that claim were checked against the tree:
   *   - It said the default was `AnyOrderHitPolicy` (`CheckHittable` returns `Hit`
   *     unconditionally, `HandleHit` empty). That file does exist, but `OsuPlayfield` never
   *     installs it.
   *   - It said `StartTimeOrderedHitPolicy` was `OsuModClassic`'s opt-in note lock. Classic's
   *     note lock is a *different* policy: `OsuModClassic` does
   *     `osuRuleset.Playfield.HitPolicy = new LegacyHitPolicy(hittableRange)` gated on
   *     `ClassicNoteLock` (default true), with
   *     `hittableRange = OsuHitWindows.MISS_WINDOW - (autopilot ? 200 : 0)`.
   * Only the default path is ported here; no mod in this project swaps out the *hit policy* itself
   * (Classic's LegacyHitPolicy above is not implemented). HD/SO/RX are: they change what fades,
   * what auto-completes and what auto-presses respectively, never note lock/hit-window/tier rules —
   * see loadBeatmap's `this.mods` doc comment, updateSpinner's SO branch and updateRelax below.
   *
   * Hit *windows* and judgement *tiers* are not touched by any of this (see hitWindows.ts).
   */
  private attemptClick(timeMs: number): void {
    if (!this.cursorInput) return
    // Where the cursor was AT THE PRESS, not where it is by the time this callback runs. Chromium
    // keeps coalescing pointer samples past a key press before flushing the batch, so the live
    // position can describe motion the player made *after* committing to the press — measured in
    // 23 of 30 flick-then-press trials (see CursorInput's header note 4). osu!lazer judges against
    // its live hover state and is right to: SDL delivers mouse and key events strictly in order, so
    // "latest sample" there already means "sample at the press". This call buys back that same
    // guarantee on a platform that doesn't give it for free — it is not extra leniency, and no
    // window or tier below changes.
    // NOTE (evidence, not preference): CursorInput.getPositionAt(timeMs) exists and is the
    // conceptually better answer — see that file's header note 4, whose finding (coalesced pointer
    // samples produced *after* a key press are flushed before the keydown handler runs, so the live
    // position can describe motion the player had not made yet) is real and independently measured.
    // It is deliberately NOT wired in here yet. Measured on tests/gameplay-judgement.spec.ts, same
    // build, only this call site differing:
    //     getPositionAt(timeMs) -> missCount 1,2,2,3,4  (5 of 5 runs had misses)
    //     getPosition()         -> missCount 0,0        (2 of 2 runs clean)
    // i.e. the trail lookup intermittently resolves a press to a point off the target circle on a
    // perfectly-positioned playthrough. Until that is root-caused, judgement reads the live
    // position: a known-correct answer beats a better-in-principle one that drops hits. Re-enable
    // only together with a run of that spec showing missCount 0.
    // getPositionForJudgement: live path is identical to the old getPosition() call (see that
    // method's own doc); replay-watch/Autoplay read through the injected external sampler instead
    // (modes/shared/Ruleset.ts's setExternalCursorPosition) — same call, no branch needed here.
    const cursor = this.cursorInput.getPositionForJudgement(timeMs)
    for (let i = this.nextClickIndex; i < this.clickTargets.length; i++) {
      const target = this.clickTargets[i]
      // clickTargets is start-time ordered, so once a candidate is further in the future than the
      // *Miss* window (400ms) reaches, no later one can be judged either. Note this bound is the
      // Miss window, not the Meh window it used to be: a press meh..400ms early is now a real
      // judgement (a Miss), so returning at the Meh bound skipped exactly the objects this whole
      // change exists to judge.
      //
      // Lazer's own receptors stay live for the object's entire lifetime (from AR preempt), so it
      // would consume a press even further out than 400ms — but with no observable difference:
      // such a press yields HitResult.None, which does nothing, and since the scan is start-time
      // ordered every *later* candidate is further out still and equally None. Bounding at the
      // Miss window is therefore behaviourally identical here and keeps the scan short.
      if (target.time - timeMs > this.hitWindows.miss) return

      const alreadyJudged = target.kind === 'circle' ? target.judged : target.headJudged
      if (alreadyJudged) continue // AllJudged -> OnPressed returns false -> press propagates

      // Cursor not over this object: the press propagates past it to the next one, exactly as an
      // un-hovered HitReceptor does in lazer.
      const dx = cursor.x - target.position.x
      const dy = cursor.y - target.position.y
      if (dx * dx + dy * dy > target.radius * target.radius) continue

      // ---- from here the press belongs to THIS object and is consumed, see (b) above ----

      // HitWindows.ResultFor. Non-null down to |offset| <= 400ms, and 'miss' is one of its values.
      const result = judgeTiming(timeMs - target.time, this.hitWindows)
      // HitResult.None: `CheckForResult` bails before ApplyResult (StartTimeOrderedHitPolicy also
      // maps it to ClickAction.Shake). Purely cosmetic there; the press is still spent.
      if (result === null) { this.shake(target, timeMs); return }
      // ClickAction.Shake: note lock. Again cosmetic-only, and again the press is spent.
      if (!this.checkHittable(i, timeMs)) { this.shake(target, timeMs); return }

      // ApplyResult, then IHitPolicy.HandleHit — in that order, because OsuPlayfield hooks
      // HandleHit onto the *NewResult event*, so the hit object's own result is always processed
      // before the force-misses it triggers. That ordering is visible in the score: combo ticks up
      // for this object and is only then broken by the objects it just killed.
      const missFrom = this.nextClickIndex
      this.judgeHead(target, result, timeMs)
      this.handleHitPolicyForceMiss(missFrom, i, timeMs)
      return // one press judges at most one object
    }
  }

  /** `ClickAction.Shake` — the purely-visual half of the two note-lock rejection branches in
   *  attemptClick above. Just stamps the press time onto the target; renderer.ts's shakeOffsetX()
   *  reads it back as a pure function of elapsed time, so there is nothing to schedule, animate or
   *  clear here, and nothing here can affect judged/result. For a slider this stamps the
   *  *container-level* shake (see SliderGameplayObject.shakeStartMs's doc comment for how the head
   *  ends up doubled from this single field). */
  private shake(target: ClickTarget, timeMs: number): void {
    target.shakeStartMs = timeMs
  }

  /**
   * `StartTimeOrderedHitPolicy.CheckHittable` — lazer's note lock, and `OsuPlayfield`'s default.
   * Returns false where lazer returns `ClickAction.Shake`.
   *
   * Official shape: walk `enumerateHitObjectsUpTo(target.StartTime)` keeping the **last** object
   * for which `hitObjectCanBlockFutureHits(obj)` holds — that predicate is `obj is
   * DrawableHitCircle`, and the enumeration yields top-level objects plus their nested ones, so
   * the blockers are exactly hit circles and slider *heads* (`DrawableSliderHead : DrawableHitCircle`);
   * sliders' bodies/ticks/tails and spinners never block. The loop does **not** skip judged
   * objects. Then: `if (!blockingObject.Judged && time < blockingObject.HitObject.StartTime)
   * return ClickAction.Shake;`.
   *
   * `this.clickTargets` is precisely that blocker set (circles + sliders-as-their-head, start-time
   * ordered, spinners excluded), so "the last blocker before target" is just `clickTargets[i - 1]`.
   *
   * Aliveness: lazer only enumerates `HitObjectContainer.AliveObjects`, which this does not check,
   * and does not need to. A candidate only reaches here when `target.time - timeMs <= 400`, and
   * `blocking.time < target.time`, so the blocker starts less than 400ms in the future — inside AR
   * preempt for every legal AR (AR10 preempt is 450ms), hence already spawned rather than
   * not-yet-alive. In the other direction a blocker old enough to have been *retired* would
   * already have been force-missed by expireClickQueue and so reads `judged`, which short-circuits
   * the test before aliveness could matter.
   */
  private checkHittable(index: number, timeMs: number): boolean {
    if (index <= 0) return true
    const blocking = this.clickTargets[index - 1]
    const judged = blocking.kind === 'circle' ? blocking.judged : blocking.headJudged
    return judged || timeMs >= blocking.time
  }

  /**
   * `StartTimeOrderedHitPolicy.HandleHit` — "miss all hitobjects prior to the hit one".
   *
   * Runs for **every** applied result, not just successful ones: `OsuPlayfield.onNewResult` calls
   * `hitPolicy.HandleHit(judgedObject)` unconditionally at the top of the method (the
   * `DisplayResult`/`DisplayJudgements` early-return below it guards only the judgement popup),
   * and `HandleHit` itself has no `Result.IsHit` guard — its only early-out is
   * `if (!hitObjectCanBlockFutureHits(hitObject)) return;`. So a press that lands in the
   * meh..400ms band and judges Miss also force-misses everything before it.
   *
   * Everything below `nextClickIndex` is already judged, so the sweep starts there. Objects in
   * between are ones the scan skipped for not being under the cursor; they are what note lock
   * exists to kill immediately instead of leaving them to time out silently.
   */
  private handleHitPolicyForceMiss(fromIndex: number, beforeIndex: number, timeMs: number): void {
    for (let j = fromIndex; j < beforeIndex; j++) {
      const obj = this.clickTargets[j]
      const judged = obj.kind === 'circle' ? obj.judged : obj.headJudged
      if (!judged) this.judgeHead(obj, 'miss', timeMs)
    }
  }

  private judgeHead(target: ClickTarget, result: WholeResult, timeMs: number): void {
    if (target.kind === 'circle') { target.judged = true; target.result = result }
    else { target.headJudged = true; target.headResult = result }
    // Non-miss only — misses are silent (docs/AUDIO.md §1.7 播放时机), and this runs at the moment
    // of judgement, not at the object's own time. The *third* argument is nonetheless the object's
    // start time: that is what selects the governing SampleControlPoint (bank / index / volume),
    // which official osu! bakes in from `HitObject.StartTime` during beatmap post-processing. See
    // SamplePlayer.playHitSound's own doc for why judgement time would be the wrong key.
    if (result !== 'miss') {
      this.samplePlayer?.playHitSound(target.hitObject.hitSound, target.hitObject.samples, target.hitObject.time)
    }
    this.onWholeResultJudged(target.kind === 'circle' ? 'circleHead' : 'sliderHead', result, target, timeMs)
    // `DrawableSliderHead.CheckForResult`'s unconditional post-judgement call to
    // `PostProcessHeadJudgement` — see resolveDeferredSliderHead's own doc comment for why this only
    // fires on a genuine hit, never on a miss (forceFinalize/handleHitPolicyForceMiss's miss paths
    // already force-judge every nested part directly, so there's nothing left to resolve there).
    if (target.kind === 'slider' && result !== 'miss') this.resolveDeferredSliderHead(target, timeMs)
  }

  /** The not-user-triggered half of `DrawableHitCircle.CheckForResult`: an object that is no
   *  longer `HitWindows.CanBeHit` gets `Judgement.MinResult` (Miss) applied to it. Note the
   *  predicate is the **Meh** window, not the 400ms Miss window a *press* is measured against —
   *  see hitWindows.ts's `canBeHit` for why those two differ. */
  private expireClickQueue(timeMs: number): void {
    while (this.nextClickIndex < this.clickTargets.length) {
      const target = this.clickTargets[this.nextClickIndex]
      const judged = target.kind === 'circle' ? target.judged : target.headJudged
      if (judged) { this.nextClickIndex++; continue }
      if (!canBeHit(timeMs - target.time, this.hitWindows)) {
        this.judgeHead(target, 'miss', timeMs)
        continue
      }
      break
    }
  }

  private advanceClickQueue(): void {
    while (this.nextClickIndex < this.clickTargets.length) {
      const target = this.clickTargets[this.nextClickIndex]
      const judged = target.kind === 'circle' ? target.judged : target.headJudged
      if (!judged) break
      this.nextClickIndex++
    }
  }

  /**
   * `OsuModRelax.cs`'s `Update`, ported from ppy/osu @ `master` (fetched 2026-07-22, MIT —
   * mechanism only) with the parts that exist purely to interface with `OsuInputManager`/
   * `ReplayState<OsuAction>` collapsed onto this project's own input path. Official walks every
   * alive `DrawableOsuHitObject` in start-time order, breaking once an object is more than
   * `RELAX_LENIENCY` (12ms) in the future, and for the ones still in range:
   *   - a not-yet-hit circle (or a slider's own head) contributes `requiresHit` when the cursor
   *     hovers it AND `HitWindows.CanBeHit(time - StartTime)` still allows a hit;
   *   - a slider additionally contributes `requiresHold` from `IsMouseInFollowArea`;
   *   - a spinner contributes `requiresHold` whenever `SpinsRequired > 0`.
   * `requiresHit` forces a fresh press edge (`changeState(false); changeState(true)` — a no-op
   * release if not already held, otherwise a real release+press so a new circle still registers
   * while a slider is being held); `requiresHold` otherwise keeps the button down; with neither,
   * the button comes back up.
   *
   * Ported as two scans instead of one: `requiresHit` walks `clickTargets` from `nextClickIndex`
   * (already-judged heads are exactly what that cursor has skipped past, mirroring
   * expireClickQueue/advanceClickQueue above), bounded by the same RELAX_LENIENCY window official
   * uses. `requiresHold` cannot reuse that same bounded walk — `nextClickIndex` advances past a
   * slider the moment its HEAD is judged (see advanceClickQueue), while the slider's BODY stays
   * tracked well beyond that — so it instead walks `this.active`, which is exactly the "alive" set
   * official's own `AliveObjects` names, and needs no RELAX_LENIENCY bound of its own: an inactive
   * slider/spinner is simply not in `this.active` yet/anymore.
   *
   * Honest simplifications from the official mechanism, none of which change what gets judged: no
   * left/right alternation (`wasLeft`) — this project's heldButtons is a plain action Set, not two
   * distinct keys, and nothing downstream branches on which one fired; no `KEY_UP_DELAY`-gated
   * release — `heldButtons` here is not itself a timed replay frame stream, so there is no encoding
   * concern in dropping it the instant nothing needs it anymore; manual input is not disabled
   * (official sets `AllowGameplayInputs = false`) — a real click alongside Relax's own presses is
   * harmless here (same handleClick() path, same note-lock/hit-window rules) rather than worth the
   * extra plumbing to suppress it.
   */
  private updateRelax(timeMs: number): void {
    if (!this.cursorInput) return
    const cursor = this.cursorInput.getPositionForJudgement(timeMs)

    let requiresHit = false
    for (let i = this.nextClickIndex; i < this.clickTargets.length; i++) {
      const target = this.clickTargets[i]
      if (target.time - timeMs > RELAX_LENIENCY_MS) break
      const judged = target.kind === 'circle' ? target.judged : target.headJudged
      if (judged) continue
      const dx = cursor.x - target.position.x
      const dy = cursor.y - target.position.y
      if (dx * dx + dy * dy > target.radius * target.radius) continue
      if (!canBeHit(timeMs - target.time, this.hitWindows)) continue
      requiresHit = true
      break // one rising edge is enough — attemptClick's own scan resolves which target it belongs to
    }

    let requiresHold = false
    for (const obj of this.active) {
      if (obj.kind === 'slider') {
        if (timeMs < obj.time || timeMs > obj.endTime) continue
        const ball = obj.positionAt(timeMs)
        if (Math.hypot(cursor.x - ball.x, cursor.y - ball.y) <= obj.radius * SLIDER_FOLLOW_AREA) { requiresHold = true; break }
      } else if (obj.kind === 'spinner') {
        if (obj.requiredSpins > 0 && timeMs >= obj.time && timeMs <= obj.endTime) { requiresHold = true; break }
      }
    }

    const down = this.heldButtons.has(RELAX_ACTION)
    if (requiresHit) {
      if (down) this.injectRelaxAction(timeMs, false) // force a fresh edge, exactly like official's unconditional false->true
      this.injectRelaxAction(timeMs, true)
    } else if (requiresHold) {
      if (!down) this.injectRelaxAction(timeMs, true)
    } else if (down) {
      this.injectRelaxAction(timeMs, false)
    }
  }

  /** Feeds a Relax-synthesized press/release through the exact same handleClick() a real m1/m2
   *  callback uses (so it hits attemptClick/note-lock/hit-window judgement unmodified), and mirrors
   *  it out through onInputEvent the same way CursorInput's own handleDown/handleUp do — so a
   *  replay recorded under Relax captures these presses too, not just the cursor movement. */
  private injectRelaxAction(timeMs: number, down: boolean): void {
    this.handleClick(timeMs, RELAX_ACTION, down)
    this.onInputEvent?.({ timeMs, action: RELAX_ACTION, down })
  }

  // ---- slider tracking ----

  private isTrackingSlider(obj: SliderGameplayObject, timeMs: number): boolean {
    if (!this.cursorInput || timeMs < obj.time || timeMs > obj.endTime || this.heldButtons.size === 0) return false
    const cursor = this.cursorInput.getPositionForJudgement(timeMs)
    const ball = obj.positionAt(timeMs)
    return Math.hypot(cursor.x - ball.x, cursor.y - ball.y) <= obj.radius * SLIDER_FOLLOW_AREA
  }

  private updateSlider(obj: SliderGameplayObject, timeMs: number): void {
    const tracking = this.isTrackingSlider(obj, timeMs)
    // `SliderInputManager.TryJudgeNestedObject`'s `if (!slider.HeadCircle.Judged) return;` gates
    // ALL nested-object judging (ticks, repeats — the tail has its own copy of this same gate, see
    // tryJudgeSliderTail) behind the head having been judged first: a tick/repeat whose own time has
    // already elapsed is left DEFERRED, not judged off live tracking, for as long as the head itself
    // remains unjudged (i.e. still inside its own hit window, not yet clicked). Once the head is
    // judged, resolveDeferredSliderHead (called from judgeHead/forceFinalize, mirroring
    // `PostProcessHeadJudgement`) resolves every tick/repeat whose time already passed in one batch;
    // any that haven't reached their own time yet still fall through to this per-frame loop as
    // normal on a later call.
    if (obj.headJudged) {
      for (const part of obj.nested) {
        if (!part.judged && timeMs >= part.time) {
          part.judged = true
          part.hit = tracking
          this.onNestedResult(obj, part)
        }
      }
    }
    if (!obj.tailJudged) this.tryJudgeSliderTail(obj, timeMs)
    // Recorded last so the tail-judgement branch above reads the PREVIOUS frame's value, not this
    // one's — see tryJudgeSliderTail for why that ordering matters.
    obj.lastLiveTracking = tracking
  }

  /**
   * `SliderInputManager.PostProcessHeadJudgement`, called once from judgeHead right when a slider's
   * head is judged as a genuine HIT (mirroring `DrawableSliderHead.CheckForResult`'s unconditional
   * `DrawableSlider.SliderInputManager.PostProcessHeadJudgement(this)` call, which itself no-ops
   * unless `head.Judged && head.Result.IsHit`). Resolves every tick/repeat whose own time has
   * already elapsed but was deferred by updateSlider's `obj.headJudged` gate above, in one batch:
   * a single spatial check (cursor vs. each pending tick/repeat's own path position, all against the
   * mouse position AT THE MOMENT THE HEAD WAS HIT) decides whether ALL of them are hit, or ALL of
   * them are missed together — not each independently off its own historical tracking state.
   *
   *     bool allTicksInRange = true;
   *     foreach (nested not yet judged, StartTime <= Time.Current):
   *         if ((objectPosition - mousePositionInSlider).LengthSquared > radius * radius)
   *         { allTicksInRange = false; break; }
   *     foreach (nested not yet judged, StartTime <= Time.Current):
   *         if (allTicksInRange) nested.HitForcefully(); else nested.MissForcefully();
   *
   * Only reachable for a head hit LATE enough that one or more of the slider's own ticks/repeats
   * already elapsed while the head was still unjudged — e.g. a high tick-rate slider whose head is
   * clicked deep into its own (generous) hit window. The tail is deliberately NOT included here: it
   * has its own leniency-gated per-frame resolution in tryJudgeSliderTail, which was already
   * correctly gated on obj.headJudged before this fix and needs no forceful catch-up of its own.
   *
   * The follow-up `updateTracking(allTicksInRange || IsMouseInFollowArea(false))` call official makes
   * afterwards (forcing `Tracking` true for the remainder of the slider when every pending tick was
   * in range) has no equivalent here: this project recomputes tracking fresh every frame from live
   * cursor state (isTrackingSlider), rather than caching a persistent Tracking flag, so there is no
   * carried-over boolean for that call to seed — the next frame's own isTrackingSlider() call already
   * reads the same live cursor/held-button state this check just used.
   */
  private resolveDeferredSliderHead(obj: SliderGameplayObject, timeMs: number): void {
    if (!this.cursorInput) return
    const cursor = this.cursorInput.getPositionForJudgement(timeMs)
    const radius = obj.radius * SLIDER_FOLLOW_AREA
    let allInRange = true
    for (const part of obj.nested) {
      if (part.judged) continue
      if (part.time > timeMs) break
      const pos = obj.positionAt(part.time)
      const dx = cursor.x - pos.x
      const dy = cursor.y - pos.y
      if (dx * dx + dy * dy > radius * radius) { allInRange = false; break }
    }
    for (const part of obj.nested) {
      if (part.judged) continue
      if (part.time > timeMs) break
      part.judged = true
      part.hit = allInRange
      this.onNestedResult(obj, part)
    }
  }

  /**
   * `SliderInputManager.TryJudgeNestedObject` for the tail, ported from ppy/osu @
   * `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (MIT — mechanism only). With
   * `timeOffset = Time.Current - tail.StartTime` and the modern tail sitting at the slider's true
   * end (`SliderEventGenerator` assigns the Tail event `Time = startTime + totalDuration`; the
   * `-36` no longer moves the object, it only widens this test):
   *
   *     case DrawableSliderTail:
   *         if (timeOffset < SliderEventGenerator.TAIL_LENIENCY) return;   // TAIL_LENIENCY = -36
   *         // ...and the last tick/repeat must already be judged
   *         break;
   *     ...
   *     if (!slider.HeadCircle.Judged) return;
   *     if (Tracking) nestedObject.HitForcefully();
   *     else if (timeOffset >= 0) nestedObject.MissForcefully();
   *
   * The three things this fixes, in order of how much they cost the player:
   *
   * 1. **The 36ms leniency itself.** The tail could previously only be judged at
   *    `timeMs >= obj.endTime`; officially it can succeed from 36ms *before* the end. Letting go
   *    a hair before the endpoint is normal, correct play that osu! has always allowed.
   * 2. **Asymmetry between hit and miss.** Tracking wins as soon as the window opens, but a miss
   *    is only committed once `timeOffset >= 0`. Not tracking at endTime-20 is not yet a failure —
   *    it defers and re-checks next frame.
   * 3. **Ordering gates.** The head, and the last tick/repeat, must be judged before the tail is.
   *
   * On `lastLiveTracking` (docs/PROGRESS.md records two prior bugs here, the second of which that
   * cache was added to work around): the leniency is the mechanism osu! uses to dissolve that race
   * at the root, because a player who is still tracking anywhere in the 36ms window has the tail
   * awarded *before* their release can be processed. It does not fully subsume the cache here,
   * though — this project's frames can be longer than 36ms (docs/SPEC.md §0.2: ~25fps, i.e. ~40ms,
   * on the software rasteriser), so a frame can straddle the whole window and never sample inside
   * it. The cache is therefore kept, but narrowed: it may only rescue the tail when the previous
   * frame's sample *was itself inside the leniency window*, so it can no longer resurrect tracking
   * state from arbitrarily far in the past. It cannot fight the new logic — it only ever turns a
   * would-be miss into a hit, in exactly the window osu! already intends to be forgiving.
   */
  private tryJudgeSliderTail(obj: SliderGameplayObject, timeMs: number): void {
    const timeOffset = timeMs - obj.endTime
    if (timeOffset < SLIDER_TAIL_LENIENCY_MS) return
    if (!obj.headJudged) return
    const lastNested = obj.nested.length > 0 ? obj.nested[obj.nested.length - 1] : null
    if (lastNested && !lastNested.judged) return

    // Clamped so isTrackingSlider's own `timeMs > obj.endTime` bound can't spuriously fail a tail
    // judged on the first frame past the end — the ball position is only defined up to endTime.
    const tracking = this.isTrackingSlider(obj, Math.min(timeMs, obj.endTime))
    const prev = this.prevUpdateTimeMs
    const prevSampleInLeniencyWindow =
      prev !== null && prev >= obj.endTime + SLIDER_TAIL_LENIENCY_MS && prev <= obj.endTime

    if (tracking || (prevSampleInLeniencyWindow && obj.lastLiveTracking)) {
      obj.tailJudged = true
      obj.tailHit = true
      this.onTailResult(obj, true)
    } else if (timeOffset >= 0) {
      obj.tailJudged = true
      obj.tailHit = false
      this.onTailResult(obj, false)
    }
    // else: inside the leniency window but not tracking yet — defer, re-checked next frame.
  }

  // ---- spinner ----

  private updateSpinner(obj: SpinnerGameplayObject, timeMs: number): void {
    if (timeMs < obj.time) return
    if (!this.cursorInput) return

    if (timeMs <= obj.endTime) {
      if (this.mods.includes('SO')) {
        this.advanceSpunOutRotation(obj, timeMs)
      } else {
        const cursor = this.cursorInput.getPositionForJudgement(timeMs)
        const angle = Math.atan2(cursor.y - obj.position.y, cursor.x - obj.position.x)
        if (obj.lastAngle !== null && this.heldButtons.size > 0) {
          obj.rotations += this.sweptRadians(obj, obj.lastAngle, angle, timeMs) / (Math.PI * 2)
        }
        obj.lastAngle = angle
      }

      // SpinnerScoreProcessor: `Math.Clamp(completedFullSpins - HitObject.SpinsRequiredForBonus,
      // 0, HitObject.MaximumBonusSpins)`, with `SpinsRequiredForBonus => SpinsRequired +
      // bonus_spins_gap`. Two details were missing here: bonus only begins a gap of 2 full spins
      // *past* the clear requirement, and it is capped — previously any amount of overspinning
      // kept paying out forever.
      const bonusSpins = Math.floor(obj.rotations) - obj.requiredSpins - SPINNER_BONUS_SPINS_GAP
      const scoringBonusSpins = Math.max(0, Math.min(obj.maxBonusSpins, bonusSpins))
      while (obj.bonusSpinsAwarded < scoringBonusSpins) {
        obj.bonusSpinsAwarded++
        this.health?.applyResult(SPINNER_BONUS_HEALTH)
        this.scoring.addBonus(SPINNER_BONUS_SCORE)
      }
    }

    // Outside the `timeMs <= obj.endTime` block on purpose. It used to sit inside a guard that had
    // already returned for `timeMs > obj.endTime`, so `timeMs >= obj.endTime` could only fire on
    // exact float equality with an AudioClock sample — i.e. never. The spinner's judgement was in
    // practice left to forceFinalize() at endTime + RETIRE_BUFFER_MS, arriving 400ms late with no
    // feedback in between. Same shape as the slider-tail bug documented in updateSlider.
    if (!obj.mainJudged && timeMs >= obj.endTime) this.finalizeSpinner(obj, timeMs)
  }

  /**
   * Angle swept between two consecutive frames' cursor samples, in radians.
   *
   * A single sample per frame cannot measure more than half a turn: the shortest-arc wrap below
   * folds anything past PI back toward zero, so the per-frame reading **saturates at 0.5
   * rotations** and a frame spanning exactly k whole turns measures 0. Verified numerically
   * against a synthetic constant-rate spin (frames at fixed dt, ground truth known in closed
   * form) — counted vs. true rotations over a 4s spin:
   *
   *     frame dt |  300 RPM   500 RPM   900 RPM
   *      16.7ms  |   99.8%     99.8%     99.8%
   *      40ms    |  100.0%    100.0%     66.7%
   *      100ms   |  100.0%     20.0%     33.3%
   *      200ms   |    0.0%     20.0%      0.0%
   *
   * So at a healthy frame rate this never bites (aliasing needs ~1795 RPM at 60fps, far past
   * human), but a single long frame does: one 200ms hitch during a 300 RPM spin — 300 RPM being
   * exactly the *required* rate at OD5, per gameplayObjects' `estimateRequiredSpins` — silently
   * drops a full rotation, and a 400ms hitch drops two.
   *
   * The fix is to ask the cursor trail for the intermediate positions the once-per-frame sample
   * threw away. CursorInput's trail is fed from `getCoalescedEvents()`, so it keeps the mouse's
   * full report rate regardless of how long the frame took — that is exactly the information
   * missing here. Subdividing to <=8ms steps moves the aliasing threshold to ~3750 RPM; the same
   * synthetic sweep re-run against a modelled trail (125/500/1000Hz reports, linear interpolation
   * in client px, i.e. what getPositionAt actually does) recovers 100.0% in every cell above.
   *
   * The endpoint reading is kept as a floor, which makes this strictly non-regressive: total path
   * length >= |net displacement| >= |wrap(net displacement)|, so the old value is a valid lower
   * bound on the true sweep, and if the trail is empty or stale — getPositionAt then clamps and
   * every substep resolves to the same point, summing to ~0 — we simply fall back to it.
   */
  private sweptRadians(obj: SpinnerGameplayObject, fromAngle: number, toAngle: number, timeMs: number): number {
    const endpoint = Math.abs(wrapAngle(toAngle - fromAngle))
    const prev = this.prevUpdateTimeMs
    if (prev === null || !this.cursorInput) return endpoint
    const dt = timeMs - prev
    if (dt <= 0) return endpoint // first frame after a seek/restart: no interval to subdivide
    const steps = Math.min(SPINNER_MAX_SUBSTEPS, Math.ceil(dt / SPINNER_SUBSTEP_MS))
    if (steps <= 1) return endpoint

    let sum = 0
    let last = fromAngle
    for (let i = 1; i < steps; i++) {
      const p = this.cursorInput.getPositionAt(prev + (dt * i) / steps)
      const a = Math.atan2(p.y - obj.position.y, p.x - obj.position.x)
      sum += Math.abs(wrapAngle(a - last))
      last = a
    }
    // Close on the live sample, so `obj.lastAngle` stays continuous with what the caller stores.
    sum += Math.abs(wrapAngle(toAngle - last))
    return sum > endpoint ? sum : endpoint
  }

  /**
   * `OsuModSpunOut.cs`'s `onSpinnerUpdate`, ported from ppy/osu @ `master` (fetched 2026-07-22, MIT
   * — mechanism only). Official: `spinner.HandleUserInput = false` (the cursor no longer drives
   * rotation at all — this project's caller branches on the mod instead of a HandleUserInput flag,
   * see updateSpinner), then every update adds
   *
   *     rotationSpeed = 1.01 * SpinsRequired / Duration                     // turns per ms
   *     rateIndependentElapsedTime = Clock.ElapsedFrameTime / Clock.Rate    // ms, DT/HT-corrected
   *     AddRotation(rateIndependentElapsedTime * rotationSpeed * 360)       // degrees
   *
   * `Clock.ElapsedFrameTime / Clock.Rate` exists to undo the wall-clock speedup DT/NC apply to
   * `Clock.ElapsedFrameTime` before it reaches gameplay-turns math. `timeMs` here is already
   * AudioClock gameplay time, not a wall-clock delta (SPEC.md #3), so it is *already*
   * rate-independent — there is nothing to divide out, and `dt` below is the direct port of that
   * corrected elapsed time. `obj.rotations` is tracked in whole turns here (not degrees, see
   * SpinnerGameplayObject.rotations), so the `* 360` -> degrees and `/360` back to progress that
   * official's `AddRotation`/`Progress` do cancel out and are skipped.
   */
  private advanceSpunOutRotation(obj: SpinnerGameplayObject, timeMs: number): void {
    const prev = this.prevUpdateTimeMs
    const duration = obj.endTime - obj.time
    if (prev === null || duration <= 0) return
    // Clamped to obj.time: the frame that first crosses into the spinner's own window must not
    // backdate rotation to cover time before it started (prev can be earlier than obj.time when
    // this is the first update() call after the spinner entered its preempt window).
    const dt = timeMs - Math.max(prev, obj.time)
    if (dt <= 0) return
    obj.rotations += (SPUN_OUT_RATE_MULTIPLIER * obj.requiredSpins * dt) / duration
    // Visual-only, no official citation: renderer.ts's updateSpinnerVisual reads `lastAngle` as the
    // disc's player-driven base angle (layering its own slow ambient auto-turn on top — see
    // SPINNER_AMBIENT_DEG_PER_MS's doc comment). There is no cursor bearing to report under
    // SpunOut, so this feeds it the accumulated rotation's own angle instead, which makes the disc
    // visibly spin at the fast auto rate actually driving judgement rather than sitting frozen at
    // whatever angle it last had before SpunOut engaged.
    obj.lastAngle = (obj.rotations * Math.PI * 2) % (Math.PI * 2)
  }

  private finalizeSpinner(obj: SpinnerGameplayObject, timeMs: number): void {
    if (obj.mainJudged) return
    obj.mainJudged = true
    // `DrawableSpinner.Progress` — `Math.Clamp(TotalRotation / 360 / SpinsRequired, 0, 1)`, with
    // `SpinsRequired == 0` short-circuiting to 1.
    const progress = obj.requiredSpins > 0 ? Math.min(1, obj.rotations / obj.requiredSpins) : 1
    // `DrawableSpinner.CheckForResult`'s ladder, verbatim: `>= 1` Great, `> .9` Ok, `> .75` Meh,
    // else MinResult. The previous ladder was a self-declared approximation and used `>= 0.5` for
    // Meh; note the asymmetry (`>=` only at the top) is the official code's, not a typo.
    const result: WholeResult = progress >= 1 ? 'great' : progress > 0.9 ? 'ok' : progress > 0.75 ? 'meh' : 'miss'
    obj.mainResult = result
    // `timeMs` reaches onWholeResultJudged for signature consistency only — the 'spinnerMain'
    // branch there never pushes a hitEvent (Spinner.CreateHitWindows() => HitWindows.Empty, so
    // spinners carry no real timing window to plot on a hit-error bar).
    this.onWholeResultJudged('spinnerMain', result, obj, timeMs)
  }

  // ---- judgement -> combo/score/HP bookkeeping ----

  /**
   * `OsuHealthProcessor.getHealthIncreaseFor`'s `if (combo.NewCombo) currentComboResult =
   * ComboResult.Perfect;` — resets the running colour-combo-quality tier the instant the FIRST
   * judgement of a new combo group is recorded (obj.comboIndex having just changed), so it precedes
   * (and cannot be clobbered by) that same event's own tier-adjusting switch in recordToken below.
   * No longer awards the *previous* group's bonus here — that is now applied synchronously, at the
   * exact judgement of the object that carries `isLastOfCombo` (see onWholeResultJudged/
   * onTailResult), matching official's `combo.LastInCombo && result.Type.IsHit()` timing instead of
   * deferring it to whenever the next group happens to start (or the map happens to end).
   */
  private ensureGroup(obj: GameplayObject): void {
    if (obj.comboIndex === this.currentGroupIndex) return
    this.health?.resetComboQuality()
    this.currentGroupIndex = obj.comboIndex
  }

  private recordToken(maxBaseScore: number, actualBaseScore: number, hit: boolean, healthKind: HealthEventKind): void {
    this.combo = hit ? this.combo + 1 : 0
    if (this.combo > this.maxCombo) this.maxCombo = this.combo
    this.scoring.applyToken(actualBaseScore, maxBaseScore, this.combo)
    this.health?.applyResult(healthKind)
  }

  private baseScoreFor(result: WholeResult): number {
    return result === 'great' ? 300 : result === 'ok' ? 100 : result === 'meh' ? 50 : 0
  }

  private healthKindFor(result: WholeResult): HealthEventKind {
    return result === 'great' ? 'great' : result === 'ok' ? 'ok' : result === 'meh' ? 'meh' : 'miss'
  }

  private onWholeResultJudged(kind: Extract<AccuracyTokenKind, 'circleHead' | 'sliderHead' | 'spinnerMain'>, result: WholeResult, parent: GameplayObject, timeMs: number): void {
    this.ensureGroup(parent)
    this.recordToken(MAX_BASE_SCORE[kind], this.baseScoreFor(result), result !== 'miss', this.healthKindFor(result))
    // A slider's HEAD never carries `IHasComboInformation.LastInCombo` — only the slider's own
    // container object does, via `Slider.CreateJudgement()`, and that container is only ever judged
    // once the TAIL is (`DrawableSlider.CheckForResult`'s `!TailCircle.Judged` guard) — so the
    // colour-combo-end bonus for a group ending in a slider is applied from onTailResult, not here.
    if (kind === 'circleHead' || kind === 'spinnerMain') this.health?.applyComboEndBonus(parent.isLastOfCombo && result !== 'miss')
    this.hitCounts[result] = (this.hitCounts[result] ?? 0) + 1
    if (kind === 'circleHead' || kind === 'sliderHead') {
      // Mirrors ScoreProcessor.HitEvents: recorded unconditionally (hit *or* miss) — filtering for
      // display is the consumer's job (HitErrorBar.svelte), not this recording site's. Spinners
      // (Spinner.CreateHitWindows() => HitWindows.Empty) never reach here at all: `kind` excludes
      // 'spinnerMain'.
      this.hitEvents.push({ atMs: timeMs, offsetMs: timeMs - parent.time, result })
      this.advanceClickQueue()
    }
  }

  private onNestedResult(obj: SliderGameplayObject, part: SliderNestedPart): void {
    this.ensureGroup(obj)
    const kind: AccuracyTokenKind = part.kind === 'tick' ? 'sliderTick' : 'sliderRepeat'
    const maxBase = MAX_BASE_SCORE[kind]
    const healthKind: HealthEventKind = part.hit
      ? (part.kind === 'tick' ? 'smallTickHit' : 'largeTickHit')
      : (part.kind === 'tick' ? 'smallTickMiss' : 'largeTickMiss')
    this.recordToken(maxBase, part.hit ? maxBase : 0, part.hit, healthKind)
  }

  private onTailResult(obj: SliderGameplayObject, hit: boolean): void {
    this.ensureGroup(obj)
    const maxBase = MAX_BASE_SCORE.sliderTail
    if (hit) {
      this.recordToken(maxBase, maxBase, true, 'sliderTailHit')
    } else {
      // `SliderTailCircle.TailJudgement`'s MinResult is `HitResult.IgnoreMiss`, not the generic
      // Miss/LargeTickMiss default a plain tick/repeat gets (Judgement.cs's MinResult switch has an
      // explicit `case HitResult.SliderTailHit: return HitResult.IgnoreMiss;`). IgnoreMiss is
      // deliberately inert: `AffectsCombo(IgnoreMiss)` and `IsScorable(IgnoreMiss)` both fall to
      // `default: return false` in osu.Game/Rulesets/Scoring/HitResult.cs, so
      // `ScoreProcessor.ApplyResultInternal` neither breaks nor increments the running combo, and
      // skips the combo-portion score credit entirely — recordToken()'s unconditional `combo =
      // hit ? combo+1 : 0` + applyToken() would be wrong here (it would break the run combo and,
      // once that break was itself fixed, would start crediting `150 * currentCombo^0.5` into the
      // combo portion from nothing). Health is unaffected too (see healthDelta's 'sliderTailMiss'
      // case) — the only real consequences are accuracy bookkeeping (applyIgnoredToken, since
      // `Judgement.MaxResult.AffectsAccuracy()` is always true for SliderTailHit, hit or miss) and
      // downgrading the colour-combo-end tier toward 'good' (below).
      this.scoring.applyIgnoredToken(maxBase)
      this.health?.applyResult('sliderTailMiss')
    }
    // `Slider.CreateJudgement()`'s container result (`r.Type = NestedHitObjects.Any(h =>
    // h.Result.IsHit) ? MaxResult : MinResult`, fired once the tail is judged — see
    // `DrawableSlider.CheckForResult`) is what actually carries `LastInCombo` for a slider-ending
    // group, and "any nested hit" spans the head, every tick/repeat, AND the tail itself.
    if (obj.isLastOfCombo) {
      // obj.headResult is always non-null here: tryJudgeSliderTail requires obj.headJudged first,
      // and forceFinalize sets headJudged+headResult together before ever reaching onTailResult.
      const anyHit = obj.headResult !== 'miss' || obj.nested.some((p) => p.hit) || hit
      this.health?.applyComboEndBonus(anyHit)
    }
  }

  private forceFinalize(obj: GameplayObject, timeMs: number): void {
    if (obj.kind === 'circle') {
      if (!obj.judged) { obj.judged = true; obj.result = 'miss'; this.onWholeResultJudged('circleHead', 'miss', obj, timeMs) }
    } else if (obj.kind === 'slider') {
      if (!obj.headJudged) { obj.headJudged = true; obj.headResult = 'miss'; this.onWholeResultJudged('sliderHead', 'miss', obj, timeMs) }
      for (const part of obj.nested) if (!part.judged) { part.judged = true; part.hit = false; this.onNestedResult(obj, part) }
      if (!obj.tailJudged) { obj.tailJudged = true; obj.tailHit = false; this.onTailResult(obj, false) }
    } else {
      if (!obj.mainJudged) this.finalizeSpinner(obj, timeMs)
    }
  }

  // ---- score state ----

  private refreshScoreState(): void {
    this.scoreState = {
      score: this.scoring.totalScore,
      combo: this.combo,
      maxCombo: this.maxCombo,
      health: this.health?.health ?? 1,
      hitCounts: { ...this.hitCounts },
      accuracy: this.scoring.accuracy,
      hasFailed: this.health?.isFailed ?? false,
      hitEvents: this.hitEvents,
      hitWindowsMs: this.hitWindowsMs,
    }
  }
}
