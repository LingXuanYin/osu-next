// 48h：长条「开始之后第一次结束按住的时刻」（`ManiaHoldState.droppedHoldAtMs`），渲染器据它冻结长条头（`holdNoteSpan.ts`）。
// 官方 `HoldNoteJudgementResult.DroppedHoldAfter(StartTime)`（`osu.Game.Rulesets.Mania/Judgements/HoldNoteJudgementResult.cs:30-39`）：
// 按住状态的记录里有一条「时刻 ≥ 开始时刻、不再按住」就为真。记录来自 `ReportHoldState`：松手（`DrawableHoldNote.cs:359`）、
// 判定落定（`:292`、`:301`）。开始之前的松手不算；之后再按住也不撤销（只问有没有）。倒回时记录按时刻弹出（`:20-26`）。
// 期望值手写：OD 5 的 meh 窗 136.5（`hitWindows.test.mts`），长条 1000 → 2000、列 0。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, type ManiaHoldState } from './ManiaRuleset.ts'

function rulesetWithHold(): { ruleset: ManiaRuleset; hold: () => ManiaHoldState } {
  const text = `osu file format v14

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
64,192,1000,128,0,2000:0:0:0:0:
448,192,9000,1,0,0:0:0:0:
`
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }))
  return { ruleset, hold: () => ruleset.columnObjects[0] as ManiaHoldState }
}

function step(ruleset: ManiaRuleset, kind: 'advance' | 'press' | 'release', t: number): void {
  if (kind === 'advance') ruleset.advance(t)
  else ruleset.applyInput({ column: 0, action: kind, timeMs: t })
}

test('没按过：一直是 null（判定落定时本来就没按住，不算松手）', () => {
  const { ruleset, hold } = rulesetWithHold()
  assert.equal(hold().droppedHoldAtMs, null)
  for (const t of [900, 1200, 2500]) step(ruleset, 'advance', t)
  assert.equal(hold().tailJudged, true, '夹具前提：尾已被动判完')
  assert.equal(hold().droppedHoldAtMs, null)
})

test('开始之后松手：记下松手时刻；之后再按住、再松手都不改它', () => {
  const { ruleset, hold } = rulesetWithHold()
  step(ruleset, 'advance', 990)
  step(ruleset, 'press', 1000)
  step(ruleset, 'advance', 1400)
  assert.equal(hold().droppedHoldAtMs, null, '按住中')
  step(ruleset, 'release', 1500)
  assert.equal(hold().droppedHoldAtMs, 1500)
  step(ruleset, 'press', 1600)
  assert.equal(hold().isHolding, true, '夹具前提：续按成功')
  step(ruleset, 'release', 1700)
  assert.equal(hold().droppedHoldAtMs, 1500, '第一次的时刻不变')
})

test('开始之前的松手不算（提前按、提前松）；开始之后的那次才算', () => {
  const { ruleset, hold } = rulesetWithHold()
  step(ruleset, 'advance', 940)
  step(ruleset, 'press', 950)
  step(ruleset, 'release', 980)
  assert.equal(hold().headJudged, true, '夹具前提：头在 950 判了')
  step(ruleset, 'advance', 1100)
  assert.equal(hold().droppedHoldAtMs, null, '980 < 开始时刻 1000')
  step(ruleset, 'press', 1200)
  step(ruleset, 'release', 1300)
  assert.equal(hold().droppedHoldAtMs, 1300)
})

test('按到尾松手（尾命中）：松手时刻；按过了尾的窗口还没松（尾被动判 Miss）：判定落定那一刻', () => {
  const a = rulesetWithHold()
  step(a.ruleset, 'advance', 990)
  step(a.ruleset, 'press', 1000)
  step(a.ruleset, 'advance', 1990)
  step(a.ruleset, 'release', 2000)
  assert.equal(a.hold().tailJudged, true)
  assert.equal(a.hold().droppedHoldAtMs, 2000)

  const b = rulesetWithHold()
  step(b.ruleset, 'advance', 990)
  step(b.ruleset, 'press', 1000)
  step(b.ruleset, 'advance', 1990)
  // 尾的被动到期：偏移 / 1.5 超出 meh 窗 → 2000 + 136.5 × 1.5 = 2204.75 之后的第一帧（2300）判 Miss，同一刻结束按住（`DrawableHoldNote.cs:292`）。
  step(b.ruleset, 'advance', 2300)
  assert.equal(b.hold().tailJudged, true)
  assert.equal(b.hold().isHolding, false)
  assert.equal(b.hold().droppedHoldAtMs, 2300)
})

test('倒回到松手之前：清掉（这次松手属于未来）；倒回到松手之后：保留', () => {
  const { ruleset, hold } = rulesetWithHold()
  step(ruleset, 'advance', 990)
  step(ruleset, 'press', 1000)
  step(ruleset, 'advance', 1400)
  step(ruleset, 'release', 1500)
  step(ruleset, 'advance', 1600)
  ruleset.seekTo(1550)
  assert.equal(hold().droppedHoldAtMs, 1500, '1550 仍在松手之后')
  ruleset.seekTo(1400)
  assert.equal(hold().droppedHoldAtMs, null)
  assert.equal(hold().isHolding, true, '倒回到按住中')
})
