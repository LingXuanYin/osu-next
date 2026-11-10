// 22b 号票验收条件 1：四模式各取一张 demo 谱面，开 DT/HR/HD/EZ/HT（按各模式官方覆盖）打同一组
// autoplay，总分（绝对值）等于「nomod 总分 × 11 号票 golden 表里对应的倍率」。
//
// 倍率数值全部照抄 `src/scoring/modScoreMultiplier.test.mts`（11 号票 golden，只认那份，不自己
// 再算一遍）；mania 的 DT/HR/HD 官方恒 1.0x（"mania 唯一没有对这些做倍率调整的模式"，
// `modScoreMultiplier.ts` 类头注释），本文件因此只对 mania 断言 EZ/HT（唯二真的改变倍率的两个），
// DT/HR/HD 仍然驱动一次、断言比值恰为 1（证明接线没有引入错误缩放，不是"怎么错都是绿"的弱断言——
// 若 `ManiaScoreMultiplierCalculator` 被错误接成任何非 1 的表，这条会先红）。
//
// 用 autoplay（而不是手工敲精确命中）驱动，是因为验收条件原文要求"打同一组 autoplay"——
// `generate*AutoplayFrames` 读的是 `loadBeatmap()` 之后 ruleset 自己算出的物件坐标/列号/时刻，
// 天然适配 HR 改变的 CS/AR/OD/x 坐标，不需要为每个 mod 各自手算命中点。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'
import { roundHalfToEven } from '../scoring/mathUtils.ts'
import { ReplayPlayer } from '../replay/player.ts'
import { generateAutoplayFrames } from '../replay/autoplay/index.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'
import type { ModeRuleset } from './types.ts'
import type { RulesetId } from '../beatmap/types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

const OSU_TEXT = `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
100,100,1000,5,0,0:0:0:0:
300,100,1500,1,0,0:0:0:0:
500,100,2000,1,0,0:0:0:0:
`

const TAIKO_TEXT = `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1000,1,0,0:0:0:0:
256,192,1500,1,0,0:0:0:0:
256,192,2000,1,0,0:0:0:0:
`

const CATCH_TEXT = `osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
100,100,1000,5,0,0:0:0:0:
300,100,1500,1,0,0:0:0:0:
500,100,2000,1,0,0:0:0:0:
`

const MANIA_TEXT = `osu file format v14

[General]
Mode: 3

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
64,192,1000,1,0,0:0:0:0:
192,192,1500,1,0,0:0:0:0:
320,192,2000,1,0,0:0:0:0:
`

function buildRuleset(mode: RulesetId): ModeRuleset {
  switch (mode) {
    case 'osu':
      return new OsuRuleset()
    case 'taiko':
      return new TaikoRuleset()
    case 'catch':
      return new CatchRuleset()
    case 'mania':
      return new ManiaRuleset()
    default:
      throw new Error(`no ruleset for mode "${String(mode)}"`)
  }
}

/** 加载谱面（按 mods 烤过一次）、生成 autoplay、驱动到打完，返回 `getScoreState().totalScore`。 */
function playAutoplayTotalScore(mode: RulesetId, rawText: string, mods: readonly string[], modSettings?: SelectedModSettings): number {
  const rawBeatmap = parseBeatmap(rawText, { onWarning: () => {} })
  const playedBeatmap = applyModsToBeatmap(rawBeatmap, mods)
  const ruleset = buildRuleset(mode)
  ruleset.loadBeatmap(playedBeatmap, { mods, rawDifficulty: rawBeatmap.difficulty, modSettings })

  const frames = generateAutoplayFrames(mode, ruleset)
  const player = new ReplayPlayer(frames, ruleset.applyInput.bind(ruleset))
  const lastFrameMs = frames.length > 0 ? frames[frames.length - 1]!.timeMs : 0
  player.advanceTo(ruleset, lastFrameMs + 5000)

  assert.equal(ruleset.isComplete(), true, `${mode} mods=${mods.join('+')}：autoplay 结束后应打完整局`)
  return ruleset.getScoreState().totalScore
}

interface ModeCase {
  readonly mode: RulesetId
  readonly text: string
  /** [acronym, 期望倍率（取自 modScoreMultiplier.test.mts 同一份 golden，默认设置）] */
  readonly mods: readonly [string, number][]
}

const CASES: readonly ModeCase[] = [
  {
    mode: 'osu',
    text: OSU_TEXT,
    mods: [
      ['DT', 1.23],
      ['HR', 1.09],
      ['HD', 1.04],
      ['EZ', 0.8],
      ['HT', 0.55],
    ],
  },
  {
    mode: 'taiko',
    text: TAIKO_TEXT,
    mods: [
      ['DT', 1.1],
      ['HR', 1.06],
      ['HD', 1.06],
      ['EZ', 0.5],
      ['HT', 0.3],
    ],
  },
  {
    mode: 'catch',
    text: CATCH_TEXT,
    mods: [
      ['DT', 1.1],
      ['HR', 1.12],
      ['HD', 1.06],
      ['EZ', 0.5],
      ['HT', 0.3],
    ],
  },
  {
    mode: 'mania',
    text: MANIA_TEXT,
    mods: [
      ['DT', 1], // 官方恒 1.0x——见文件头注释
      ['HR', 1],
      ['HD', 1],
      ['EZ', 0.5],
      ['HT', 0.3],
    ],
  },
]

for (const { mode, text, mods } of CASES) {
  test(`${mode}：nomod autoplay 总分作基准`, () => {
    const total = playAutoplayTotalScore(mode, text, [])
    assert.ok(total > 0, `${mode} nomod 总分应该 > 0（否则下面的倍率比较没有意义）`)
  })

  for (const [acronym, multiplier] of mods) {
    test(`${mode} 开 ${acronym}：总分 = nomod 总分 × ${multiplier}`, () => {
      const nomodTotal = playAutoplayTotalScore(mode, text, [])
      const moddedTotal = playAutoplayTotalScore(mode, text, [acronym])
      const expected = roundHalfToEven(nomodTotal * multiplier)
      assert.equal(
        moddedTotal,
        expected,
        `${mode} ${acronym}：nomod=${nomodTotal} 期望=${expected}（×${multiplier}) 实际=${moddedTotal}`,
      )
    })
  }
}

// 22i：倍率读 loadBeatmap 传进来的设置值。HT 速率 0.5 的倍率按官方公式手算：
//   osu `OsuScoreMultiplierCalculatorV2.cs` halfTimeMultiplier：trunc(0.5 × 20) / 20 × 1.4 − 0.5 = 0.2；
//   taiko / catch / mania 的通用公式：0.6 + (trunc(0.5 × 10) / 10 − 1) = 0.1（`TaikoScoreMultiplierCalculator.cs` 等）。
const HT_HALF_SPEED: Readonly<Record<RulesetId, number>> = { osu: 0.2, taiko: 0.1, catch: 0.1, mania: 0.1 }
for (const { mode, text } of CASES) {
  test(`${mode} 开 HT、速率设成 0.5（22i）：总分 = nomod 总分 × ${HT_HALF_SPEED[mode]}`, () => {
    const nomodTotal = playAutoplayTotalScore(mode, text, [])
    const moddedTotal = playAutoplayTotalScore(mode, text, ['HT'], { HT: { speed_change: 0.5, adjust_pitch: false } })
    assert.equal(moddedTotal, roundHalfToEven(nomodTotal * HT_HALF_SPEED[mode]))
  })
}
