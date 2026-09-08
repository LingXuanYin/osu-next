// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Utils.{IHasInterval,IntervalGroupingUtils}`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Utils/IntervalGroupingUtils.cs`
// 只读核对）。两处消费方（`TaikoDifficultyHitObject` 按 DeltaTime 分组、`SameRhythmHitObjectGrouping`
// 按组间 Interval 再分组）复用同一份泛型分组算法，官方也是这样设计的。

import { almostEquals } from '../../precision.ts'

/** `IHasInterval`：提供一个 `interval` 数值供分组算法比较。 */
export interface HasInterval {
  readonly interval: number
}

/** `IntervalGroupingUtils.MARGIN_OF_ERROR`。 */
export const MARGIN_OF_ERROR = 5.0

/**
 * 对应 `IntervalGroupingUtils.GroupByInterval`：把相邻 interval 差值在容差内的元素分到同一组。
 * 官方源码注释原文提示这个算法"从不比较组内前两个元素"——不是 bug，是刻意如此
 * （见 https://github.com/ppy/osu/pull/31636#discussion_r1942673329），照抄不要"修正"。
 */
export function groupByInterval<T extends HasInterval>(objects: readonly T[]): T[][] {
  const groups: T[][] = []
  let i = 0
  while (i < objects.length) {
    const [group, next] = createNextGroup(objects, i)
    groups.push(group)
    i = next
  }
  return groups
}

function createNextGroup<T extends HasInterval>(objects: readonly T[], startIndex: number): [T[], number] {
  let i = startIndex
  const groupedObjects: T[] = [objects[i]]
  i++

  for (; i < objects.length - 1; i++) {
    if (!almostEquals(objects[i].interval, objects[i + 1].interval, MARGIN_OF_ERROR)) {
      // interval 发生变化时，如果是"变长"，把这个变化点也并入当前组
      // （见 https://github.com/ppy/osu/pull/31636#discussion_r1942368372）。
      if (objects[i + 1].interval > objects[i].interval + MARGIN_OF_ERROR) {
        groupedObjects.push(objects[i])
        i++
      }
      return [groupedObjects, i]
    }

    groupedObjects.push(objects[i])
  }

  // 最后两个物件如果构成一个容差内的"平"节奏，把当前物件也并入当前组。
  if (objects.length > 2 && i < objects.length && almostEquals(objects[objects.length - 1].interval, objects[objects.length - 2].interval, MARGIN_OF_ERROR)) {
    groupedObjects.push(objects[i])
    i++
  }

  return [groupedObjects, i]
}
