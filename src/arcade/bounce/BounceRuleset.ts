// #160 Bounce: the judge. Pure logic (no pixi, no DOM).
//
// A fruit is caught when the catcher centre is within the chart's `reach` of the fruit's x at the fruit's time T. The
// position is read from the base's position track, and only once play has advanced past T + `POSITION_SETTLE_MS`
// (position input ruling: live play and its replay then see the same samples and judge alike). Results are Great (caught)
// or Miss; there is no timing window, so the judgement carries no hit window (like the official catch fruits).
//
// Sound. Waiting 40 ms would make every hitsound 40 ms late, so the hitsound is played on time instead: when play passes
// T, the judge looks at the track as it is then and, if the catcher is over the fruit, sends the fruit's samples as a
// one-shot. The judgement at T + 40 ms carries no samples (a miss still reaches the combo-break sound through the
// judgement event). Sound never feeds back into the score, so replays stay exact.
//
// The ball, the bricks and the wall are drawn from the chart and these fruit states (`BounceRenderer`); they are not
// judged.

import type { HitSample } from '../../beatmap/types.ts'
import type { RulesetSoundListener } from '../../modes/types.ts'
import type { DrainPeriodObject } from '../../scoring/healthProcessor.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'
import { ArcadeRulesetBase, type ArcadeJudge, type ArcadeJudgementSink, type ArcadePassiveEvent, type ArcadeRulesetDef } from '../core/ArcadeRulesetBase.ts'
import { POSITION_SETTLE_MS, type ArcadePoint, type ReadonlyPositionTrack } from '../core/position.ts'
import type { ArcadeChart, ArcadeInput } from '../core/types.ts'
import type { BounceChart, BounceFruit } from './convert.ts'

/** The catcher starts in the middle. */
export const BOUNCE_ORIGIN: ArcadePoint = { x: 0.5, y: 0.5 }

export interface BounceFruitState {
  readonly fruit: BounceFruit
  readonly index: number
  /** `null` until judged (T + `POSITION_SETTLE_MS`). */
  result: HitResult | null
  /** Catcher x at T as judged (where the ball leaves the catcher); `null` until judged. */
  catchX: number | null
}

/** Whether a catcher at `catcherX` catches a fruit at `fruitX` (boundary included). */
export function catches(catcherX: number, fruitX: number, reach: number): boolean {
  return Math.abs(catcherX - fruitX) <= reach + 1e-9
}

type SoundOut = (samples: readonly HitSample[], pan: number) => void

class BounceJudge implements ArcadeJudge {
  readonly fruits: BounceFruitState[]
  readonly descriptors: readonly JudgementDescriptor[]
  readonly drainObjects: readonly DrainPeriodObject[]
  private readonly reach: number
  private readonly track: ReadonlyPositionTrack
  private readonly sink: ArcadeJudgementSink
  private readonly sound: SoundOut
  private judgeCursor = 0
  private soundCursor = 0

  constructor(chart: BounceChart, track: ReadonlyPositionTrack, sink: ArcadeJudgementSink, sound: SoundOut) {
    this.fruits = chart.objects.map((fruit, index) => ({ fruit, index, result: null, catchX: null }))
    this.descriptors = chart.objects.map((f) => ({ maxResult: HitResult.Great, endTimeMs: f.time, hasHitWindows: false }))
    this.drainObjects = chart.objects.map((f) => ({ startTimeMs: f.time, endTimeMs: f.time }))
    this.reach = chart.reach
    this.track = track
    this.sink = sink
    this.sound = sound
  }

  applyInput(input: ArcadeInput): boolean {
    // A pure position mode: positions are accepted (tracked and logged by the base), buttons are not.
    return input.kind === 'position'
  }

