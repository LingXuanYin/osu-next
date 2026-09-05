// Builds the judgeable osu!standard gameplay object model from a parsed Beatmap:
// stacked positions, per-object radius/preempt, and (for sliders) the nested tick/repeat/tail
// schedule used for judgement + rendering. This is gameplay-time state, distinct from the
// difficulty calculator's DifficultyHitObject (which we don't build here at all).

import type { Beatmap, HitObject, TimingPoint } from '../../beatmap/types'
import { computeStacking, stackOffsetFor, type StackedObject } from '../../beatmap/stacking'
import { arToPreemptMs, csToRadius, difficultyRange, preemptToFadeInMs } from '../../beatmap/difficultyRanges'
import { buildSliderPathForGameplay, positionAtSlide, type SliderPath, type Vec2 } from '../../beatmap/sliderPath'

/** Real gameplay follow-circle radius factor while tracking a slider (public osu!-stable constant;
 *  distinct from the 1.8x/2.4x "lazy cursor" assumptions docs/ALGORITHMS.md documents for the
 *  *difficulty calculator* -- this is the actual on-screen tracking hitbox, not sourced from that doc). */
export const SLIDER_FOLLOW_AREA = 2.4

const MIN_TICK_LEAD_MS = 10 // don't place a tick this close to a repeat/tail, avoids a redundant near-instant double judgement

export type WholeResult = 'great' | 'ok' | 'meh' | 'miss'

export interface BaseGameplayObject {
  index: number
  hitObject: HitObject
  time: number
  endTime: number
  position: Vec2 // stacked
  comboIndex: number
  colourIndex: number
  isFirstOfCombo: boolean
  /**
   * `IHasComboInformation.LastInCombo` (osu.Game/Rulesets/Objects/Types/IHasComboInformation.cs):
   * true for the last top-level object of a combo group (the one immediately before the next
   * `NewCombo`-flagged object, or the beatmap's last object). Computed via lookahead once the full
   * `objects` array is built (see buildGameplayObjects' final pass) since it depends on the NEXT
   * object, unlike isFirstOfCombo which only needs the current one.
   *
   * Consumed by OsuRuleset for the "colour combo end" health bonus
   * (OsuHealthProcessor.GetHealthIncreaseFor's `if (combo.LastInCombo && result.Type.IsHit())`
   * branch) -- see health.ts's applyComboEndBonus.
   */
  isLastOfCombo: boolean
  /** 1-based position within its own combo group, for the on-circle number label. */
  comboNumber: number
}

export interface CircleGameplayObject extends BaseGameplayObject {
  kind: 'circle'
  radius: number
  judged: boolean
  result: WholeResult | null
  /** AudioClock ms at which a note-lock/too-early press last shook this object (`ClickAction.Shake`
   *  in `StartTimeOrderedHitPolicy.CheckHittable`), or null if it has never been shaken. Set by
   *  OsuRuleset.shake(), read back by renderer.ts's shakeOffsetX() as a pure function of elapsed
   *  time -- purely cosmetic, never consulted by judgement/scoring. */
  shakeStartMs: number | null
}

export interface SliderNestedPart {
  time: number
  position: Vec2
  kind: 'tick' | 'repeat'
  judged: boolean
  hit: boolean
}

export interface SliderGameplayObject extends BaseGameplayObject {
  kind: 'slider'
  radius: number
  path: SliderPath
  slides: number
  singleSlideDuration: number
  headJudged: boolean
  headResult: WholeResult | null
  /** AudioClock ms at which a note-lock/too-early press on this slider's HEAD last shook it, or
   *  null if never shaken. This is `DrawableSlider.Shake()`'s own container-level shake, not the
   *  head's separate local one -- see renderer.ts's updateSliderVisual(), which reads this same
   *  field at two nested container levels so the head's net displacement doubles exactly as
   *  `DrawableSliderHead.Shake()`'s `base.Shake(); DrawableSlider.Shake();` does. Purely cosmetic,
   *  see CircleGameplayObject.shakeStartMs's matching doc comment. */
  shakeStartMs: number | null
  nested: SliderNestedPart[] // ticks + repeats, time-sorted
  tailJudged: boolean
  tailHit: boolean
  /** Tracking state as of the END of the previous update() call — see OsuRuleset.updateSlider's
   *  use of this for tail judgement: a pointerup fired between frames (or just before this frame's
   *  rAF callback) clears heldButtons immediately, and releasing exactly at the slider's end is
   *  the normal, correct way to finish it, so the tail must not be judged against this frame's
   *  own (possibly release-contaminated) live tracking check. */
  lastLiveTracking: boolean
  positionAt(timeMs: number): Vec2
}

