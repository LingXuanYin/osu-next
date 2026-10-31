// 20d：taiko 难度的 effectiveScrollSpeedAt 直接读 effect 点（官方 TaikoDifficultyHitObject.cs:122-125：
// `globalSliderVelocity * EffectPointAt(startTime).ScrollSpeed * clockRate`）。绿线的 SV 在解析器写入处按
// EffectControlPoint.cs:22-26 夹到 [0.01, 10]。
//
// 为什么直接断言函数的值、而不是只看星级：实测（seg1 探针，合成 taiko 谱）星级对 scroll 在 [0.001, 1] 之间的变化
// 几乎不敏感，scroll 0.01 与 0.1 的星级差只有 1e-11 量级，远低于 22c/难度 golden 的 1e-5 容差。所以越界用例直接断言
// effectiveScrollSpeedAt 的返回值，它与 difficulty 点的夹紧（[0.1, 10]）不同，能分辨「读哪个点」。
// 星级只用于一条：同一个夹紧后的值，两张谱的星级逐位相同。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { calculateTaikoDifficulty } from './calculator.ts'
import { effectiveScrollSpeedAt } from './preprocessing.ts'

/** 红线 500ms（t=0），t=1000 放一条绿线，之后每 125ms 一个 Hit。绿线的 beatLength 决定原始 SV = 100 / -beatLength。 */
function taikoMapWithGreenLine(greenBeatLength: number): ReturnType<typeof parseBeatmap> {
  const notes: string[] = []
  for (let t = 0; t <= 6000; t += 125) {
    notes.push(`256,192,${t},1,${(t / 125) % 2 === 0 ? 0 : 2},0:0:0:0:`)
  }
  const text = `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0
1000,${greenBeatLength},4,1,0,100,0,0

[HitObjects]
${notes.join('\n')}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

test('20d：原始 SV 0.001（beatLength -100000）→ effectiveScrollSpeedAt 夹到 0.01（EffectControlPoint.cs:22-26 下限）', () => {
  assert.equal(effectiveScrollSpeedAt(taikoMapWithGreenLine(-100000), 1000), 0.01)
})

test('20d：原始 SV 0.05（beatLength -2000，在 [0.01, 0.1) 内）→ 保持 0.05，不是 difficulty 点的 0.1（读的是 effect 点）', () => {
  assert.equal(effectiveScrollSpeedAt(taikoMapWithGreenLine(-2000), 1000), 0.05)
})

test('20d：原始 SV 20（beatLength -5）→ effectiveScrollSpeedAt 夹到 10（上限）', () => {
  assert.equal(effectiveScrollSpeedAt(taikoMapWithGreenLine(-5), 1000), 10)
})

test('20d：原始 SV 1（beatLength -100）→ 保持 1', () => {
  assert.equal(effectiveScrollSpeedAt(taikoMapWithGreenLine(-100), 1000), 1)
})

test('20d：同一个夹紧后的值 → 两张谱的星级逐位相同（原始 SV 0.001 与 0.01 都夹到 0.01）', async () => {
  const a = await calculateTaikoDifficulty(taikoMapWithGreenLine(-100000), [])
  const b = await calculateTaikoDifficulty(taikoMapWithGreenLine(-10000), [])
  assert.equal(a.starRating, b.starRating)
  assert.equal(a.maxCombo, b.maxCombo)
})
