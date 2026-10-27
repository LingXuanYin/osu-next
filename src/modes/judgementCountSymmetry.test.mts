// 20e 第一阶段（票面要做 6）：四个 ruleset 各用一份覆盖全部物件类型的夹具，三种输入（全中、全不按、交错），
// 判完之后 `scoreResultCounts` 之和（x）与 `maximumResultCounts` 之和（y）必须相等——结算页「判定次数 x / y」
// （46e 票面裁定 11）。失败用 `loadBeatmap` 的 `failVeto: () => false`（仓库已有的不触发失败的办法，NoFail 等价物；
// ruleset 本身不接 NF 的失败逻辑）。输入走 `ReplayPlayer` 与 `generateAutoplayFrames`，与游玩同一条喂入路径。
// 只比较总数：逐档的 x 与 y 本来就不同（y 是全中模拟，x 含真实发生的断体、失误等档次）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import type { ModeRuleset } from './types.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'
import { generateAutoplayFrames } from '../replay/autoplay/index.ts'
import { ReplayPlayer } from '../replay/player.ts'

// 每个模式一份手写夹具，覆盖该模式的全部物件类型（osu：圆圈、滑条、转盘；taiko：咚/咔/强击、鼓卷、swell；
// catch：果实、果汁流（滑条）、香蕉雨（转盘）；mania：单键、长条）。
const HIT_OBJECTS: Record<RulesetId, string> = {
  osu: [
    '256,192,1000,1,0,0:0:0:0:',
    '100,100,2000,2,0,L|200:100,1,200,2|0,0:0|0:0,0:0:0:0:',
    '256,192,4000,12,0,6000,0:0:0:0:',
    '100,100,7000,1,0,0:0:0:0:',
  ].join('\n'),
  taiko: [
    '256,192,1000,1,0,0:0:0:0:',
    '256,192,1500,1,4,0:0:0:0:',
    '256,192,2000,2,0,L|300:192,1,300,2|0,0:0|0:0,0:0:0:0:',
    '256,192,4000,12,0,5000,0:0:0:0:',
    '256,192,5500,1,2,0:0:0:0:',
  ].join('\n'),
  catch: [
    '100,192,1000,1,0,0:0:0:0:',
    '200,192,2000,2,0,L|300:192,1,400,2|0,0:0|0:0,0:0:0:0:',
    '256,192,4000,12,0,6000,0:0:0:0:',
    '300,192,7000,1,0,0:0:0:0:',
  ].join('\n'),
  mania: ['64,192,1000,1,0,0:0:0:0:', '192,192,1500,128,0,2000:0:0:0:0:', '320,192,3000,128,0,3600:0:0:0:0:'].join('\n'),
}

function beatmapFor(mode: RulesetId): Beatmap {
  const text = `osu file format v14

[General]
Mode: ${{ osu: 0, taiko: 1, catch: 2, mania: 3 }[mode]}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${HIT_OBJECTS[mode]}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

function makeRuleset(mode: RulesetId): ModeRuleset {
  switch (mode) {
    case 'osu':
      return new OsuRuleset()
    case 'taiko':
      return new TaikoRuleset()
    case 'catch':
      return new CatchRuleset()
    case 'mania':
      return new ManiaRuleset()
  }
}

type Frame = { timeMs: number; action: unknown }
type Pattern = 'allHit' | 'noneHit' | 'interleaved'

/** 三种输入：全中 = 自动游玩的全部帧；全不按 = 没有帧；交错 = 只保留按物件起始时刻排序后偶数序号物件的帧。 */
function framesFor(mode: RulesetId, bm: Beatmap, pattern: Pattern): Frame[] {
  if (pattern === 'noneHit') return []
  const generator = makeRuleset(mode)
  generator.loadBeatmap(bm)
  const all = generateAutoplayFrames(mode, generator) as Frame[]
  if (pattern === 'allHit') return all
  const starts = bm.hitObjects.map((o) => o.time)
  return all.filter((f) => {
    let index = -1
    for (let i = 0; i < starts.length && starts[i]! <= f.timeMs; i++) index = i
    return index >= 0 && index % 2 === 0
  })
}

function endOf(bm: Beatmap): number {
  let end = 0
  for (const o of bm.hitObjects) end = Math.max(end, (o as { endTime?: number }).endTime ?? o.time)
  return end + 2000
}

const sum = (m: ReadonlyMap<number, number>) => [...m.values()].reduce((a, b) => a + b, 0)

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  for (const pattern of ['allHit', 'noneHit', 'interleaved'] as const) {
    test(`判定次数对称（${mode}，${pattern}）：判完时 scoreResultCounts 之和 = maximumResultCounts 之和`, () => {
      const bm = beatmapFor(mode)
      const frames = framesFor(mode, bm, pattern)
      const ruleset = makeRuleset(mode)
      ruleset.loadBeatmap(bm, { failVeto: () => false })
      const player = new ReplayPlayer(frames, (action) => ruleset.applyInput(action))
      const end = endOf(bm)
      for (let t = 0; t <= end; t += 8) player.advanceTo(ruleset, t)
      ruleset.advance(end)

      const state = ruleset.getScoreState()
      assert.equal(ruleset.isComplete(), true, '判完')
      assert.equal(state.hasFailed, false, '失败被 failVeto 挡住，判定不被提前截断')
      assert.equal(sum(state.scoreResultCounts), sum(state.maximumResultCounts), `x = ${sum(state.scoreResultCounts)}，y = ${sum(state.maximumResultCounts)}`)
    })
  }
}