  passiveUntil(trackTimeMs: number): readonly ArcadePassiveEvent[] {
    while (this.judgeCursor < this.fruits.length && this.fruits[this.judgeCursor]!.result !== null) this.judgeCursor++
    const judgements: ArcadePassiveEvent[] = []
    for (let i = this.judgeCursor; i < this.fruits.length; i++) {
      const o = this.fruits[i]!
      const at = o.fruit.time + POSITION_SETTLE_MS
      if (at >= trackTimeMs) break
      if (o.result === null) judgements.push({ atMs: at, run: () => this.judge(o, trackTimeMs) })
    }
    const sounds: ArcadePassiveEvent[] = []
    for (let i = this.soundCursor; i < this.fruits.length; i++) {
      const o = this.fruits[i]!
      if (o.fruit.time >= trackTimeMs) break
      sounds.push({ atMs: o.fruit.time, run: () => this.playOnTime(o) })
    }
    if (sounds.length === 0) return judgements
    // Merge by time; at equal times the sound first.
    const events: ArcadePassiveEvent[] = []
    let a = 0
    let b = 0
    while (a < sounds.length || b < judgements.length) {
      if (b >= judgements.length || (a < sounds.length && sounds[a]!.atMs <= judgements[b]!.atMs)) events.push(sounds[a++]!)
      else events.push(judgements[b++]!)
    }
    return events
  }

  resync(): void {
    this.judgeCursor = 0
    // Fruits judged before the seek target keep their sound played; the unjudged ones sound again as play reaches them.
    let i = 0
    while (i < this.fruits.length && this.fruits[i]!.result !== null) i++
    this.soundCursor = i
  }

  private playOnTime(o: BounceFruitState): void {
    this.soundCursor = Math.max(this.soundCursor, o.index + 1)
    if (o.fruit.samples.length === 0) return
    if (!catches(this.track.at(o.fruit.time).x, o.fruit.x, this.reach)) return
    this.sound(o.fruit.samples, o.fruit.x)
  }

  private judge(o: BounceFruitState, detectedAtMs: number): void {
    if (o.result !== null) return
    const catcherX = this.track.at(o.fruit.time).x
    const result = catches(catcherX, o.fruit.x, this.reach) ? HitResult.Great : HitResult.Miss
    this.sink.commit(
      {
        type: result,
        maxResult: HitResult.Great,
        objectTimeMs: o.fruit.time,
        timeOffsetMs: POSITION_SETTLE_MS,
        maxJudgementOffsetMs: POSITION_SETTLE_MS,
        passiveThresholdMs: POSITION_SETTLE_MS,
        hasHitWindows: false,
        detectedAtMs,
        hitObject: o,
        samples: [],
        pan: o.fruit.x,
      },
      () => {
        o.result = null
        o.catchX = null
      },
    )
    o.result = result
    o.catchX = catcherX
  }
}

export class BounceRuleset extends ArcadeRulesetBase<BounceFruit> {
  private bounceJudge: BounceJudge | null = null
  private soundOut: RulesetSoundListener | null = null

  constructor(def: Omit<ArcadeRulesetDef<BounceFruit>, 'positionOrigin'>) {
    super({ ...def, positionOrigin: BOUNCE_ORIGIN })
  }

  protected createJudge(chart: ArcadeChart<BounceFruit>, _windows: unknown, sink: ArcadeJudgementSink): ArcadeJudge {
    this.bounceJudge = new BounceJudge(chart as BounceChart, this.positions, sink, (samples, pan) => {
      this.soundOut?.({ kind: 'oneshot', samples, position: pan })
    })
    return this.bounceJudge
  }

  /** The converted chart (`null` before `loadBeatmap`). */
  get bounceChart(): BounceChart | null {
    return this.chart as BounceChart | null
  }

  /** Fruit states in time order (renderer, autoplay, tests). */
  get fruits(): readonly BounceFruitState[] {
    return this.bounceJudge?.fruits ?? []
  }

  override setSoundListener(listener: RulesetSoundListener | null): void {
    super.setSoundListener(listener)
    this.soundOut = listener
  }

  override dispose(): void {
    super.dispose()
    this.bounceJudge = null
    this.soundOut = null
  }
}
