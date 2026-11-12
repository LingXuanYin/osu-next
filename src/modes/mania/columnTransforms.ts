// mania 的 Random 与 Mirror 的列变换（转谱之后的物件列号层面）。
//
// 官方 `ManiaModRandom.ApplyToBeatmap`（osu.Game.Rulesets.Mania/Mods/ManiaModRandom.cs:20-28，pinned-b11b274d）：
//   `shuffledColumns = Enumerable.Range(0, TotalColumns).OrderBy(_ => rng.Next()).ToList()`（:26）
//   `h.Column = shuffledColumns[h.Column]`（:28，对 `OfType<ManiaHitObject>()` 的每个物件）
//   OrderBy 的键按源序各算一次（OrderedEnumerable.cs:364-372，`keys[i] = keySelector(elements[i])`），
//   排序按键升序，并列时按源下标（OrderedEnumerable.cs:395-399，`index1 - index2`，即稳定）。
//   于是 shuffledColumns[k] 是“第 k 小的键所属的列号”。
//
// 官方 `ManiaModMirror.ApplyToBeatmap`（ManiaModMirror.cs:19-24）：`h.Column = availableColumns - 1 - h.Column`（:23）。
//
// 长条的 Head、Tail 随 `HoldNote.Column` 传播（HoldNote.cs:56-69）。本仓的长条只有一个列号，所以映射整个物件即可。
// 只改顶层物件的列号，别的字段原样保留；返回新数组，不改入参。

import { DotNetRandom } from '../../mods/dotnetRandom.ts'

/** 只需要 `next()` 的随机源（`DotNetRandom` 满足它）。 */
export interface ColumnRng {
  next(): number
}

function checkedColumn(column: number, totalColumns: number): number {
  if (!Number.isInteger(column) || column < 0 || column >= totalColumns) {
    throw new RangeError(`Column ${column} is outside 0..${totalColumns - 1}`)
  }
  return column
}

/**
 * Random 的列映射：返回数组 `map`，`map[旧列] = 新列`。键按源序各抽一次 `rng.next()`，然后把列号 0..n-1 按（键，源下标）
 * 升序排列；排在第 k 位的列号就是 `map[k]`（即官方的 `shuffledColumns[k]`，ManiaModRandom.cs:26）。
 */
export function maniaRandomColumnMap(totalColumns: number, rng: ColumnRng): number[] {
  const keys = Array.from({ length: totalColumns }, () => rng.next())
  const order = keys.map((_, i) => i)
  order.sort((a, b) => keys[a]! - keys[b]! || a - b)
  return order
}

/** Random：每个物件的列换成 `map[旧列]`（ManiaModRandom.cs:28）。 */
export function applyManiaRandom<T extends { readonly column: number }>(objects: readonly T[], totalColumns: number, rng: ColumnRng): T[] {
  const map = maniaRandomColumnMap(totalColumns, rng)
  return objects.map((object) => ({ ...object, column: map[checkedColumn(object.column, totalColumns)]! }))
}

/** Mirror 的单个列号：`总列数 - 1 - 旧列`（ManiaModMirror.cs:23）。 */
export function maniaMirrorColumn(column: number, totalColumns: number): number {
  return totalColumns - 1 - checkedColumn(column, totalColumns)
}

/** Mirror：每个物件的列换成 `总列数 - 1 - 旧列`（ManiaModMirror.cs:23）。 */
export function applyManiaMirror<T extends { readonly column: number }>(objects: readonly T[], totalColumns: number): T[] {
  return objects.map((object) => ({ ...object, column: maniaMirrorColumn(object.column, totalColumns) }))
}

/**
 * 按 mods 列表的顺序施加 RD、MR（官方两者都是 `IApplicableToBeatmap`，在 `WorkingBeatmap.cs:345-349` 逐个 `ApplyToBeatmap`，排在转谱与 HO/IN 之后）。
 * 游玩（`ManiaRuleset.loadBeatmap`）与难度（`difficulty/mania/objectModel.ts`）共用，两边看到的列号一致。`seed` 是 RD 的种子（`new Random((int)Seed)`，
 * `ManiaModRandom.cs:22`）；`totalColumns` 取官方的 `ManiaBeatmap.TotalColumns`（几个舞台的列数之和，即 `effectiveTotalColumnsFromCircleSize`）。
 * 两个都没选时原样返回传入的数组。
 */
export function applyManiaColumnMods<T extends { readonly column: number }>(objects: readonly T[], totalColumns: number, mods: readonly string[], seed: number): T[] {
  let current = objects as T[]
  for (const acronym of mods) {
    if (acronym === 'RD') current = applyManiaRandom(current, totalColumns, new DotNetRandom(seed))
    else if (acronym === 'MR') current = applyManiaMirror(current, totalColumns)
  }
  return current
}
