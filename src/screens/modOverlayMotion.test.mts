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

test('planModColumns：每个未被过滤的列间隔 30 ms，偶数列（从 0 数）从上方飞入、奇数列从下方', () => {
  const plan = planModColumns(new Set<ModType>(['DifficultyReduction', 'DifficultyIncrease', 'Automation', 'Conversion', 'Fun']))
  assert.deepEqual(
    [...plan].map(([type, p]) => [type, p.rank, p.delayMs, p.from]),
    [
      ['DifficultyReduction', 0, 0, 'above'],
      ['DifficultyIncrease', 1, 30, 'below'],
      ['Automation', 2, 60, 'above'],
      ['Conversion', 3, 90, 'below'],
      ['Fun', 4, 120, 'above'],
    ],
  )
})

test('planModColumns：被过滤掉（没有可见卡片）的列不占序号、不在计划里；后面的列顺位前移', () => {
  const plan = planModColumns(new Set<ModType>(['DifficultyReduction', 'Automation', 'Fun']))
  assert.deepEqual(
    [...plan].map(([type, p]) => [type, p.rank, p.delayMs, p.from]),
    [
      ['DifficultyReduction', 0, 0, 'above'],
      ['Automation', 1, 30, 'below'],
      ['Fun', 2, 60, 'above'],
    ],
  )
  assert.equal(plan.has('DifficultyIncrease'), false)
  assert.equal(planModColumns(new Set<ModType>()).size, 0)
})