export interface SpinnerGameplayObject extends BaseGameplayObject {
  kind: 'spinner'
  /** `Spinner.SpinsRequired` — full rotations needed to clear. May legitimately be 0. */
  requiredSpins: number
  /** `Spinner.MaximumBonusSpins` — cap on scoring bonus spins, counted from
   *  `requiredSpins + SPINNER_BONUS_SPINS_GAP` upward. */
  maxBonusSpins: number
  rotations: number
  lastAngle: number | null
  mainJudged: boolean
  mainResult: WholeResult | null
  bonusSpinsAwarded: number
}

export type GameplayObject = CircleGameplayObject | SliderGameplayObject | SpinnerGameplayObject

export type AccuracyTokenKind = 'circleHead' | 'sliderHead' | 'sliderTick' | 'sliderRepeat' | 'sliderTail' | 'spinnerMain'

/** GetBaseScoreForResult(maxResult) per docs/ALGORITHMS.md Part 3 §3.2's base-score table.
 *  A regular slider tick's judgement is `SliderTickJudgement` (osu.Game.Rulesets.Osu.Judgements),
 *  whose `MaxResult` is `HitResult.LargeTickHit` -- NOT `SmallTickHit` -- so its base score is 30,
 *  same as a repeat, per `ScoreProcessor.GetBaseScoreForResult` (osu.Game/Rulesets/Scoring/
 *  ScoreProcessor.cs). `SmallTickHit` (10) is reserved for other rulesets' small ticks. */
export const MAX_BASE_SCORE: Record<AccuracyTokenKind, number> = {
  circleHead: 300,
  sliderHead: 300,
  sliderTick: 30,
  sliderRepeat: 30,
  sliderTail: 150,
  spinnerMain: 300,
}

export interface AccuracyToken {
  parentIndex: number
  kind: AccuracyTokenKind
  time: number
  maxBaseScore: number
}

/** Index of the last element with `points[i].time <= t`, or -1 if none — binary search over an
 *  array sorted ascending by `.time` (the beatmap parser's own guarantee, already relied on by
 *  every linear "stop at the first tp.time > time" scan in this file and TaikoRuleset.ts's
 *  equivalent). Ties (two points sharing the same `.time`) resolve to the LAST one in array order,
 *  matching what a forward linear scan that only breaks on strictly-greater time would land on. */
function lastAtOrBefore<T extends { time: number }>(points: readonly T[], t: number): number {
  let lo = 0
  let hi = points.length - 1
  let result = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].time <= t) {
      result = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return result
}

/** `beatStateAt()`'s own uninherited-only view of `beatmap.timingPoints`, cached per beatmap
 *  object (built once, on first use, rather than re-filtered on every call) so the binary search
 *  below has a red-lines-only array to search without paying an O(n) filter every frame. Keyed by
 *  the `Beatmap` object itself: a WeakMap needs no manual invalidation — a freshly loaded beatmap
 *  (loadBeatmap() always constructs its own gameplay model from a new Beatmap reference) simply
 *  misses the cache and repopulates, and an old one is reclaimed with its beatmap once nothing
 *  else references it. */
const uninheritedPointsCache = new WeakMap<Beatmap, TimingPoint[]>()

function uninheritedPointsOf(beatmap: Beatmap): TimingPoint[] {
  let points = uninheritedPointsCache.get(beatmap)
  if (!points) {
    points = beatmap.timingPoints.filter((tp) => tp.uninherited)
    uninheritedPointsCache.set(beatmap, points)
  }
  return points
}

function timingAt(beatmap: Beatmap, time: number): { beatLength: number; svMultiplier: number } {
  let beatLength = beatmap.timingPoints.find((tp) => tp.uninherited)?.beatLength ?? 1000
  let svMultiplier = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    if (tp.uninherited) {
      beatLength = tp.beatLength
      svMultiplier = 1
    } else {
      svMultiplier = Math.min(10, Math.max(0.1, tp.sliderVelocityMultiplier))
    }
  }
  return { beatLength, svMultiplier }
}

