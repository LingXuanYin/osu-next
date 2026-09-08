// `CatchDifficultyHitObject`：难度计算实际消费的物件包装，含归一化位置与"接住者最省力跟随"模型
// （PlayerPosition/DistanceMoved），逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Difficulty.Preprocessing.DifficultyHitObject.cs` +
// `osu.Game.Rulesets.Catch.Difficulty.Preprocessing.CatchDifficultyHitObject.cs`
// （`git show pinned-b11b274d:<path>` 只读核对）。

import type { DeltaTimedDifficultyHitObject } from '../strainDecaySkill.ts'
import type { CatchPalpableObject } from './objectModel.ts'

/** `CatchDifficultyHitObject.NORMALIZED_HALF_CATCHER_WIDTH`。 */
export const NORMALIZED_HALF_CATCHER_WIDTH = 41.0
/** `CatchDifficultyHitObject.absolute_player_positioning_error`。 */
const ABSOLUTE_PLAYER_POSITIONING_ERROR = 16.0

export class CatchDifficultyHitObject implements DeltaTimedDifficultyHitObject {
  readonly index: number
  readonly baseObject: CatchPalpableObject
  readonly lastObject: CatchPalpableObject
  readonly startTime: number
  readonly endTime: number
  readonly deltaTime: number
  readonly clockRate: number

  readonly normalizedPosition: number
  readonly lastNormalizedPosition: number
  readonly strainTime: number

  playerPosition = 0
  lastPlayerPosition = 0
  distanceMoved = 0
  exactDistanceMoved = 0

  private readonly all: readonly CatchDifficultyHitObject[]

  constructor(baseObject: CatchPalpableObject, lastObject: CatchPalpableObject, clockRate: number, halfCatcherWidth: number, all: readonly CatchDifficultyHitObject[], index: number) {
    this.baseObject = baseObject
    this.lastObject = lastObject
    this.clockRate = clockRate
    this.all = all
    this.index = index

    this.deltaTime = (baseObject.startTime - lastObject.startTime) / clockRate
    this.startTime = baseObject.startTime / clockRate
    // Fruit/Droplet 都是瞬时物件（`GetEndTime() === StartTime`）。
    this.endTime = this.startTime

    // 用这个缩放因子把所有谱面统一到一个假定的捕获器宽度下，方便跨 CS 比较距离。
    const scalingFactor = Math.fround(NORMALIZED_HALF_CATCHER_WIDTH / halfCatcherWidth)
    this.normalizedPosition = Math.fround(baseObject.effectiveX * scalingFactor)
    this.lastNormalizedPosition = Math.fround(lastObject.effectiveX * scalingFactor)

    // 每个 strain 区间硬顶在等效 375 BPM 连打的间隔（安全下限）。
    this.strainTime = Math.max(40, this.deltaTime)

    this.setMovementState()
  }

  previous(skipCount = 0): CatchDifficultyHitObject | null {
    const i = this.index - (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  next(skipCount = 0): CatchDifficultyHitObject | null {
    const i = this.index + (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  private setMovementState(): void {
    const previous = this.previous(0)
    this.lastPlayerPosition = this.index === 0 ? this.lastNormalizedPosition : previous!.playerPosition

    const lowerBound = Math.fround(this.normalizedPosition - (NORMALIZED_HALF_CATCHER_WIDTH - ABSOLUTE_PLAYER_POSITIONING_ERROR))
    const upperBound = Math.fround(this.normalizedPosition + (NORMALIZED_HALF_CATCHER_WIDTH - ABSOLUTE_PLAYER_POSITIONING_ERROR))
    this.playerPosition = Math.min(upperBound, Math.max(lowerBound, this.lastPlayerPosition))

    this.distanceMoved = Math.fround(this.playerPosition - this.lastPlayerPosition)
    // 精确位置：假定接住者对本物件与上一个物件都已经在正确位置。
    this.exactDistanceMoved = Math.fround(this.normalizedPosition - this.lastPlayerPosition)

    // hyperdash 之后接住者一定在正确位置。
    if (this.lastObject.hyperDashTarget !== null) this.playerPosition = this.normalizedPosition
  }
}

/** 对应 `CatchDifficultyCalculator.CreateDifficultyHitObjects`：从第二个可接住物件开始逐个构建。 */
export function buildCatchDifficultyHitObjects(objects: readonly CatchPalpableObject[], clockRate: number, halfCatcherWidth: number): CatchDifficultyHitObject[] {
  const result: CatchDifficultyHitObject[] = []
  for (let i = 1; i < objects.length; i++) {
    result.push(new CatchDifficultyHitObject(objects[i], objects[i - 1], clockRate, halfCatcherWidth, result, result.length))
  }
  return result
}
