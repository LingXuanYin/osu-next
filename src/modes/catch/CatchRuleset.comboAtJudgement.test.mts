// 19e 号票：`CatchObjectState.comboAtJudgement`（官方 `JudgementResult.ComboAtJudgement`，本次判定**之前**的
// 连击数；`ScoreProcessor.cs:241` 先赋值、`:250` 再 `Combo.Value++`，本仓 `scoreProcessor.ts:134` 同序）。
// 唯一消费方是 Argon 打击发光的竖条高度（`ArgonHitExplosion.cs:102`）。
//
// 钉定（leader 2026-10-05 批准条件）：init 为 null；判定后 = 判定前连击数（含漏接重置）；seek 回退撤销的
// 判定清回 null、未撤销的不动；重放后与首次逐个一致。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function catchBeatmap(hitObjectsBlock: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v128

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

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

/** 与 `CatchRuleset.seek.test.mts` 同款：按 1000/60ms 真实分步推进（单次大跳变不是"播放"）。 */
function playFrameByFrame(ruleset: CatchRuleset, fromMs: number, targetMs: number): void {
  const STEP_MS = 1000 / 60
  for (let t = fromMs; t < targetMs; t += STEP_MS) ruleset.advance(t)
  ruleset.advance(targetMs)
}

// 接盘不动（出生点 x=256）：x=256 的接住，x=500 的漏接（CS5 可捕获半宽约 48）。
const HIT_OBJECTS = [
  '256,200,1000,1,0,0:0:0:0:',
  '256,200,1500,1,0,0:0:0:0:',
  '500,200,2000,1,0,0:0:0:0:', // 漏接 ⇒ 连击重置
  '256,200,2500,1,0,0:0:0:0:',
  '256,200,3000,1,0,0:0:0:0:',
].join('\n')

test('comboAtJudgement：init 为 null；判定后为判定**前**的连击数（漏接本身记 2、之后从 0 重新数）', () => {
  const rs = new CatchRuleset()
  rs.loadBeatmap(catchBeatmap(HIT_OBJECTS))
  assert.deepStrictEqual(rs.objectStates.map((o) => o.comboAtJudgement), [null, null, null, null, null], 'init 全为 null')
  playFrameByFrame(rs, 0, 3500)
  assert.deepStrictEqual(rs.objectStates.map((o) => o.result), [HitResult.Great, HitResult.Great, HitResult.Miss, HitResult.Great, HitResult.Great], '前置条件：第 3 个漏接')
  assert.deepStrictEqual(rs.objectStates.map((o) => o.comboAtJudgement), [0, 1, 2, 0, 1])
})

test('comboAtJudgement：seek 回退撤销的判定清回 null，未撤销的不动；重放后与首次逐个一致', () => {
  const rs = new CatchRuleset()
  rs.loadBeatmap(catchBeatmap(HIT_OBJECTS))
  playFrameByFrame(rs, 0, 3500)
  const first = rs.objectStates.map((o) => o.comboAtJudgement)

  rs.seekTo(1700)
  assert.deepStrictEqual(
    rs.objectStates.map((o) => o.comboAtJudgement),
    [0, 1, null, null, null],
    '回退到 1700：1000/1500 的判定保留，其余撤销为 null',
  )
  assert.deepStrictEqual(rs.objectStates.map((o) => o.judged), [true, true, false, false, false])

  playFrameByFrame(rs, 1700, 3500)
  assert.deepStrictEqual(rs.objectStates.map((o) => o.comboAtJudgement), first, '重放后与首次一致')

  rs.seekTo(0)
  assert.deepStrictEqual(rs.objectStates.map((o) => o.comboAtJudgement), [null, null, null, null, null], '回退到 0：全部撤销')
  playFrameByFrame(rs, 0, 3500)
  assert.deepStrictEqual(rs.objectStates.map((o) => o.comboAtJudgement), first, '从 0 重放后与首次一致')
})