export interface BeatState {
  /** Carried by red *and* green lines, unlike BPM -- see the scan below. */
  kiai: boolean
  /** In-beat pulse: 1 exactly on the beat, exponentially decaying to 0 across the rest of it. */
  pulse: number
}

/**
 * Current kiai flag and beat pulse, as a pure function of the beatmap's own timing points and a
 * gameplay-clock timestamp -- the renderer's kiai wash and per-object flash (renderer.ts's
 * setBeat()/updateCircleVisual) are driven from this every frame via OsuRuleset.update().
 *
 * This is a deliberate THIRD independent implementation of the same formula already duplicated
 * between ui/beatSync.svelte.ts (#tick) and ui/GameplayScreen.svelte (updateBeat) -- not a missed
 * opportunity to share code. Neither of those is reachable from here: beatSync.svelte.ts is driven
 * by previewPlayer's clock (the browse-screen jukebox), not the AudioClock gameplay is timed
 * against, and this module is osu!-mode gameplay logic that must not import a Svelte component. All
 * three must nonetheless trace the identical curve, or the Pixi canvas and the surrounding HTML HUD
 * would visibly disagree about where "the beat" is -- see GameplayScreen.svelte's updateBeat() for
 * the formula this mirrors line-for-line (red line lookup, phase, `Math.exp(-4.2 * phase)`).
 *
 * PERF (real-machine report of fps dropping more on dense/complex beatmaps than the on-screen
 * object count alone would explain): OsuRuleset.update() calls this once every frame for the whole
 * play, unconditionally. The two lookups below used to be a plain linear scan of the ENTIRE
 * `beatmap.timingPoints` array on every single call -- cheap for a map with a handful of timing
 * points, but real maps commonly carry hundreds to low thousands of green (SV-only) lines for
 * slider-velocity effects, and it is exactly the busier/denser maps that tend to have the most of
 * them. That made this function's own cost scale with beatmap timing-point count on top of the
 * separately-scaling per-object rendering cost. `lastAtOrBefore` (binary search; the array is
 * guaranteed ascending, see its own doc) replaces both scans with an O(log n) lookup and returns
 * byte-for-byte the same result, ties included -- this is a drop-in algorithmic swap, not a
 * behaviour change.
 */
export function beatStateAt(beatmap: Beatmap, time: number): BeatState {
  const points = beatmap.timingPoints
  const lastIdx = lastAtOrBefore(points, time)
  const kiai = lastIdx >= 0 ? points[lastIdx].kiai : false

  const uninherited = uninheritedPointsOf(beatmap)
  const redIdx = lastAtOrBefore(uninherited, time)
  // Before the first timing point (AudioLeadIn etc.) fall back to the first red line's BPM rather
  // than not pulsing at all -- matches GameplayScreen.svelte's updateBeat().
  const redLine: TimingPoint | null = redIdx >= 0 ? uninherited[redIdx] : (uninherited[0] ?? null)
  if (!redLine || redLine.beatLength <= 0) return { kiai: false, pulse: 0 }
  const beatMs = redLine.beatLength
  const phase = (((time - redLine.time) % beatMs) + beatMs) % beatMs / beatMs
  return { kiai, pulse: Math.exp(-4.2 * phase) }
}

/**
 * Spinner rotation requirements, ported from `Spinner.ApplyDefaultsToSelf` in ppy/osu @
 * `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (MIT — mechanism only, no assets), the commit
 * docs/ALGORITHMS.md is pinned to. ALGORITHMS.md itself does not cover spinner rotation counts,
 * which is how the previous placeholder here went unchecked; the source does:
 *
 *     CLEAR_RPM_RANGE    = new DifficultyRange(90, 150, 225);   // spins to clear the spinner
 *     COMPLETE_RPM_RANGE = new DifficultyRange(250, 380, 430);  // spins for the full bonus
 *     double minRps = DifficultyRange(OD, CLEAR_RPM_RANGE) / 60;
 *     double maxRps = DifficultyRange(OD, COMPLETE_RPM_RANGE) / 60;
 *     double secondsDuration = Duration / 1000;
 *     const double duration_error = 0.0001;
 *     SpinsRequired = (int)(minRps * secondsDuration + duration_error);
 *     MaximumBonusSpins = Math.Max(0, (int)(maxRps * secondsDuration + duration_error)
 *                                     - SpinsRequired - bonus_spins_gap);   // bonus_spins_gap = 2
 *
 * The placeholder this replaces used `difficultyRange(OD, 3, 5, 7.5)` spins-per-second — i.e.
 * 180/300/450 RPM at OD0/5/10 against the official 90/150/225. It demanded **exactly twice** the
 * rotation osu! does at every OD, which on its own makes essentially every spinner unclearable.
 *
 * Two deliberate departures from the old code, both to match the C#: the cast is a truncation
 * (`Math.trunc`), not `Math.round`; and there is no `Math.max(1, ...)` floor — a spinner short
 * enough to need zero spins is legitimately an instant clear, which `Progress` (`SpinsRequired == 0
 * => 1`) and this project's `finalizeSpinner`/renderer already special-case.
 */
