// 43u：Mods 浮层进出场的逐列时序（官方 `ModSelectOverlay.cs` 的 `PopIn` `:479-537`、`PopOut` `:539-577`，`pinned-b11b274d`）。
//
// 官方是五个按类型分的列（`createColumns`，`:326-334`），每列飞入 / 飞出；本站的浮层是卡片网格、没有分列，
// 套法：**一个 mod 类型 = 一列**，同类型的卡片共用同一个序号、延迟与方向（套法与理由写在 `SongSelect.svelte` 的规则表里）。
// 序号只数「没有被过滤掉」的列（官方 `allFiltered` = 该列没有可见的 mod，`:491`）：被过滤掉的列不占序号、不做动画。

import type { ModType } from '../mods/catalogue.ts'

/** 官方的列序（`ModSelectOverlay.cs:330-334`）；`System` 官方不进面板（`filterMods`：`ValidForSelection` 排除 System），这里也不排。 */
export const MOD_COLUMN_ORDER: readonly ModType[] = ['DifficultyReduction', 'DifficultyIncrease', 'Automation', 'Conversion', 'Fun']

export const MOD_OVERLAY_MOTION = {
  /** `distance = 700`（`:477`）：飞入 / 飞出的纵向距离（单位）。 */
  distanceUnits: 700,
  /** 进入：`fade_in_duration = 400`（`:481`），OutQuint。 */
  enterMs: 400,
  /** 进入：每个未被过滤掉的列再晚 30 ms（`:499`）。 */
  columnStaggerMs: 30,
  /** 退出：`fade_out_duration = 500`（`:541`），OutQuint，各列不错开。 */
  exitMs: 500,
  /** 退出：浮层上方内容 `fade_out_duration / 2`（`:545-547`）。 */
  aboveColumnsExitMs: 250,
} as const

export interface ModColumnPlan {
  /** 在未被过滤掉的列里的序号（从 0 数）。 */
  readonly rank: number
  /** 进入的延迟（ms）= 序号 × 30。 */
  readonly delayMs: number
  /** 起点 / 退出终点的方向：偶数序号在上方（−700），奇数序号在下方（+700）（`:495-497`、`:560-562`）。 */
  readonly from: 'above' | 'below'
}

export function planModColumns(visibleTypes: ReadonlySet<ModType>): Map<ModType, ModColumnPlan> {
  const plan = new Map<ModType, ModColumnPlan>()
  let rank = 0
  for (const type of MOD_COLUMN_ORDER) {
    if (!visibleTypes.has(type)) continue
    plan.set(type, { rank, delayMs: rank * MOD_OVERLAY_MOTION.columnStaggerMs, from: rank % 2 === 0 ? 'above' : 'below' })
    rank += 1
  }
  return plan
}
