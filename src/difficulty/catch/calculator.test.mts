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
import { buildCatchBeatmapModel } from './objectModel.ts'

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

// 19i 段 A2（D4d、E1）：难度侧 `initialiseHyperDash` 的 hyperDash 标记，精确比官方。星级不用来判这一项：D4d 只让
// distanceToNext 的 float 差变一个 ulp，星级对它的敏感度低于 1e-5（已核，星级比对杀不掉 D4d）；而这个见证没有官方星级作业。
// 官方值读自 `src/difficulty/fixtures/oracle/playable-catch.json`，job `src/mods/fixtures/catch-conversion/hardrock-f32-superdash.osu` []，
// `objects[0].hyperDash` = true、`objects[1].hyperDash` = false（官方 playable 作业的 hyperDash 标记）。hyperDash 是布尔值，没有容差。
test('超级冲刺的 hyperDash 标记（难度侧，19i 段 A2）：hardrock-f32-superdash.osu（osu 源，nomod）的果实 0（1000 ms）为 true、果实 1（1049 ms）为 false，与官方一致', () => {
  const text = readFileSync(fileURLToPath(new URL('../../mods/fixtures/catch-conversion/hardrock-f32-superdash.osu', import.meta.url)), 'utf8')
  const { objects } = buildCatchBeatmapModel(parseBeatmap(text, { onWarning: () => {} }))
  const fruit0 = objects.find((o) => o.kind === 'fruit' && Math.abs(o.startTime - 1000) < 1e-6)
  const fruit1 = objects.find((o) => o.kind === 'fruit' && Math.abs(o.startTime - 1049) < 1e-6)
  assert.ok(fruit0 && fruit1, '应有 1000 ms 与 1049 ms 的果实')
  assert.equal(fruit0.hyperDashTarget !== null, true)
  assert.equal(fruit1.hyperDashTarget !== null, false)
})
