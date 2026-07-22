import type { Beatmap } from '../../beatmap/types'
import type { Container } from 'pixi.js'

export type JudgementResult =
  | 'perfect' | 'great' | 'good' | 'ok' | 'meh' | 'miss'
  // osu!standard uses great/ok/meh; taiko great/ok; mania perfect/great/good/ok/meh; catch great/miss(+droplet variants handled internally)

/** One judged, timing-bearing press — mirrors `JudgementResult.TimeOffset` (ppy/osu
 *  `osu.Game/Rulesets/Judgements/JudgementResult.cs`). Every ruleset appends one of these per
 *  circle/note-with-a-real-hit-window it judges, hit *or* miss, unfiltered; consumers (the hit
 *  error bar, #19's settlement distribution) each apply their own filter on top, the same way
 *  official `BarHitErrorMeter.OnNewJudgement` filters `ScoreProcessor.HitEvents` rather than the
 *  recording site filtering for them. */
export interface HitEvent {
  /** AudioClock time (ms) the judgement was made at. */
  atMs: number
  /** Signed `atMs - <object's own time>`, ms. Negative = early, positive = late. */
  offsetMs: number
  result: JudgementResult
}

export interface ScoreState {
  score: number
  combo: number
  maxCombo: number
  health: number // 0..1
  hitCounts: Partial<Record<JudgementResult, number>>
  accuracy: number // 0..1
  /** Mirrors `HealthProcessor.HasFailed` (ppy/osu `osu.Game/Rulesets/Scoring/HealthProcessor.cs`):
   *  a *latch*, not a live recomputation. Once a ruleset's health processor sees health hit ~0 it
   *  sets this true and never clears it again on its own — even if a later judgement pushes health
   *  back up — mirroring `HasFailed`'s private setter (`TriggerFailure()` is the only writer) and
   *  `Reset()` being the only path back to false. Each ruleset decides *when* to check for the
   *  breach per its own `CheckDefaultFailCondition` override (osu!/mania: any time health<=0;
   *  taiko/AccumulatingHealthProcessor: once, only after the last judgement; catch: any time
   *  health<=0, but SmallTickMiss/BananaShower judgements never drive it there in the first place)
   *  — see each mode's health.ts for the specifics. Consumers (GameplayScreen's fail sequence) are
   *  expected to veto acting on this per mod (NoFail's `IApplicableFailOverride.PerformFail() =>
   *  false`) themselves; this flag alone doesn't know about mods, same as upstream. */
  hasFailed: boolean
  /** Every timing-bearing judgement so far, in judged order, including misses — the same array
   *  instance grows via push() for the whole play. Always `[]` for catch: no timing windows exist
   *  in that mode at all (`CatchHitObject.CreateHitWindows() => HitWindows.Empty`). */
  hitEvents: readonly HitEvent[]
  /** This play's ± window (ms) for each *scorable* judgement tier, i.e. the tiers `hitEvents`
   *  above can actually contain — miss is deliberately absent (its window is a fixed constant, not
   *  one of the "bins" a hit-error display scales against, mirroring
   *  `HitWindows.GetAllAvailableWindows().Where(w => w.result.IsHit())`). Computed once per
   *  `loadBeatmap`. Always `{}` for catch. */
  hitWindowsMs: Partial<Record<JudgementResult, number>>
}

export interface InputEvent {
  /** Timestamp from AudioClock.getCurrentTimeMs(), NOT performance.now(). */
  timeMs: number
  action: string
  down: boolean
}

/**
 * Every ruleset (osu/taiko/catch/mania) implements this so UI, replay recording,
 * and difficulty calculation never need to know mode-specific internals.
 */
export interface ModeRuleset {
  readonly id: Beatmap['general']['mode']
  loadBeatmap(beatmap: Beatmap, stage: Container): void
  /** Advance visual/gameplay state to the given AudioClock time. Pure function of time; must not depend on rAF delta. */
  update(timeMs: number): void
  applyInput(event: InputEvent): void
  getScoreState(): Readonly<ScoreState>
  dispose(): void
  /** Only implemented by modes whose input is self-attached rather than routed through an
   *  external engine/InputManager.ts (currently osu!'s CursorInput, catch's
   *  CatcherInputController — see those rulesets' own doc comments). Lets a caller (specifically
   *  GameplayScreen.svelte's replay recorder) observe every discrete input transition the
   *  self-attached controller processes, mirroring what an external InputManager would emit for
   *  modes that use one. Pass `null` to detach. */
  setInputEventListener?(listener: ((event: InputEvent) => void) | null): void
  /** Only implemented by modes with a continuous aim/cursor position that isn't otherwise
   *  observable from InputEvent (osu!'s mouse cursor, catch's catcher X) — read by
   *  ReplayRecorderOptions.cursorSource for those modes. */
  getCursorPosition?(): { x: number; y: number }
  /** The write-direction counterpart to getCursorPosition — only implemented by the same two
   *  modes (osu!'s CursorInput, catch's catcher X), and only for *judgement*, not recording.
   *  Wires an external position source that replay-watch playback (replay/player.ts's
   *  ReplayPlayer.attach()) and Autoplay (replay/autoplay.ts) both drive judgement from instead of
   *  live DOM/pointer input — see modes/osu/CursorInput.ts and modes/catch/CatchRuleset.ts for how
   *  each mode wires it in.
   *
   *  A *sampler function*, not a one-shot snapshot: judgement needs the position at whatever
   *  instant it happens to be evaluated at, which is not always "now" — a spinner's per-substep
   *  swept-angle interpolation (OsuRuleset.sweptRadians) and a replay seek's re-simulation loop
   *  (GameplayScreen.seekReplayTo) both query arbitrary past timestamps, not just the latest one. A
   *  snapshot updated once per host frame would silently go stale for either.
   *
   *  Mirrors official's `RulesetInputManager<T>.ReplayInputHandler` setter
   *  (`UseParentInput = replayInputHandler == null`): while a sampler is set, real DOM/pointer input
   *  must be fully silenced, not merely overridden — see CursorInput.setExternalSampler's own doc
   *  for why an overlay (rather than a swap) would let a stray real mouse movement inject a
   *  judgement-affecting position no recorded replay/generated autoplay frame stream produced.
   *  Pass null to hand control back to live input. taiko/mania don't implement this at all (no
   *  continuous aim/position exists to inject) — the optional call site is simply absent for them. */
  setExternalCursorPosition?(sampler: ((timeMs: number) => { x: number; y: number }) | null): void
}
