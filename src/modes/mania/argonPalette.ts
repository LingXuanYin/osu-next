// mania Argon 内置外观的列色槽位（段 A 纯函数）。只给槽位，不给色值：色值是段 C 用 impeccable 定的设计令牌（票面裁定 L6）。
//
// 官方依据（pinned-b11b274d，参照树只读；R/ = osu.Game.Rulesets.Mania/）：
//   - 色名：R/Skinning/Argon/ManiaArgonSkinTransformer.cs:122-131（S 特殊列，Y 黄，O 橙，P 粉，Pu 紫，C 青，G 绿）。
//   - 每列的颜色按列数分支，1–10 列各有显式表：同文件 :174-340（getColourForLayout 的 switch），行号写在下面的表旁。
//   - 先 columnIndex %= stage.Columns（:170），双舞台各按自己的列数配色。
//   - 回落（列数不在 1–10）：:344-345 特殊列得 S；否则 :347-361 按序号 % 6 取 [Y, O, P, Pu, C, G]。

import { argonIsSpecialColumn } from './argonStage.ts'

/** 色板槽位（只给结构）。 */
export type ArgonSlot = 'S' | 'Y' | 'O' | 'P' | 'Pu' | 'C' | 'G'

/** 1–10 列的槽位表，下标 = 列数 − 1。行号是官方 case 块的范围。 */
const SLOTS_BY_COLUMN_COUNT: readonly (readonly ArgonSlot[])[] = [
  ['Y'], // 1 列 :176-177
  ['G', 'C'], // 2 列 :179-187
  ['G', 'S', 'C'], // 3 列 :189-199
  ['Y', 'O', 'P', 'Pu'], // 4 列 :201-213
  ['P', 'O', 'Y', 'G', 'C'], // 5 列 :215-229（序号 2 是 Y，即使它是特殊列）
  ['P', 'O', 'G', 'C', 'O', 'P'], // 6 列 :231-247
  ['P', 'O', 'P', 'S', 'P', 'O', 'P'], // 7 列 :249-267
  ['Pu', 'P', 'O', 'G', 'C', 'O', 'P', 'Pu'], // 8 列 :269-289
  ['Pu', 'P', 'O', 'Y', 'S', 'Y', 'O', 'P', 'Pu'], // 9 列 :291-313
  ['Pu', 'P', 'O', 'Y', 'G', 'C', 'Y', 'O', 'P', 'Pu'], // 10 列 :315-339（没有 S）
]

/** 回落序列，按序号 % 6（:347-361）。 */
const FALLBACK_SLOTS: readonly ArgonSlot[] = ['Y', 'O', 'P', 'Pu', 'C', 'G']

/** 正模：负数也落在 [0, n)。 */
function wrap(index: number, n: number): number {
  return ((index % n) + n) % n
}

/**
 * 第 `index` 列（0 起）的槽位。
 *
 * - 列数是 1–10 的整数：先 `index % columns`（官方 :170），再查表。
 * - 其它列数：先判特殊列得 S（:344-345），否则按 `index % 6` 取回落序列（:347-361）。
 *   回落里的序号也先按列数取余；列数为 0 时不取余（没有列可取），官方在这里会因除以 0 而抛错。
 * - 负序号按正模取余。
 */
export function argonColumnSlot(columns: number, index: number): ArgonSlot {
  const inTable = Number.isInteger(columns) && columns >= 1 && columns <= SLOTS_BY_COLUMN_COUNT.length
  const col = columns >= 1 ? wrap(index, columns) : index
  if (inTable) return SLOTS_BY_COLUMN_COUNT[columns - 1][col]
  if (argonIsSpecialColumn(columns, col)) return 'S'
  return FALLBACK_SLOTS[wrap(col, FALLBACK_SLOTS.length)]
}
