// 22f 段 B：DA 的设置键与分数倍率的接线锁。票面（裁定「另」）：`modScoreMultiplier.ts` 的 osu DA 读驼峰键，22i 的模型是下划线键；
// `modsWithSettings` 做下划线 → 驼峰的转换，键对不上时 DA 的倍率会静默走默认值（倍率恒 1）。这里用 22i 的键写设置、经 `modsWithSettings` 交给计算器，
// 期望值按官方 `OsuScoreMultiplierCalculatorV2.cs:165-184` 的公式手算：每一项 `max(0.1, 1 − |选定 − 谱面| × 0.5)`，四项相乘，下限 0.1；没设的项取谱面值（差 0，倍率 1）。
// taiko、catch、mania 的 DA 是常数 0.5（`TaikoScoreMultiplierCalculatorV2`、`CatchScoreMultiplierCalculatorV2`、`ManiaScoreMultiplierCalculatorV2` 的 `Single<…DifficultyAdjust>`），不读设置。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modsWithSettings, withSelectedModSetting, type SelectedModSettings } from './modSettings.ts'
import { OsuScoreMultiplierCalculator } from '../scoring/modScoreMultiplier.ts'

// 谱面：CS 4、AR 9、OD 8、HP 5。
const calculator = new OsuScoreMultiplierCalculator({ difficultyWithoutMods: { circleSize: 4, approachRate: 9, overallDifficulty: 8, drainRate: 5 } })

function multiplier(settings: SelectedModSettings): number {
  return calculator.calculateFor(modsWithSettings('osu', ['DA'], settings))
}

function set(settings: SelectedModSettings, key: string, value: number): SelectedModSettings {
  return withSelectedModSetting('osu', settings, 'DA', key, value)
}

test('DA（osu）：不设任何项，倍率 1（没有项偏离谱面值）', () => {
  assert.equal(multiplier({}), 1)
})

test('DA（osu）：每个下划线键各自读到——AR 差 0.5 得 0.75，CS 差 1 得 0.5，OD 差 0.4 得 0.8，HP 差 1.5 得 0.25', () => {
  assert.equal(multiplier(set({}, 'approach_rate', 9.5)), 0.75)
  assert.equal(multiplier(set({}, 'circle_size', 5)), 0.5)
  assert.ok(Math.abs(multiplier(set({}, 'overall_difficulty', 8.4)) - 0.8) <= 1e-12)
  assert.equal(multiplier(set({}, 'drain_rate', 3.5)), 0.25)
})

test('DA（osu）：四项相乘、单项下限 0.1、总下限 0.1；往低调与往高调同样扣', () => {
  assert.equal(multiplier(set(set({}, 'approach_rate', 8), 'circle_size', 5)), 0.5 * 0.5)
  assert.equal(multiplier(set({}, 'approach_rate', 10)), 0.5)
  assert.equal(multiplier(set({}, 'approach_rate', 0)), 0.1, '差 9 时单项取下限 0.1')
  assert.equal(multiplier(set(set(set(set({}, 'approach_rate', 0), 'circle_size', 10), 'overall_difficulty', 0), 'drain_rate', 10)), 0.1, '四项都取下限，总下限 0.1')
})

test('DA（osu）：设成与谱面相同的值，倍率仍是 1', () => {
  assert.equal(multiplier(set(set({}, 'approach_rate', 9), 'circle_size', 4)), 1)
})
