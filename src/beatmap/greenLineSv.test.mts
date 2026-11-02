// 20d：绿线 SV（`.osu` 的 TimingPoints beatLength < 0）写进控制点的规则，经 `parseBeatmap` 验证。
//
// 官方出处（pinned-b11b274d；只读核对）：
//   - LegacyBeatmapDecoder.cs:492-493  speedMultiplier = beatLength < 0 ? 100 / -beatLength : 1（NaN 时为 1）
//   - LegacyBeatmapDecoder.cs:546-549  DifficultyControlPoint { SliderVelocity = speedMultiplier }，所有 ruleset
//   - LegacyBeatmapDecoder.cs:556-558  taiko(1)、mania(3) 才把 speedMultiplier 写进 EffectControlPoint.ScrollSpeed
//   - DifficultyControlPoint.cs:24-28  SliderVelocity 的 MinValue = 0.1、MaxValue = 10（设值时夹紧）
//   - EffectControlPoint.cs:22-26      ScrollSpeed 的 MinValue = 0.01、MaxValue = 10（设值时夹紧）
//
// 每个期望值都是手写的数字（由上面的公式算出），不从 src/ 的实现取值。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from './parser.ts'

/** 只放一个 [TimingPoints] 段，其余段给最少的合法内容。`mode` 为 undefined 时不写 Mode 行（缺省 osu）。 */
function beatmapWith(mode: number | undefined, timingLines: string): ReturnType<typeof parseBeatmap> {
  const modeLine = mode === undefined ? '' : `Mode: ${mode}\n`
  const text = `osu file format v14

[General]
${modeLine}
[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timingLines}

[HitObjects]
64,192,0,1,0,0:0:0:0:
64,192,4000,1,0,0:0:0:0:
`
  return parseBeatmap(text, { onWarning: () => {} })
}

// 同一时刻 t=1000 的 difficulty 点与 effect 点，都来自绿线行 `1000,<beatLength>,...`。
const greenAt1000 = (beatLength: number) => `0,500,4,1,0,100,1,0\n1000,${beatLength},4,1,0,100,0,0`

test('mania(3)：绿线 SV 0.5（beatLength -200）写进 effect 点 scrollSpeed = 0.5，difficulty 点 sliderVelocity = 0.5', () => {
  // 官方：speedMultiplier = 100 / 200 = 0.5（:493）；mania 写 effect（:557-558）；difficulty 点 0.5 在 [0.1,10] 内不夹（DifficultyControlPoint.cs:24-28）。
  const cp = beatmapWith(3, greenAt1000(-200)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 0.5)
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 0.5)
})

test('taiko(1)：绿线 SV 2（beatLength -50）写进 effect 点 scrollSpeed = 2', () => {
  // 官方：speedMultiplier = 100 / 50 = 2（:493）；taiko 写 effect（:557-558）。
  const cp = beatmapWith(1, greenAt1000(-50)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 2)
})

test('osu(0)：绿线 SV 2 不写进 effect 点，effect 点 scrollSpeed 保持 1（缺省）；difficulty 点照常为 2', () => {
  // 官方：onlineRulesetID 0 不满足 :557 的 if，ScrollSpeed 保持 EffectControlPoint.cs:22 的缺省 1。
  const cp = beatmapWith(0, greenAt1000(-50)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 1)
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 2)
})

test('catch(2)：绿线 SV 2 不写进 effect 点，effect 点 scrollSpeed 保持 1', () => {
  const cp = beatmapWith(2, greenAt1000(-50)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 1)
})

test('Mode 缺省（.osu 没有 Mode 行）：按 osu 处理，effect 点 scrollSpeed = 1', () => {
  // 官方 LegacyBeatmapDecoder.cs:198-204 ApplyLegacyDefaults 设 Ruleset = GetRuleset(0)（osu）；本仓 parser.ts createDefaultBeatmap 的 mode 缺省为 'osu'。
  const cp = beatmapWith(undefined, greenAt1000(-50)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 1)
})

test('mania：绿线 SV 越小于 0.01（beatLength -100000，原始 SV 0.001）→ effect 点夹到 0.01；difficulty 点夹到 0.1', () => {
  // 原始 SV = 100 / 100000 = 0.001。effect：clamp(0.001, 0.01, 10) = 0.01（EffectControlPoint.cs:22-26，写入处夹，:557-558）。
  // difficulty：clamp(0.001, 0.1, 10) = 0.1（DifficultyControlPoint.cs:24-28，写入处夹，:548）。
  const cp = beatmapWith(3, greenAt1000(-100000)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 0.01)
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 0.1)
})

test('mania：绿线 SV 越大于 10（beatLength -1，原始 SV 100）→ effect 点夹到 10', () => {
  // 原始 SV = 100 / 1 = 100。effect：clamp(100, 0.01, 10) = 10；difficulty：clamp(100, 0.1, 10) = 10。
  const cp = beatmapWith(3, greenAt1000(-1)).controlPoints
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 10)
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 10)
})

test('difficulty 点（20d 裁定 2）：原始 SV 0.05（beatLength -2000）→ 夹到 0.1；所有 ruleset 都夹', () => {
  // 原始 SV = 100 / 2000 = 0.05，在 [0.01, 0.1) 内：effect 点（mania）不夹到 0.1，保持 0.05；difficulty 点夹到 0.1。
  // 这条同时证明 difficulty 点的下限是 0.1 而不是 0.01。
  const difficultyOnly = beatmapWith(0, greenAt1000(-2000)).controlPoints
  assert.equal(difficultyOnly.difficultyPointAt(1000).sliderVelocity, 0.1)
  const mania = beatmapWith(3, greenAt1000(-2000)).controlPoints
  assert.equal(mania.difficultyPointAt(1000).sliderVelocity, 0.1)
  assert.equal(mania.effectPointAt(1000).scrollSpeed, 0.05)
})

test('difficulty 点（20d 裁定 2）：原始 SV 20（beatLength -5）→ 夹到 10', () => {
  // 原始 SV = 100 / 5 = 20 → clamp(20, 0.1, 10) = 10（DifficultyControlPoint.cs:24-28，:548）。
  const cp = beatmapWith(0, greenAt1000(-5)).controlPoints
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 10)
})

test('NaN 的绿线（beatLength NaN）：difficulty 点 sliderVelocity 仍为 1，generateTicks 为 false', () => {
  // 官方 :492 注释：NaN 时比较全为 false，speedMultiplier 为 1；:547 GenerateTicks = !NaN(beatLength) = false。
  // NaN 行的 effect 点 scrollSpeed 也是 1（红线/NaN 的 speedMultiplier 为 1，写进去也是 1）。
  const cp = beatmapWith(3, greenAt1000(Number.NaN)).controlPoints
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 1)
  assert.equal(cp.difficultyPointAt(1000).generateTicks, false)
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 1)
})

test('红线（beatLength 正）：difficulty 点 SV = 1，effect 点 scrollSpeed = 1（任何 ruleset）', () => {
  // 官方 :493：beatLength > 0 时 speedMultiplier = 1。
  const cp = beatmapWith(3, '0,500,4,1,0,100,1,0\n1000,500,4,1,0,100,1,0').controlPoints
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 1)
  assert.equal(cp.effectPointAt(1000).scrollSpeed, 1)
})
