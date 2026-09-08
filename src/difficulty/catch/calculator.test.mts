// catch 难度计算器的验收测试，对照官方
// osu.Game.Rulesets.Catch.Tests/CatchDifficultyCalculatorTest.cs + osu.Game/Tests/Beatmaps/DifficultyCalculatorTest.cs
// （`git show pinned-b11b274d:<path>` 只读核对）逐条移植其中的 golden 用例（13 号票）。
//
// **容差策略**：官方 `DifficultyCalculatorTest.CHECK_PRECISION = 0.00001`（1e-5），`MaxCombo` 精确匹配。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { calculateCatchDifficulty } from './calculator.ts'

const OFFICIAL_TOLERANCE = 1e-5

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('diffcalc-test nomod：maxCombo 精确匹配（Fruit+Droplet 计数，转盘/香蕉零贡献），星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const attrs = await calculateCatchDifficulty(beatmap, [])
  assert.equal(attrs.maxCombo, 127)
  assert.ok(Math.abs(attrs.starRating - 4.039861734717169) < OFFICIAL_TOLERANCE, `starRating=${attrs.starRating}`)
})

test('diffcalc-test DT：maxCombo 不受速率影响，星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const attrs = await calculateCatchDifficulty(beatmap, ['DT'])
  assert.equal(attrs.maxCombo, 127)
  assert.ok(Math.abs(attrs.starRating - 5.1527173897800873) < OFFICIAL_TOLERANCE, `starRating=${attrs.starRating}`)
})
