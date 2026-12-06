// #158：Rotten Fruits（RF）的星级。官方 `CatchModRottenFruits` 是 `IApplicableToBeatmap`（tag 2026.1204.0-tachyon，`CatchModRottenFruits.cs:34-40`、`:104-118`）：
// 难度计算取的可玩谱面（`DifficultyCalculator` → `WorkingBeatmap.GetPlayableBeatmap`，`IApplicableToBeatmap` 在 `WorkingBeatmap.cs:345` 施加）里，
// 每个可接物件（含嵌套）`HyperDashTarget = null`、`DistanceToHyperDash = 206`。难度侧读这两项的只有两处：
//   · `CatchDifficultyHitObject.cs:93`：上一个物件是冲刺时，接盘位置直接对准这一个；
//   · `MovementEvaluator.cs:73-78`：上一个物件的 `DistanceToHyperDash <= 20` 时的擦边冲刺加成。
// 206 > 20，所以 RF 下两处都不生效。没有官方星级可对（本仓的 oracle 钉在没有 RF 的官方版本，见 `oracle.test.mts`）；
// 这里钉的是由上面两条推出来的性质：既没有冲刺也没有擦边的谱，星级不变；只有擦边、没有冲刺的谱，星级严格变小（擦边加成只会放大移动量）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { calculateCatchDifficulty } from './calculator.ts'
import { buildCatchBeatmapModel } from './objectModel.ts'

/** 16 个果实在 x = 56 与 x = 456 之间来回，相隔 `intervalMs`（CS 4、AR 8）。350 ms 时每一跳的 `DistanceToHyperDash` 约 6.7（擦边、不冲刺），500 ms 时远大于 20。 */
function zigzag(intervalMs: number) {
  const objects = Array.from({ length: 16 }, (_, i) => `${i % 2 === 0 ? 56 : 456},192,${1000 + i * intervalMs},1,0,0:0:0:0:`)
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 2

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:8
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,0,0,50,1,0

[HitObjects]
${objects.join('\n')}
`,
    { onWarning: () => {} },
  )
}

test('既不冲刺也不擦边的谱：RF 的星级与 nomod 逐位相同', async () => {
  const beatmap = zigzag(500)
  const { objects } = buildCatchBeatmapModel(beatmap)
  assert.ok(objects.every((o) => o.hyperDashTarget === null), '前提：没有冲刺')
  assert.ok(objects.slice(0, -1).every((o) => o.distanceToHyperDash > 20), '前提：没有擦边（最后一个物件没有下一个，不参与）')
  const nomod = await calculateCatchDifficulty(beatmap, [])
  const rf = await calculateCatchDifficulty(beatmap, ['RF'])
  assert.equal(rf.starRating, nomod.starRating)
  assert.equal(rf.maxCombo, nomod.maxCombo)
})

test('只擦边、不冲刺的谱：RF 去掉擦边加成，星级严格变小，连击数不变', async () => {
  const beatmap = zigzag(350)
  const { objects } = buildCatchBeatmapModel(beatmap)
  assert.ok(objects.every((o) => o.hyperDashTarget === null), '前提：没有冲刺')
  assert.ok(objects.slice(0, -1).every((o) => o.distanceToHyperDash <= 20), '前提：每一跳都擦边')
  const nomod = await calculateCatchDifficulty(beatmap, [])
  const rf = await calculateCatchDifficulty(beatmap, ['RF'])
  assert.ok(rf.starRating < nomod.starRating, `RF ${rf.starRating} < nomod ${nomod.starRating}`)
  assert.equal(rf.maxCombo, nomod.maxCombo)
})

test('ppy 的 diffcalc-test（有冲刺）：RF 的星级与 nomod 不同，连击数不变（127）；不改写传进来的原谱', async () => {
  const text = readFileSync(fileURLToPath(new URL('./fixtures/diffcalc-test.osu', import.meta.url)), 'utf8')
  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  const before = JSON.stringify(beatmap.hitObjects)
  const nomod = await calculateCatchDifficulty(beatmap, [])
  const rf = await calculateCatchDifficulty(beatmap, ['RF'])
  assert.notEqual(rf.starRating, nomod.starRating)
  assert.equal(rf.maxCombo, 127)
  assert.equal(JSON.stringify(beatmap.hitObjects), before)
  assert.equal((await calculateCatchDifficulty(beatmap, [])).starRating, nomod.starRating, 'RF 的计算不影响之后的 nomod')
})
