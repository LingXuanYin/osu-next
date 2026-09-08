// mania 难度计算器的验收测试，对照官方
// osu.Game.Rulesets.Mania.Tests/ManiaDifficultyCalculatorTest.cs + osu.Game/Tests/Beatmaps/DifficultyCalculatorTest.cs
// （`git show pinned-b11b274d:<path>` 只读核对）逐条移植其中的 golden 用例（13 号票）。
//
// **容差策略**：官方 `DifficultyCalculatorTest.CHECK_PRECISION = 0.00001`（1e-5），`MaxCombo` 精确匹配。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { calculateManiaDifficulty } from './calculator.ts'

const OFFICIAL_TOLERANCE = 1e-5

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('diffcalc-test nomod：maxCombo 精确匹配，星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const attrs = await calculateManiaDifficulty(beatmap, [])
  assert.equal(attrs.maxCombo, 242)
  assert.ok(Math.abs(attrs.starRating - 2.3493769750220914) < OFFICIAL_TOLERANCE, `starRating=${attrs.starRating}`)
})

test('diffcalc-test DT：maxCombo 不受速率影响（长条时长用原始毫秒计算），星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const attrs = await calculateManiaDifficulty(beatmap, ['DT'])
  assert.equal(attrs.maxCombo, 242)
  assert.ok(Math.abs(attrs.starRating - 2.797245912537965) < OFFICIAL_TOLERANCE, `starRating=${attrs.starRating}`)
})
