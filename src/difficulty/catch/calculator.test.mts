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
import { convertBeatmapToCatchObjects } from '../../modes/catch/convert.ts'
import { calculateCatchDifficulty } from './calculator.ts'
import { buildCatchBeatmapModel, type CatchPalpableObject } from './objectModel.ts'
import { buildCatchDifficultyHitObjects } from './preprocessing.ts'
import { evaluateMovementDifficultyOf } from './evaluators/movement.ts'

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

// 19i 段 C2（拔线 m1–m3）：movement 评估器的 float 步。场景全部取 f32 可精确表示的值，移动量由 buildCatchDifficultyHitObjects 自然算出：
//   A(0 ms, x200)、B(100 ms, x255.25，DistanceToHyperDash 8，无 hyperdash 目标)、C(180 ms, x174.5)；评估 C：
//   DistanceMoved(B) = +30.25、DistanceMoved(C) = -30.75，StrainTime(B) = 100、StrainTime(C) = 80，clockRate = 1。
// 期望值是按官方 MovementEvaluator.cs 的 float 步手算的：:37 `Math.Min(50, float) / 50` 与 :38 `Math.Min(70, float) / 70` 是 float 运算，
// :78 `(20 - DistanceToHyperDash) / 20` 也是 float。三个 fround 各自去掉后，结果分别偏 1.3e-10（m1）、6.7e-11（m2）、2.0e-10（m3），
// 所以容差取 1e-12：比最小的那一处（6.7e-11）小 60 倍以上，又远大于双精度重排的噪声。
test('movement：变向加成的 float 因子与擦边冲刺的 float 项逐步舍入，单次评估值等于官方 float 步（19i 段 C2）', () => {
  const objects: CatchPalpableObject[] = [
    { kind: 'fruit', startTime: 0, effectiveX: 200, hyperDashTarget: null, distanceToHyperDash: 0 },
    { kind: 'fruit', startTime: 100, effectiveX: 255.25, hyperDashTarget: null, distanceToHyperDash: 8 },
    { kind: 'fruit', startTime: 180, effectiveX: 174.5, hyperDashTarget: null, distanceToHyperDash: 0 },
  ]
  const hits = buildCatchDifficultyHitObjects(objects, 1, 41)
  assert.equal(hits[0]!.distanceMoved, 30.25)
  assert.equal(hits[1]!.distanceMoved, -30.75)
  const value = evaluateMovementDifficultyOf(hits[1]!)
  assert.ok(Math.abs(value - 0.013807008840335103) < 1e-12, `movement=${value}`)
})

// 19i 段 C2（拔线 m4）：CS > 5.5 的捕获宽度收缩（CatchDifficultyCalculator.cs:56、:59）是 float 链：
//   halfCatcherWidth = CalculateCatchWidth(cs=6) * 0.5f，再 *= 1 - (Math.Max(0, 6 - 5.5f) * 0.0625f)。
// 按这条 float 链算，CS 6 的结果是 35.57443618774414（f32）。少了最后一步的 fround 时得到的是双精度积 35.574437618255615，不是 float 值。
test('halfCatcherWidthForDifficulty（CS 6）：收缩因子这一步按 float 舍入，逐位等于官方 float 链（19i 段 C2）', () => {
  const text = readFileSync(fileURLToPath(new URL('../../mods/fixtures/catch-conversion/hardrock-f32-superdash.osu', import.meta.url)), 'utf8')
  const { halfCatcherWidthForDifficulty } = buildCatchBeatmapModel(parseBeatmap(text, { onWarning: () => {} }))
  assert.equal(halfCatcherWidthForDifficulty, 35.57443618774414)
})

// 19i 段 C2（拔线 m9）：juice 嵌套物件的 X 在难度侧是 `clampX(juiceStreamEffectiveX + p.x)`（JuiceStream.cs:123、:134，两个 float 相加）。
// 转谱侧 `convertBeatmapToCatchObjects` 的同一个量已由 oraclePlayable 逐个精确比对官方，这里要求两边逐位相等。
// 星级的 1e-5 容差对这一个 ulp 不敏感，所以用这道交叉比对来抓它。
test('juice 嵌套 X（19i 段 C2）：难度侧 buildCatchBeatmapModel 与转谱侧 convertBeatmapToCatchObjects 的果实/水滴 X 逐位相等', () => {
  const files = ['./fixtures/diffcalc-test.osu', '../../mods/fixtures/catch-conversion/hardrock-f32-tiny-t4.osu']
  let compared = 0
  for (const rel of files) {
    const beatmap = parseBeatmap(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'), { onWarning: () => {} })
    const converted = convertBeatmapToCatchObjects(beatmap, {}).objects.filter((o) => o.kind === 'fruit' || o.kind === 'droplet')
    for (const m of buildCatchBeatmapModel(beatmap).objects) {
      const matches = converted.filter((o) => o.kind === m.kind && Math.abs(o.time - m.startTime) < 1e-6)
      assert.equal(matches.length, 1, `${rel}：${m.kind}@${m.startTime} 在转谱侧应恰有一个对应物件`)
      assert.equal(matches[0]!.x, m.effectiveX, `${rel}：${m.kind}@${m.startTime} 的 X`)
      compared++
    }
  }
  assert.ok(compared > 0, '应至少比对一个嵌套物件')
})
