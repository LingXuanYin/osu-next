// #160: the shared judgement / scoring core of arcade modes. It implements the `ModeRuleset` seam unchanged, so the play
// screen, replays, autoplay, seek and the results screen treat an arcade session like any other.
//
// Reused as-is: the standardised `ScoreProcessor` (score multiplier from the osu! calculator, the mod host), the fitted
// `DrainingHealthProcessor` (raw HP, halved by EZ), `attachFailMods(..., 'osu')` for NF and the EZ extra lives, and
// `JudgementStack` for seek. Pure logic: no pixi, no DOM.
//
// What is mode-specific is the judge (`ArcadeJudge`): it owns the object states and turns inputs and the passage of time
// into judgements, which it hands to this class through `ArcadeJudgementSink.commit`. The base does not assume the judge
// is button-based (`laneJudge.ts` is; position-driven judges can implement the same interface).
//
// Stack keys. Every judgement is keyed by its delivery key: `max(raw time, last key)`, where the raw time is the input's
// `timeMs` for active judgements and the `advance()` time for passive ones, and every `advance(t)` raises the last key to
// `t`. Keys are therefore monotonic in call order (the stack's invariant), and an input delivered after `advance(F)` is
// never keyed before `F`, so reverting the drain step of `F` and the judgements after it happens in true LIFO order.
//
// Seek (`seekTo`, same structure as `CatchRuleset.seekTo`): pop the judgements and drain steps above the target, undo them
// in merged LIFO order, cut the input log at the target, let the judge rebuild its held state and cursors from the log,
// then step `advance()` from the last remaining drain step to the target.
//
// Positions (#160 Pair 2). Position inputs the judge accepts are kept in a `PositionTrack` (`positions`, read by judges
// and renderers). The judge sees the track as it was before the input it is applying. Seek rebuilds the track from the
// same surviving input log the judge resyncs from, so the position after a seek equals playing from zero to the target.