const SPINNER_DURATION_ERROR = 0.0001

/** `Spinner.SpinsRequiredForBonus => SpinsRequired + bonus_spins_gap` — bonus scoring only starts
 *  this many full spins *past* the clear requirement. */
export const SPINNER_BONUS_SPINS_GAP = 2

export interface SpinnerSpinCounts {
  /** `Spinner.SpinsRequired` */
  requiredSpins: number
  /** `Spinner.MaximumBonusSpins` — cap on how many bonus spins can ever score. */
  maxBonusSpins: number
}

function spinnerSpinCounts(durationMs: number, overallDifficulty: number): SpinnerSpinCounts {
  const minRps = difficultyRange(overallDifficulty, 90, 150, 225) / 60
  const maxRps = difficultyRange(overallDifficulty, 250, 380, 430) / 60
  const secondsDuration = durationMs / 1000
  const requiredSpins = Math.trunc(minRps * secondsDuration + SPINNER_DURATION_ERROR)
  const maxBonusSpins = Math.max(
    0,
    Math.trunc(maxRps * secondsDuration + SPINNER_DURATION_ERROR) - requiredSpins - SPINNER_BONUS_SPINS_GAP,
  )
  return { requiredSpins, maxBonusSpins }
}

export interface GameplayModel {
  objects: GameplayObject[]
  accuracyTokens: AccuracyToken[] // time-sorted, fixed set (excludes dynamic spinner bonus ticks)
}

// `computeStacking()` is a pure function of `beatmap` alone, but it (and, doubled, its own
// internal per-slider `buildSliderPath` calls — see `buildSliderPathForGameplay`'s doc in
// sliderPath.ts) is real CPU work: real-machine profiling of a replay-watch seek on a
// slider-heavy real beatmap (seq 2478873, 534 sliders) traced a multi-second main-thread stall to
// `loadBeatmap()`, and `GameplayScreen.seekReplayTo()`'s own doc explains why loadBeatmap() runs
// from scratch on *every* seek ("rebuild at 0, then re-simulate forward"). Within one gameplay
// session `beatmap` is a single frozen object (App.svelte snapshots `moddedBeatmap` once at play
// start — see `OsuRuleset.loadBeatmap`'s own comment), so every seek/restart after the first
// re-runs this on an identical input. A `WeakMap` keyed on that stable `beatmap` identity turns
// every seek after the first into an O(1) hit, with no manual invalidation (a genuinely different
// beatmap — a different difficulty, or a fresh import — is a different object) and no risk of
// ever serving stale stacking for a beatmap that hasn't changed. Scoped to this gameplay-only call
// site (not folded into `computeStacking` itself, which the editor's difficulty-preview path and
// the difficulty calculator also call) so it can never observe an editor's in-place slider edit.
const stackingCache = new WeakMap<Beatmap, StackedObject[]>()
function computeStackingForGameplay(beatmap: Beatmap): StackedObject[] {
  const cached = stackingCache.get(beatmap)
  if (cached) return cached
  const stacked = computeStacking(beatmap)
  stackingCache.set(beatmap, stacked)
  return stacked
}

