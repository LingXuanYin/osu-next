// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Preprocessing.Colour.{TaikoColourData}` +
// `.Data.{MonoStreak,AlternatingMonoPattern,RepeatingHitPatterns}`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Preprocessing/Colour/**` 只读核对）。
//
// 只对 `TaikoDifficultyHitObject` 做类型引用（`import type`），不在模块顶层创建它的实例——
// 避免与 `../preprocessing.ts`（它会 `new TaikoColourData()`）之间出现真正的运行期循环 import。

import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

/** 对应 `MonoStreak`：连续同色（Centre 或 Rim 连续不间断）的一段 Hit。 */
export class MonoStreak {
  readonly hitObjects: TaikoDifficultyHitObject[] = []
  parent!: AlternatingMonoPattern
  index = 0

  get firstHitObject(): TaikoDifficultyHitObject {
    return this.hitObjects[0]
  }

  get lastHitObject(): TaikoDifficultyHitObject {
    return this.hitObjects[this.hitObjects.length - 1]
  }

  /** 本 MonoStreak 内所有物件的 Hit 类型（'centre' | 'rim'）。 */
  get hitType(): 'centre' | 'rim' | null {
    return this.hitObjects[0]?.hitType ?? null
  }

  /** 这段单色序列有多长。 */
  get runLength(): number {
    return this.hitObjects.length
  }
}

/** 对应 `AlternatingMonoPattern`：RunLength 相同的连续 MonoStreak 分到同一组。 */
export class AlternatingMonoPattern {
  readonly monoStreaks: MonoStreak[] = []
  parent!: RepeatingHitPatterns
  index = 0

  get firstHitObject(): TaikoDifficultyHitObject {
    return this.monoStreaks[0].firstHitObject
  }

  /** 严格比较：两段颜色序列完全一致才算重复。 */
  isRepetitionOf(other: AlternatingMonoPattern): boolean {
    return this.hasIdenticalMonoLength(other) && other.monoStreaks.length === this.monoStreaks.length && other.monoStreaks[0].hitType === this.monoStreaks[0].hitType
  }

  hasIdenticalMonoLength(other: AlternatingMonoPattern): boolean {
    return other.monoStreaks[0].runLength === this.monoStreaks[0].runLength
  }
}

/** 对应 `RepeatingHitPatterns`：AlternatingMonoPattern 按"前后往返重复"分到同一组。 */
export class RepeatingHitPatterns {
  private static readonly MAX_REPETITION_INTERVAL = 16

  readonly alternatingMonoPatterns: AlternatingMonoPattern[] = []
  readonly previous: RepeatingHitPatterns | null

  private _repetitionInterval = RepeatingHitPatterns.MAX_REPETITION_INTERVAL + 1

  constructor(previous: RepeatingHitPatterns | null) {
    this.previous = previous
  }

  get firstHitObject(): TaikoDifficultyHitObject {
    return this.alternatingMonoPatterns[0].firstHitObject
  }

  /** 与前一个/前若干个 RepeatingHitPatterns 之间相隔几个 chunk 才出现重复（找不到则是上限+1）。 */
  get repetitionInterval(): number {
    return this._repetitionInterval
  }

  private isRepetitionOf(other: RepeatingHitPatterns): boolean {
    if (this.alternatingMonoPatterns.length !== other.alternatingMonoPatterns.length) return false
    for (let i = 0; i < Math.min(this.alternatingMonoPatterns.length, 2); i++) {
      if (!this.alternatingMonoPatterns[i].hasIdenticalMonoLength(other.alternatingMonoPatterns[i])) return false
    }
    return true
  }

  findRepetitionInterval(): void {
    if (this.previous === null) {
      this._repetitionInterval = RepeatingHitPatterns.MAX_REPETITION_INTERVAL + 1
      return
    }

    let other: RepeatingHitPatterns | null = this.previous
    let interval = 1

    while (interval < RepeatingHitPatterns.MAX_REPETITION_INTERVAL) {
      if (this.isRepetitionOf(other)) {
        this._repetitionInterval = Math.min(interval, RepeatingHitPatterns.MAX_REPETITION_INTERVAL)
        return
      }
      other = other.previous
      if (other === null) break
      interval++
    }

    this._repetitionInterval = RepeatingHitPatterns.MAX_REPETITION_INTERVAL + 1
  }
}

/** 对应 `TaikoColourData`：挂在每个 `TaikoDifficultyHitObject` 上的颜色压缩信息。 */
export class TaikoColourData {
  monoStreak: MonoStreak | null = null
  alternatingMonoPattern: AlternatingMonoPattern | null = null
  repeatingHitPattern: RepeatingHitPatterns | null = null

  get previousColourChange(): TaikoDifficultyHitObject | null {
    return this.monoStreak?.firstHitObject.previousNote(0) ?? null
  }

  get nextColourChange(): TaikoDifficultyHitObject | null {
    return this.monoStreak?.lastHitObject.nextNote(0) ?? null
  }
}