import type { Beatmap, HitSample } from '../../beatmap/types.ts'
import { attachFailMods } from '../../mods/failMods.ts'
import { modsWithSettings } from '../../mods/modSettings.ts'
import { JudgementStack, mergeRevertSteps } from '../../modes/judgementStack.ts'
import type { LoadBeatmapOptions, ModeRuleset, ModeRulesetScoreState, RulesetInputListener, RulesetSoundListener } from '../../modes/types.ts'
import { DrainingHealthProcessor, type DrainPeriodObject } from '../../scoring/healthProcessor.ts'
import { isHit, type HitResult } from '../../scoring/hitResult.ts'
import { createJudgementResult, judgementProcessedTimeMs, type JudgementDescriptor, type JudgementResult } from '../../scoring/judgementResult.ts'
import { OsuScoreMultiplierCalculator } from '../../scoring/modScoreMultiplier.ts'
import { ScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { ARCADE_MOD_RULESET } from '../../modes/playMode.ts'
import { arcadeHitWindows, type ArcadeHitWindows } from './hitWindows.ts'
import { arcadeDifficulty } from './mods.ts'
import { PositionTrack, type ArcadePoint, type ReadonlyPositionTrack } from './position.ts'
import type { ArcadeChart, ArcadeConverter, ArcadeInput, ArcadeModeId, ArcadePositionInput } from './types.ts'

/** One judgement handed from the judge to the base. */
export interface ArcadeJudgementCommit {
  readonly type: HitResult
  readonly maxResult: HitResult
  /** The object time the judgement is relative to (`JudgementResult.endTimeMs`). */
  readonly objectTimeMs: number
  /** Unclamped `moment - objectTimeMs`. */
  readonly timeOffsetMs: number
  readonly maxJudgementOffsetMs?: number
  /** Set for passive results (see `JudgementResult.passiveThresholdMs`). */
  readonly passiveThresholdMs?: number
  readonly hasHitWindows: boolean
  /** Raw time the judgement was detected at: the input's `timeMs`, or the `advance()` time for passive results. */
  readonly detectedAtMs: number
  readonly hitObject: unknown
  /** Samples to play (empty for misses and silent parts). */
  readonly samples: readonly HitSample[]
  /** 0..1 stereo position. */
  readonly pan: number
}

export interface ArcadeJudgementSink {
  /**
   * Validates, applies and records one judgement. Throws before changing anything if the stack's monotonic invariant
   * would break, so judges call it before they touch their own state. `undo` restores the judge's own state of this
   * judgement; it runs when a seek pops it.
   */
  commit(judgement: ArcadeJudgementCommit, undo: () => void): void
}

export interface ArcadePassiveEvent {
  /** Canonical time of the event; drain is advanced to it before `run()`. */
  readonly atMs: number
  run(): void
}

export interface ArcadeJudge {
  /** Full-combo simulation input, in judgement order. Exactly one real judgement per descriptor will happen. */
  readonly descriptors: readonly JudgementDescriptor[]
  /** Top-level object spans (drain: no-drain periods around breaks, gameplay end). */
  readonly drainObjects: readonly DrainPeriodObject[]
  /** Applies one input; `false` means ignored (no input notification, not logged). */
  applyInput(input: ArcadeInput): boolean
  /** Passive events due before `trackTimeMs`, ascending by `atMs`; the base runs them in that order. */
  passiveUntil(trackTimeMs: number): readonly ArcadePassiveEvent[]
  /** After a seek: object states are already undone; rebuild held state and cursors from the surviving input log.
   *  The base's position track has already been rebuilt from the same log. */
  resync(inputs: readonly ArcadeInput[]): void
}

export interface ArcadeRulesetDef<O> {
  readonly id: ArcadeModeId
  readonly convert: ArcadeConverter<O>
  readonly windowScale: number
  /** Where the position is before the first position input. Default `DEFAULT_POSITION_ORIGIN` (the centre). */
  readonly positionOrigin?: ArcadePoint
}

const SIXTY_FRAME_TIME_MS = 1000 / 60

export abstract class ArcadeRulesetBase<O> implements ModeRuleset {
  protected readonly def: ArcadeRulesetDef<O>
  protected chart: ArcadeChart<O> | null = null
  protected windows: ArcadeHitWindows = arcadeHitWindows(5)
  protected judge: ArcadeJudge | null = null

  private scoreProcessor = new ScoreProcessor()
  private healthProcessor = new DrainingHealthProcessor(0, 0)
  private judgementStack = new JudgementStack()
  private judgedCount = 0
  private totalCount = 0
  private gameplayRate = 1
  private lastTrackTimeMs: number | null = null
  private lastKeyMs: number | null = null
  private inputLog: Array<{ readonly input: ArcadeInput; readonly deliveredAtMs: number }> = []
  private readonly positionTrack: PositionTrack
  private soundListener: RulesetSoundListener | null = null
  private inputListener: RulesetInputListener<string> | null = null
  private onJudgementCommitted: ((processedTimeMs: number) => void) | null = null
  private tagJudgement: ((result: JudgementResult) => void) | null = null

  private readonly sink: ArcadeJudgementSink = {
    commit: (judgement, undo) => this.commit(judgement, undo),
  }

  constructor(def: ArcadeRulesetDef<O>) {
    this.def = def
    this.positionTrack = new PositionTrack(def.positionOrigin)
  }

  /** Builds the mode's judge for a freshly converted chart. */
  protected abstract createJudge(chart: ArcadeChart<O>, windows: ArcadeHitWindows, sink: ArcadeJudgementSink): ArcadeJudge

  /** The converted chart of the loaded beatmap (renderers and autoplay read it). */
  get chartObjects(): readonly O[] {
    return this.chart?.objects ?? []
  }

  get converterVersion(): number | null {
    return this.chart?.converterVersion ?? null
  }

  get hitWindowsMs(): ArcadeHitWindows {
    return this.windows
  }

  /** Position inputs accepted by the judge, as a track over time (judges read positions here; seek restores it). */
  get positions(): ReadonlyPositionTrack {
    return this.positionTrack
  }

  /** The tracked position at `trackTimeMs` (renderers draw the catcher / cursor from it). */
  positionAt(trackTimeMs: number): ArcadePoint {
    return this.positionTrack.at(trackTimeMs)
  }

  /** The last accepted position input evaluated at `trackTimeMs` (the input layer starts keyboard glides from it). */
  currentPosition(trackTimeMs: number): ArcadePoint {
    return this.positionTrack.current(trackTimeMs)
  }

  /** Latest `advance()` time, `null` before the first one. */
  get currentTrackTimeMs(): number | null {
    return this.lastTrackTimeMs
  }

  loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void {
    const mods = options?.mods ?? []
    const raw = options?.rawDifficulty ?? beatmap.difficulty
    // The converter sees the raw difficulty everywhere (seed, slider velocity), so the chart never depends on mods.
    const chart = this.def.convert({ beatmap: { ...beatmap, difficulty: raw }, difficulty: raw })
    this.chart = chart
    this.windows = arcadeHitWindows(raw.overallDifficulty, { easy: mods.includes('EZ'), windowScale: this.def.windowScale })
    this.judgementStack = new JudgementStack()
    this.judgedCount = 0
    this.lastTrackTimeMs = null
    this.lastKeyMs = null
    this.inputLog = []
    this.positionTrack.reset()
    const judge = this.createJudge(chart, this.windows, this.sink)
    this.judge = judge
    this.totalCount = judge.descriptors.length

    this.scoreProcessor = new ScoreProcessor()
    this.scoreProcessor.applyBeatmap(judge.descriptors)
    const calculator = new OsuScoreMultiplierCalculator({
      difficultyWithoutMods: {
        circleSize: raw.circleSize,
        approachRate: raw.approachRate,
        overallDifficulty: raw.overallDifficulty,
        drainRate: raw.hpDrainRate,
      },
    })
    this.scoreProcessor.setScoreMultiplier(calculator.calculateFor(modsWithSettings(ARCADE_MOD_RULESET, mods, options?.modSettings)))

    const drainStart = judge.drainObjects.reduce((earliest, o) => Math.min(earliest, o.startTimeMs), Number.POSITIVE_INFINITY)
    this.healthProcessor = new DrainingHealthProcessor(Number.isFinite(drainStart) ? drainStart : 0, 0)
    this.healthProcessor.applyBeatmap(judge.descriptors, {
      hpSetting: arcadeDifficulty(raw, mods).hpDrainRate,
      breaks: chart.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
      topLevelObjects: judge.drainObjects,
    })
    attachFailMods(this.healthProcessor, mods, ARCADE_MOD_RULESET, { replayFailVeto: options?.failVeto, modSettings: options?.modSettings })
    this.onJudgementCommitted = options?.onJudgementCommitted ?? null
    this.tagJudgement = options?.tagJudgement ?? null
  }

  advance(trackTimeMs: number): void {
    const judge = this.judge
    if (judge === null) return
    const drainFromMs = this.lastTrackTimeMs === null ? this.healthProcessor.drainStartTimeMs : this.lastTrackTimeMs
    this.lastTrackTimeMs = trackTimeMs
    this.lastKeyMs = this.lastKeyMs === null ? trackTimeMs : Math.max(this.lastKeyMs, trackTimeMs)
    const healthBeforeFrame = this.healthProcessor.health
    // Drain is advanced to each passive event before it is judged (the same per-event stepping as `CatchRuleset.advance`),
    // so the health sequence does not depend on the frame grid.
    let drainCursor = drainFromMs
    for (const event of judge.passiveUntil(trackTimeMs)) {
      const at = Math.max(event.atMs, drainCursor)
      if (at > drainCursor) {
        this.healthProcessor.updateDrain(drainCursor, at, false)
        drainCursor = at
      }
      event.run()
    }
    this.healthProcessor.updateDrain(drainCursor, trackTimeMs, false)
    this.healthProcessor.recordDrainFrame(trackTimeMs, healthBeforeFrame)
  }

  applyInput(input: ArcadeInput): void {
    const judge = this.judge
    if (judge === null) return
    const deliveredAtMs = this.deliveryKey(input.timeMs)
    this.lastKeyMs = deliveredAtMs
    if (!judge.applyInput(input)) return
    if (input.kind === 'position') this.positionTrack.push(input)
    this.inputLog.push({ input, deliveredAtMs })
    if (input.kind !== 'position') this.inputListener?.({ type: input.kind, action: input.action, timeMs: input.timeMs })
  }

  getScoreState(): ModeRulesetScoreState {
    return {
      totalScore: this.scoreProcessor.totalScore,
      accuracy: this.scoreProcessor.accuracy,
      maximumAccuracy: this.scoreProcessor.maximumAccuracy,
      combo: this.scoreProcessor.combo,
      highestCombo: this.scoreProcessor.highestCombo,
      health: this.healthProcessor.health,
      hasFailed: this.healthProcessor.hasFailed,
      failTimeMs: this.healthProcessor.failTimeMs,
      rank: this.scoreProcessor.getRank(),
      judgedCount: this.judgedCount,
      totalCount: this.totalCount,
      scoreResultCounts: this.scoreProcessor.scoreResultCounts,
      maximumResultCounts: this.scoreProcessor.maximumResultCounts,
      hitEvents: this.scoreProcessor.hitEvents,
    }
  }

  triggerAccuracyFailure(processedAtMs: number): void {
    this.healthProcessor.triggerFailure(processedAtMs)
  }

  isComplete(): boolean {
    return this.judgedCount >= this.totalCount
  }

  setGameplayRate(rate: number): void {
    this.gameplayRate = rate
  }

  getGameplayRate(): number {
    return this.gameplayRate
  }

  seekTo(targetMs: number): number {
    const judge = this.judge
    if (judge === null) return 0
    const popped = this.judgementStack.popAbove(targetMs)
    const drainPopped = this.healthProcessor.popDrainLogAbove(targetMs)
    for (const step of mergeRevertSteps(popped, drainPopped)) {
      if (step.kind === 'drain') {
        this.healthProcessor.restoreHealthAbsolute(step.entry.healthBefore)
        continue
      }
      this.scoreProcessor.revertResult(step.entry.result)
      this.healthProcessor.revertResult(step.entry.result)
      step.entry.undo()
    }
    this.inputLog = this.inputLog.filter((entry) => entry.deliveredAtMs <= targetMs)
    this.positionTrack.reset(this.inputLog.flatMap((entry): ArcadePositionInput[] => (entry.input.kind === 'position' ? [entry.input] : [])))
    judge.resync(this.inputLog.map((entry) => entry.input))

    const top = this.judgementStack.at(this.judgementStack.length - 1)
    this.lastKeyMs = top === undefined ? null : top.judgedAtMs
    const fromMs = Math.min(this.healthProcessor.getLastDrainLogAtMs() ?? this.healthProcessor.drainStartTimeMs, targetMs)
    this.lastTrackTimeMs = fromMs
    let cur = fromMs
    do {
      cur = Math.min(cur + SIXTY_FRAME_TIME_MS, targetMs)
      this.advance(cur)
    } while (cur < targetMs)
    return popped.length
  }

  setSoundListener(listener: RulesetSoundListener | null): void {
    this.soundListener = listener
  }

  setInputListener(listener: RulesetInputListener<string> | null): void {
    this.inputListener = listener
  }

  dispose(): void {
    this.chart = null
    this.judge = null
    this.judgementStack.clear()
    this.inputLog = []
    this.positionTrack.reset()
    this.judgedCount = 0
    this.totalCount = 0
    this.soundListener = null
    this.inputListener = null
  }

  private deliveryKey(rawMs: number): number {
    return this.lastKeyMs === null ? rawMs : Math.max(rawMs, this.lastKeyMs)
  }

  private commit(judgement: ArcadeJudgementCommit, undo: () => void): void {
    const judgedAtMs = this.deliveryKey(judgement.detectedAtMs)
    this.judgementStack.checkMonotonic(judgedAtMs)
    const result = createJudgementResult({
      type: judgement.type,
      maxResult: judgement.maxResult,
      timeOffsetMs: judgement.timeOffsetMs,
      maxJudgementOffsetMs: judgement.maxJudgementOffsetMs,
      passiveThresholdMs: judgement.passiveThresholdMs,
      endTimeMs: judgement.objectTimeMs,
      gameplayRate: this.gameplayRate,
      hitObject: judgement.hitObject,
      hasHitWindows: judgement.hasHitWindows,
    })
    this.lastKeyMs = judgedAtMs
    this.tagJudgement?.(result)
    this.healthProcessor.applyResult(result)
    this.scoreProcessor.applyResult(result)
    this.judgedCount++
    this.judgementStack.push({
      judgedAtMs,
      result,
      undo: () => {
        this.judgedCount--
        undo()
      },
    })
    this.onJudgementCommitted?.(judgementProcessedTimeMs(result))
    this.soundListener?.({ kind: 'judgement', result, samples: isHit(result.type) ? judgement.samples : [], position: judgement.pan })
  }
}