export function buildGameplayObjects(beatmap: Beatmap): GameplayModel {
  const stacked = computeStackingForGameplay(beatmap)
  const sorted = [...beatmap.hitObjects].sort((a, b) => a.time - b.time)
  const stackByObject = new Map(stacked.map((s) => [s.object, s.stackHeight]))
  const numColours = Math.max(1, beatmap.comboColours.length)

  const objects: GameplayObject[] = []
  const accuracyTokens: AccuracyToken[] = []
  let comboIndex = -1
  let colourIndex = -1
  let comboNumber = 0

  sorted.forEach((hitObject, index) => {
    const isFirstOfCombo = index === 0 || hitObject.newCombo
    if (isFirstOfCombo) {
      comboIndex++
      colourIndex = index === 0 ? 0 : (colourIndex + 1 + hitObject.comboColourSkip) % numColours
      comboNumber = 0
    }
    comboNumber++

    const stackHeight = stackByObject.get(hitObject) ?? 0
    const offset = stackOffsetFor(stackHeight, beatmap.difficulty.circleSize)
    const position: Vec2 = { x: hitObject.x + offset.x, y: hitObject.y + offset.y }
    // isLastOfCombo is a placeholder here (needs a lookahead at the NEXT object) -- overwritten in
    // the lookahead pass below, once every object has been pushed.
    const base = { index, hitObject, comboIndex, colourIndex, isFirstOfCombo, isLastOfCombo: false, comboNumber }

    if (hitObject.kind === 'circle') {
      const obj: CircleGameplayObject = {
        ...base,
        kind: 'circle',
        time: hitObject.time,
        endTime: hitObject.time,
        position,
        radius: csToRadius(beatmap.difficulty.circleSize),
        judged: false,
        result: null,
        shakeStartMs: null,
      }
      objects.push(obj)
      accuracyTokens.push({ parentIndex: index, kind: 'circleHead', time: obj.time, maxBaseScore: MAX_BASE_SCORE.circleHead })
    } else if (hitObject.kind === 'slider') {
      const { beatLength, svMultiplier } = timingAt(beatmap, hitObject.time)
      const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * svMultiplier
      const path = buildSliderPathForGameplay(hitObject)
      const singleSlideDuration = pixelsPerBeat > 0 && beatLength > 0
        ? (path.totalLength * beatLength) / pixelsPerBeat
        : 0
      const slides = Math.max(1, hitObject.slides)
      const totalDuration = singleSlideDuration * slides
      const tickRate = Math.min(8, Math.max(0.5, beatmap.difficulty.sliderTickRate))
      const tickInterval = beatLength / tickRate

      const nested: SliderNestedPart[] = []
      if (tickInterval > 0) {
        for (let slide = 0; slide < slides; slide++) {
          // SliderEventGenerator.generateTicks(): ticks are always generated by walking distance
          // `d` from the START OF THE PATH (tickInterval, 2*tickInterval, ... in the time domain,
          // since velocity is constant within a slide) regardless of span direction, so that a
          // repeat span's ticks sit at the SAME physical path positions as a forward span's. What
          // differs is only the TIME each is placed at: `timeProgress = reversed ? 1 - pathProgress
          // : pathProgress`, i.e. on a reversed (odd-indexed) span the whole schedule is mirrored
          // about the span's midpoint -- the tick nearest the path start (smallest `t`) lands near
          // the END of the span, not its start. Previously this loop placed every slide's ticks at
          // `t` from that slide's OWN start unconditionally, which is only correct for forward
          // (even-indexed) spans; reversed spans got the un-mirrored (wrong) schedule.
          const reversedSlide = slide % 2 === 1
          for (let t = tickInterval; t < singleSlideDuration - MIN_TICK_LEAD_MS; t += tickInterval) {
            const elapsed = reversedSlide ? singleSlideDuration - t : t
            const overallFraction = (slide + elapsed / singleSlideDuration) / slides
            const rawPos = positionAtSlide(path, slides, overallFraction)
            nested.push({
              time: hitObject.time + slide * singleSlideDuration + elapsed,
              position: { x: rawPos.x + offset.x, y: rawPos.y + offset.y },
              kind: 'tick',
              judged: false,
              hit: false,
            })
          }
        }
      }
      for (let slide = 1; slide < slides; slide++) {
        const rawPos = positionAtSlide(path, slides, slide / slides)
        nested.push({
          time: hitObject.time + slide * singleSlideDuration,
          position: { x: rawPos.x + offset.x, y: rawPos.y + offset.y },
          kind: 'repeat',
          judged: false,
          hit: false,
        })
      }
      nested.sort((a, b) => a.time - b.time)

      const radius = csToRadius(beatmap.difficulty.circleSize)
      const obj: SliderGameplayObject = {
        ...base,
        kind: 'slider',
        time: hitObject.time,
        endTime: hitObject.time + totalDuration,
        position,
        radius,
        path,
        slides,
        singleSlideDuration,
        headJudged: false,
        headResult: null,
        shakeStartMs: null,
        nested,
        tailJudged: false,
        tailHit: false,
        lastLiveTracking: false,
        positionAt(timeMs: number): Vec2 {
          const t = totalDuration > 0 ? (timeMs - hitObject.time) / totalDuration : 0
          const raw = positionAtSlide(path, slides, Math.min(1, Math.max(0, t)))
          return { x: raw.x + offset.x, y: raw.y + offset.y }
        },
      }
      objects.push(obj)
      accuracyTokens.push({ parentIndex: index, kind: 'sliderHead', time: obj.time, maxBaseScore: MAX_BASE_SCORE.sliderHead })
      for (const part of nested) {
        accuracyTokens.push({
          parentIndex: index,
          kind: part.kind === 'tick' ? 'sliderTick' : 'sliderRepeat',
          time: part.time,
          maxBaseScore: part.kind === 'tick' ? MAX_BASE_SCORE.sliderTick : MAX_BASE_SCORE.sliderRepeat,
        })
      }
      accuracyTokens.push({ parentIndex: index, kind: 'sliderTail', time: obj.endTime, maxBaseScore: MAX_BASE_SCORE.sliderTail })
    } else if (hitObject.kind === 'spinner') {
      const spins = spinnerSpinCounts(hitObject.endTime - hitObject.time, beatmap.difficulty.overallDifficulty)
      const obj: SpinnerGameplayObject = {
        ...base,
        kind: 'spinner',
        time: hitObject.time,
        endTime: hitObject.endTime,
        position,
        requiredSpins: spins.requiredSpins,
        maxBonusSpins: spins.maxBonusSpins,
        rotations: 0,
        lastAngle: null,
        mainJudged: false,
        mainResult: null,
        bonusSpinsAwarded: 0,
      }
      objects.push(obj)
      accuracyTokens.push({ parentIndex: index, kind: 'spinnerMain', time: obj.endTime, maxBaseScore: MAX_BASE_SCORE.spinnerMain })
    }
    // maniaHold cannot appear in an osu!standard-mode beatmap; buildGameplayObjects is only ever
    // called for beatmap.general.mode === 'osu', so it's intentionally unhandled here.
  })

  accuracyTokens.sort((a, b) => a.time - b.time)

  // Lookahead pass for isLastOfCombo (mirrors IHasComboInformation.UpdateComboInformation's
  // `lastObj.LastInCombo = true` write, which can only happen once the NEXT object is known).
  for (let i = 0; i < objects.length; i++) {
    objects[i].isLastOfCombo = i === objects.length - 1 || objects[i + 1].comboIndex !== objects[i].comboIndex
  }

  return { objects, accuracyTokens }
}

