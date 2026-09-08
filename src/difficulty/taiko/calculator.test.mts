// taiko 难度计算器的验收测试，对照官方
// osu.Game.Rulesets.Taiko.Tests/TaikoDifficultyCalculatorTest.cs + osu.Game/Tests/Beatmaps/DifficultyCalculatorTest.cs
// （`git show pinned-b11b274d:<path>` 只读核对）逐条移植其中的 golden 用例（13 号票）。
//
// **容差策略**：官方 `DifficultyCalculatorTest.CHECK_PRECISION = 0.00001`（1e-5），`MaxCombo` 精确匹配。
//
// `diffcalc-test` 与 `diffcalc-test-strong` 两个夹具官方给的是**同一个** golden 星级/连击——两者的
// 区别只在于部分物件的 finish（strong）音效，而 Strong 只影响 `TaikoStrongJudgement`
// （`HitResult.LargeBonus`，不在 `AffectsCombo()` 枚举里）与打击音效，不进入任何难度 evaluator，
// 见 `objectModel.ts`/`calculator.ts` 头注释。两个夹具跑出同一个数字，本身就是这条结论的一次
// 结构性自检。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { calculateTaikoDifficulty } from './calculator.ts'

const OFFICIAL_TOLERANCE = 1e-5

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

for (const fixtureName of ['diffcalc-test', 'diffcalc-test-strong']) {
  test(`${fixtureName} nomod：maxCombo 精确匹配（仅 Hit 计数，DrumRoll/Swell 及其嵌套物件零贡献），星级落在官方 1e-5 容差内`, async () => {
    const beatmap = loadFixture(fixtureName)
    const attrs = await calculateTaikoDifficulty(beatmap, [])
    assert.equal(attrs.maxCombo, 200)
    assert.ok(Math.abs(attrs.starRating - 3.3190848563395079) < OFFICIAL_TOLERANCE, `starRating=${attrs.starRating}`)
  })

  test(`${fixtureName} DT：maxCombo 不受速率影响，星级落在官方 1e-5 容差内`, async () => {
    const beatmap = loadFixture(fixtureName)
    const attrs = await calculateTaikoDifficulty(beatmap, ['DT'])
    assert.equal(attrs.maxCombo, 200)
    assert.ok(Math.abs(attrs.starRating - 4.4551414906554987) < OFFICIAL_TOLERANCE, `starRating=${attrs.starRating}`)
  })
}
