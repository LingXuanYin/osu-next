// 43u：`modOverlayMotion.ts` 的单测。期望值对着官方 `ModSelectOverlay.cs:479-577`（PopIn / PopOut 的逐列时序）手写。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModType } from '../mods/catalogue.ts'
import { MOD_COLUMN_ORDER, MOD_OVERLAY_MOTION, planModColumns } from './modOverlayMotion.ts'

test('常量：官方 `ModSelectOverlay.cs:479-577` 的时长、间隔与距离', () => {
  assert.deepEqual(MOD_OVERLAY_MOTION, {
    distanceUnits: 700, // `:477` `distance = 700`
    enterMs: 400, // `:481` `fade_in_duration`
    columnStaggerMs: 30, // `:499` `nonFilteredColumnCount * 30`
    exitMs: 500, // `:541` `fade_out_duration`
    aboveColumnsExitMs: 250, // `:546` `fade_out_duration / 2`
  })
  assert.deepEqual(MOD_COLUMN_ORDER, ['DifficultyReduction', 'DifficultyIncrease', 'Automation', 'Conversion', 'Fun'])
})

// 49c：预设列是 Mods 浮层的第一列（`ModSelectOverlay.cs:322-328`），`PopIn` / `PopOut` 遍历 `columnFlow` 的所有列（`:489-506`、`:549-573`）：预设列不是 `ModColumn`，
// 不会 `allFiltered`，占序号 0（延迟 0、从上方进）；可见的类型列从序号 1 起，序号 n 延迟 30·n ms，偶数序号从上方、奇数序号从下方。
test('planModColumns：预设列 + 五个类型列都可见时序号 0–5、延迟 0 / 30 / … / 150 ms、方向上下交替（预设列在上）', () => {
  const plan = planModColumns(new Set<ModType>(['DifficultyReduction', 'DifficultyIncrease', 'Automation', 'Conversion', 'Fun']))
  assert.deepEqual(
    [...plan].map(([column, p]) => [column, p.rank, p.delayMs, p.from]),
    [
      ['presets', 0, 0, 'above'],
      ['DifficultyReduction', 1, 30, 'below'],
      ['DifficultyIncrease', 2, 60, 'above'],
      ['Automation', 3, 90, 'below'],
      ['Conversion', 4, 120, 'above'],
      ['Fun', 5, 150, 'below'],
    ],
  )
})

test('planModColumns：被过滤掉（没有可见卡片）的类型列不占序号、不在计划里；后面的列顺位前移；预设列恒在（序号 0）', () => {
  const plan = planModColumns(new Set<ModType>(['DifficultyReduction', 'Automation', 'Fun']))
  assert.deepEqual(
    [...plan].map(([column, p]) => [column, p.rank, p.delayMs, p.from]),
    [
      ['presets', 0, 0, 'above'],
      ['DifficultyReduction', 1, 30, 'below'],
      ['Automation', 2, 60, 'above'],
      ['Fun', 3, 90, 'below'],
    ],
  )
  assert.equal(plan.has('DifficultyIncrease'), false)
  // 类型列全被过滤（搜索没有命中）时只剩预设列：官方预设列不受文本过滤影响（它不是 `ModColumn`，`allFiltered` 恒假）。
  assert.deepEqual([...planModColumns(new Set<ModType>())].map(([column, p]) => [column, p.rank, p.delayMs, p.from]), [['presets', 0, 0, 'above']])
})