// ---- follow points -----------------------------------------------------------------------------
//
// The dashed guide dots osu! draws between two time-adjacent hit objects, ported from
// osu.Game.Rulesets.Osu/Objects/Drawables/Connections/{FollowPointConnection,
// FollowPointLifetimeEntry}.cs @ `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (MIT — mechanism only).
// Purely a rendering aid (renderer.ts draws these); nothing here is judged, so this lives next to
// buildGameplayObjects() only because it needs the exact same stacked positions / slider end
// positions / time ordering that function already computed, not because it's gameplay state.

/** FollowPointConnection.cs: `public const int SPACING = 32;`. */
const FOLLOW_POINT_SPACING = 32
/** FollowPointConnection.cs's point-placement loop: `for (int d = (int)(SPACING * 1.5); d <
 *  distance - SPACING; d += SPACING)`. */
const FOLLOW_POINT_FIRST_OFFSET = 1.5
/**
 * FollowPointConnection.cs: `public const double PREEMPT = 800;`, scaled by
 * `Math.Min(1, start.TimePreempt / OsuHitObject.PREEMPT_MIN)`. That factor is 1 for every AR this
 * project supports (PREEMPT_MIN only bites past AR10, which needs a DT-style uniform speedup this
 * project doesn't implement — see OsuRuleset.ts's own "no mods are implemented" note), so this is
 * used as a flat constant rather than porting the AR11+ extension.
 */
