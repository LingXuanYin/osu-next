// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Preprocessing.Rhythm.Data.{SameRhythmHitObjectGrouping,
// SamePatternsGroupedHitObjects}`（`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/
// Preprocessing/Rhythm/Data/*.cs` 只读核对）。只对 `TaikoDifficultyHitObject` 做类型引用，
// 理由同 `../colour/data.ts` 头注释——避免与 `../preprocessing.ts` 之间的运行期循环 import。

import type { HasInterval } from '../utils/intervalGrouping.ts'
import { MARGIN_OF_ERROR } from '../utils/intervalGrouping.ts'
import { normaliseDeltaTimes } from '../utils/deltaTimeNormaliser.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

const SNAP_TOLERANCE = MARGIN_OF_ERROR

/** 对应 `SameRhythmHitObjectGrouping`：节奏没有变化的一段物件。 */
export class SameRhythmHitObjectGrouping implements HasInterval {
  readonly hitObjects: readonly TaikoDifficultyHitObject[]
  readonly previous: SameRhythmHitObjectGrouping | null

  readonly hitObjectInterval: number | null
  readonly hitObjectIntervalRatio: number
  readonly interval: number

  constructor(previous: SameRhythmHitObjectGrouping | null, hitObjects: readonly TaikoDifficultyHitObject[]) {
    this.previous = previous
    this.hitObjects = hitObjects

    const normalised = normaliseDeltaTimes(hitObjects, SNAP_TOLERANCE)
    const normalisedHitObjectDeltaTime = hitObjects.slice(1).map((h) => normalised.get(h)!)

    const modalDelta = normalisedHitObjectDeltaTime.length > 0 ? Math.round(normalisedHitObjectDeltaTime[0]) : 0

    let hitObjectInterval: number | null = null
    if (normalisedHitObjectDeltaTime.length > 0) {
      const previousDelta = previous?.hitObjectInterval ?? null
      hitObjectInterval = previousDelta !== null && Math.abs(modalDelta - previousDelta) <= SNAP_TOLERANCE ? previousDelta : modalDelta
    }
    this.hitObjectInterval = hitObjectInterval

    const previousInterval = previous?.hitObjectInterval ?? null
    this.hitObjectIntervalRatio = previousInterval !== null && hitObjectInterval !== null ? hitObjectInterval / previousInterval : 1.0

    if (previous !== null) {
      this.interval = Math.abs(this.startTime - previous.startTime) <= SNAP_TOLERANCE ? 0 : this.startTime - previous.startTime
    } else {
      this.interval = Number.POSITIVE_INFINITY
    }
  }

  get firstHitObject(): TaikoDifficultyHitObject {
    return this.hitObjects[0]
  }

  get startTime(): number {
    return this.hitObjects[0].startTime
  }

  /** 本组内第一个与最后一个物件之间的时间跨度。 */
  get duration(): number {
    return this.hitObjects[this.hitObjects.length - 1].startTime - this.hitObjects[0].startTime
  }
}

/** 对应 `SamePatternsGroupedHitObjects`：按 `SameRhythmHitObjectGrouping.Interval` 再分组。 */
export class SamePatternsGroupedHitObjects {
  readonly groups: readonly SameRhythmHitObjectGrouping[]
  readonly previous: SamePatternsGroupedHitObjects | null

  constructor(previous: SamePatternsGroupedHitObjects | null, groups: readonly SameRhythmHitObjectGrouping[]) {
    this.previous = previous
    this.groups = groups
  }

  get groupInterval(): number {
    return this.groups.length > 1 ? this.groups[1].interval : this.groups[0].interval
  }

  /** `GroupInterval / Previous?.GroupInterval ?? 1.0`：`??` 的优先级低于 `/`，所以是"整个除法结果
   *  为空才回落到 1"，不是"除数为空才回落"——两者在 `Previous !== null` 时结果相同，唯一分叉点
   *  就是 `Previous === null`（整个表达式短路成 1.0），这里直接按语义翻译，不留歧义。 */
  get intervalRatio(): number {
    return this.previous !== null ? this.groupInterval / this.previous.groupInterval : 1.0
  }

  get firstHitObject(): TaikoDifficultyHitObject {
    return this.groups[0].firstHitObject
  }

  get allHitObjects(): TaikoDifficultyHitObject[] {
    return this.groups.flatMap((g) => g.hitObjects)
  }
}

/** 官方常见节奏比率表——`TaikoRhythmData` 构造时把 actualRatio 吸附到这张表里最接近的一个。 */
const COMMON_RATIOS = [1.0 / 1, 2.0 / 1, 1.0 / 2, 3.0 / 1, 1.0 / 3, 3.0 / 2, 2.0 / 3, 5.0 / 4, 4.0 / 5]

function closestCommonRatio(actualRatio: number): number {
  let best = COMMON_RATIOS[0]
  let bestDiff = Math.abs(best - actualRatio)
  for (let i = 1; i < COMMON_RATIOS.length; i++) {
    const diff = Math.abs(COMMON_RATIOS[i] - actualRatio)
    if (diff < bestDiff) {
      best = COMMON_RATIOS[i]
      bestDiff = diff
    }
  }
  return best
}

/** 挂在每个 `TaikoDifficultyHitObject` 上的节奏数据，对应 `TaikoRhythmData`。 */
export class TaikoRhythmData {
  sameRhythmGroupedHitObjects: SameRhythmHitObjectGrouping | null = null
  samePatternsGroupedHitObjects: SamePatternsGroupedHitObjects | null = null
  readonly ratio: number

  constructor(current: TaikoDifficultyHitObject) {
    const previous = current.previous(0)
    if (previous === null) {
      this.ratio = 1
      return
    }
    const actualRatio = current.deltaTime / previous.deltaTime
    this.ratio = closestCommonRatio(actualRatio)
  }
}
