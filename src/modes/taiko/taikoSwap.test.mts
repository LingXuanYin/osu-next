// `src/modes/taiko/taikoSwap.ts` 与 SW、CS 在 `TaikoRuleset`（`ModeRuleset` 接缝）上的行为（22k）。
//
// 官方出处：TaikoModSwap.cs:26-35（`hit.Type = hit.Type == Centre ? Rim : Centre`，只对顶层 `Hit`）、Hit.cs:36-47、:55-71
// （改类型时同步采样）、TaikoStrongableHitObject.cs:66（大音符只看 hitfinish）、DrawableTaikoRuleset.cs:85-93 与 BeatmapInfoExtensions.cs:21
// （Constant Speed 的时间范围按 `60000 / 最常见拍长`）、ConstantScrollAlgorithm.cs:19-20。期望值手写。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { HitSample } from '../../beatmap/types.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { convertTaikoBeatmap, type TaikoDrumRollDef, type TaikoHitDef, type TaikoHitType, type TaikoSwellDef } from './convert.ts'
import { TaikoRuleset, type TaikoHitState } from './TaikoRuleset.ts'
import { applyTaikoSwap } from './taikoSwap.ts'

function sample(name: HitSample['name'], volume = 100): HitSample {
  return { name, normalSet: 'normal', additionSet: 'normal', index: 0, volume, filename: '' }
}

function hit(hitType: TaikoHitType, samples: HitSample[], time: number, isStrong = false): TaikoHitDef {
  return { kind: 'hit', time, hitType, isStrong, samples, scrollPxPerMs: 0.1 }
}

const drumRoll: TaikoDrumRollDef = { kind: 'drumroll', time: 500, endTime: 900, isStrong: false, ticks: [], samples: [], scrollPxPerMs: 0.1 }
const swell: TaikoSwellDef = { kind: 'swell', time: 2000, endTime: 2600, requiredHits: 10, samples: [], scrollPxPerMs: 0.1 }

test('SW：每个顶层咚变咔、咔变咚；采样跟着改（咚→咔加 hitclap，咔→咚去掉 hitclap 与 hitwhistle）；鼓卷与摇铃原样（TaikoModSwap.cs:26-35、Hit.cs:55-71）', () => {
  const objects = [
    hit('centre', [sample('hitnormal')], 1000),
    hit('rim', [sample('hitnormal'), sample('hitclap'), sample('hitwhistle'), sample('hitfinish')], 1500, true),
    drumRoll,
    swell,
  ]
  const out = applyTaikoSwap(objects)

  const [first, second, third, fourth] = out as [TaikoHitDef, TaikoHitDef, TaikoDrumRollDef, TaikoSwellDef]
  assert.equal(first.hitType, 'rim')
  assert.deepEqual(first.samples.map((s) => s.name), ['hitnormal', 'hitclap'])
  assert.equal(second.hitType, 'centre')
  assert.deepEqual(second.samples.map((s) => s.name), ['hitnormal', 'hitfinish'], 'hitclap、hitwhistle 去掉，hitfinish 留着')
  assert.equal(second.isStrong, true, '大音符只看 hitfinish，SW 不改它（TaikoStrongableHitObject.cs:66）')
  assert.equal(third, drumRoll)
  assert.equal(fourth, swell)
  // 不改入参。
  assert.equal((objects[0] as TaikoHitDef).hitType, 'centre')
})

test('SW：对两种类型各做一次，类型回到原样（互换是对合）', () => {
  const objects = [hit('centre', [sample('hitnormal')], 1000), hit('rim', [sample('hitnormal'), sample('hitclap')], 2000)]
  const twice = applyTaikoSwap(applyTaikoSwap(objects)) as TaikoHitDef[]
  assert.deepEqual(twice.map((h) => h.hitType), ['centre', 'rim'])
})

// ---- 经 TaikoRuleset ---------------------------------------------------------------------------------------------