const FOLLOW_POINT_PREEMPT_MS = 800
/** FollowPointConnection.cs: `Vector2 pointStartPosition = startPosition + (fraction - 0.1f) *
 *  distanceVector` — each point's entrance animation starts 10% of the segment short of where it
 *  settles, and eases into place (see renderer.ts's updateFollowConnection). */
const FOLLOW_POINT_BACK_FRACTION = 0.1

export interface FollowPointDot {
  /** AudioClock ms this dot starts fading/easing in. */
  fadeInTime: number
  /** AudioClock ms it starts fading back out (holds fully visible in between). */
  fadeOutTime: number
  fromX: number
  fromY: number
  toX: number
  toY: number
  /** Path direction, radians — FollowPointConnection.cs's own `rotation` field. Our skin's
   *  followpoint texture (a diamond, not the circular-masked box the official one renders as) is
   *  not rotationally symmetric, so unlike upstream (where this is visually inert) it matters here. */
  rotation: number
}

export interface FollowPointConnection {
  /** Position within the array buildFollowPoints() returns — used as the renderer's pooling key,
   *  mirroring every other active-visual Map in this mode (`Map<number, Visual>`). */
  index: number
  /** Shared fade/scale/move duration for every dot in this connection — FollowPointConnection.cs
   *  uses the (upcoming) end object's own `TimeFadeIn` per dot; this project's fade-in duration is
   *  uniform per beatmap (AR doesn't change mid-map here), so one value covers the whole chain. */
  fadeMs: number
  points: FollowPointDot[]
}

/**
 * One connection per time-adjacent pair of (non-spinner) objects, skipped when the second object
 * starts a new combo — FollowPointLifetimeEntry.cs's `refreshLifetimes()`: `if (End == null ||
 * End.NewCombo || Start is Spinner || End is Spinner) { LifetimeEnd = LifetimeStart; return; }`
 * (i.e. never actually spawns any points). `objects` must be time-sorted, exactly what
 * buildGameplayObjects() already returns.
 */
export function buildFollowPoints(objects: readonly GameplayObject[], preemptMs: number): FollowPointConnection[] {
  const fadeMs = preemptToFadeInMs(preemptMs)
  const out: FollowPointConnection[] = []

  for (let i = 0; i < objects.length - 1; i++) {
    const start = objects[i]
    const end = objects[i + 1]
    if (start.kind === 'spinner' || end.kind === 'spinner') continue
    if (end.isFirstOfCombo) continue

    const startTime = start.endTime
    const startPos = start.kind === 'slider' ? start.positionAt(start.endTime) : start.position
    const endPos = end.position
    const dx = endPos.x - startPos.x
    const dy = endPos.y - startPos.y
    const distance = Math.hypot(dx, dy)
    if (distance <= 0) continue

    const duration = end.time - startTime
    const rotation = Math.atan2(dy, dx)
    const points: FollowPointDot[] = []

    const firstD = FOLLOW_POINT_SPACING * FOLLOW_POINT_FIRST_OFFSET
    for (let d = firstD; d < distance - FOLLOW_POINT_SPACING; d += FOLLOW_POINT_SPACING) {
      const fraction = d / distance
      const fadeOutTime = startTime + fraction * duration
      points.push({
        fadeInTime: fadeOutTime - FOLLOW_POINT_PREEMPT_MS,
        fadeOutTime,
        fromX: startPos.x + (fraction - FOLLOW_POINT_BACK_FRACTION) * dx,
        fromY: startPos.y + (fraction - FOLLOW_POINT_BACK_FRACTION) * dy,
        toX: startPos.x + fraction * dx,
        toY: startPos.y + fraction * dy,
        rotation,
      })
    }
    if (points.length > 0) out.push({ index: out.length, fadeMs, points })
  }

  // Time-sorted by construction (objects is), but re-sort on each connection's own first fade-in
  // time defensively — that's the field OsuRuleset's entry-cursor sliding window actually walks,
  // and it isn't guaranteed monotonic with array position once slider durations vary widely.
  out.sort((a, b) => a.points[0].fadeInTime - b.points[0].fadeInTime)
  out.forEach((c, i) => { c.index = i })
  return out
}
