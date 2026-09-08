// `ManiaDifficultyHitObject`：难度计算实际消费的物件包装，含列号、同列上一个物件的间隔时间
// （`ColumnStrainTime`）、以及处理到当前物件为止「每一列各自最后一个物件」的快照
// （`PreviousHitObjects`，供 individual/overall strain evaluator 判断长条重叠）。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Difficulty.Preprocessing.DifficultyHitObject.cs` +
// `osu.Game.Rulesets.Mania.Difficulty.Preprocessing.ManiaDifficultyHitObject.cs`
// （`git show pinned-b11b274d:<path>` 只读核对）。

import type { DeltaTimedDifficultyHitObject } from '../strainDecaySkill.ts'
import type { ManiaObject } from './objectModel.ts'

export class ManiaDifficultyHitObject implements DeltaTimedDifficultyHitObject {
  readonly index: number
  readonly baseObject: ManiaObject
  readonly startTime: number
  readonly endTime: number
  readonly deltaTime: number
  readonly column: number
  readonly columnStrainTime: number
  /** 处理到（不含）当前物件为止，每一列各自最后一个物件的快照——按官方注释"intentionally depends
   *  on processing order to match live"，与 `objectModel.ts` 的 `legacySort` 排序顺序强相关。 */
  readonly previousHitObjects: ReadonlyArray<ManiaDifficultyHitObject | null>

  private readonly all: readonly ManiaDifficultyHitObject[]
  private readonly perColumnObjects: readonly ManiaDifficultyHitObject[][]
  private readonly columnIndex: number

  constructor(
    baseObject: ManiaObject,
    lastObject: ManiaObject,
    clockRate: number,
    all: readonly ManiaDifficultyHitObject[],
    perColumnObjects: readonly ManiaDifficultyHitObject[][],
    index: number,
  ) {
    this.baseObject = baseObject
    this.all = all
    this.perColumnObjects = perColumnObjects
    this.index = index

    this.deltaTime = (baseObject.startTime - lastObject.startTime) / clockRate
    this.startTime = baseObject.startTime / clockRate
    this.endTime = baseObject.endTime / clockRate

    this.column = baseObject.column
    // 官方 `columnIndex = perColumnObjects[Column].Count`，在"当前物件被 push 进 perColumnObjects
    // 之前"求值（调用方在构造完成后才 push，见 `buildManiaDifficultyHitObjects`）。
    this.columnIndex = perColumnObjects[this.column].length

    const prevInColumn = this.prevInColumn(0)
    this.columnStrainTime = prevInColumn !== null ? this.startTime - prevInColumn.startTime : this.startTime

    const previous: Array<ManiaDifficultyHitObject | null> = new Array(perColumnObjects.length).fill(null)
    if (index > 0) {
      const prevNote = all[index - 1]
      for (let i = 0; i < prevNote.previousHitObjects.length; i++) previous[i] = prevNote.previousHitObjects[i]
      // 官方注释原文："intentionally depends on processing order to match live"——不要"修正"成
      // 按列号覆盖顺序无关的写法。
      previous[prevNote.column] = prevNote
    }
    this.previousHitObjects = previous
  }

  previous(skipCount = 0): ManiaDifficultyHitObject | null {
    const i = this.index - (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  next(skipCount = 0): ManiaDifficultyHitObject | null {
    const i = this.index + (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  /** `ManiaDifficultyHitObject.PrevInColumn`：同列、排除本物件的上一个物件。 */
  prevInColumn(backwardsIndex: number): ManiaDifficultyHitObject | null {
    const columnList = this.perColumnObjects[this.column]
    const i = this.columnIndex - (backwardsIndex + 1)
    return i >= 0 && i < columnList.length ? columnList[i] : null
  }
}

/** 对应 `ManiaDifficultyCalculator.CreateDifficultyHitObjects`：从第二个物件开始逐个构建，
 *  同步维护每一列各自的物件列表供 `PrevInColumn`/`PreviousHitObjects` 使用。 */
export function buildManiaDifficultyHitObjects(objects: readonly ManiaObject[], clockRate: number, totalColumns: number): ManiaDifficultyHitObject[] {
  const result: ManiaDifficultyHitObject[] = []
  const perColumnObjects: ManiaDifficultyHitObject[][] = Array.from({ length: totalColumns }, () => [])

  for (let i = 1; i < objects.length; i++) {
    const dho = new ManiaDifficultyHitObject(objects[i], objects[i - 1], clockRate, result, perColumnObjects, result.length)
    result.push(dho)
    perColumnObjects[dho.column].push(dho)
  }

  return result
}