function taikoBeatmap(hitObjectLines: string, timingLines = '0,500,4,1,1,100,1,0', sliderMultiplier = 1.4) {
  const text = `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${sliderMultiplier}
SliderTickRate:1

[TimingPoints]
${timingLines}

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

// 一个咚（无附加音）、一个咔（hitclap，soundType 8）。
const DON_AND_KAT = ['256,192,1000,1,0,0:0:0:0:', '256,192,2000,1,8,0:0:0:0:'].join('\n')

test('SW：游玩里咚的位置要按咔、咔的位置要按咚——原来的咚在 SW 下按咚键是错键（Miss），按咔键才是 Great', () => {
  const swapped = new TaikoRuleset()
  swapped.loadBeatmap(taikoBeatmap(DON_AND_KAT), { mods: ['SW'] })
  const states = swapped.objectStates as TaikoHitState[]
  assert.deepEqual(states.map((s) => s.hitType), ['rim', 'centre'])

  const plain = new TaikoRuleset()
  plain.loadBeatmap(taikoBeatmap(DON_AND_KAT), { mods: [] })
  assert.deepEqual((plain.objectStates as TaikoHitState[]).map((s) => s.hitType), ['centre', 'rim'])

  // 第一个物件在 SW 下是咔：按咔键（rimLeft）Great；不开 SW 同一个键位置是咚，按咔键是错键。
  swapped.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })
  assert.equal((swapped.objectStates[0] as TaikoHitState).result, HitResult.Great)
  plain.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })
  assert.notEqual((plain.objectStates[0] as TaikoHitState).result, HitResult.Great, '没有 SW 时第一个物件是咚，咔键不命中')
})

test('SW：不改物件个数与连击总数', () => {
  const swapped = new TaikoRuleset()
  swapped.loadBeatmap(taikoBeatmap(DON_AND_KAT), { mods: ['SW'] })
  const plain = new TaikoRuleset()
  plain.loadBeatmap(taikoBeatmap(DON_AND_KAT), { mods: [] })
  assert.equal(swapped.getScoreState().totalCount, plain.getScoreState().totalCount)
})

// ---- Constant Speed ----------------------------------------------------------------------------------------------

// 官方：Constant 下屏上速度 ∝ `BeatmapInfo.BPM × SliderMultiplier / 60`，`BPM = 60000 / 最常见拍长`（BeatmapInfoExtensions.cs:21），
// 换成本仓标度（`TAIKO_BASE_SCROLL_PX_PER_MS` = 0.1 ⇔ 官方 Multiplier 1）就是 `SM × 100 / 最常见拍长`。
// 谱面：拍长 500 从 0 到 3000（生效 3000），拍长 250 从 3000 到最后物件 9000（生效 6000）⇒ 最常见拍长 250（第一个时间点是 500）。
test('taiko CS：所有物件与小节线的滚速取 SM × 100 / 最常见拍长（不是第一个时间点的拍长），不受绿线影响（DrawableTaikoRuleset.cs:85-93）', () => {
  const timing = ['0,500,4,1,1,100,1,0', '3000,250,4,1,1,100,1,0', '5000,-50,4,1,1,100,0,0'].join('\n')
  const lines = ['256,192,1000,1,0,0:0:0:0:', '256,192,4000,1,0,0:0:0:0:', '256,192,6000,1,0,0:0:0:0:', '256,192,9000,1,0,0:0:0:0:'].join('\n')
  const beatmap = taikoBeatmap(lines, timing, 1.4)
  const constant = convertTaikoBeatmap(beatmap, { constantSpeed: true })
  const expected = (1.4 * 100) / 250
  for (const object of constant.objects) assert.equal(object.scrollPxPerMs, expected)
  for (const line of constant.barLines) assert.equal(line.scrollPxPerMs, expected)

  // 不开恒速：第 3 个物件在绿线 SV 2 之后，滚速与第一个不同（恒速确实改了东西）。
  const plain = convertTaikoBeatmap(beatmap, {})
  assert.notEqual(plain.objects[2]!.scrollPxPerMs, plain.objects[0]!.scrollPxPerMs)
})

test('taiko CS：经 TaikoRuleset，mods 含 CS 时物件的 scrollPxPerMs 全部相同；不含时按各自的绿线', () => {
  const timing = ['0,500,4,1,1,100,1,0', '2000,-50,4,1,1,100,0,0'].join('\n')
  const lines = ['256,192,1000,1,0,0:0:0:0:', '256,192,3000,1,0,0:0:0:0:'].join('\n')
  const withCs = new TaikoRuleset()
  withCs.loadBeatmap(taikoBeatmap(lines, timing), { mods: ['CS'] })
  const speeds = (withCs.objectStates as TaikoHitState[]).map((o) => o.scrollPxPerMs)
  assert.equal(speeds[0], speeds[1])

  const plain = new TaikoRuleset()
  plain.loadBeatmap(taikoBeatmap(lines, timing), { mods: [] })
  const plainSpeeds = (plain.objectStates as TaikoHitState[]).map((o) => o.scrollPxPerMs)
  assert.notEqual(plainSpeeds[0], plainSpeeds[1])
})

test('分数倍率（TaikoScoreMultiplierCalculator.cs:44、:46）：同一局全 Great，CS 是无 mod 的 0.9 倍，SW 与无 mod 相同', () => {
  const scoreOf = (mods: readonly string[], keyFor: (index: number) => 'centreLeft' | 'rimLeft'): number => {
    const ruleset = new TaikoRuleset()
    ruleset.loadBeatmap(taikoBeatmap(DON_AND_KAT), { mods })
    ruleset.applyInput({ type: 'press', action: keyFor(0), timeMs: 1000 })
    ruleset.applyInput({ type: 'press', action: keyFor(1), timeMs: 2000 })
    return ruleset.getScoreState().totalScore
  }
  const base = scoreOf([], (i) => (i === 0 ? 'centreLeft' : 'rimLeft'))
  assert.ok(base > 0)
  assert.equal(scoreOf(['CS'], (i) => (i === 0 ? 'centreLeft' : 'rimLeft')), Math.round(base * 0.9))
  assert.equal(scoreOf(['SW'], (i) => (i === 0 ? 'rimLeft' : 'centreLeft')), base)
})
