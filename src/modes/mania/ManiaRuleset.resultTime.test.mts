// 77：`ManiaTapState.resultTimeMs` / `ManiaHoldState.resultTimeMs`——判定的时刻（官方 `Result.TimeAbsolute`，`JudgementResult.cs:55`：
// `min(RawTime, End + MaximumJudgementOffset)`），渲染器的淡出从它起算。
//   - 单点：输入或被动判定那一帧的时刻；被动 Miss 是判 Miss 的那一帧；note lock 强制 Miss 是触发它的那次按键的时刻；上限是 Miss 窗；
//   - 长条：长条本身得到结果的时刻 = 尾判定落定的时刻（松手、被动到期）或强制 Miss 的时刻；上限取尾的（`HoldNote.cs:94` → `TailNote.cs:23`：Miss 窗 × 1.5）；
//   - 判定被撤销（seek 回去）时清回 `null`，与判定栈一起走。
// 数值手算：OD 5 的 Miss 窗 173.5（hitWindows.test 里有）、Meh 窗 136.5；尾的上限 173.5 × 1.5 = 260.25。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, type ManiaHoldState, type ManiaTapState } from './ManiaRuleset.ts'
import { odToManiaHitWindows } from './hitWindows.ts'

const W = odToManiaHitWindows(5)

function rulesetOf(hitObjectLines: string): ManiaRuleset {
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
${hitObjectLines}
`
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }))
  return ruleset
}

const tapAt = (ruleset: ManiaRuleset, index: number): ManiaTapState => ruleset.columnObjects[index] as ManiaTapState
const holdAt = (ruleset: ManiaRuleset, index: number): ManiaHoldState => ruleset.columnObjects[index] as ManiaHoldState

test('单点：未判为 null；命中取按下的时刻（早按、晚按都是物件时刻 + 偏移）', () => {
  const ruleset = rulesetOf('64,192,1000,1,0,0:0:0:0:0:\n192,192,2000,1,0,0:0:0:0:0:')
  assert.equal(tapAt(ruleset, 0).resultTimeMs, null)
  ruleset.advance(950)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 970 })
  assert.equal(tapAt(ruleset, 0).resultTimeMs, 970, '早 30 ms')
  ruleset.advance(1980)
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 2040 })
  assert.equal(tapAt(ruleset, 1).resultTimeMs, 2040, '晚 40 ms')
})

test('单点被动 Miss：取判 Miss 那一帧的时刻；一次跳得很远时钳到 Miss 窗（官方 TimeAbsolute 的上限）', () => {
  const frames = rulesetOf('64,192,1000,1,0,0:0:0:0:0:')
  frames.advance(900)
  frames.advance(1136)
  assert.equal(tapAt(frames, 0).judged, false, '1136 还在 Meh 窗（136.5）里')
  frames.advance(1137)
  assert.equal(tapAt(frames, 0).judged, true)
  assert.equal(tapAt(frames, 0).resultTimeMs, 1137, '判 Miss 那一帧')

  const jump = rulesetOf('64,192,1000,1,0,0:0:0:0:0:')
  jump.advance(900)
  jump.advance(1500)
  assert.equal(tapAt(jump, 0).resultTimeMs, 1000 + W.miss, '一帧跳到 1500：钳到物件时刻 + Miss 窗')
})

test('note lock 强制 Miss：被强制的单点取触发它的那次按键的时刻', () => {
  const ruleset = rulesetOf('64,192,1000,1,0,0:0:0:0:0:\n64,192,1080,1,0,0:0:0:0:0:')
  ruleset.advance(1000)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1080 })
  assert.equal(tapAt(ruleset, 1).resultTimeMs, 1080, '按中的那个')
  assert.equal(tapAt(ruleset, 0).resultTimeMs, 1080, '被强制 Miss 的那个：按键时刻，不是它自己的 1000')
})

test('长条：尾命中取松手的时刻；晚松手同理；头命中、按住期间还是 null', () => {
  const ruleset = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  ruleset.advance(2240)
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 2250 })
  ruleset.advance(2500)
  assert.equal(holdAt(ruleset, 0).resultTimeMs, null, '按住期间长条还没得到结果')
  ruleset.applyInput({ column: 1, action: 'release', timeMs: 2640 })
  assert.equal(holdAt(ruleset, 0).tailJudged, true)
  assert.equal(holdAt(ruleset, 0).resultTimeMs, 2640)
})

test('长条被动到期：取尾判 Miss 那一帧；一次跳得很远时钳到尾的上限（Miss 窗 × 1.5）', () => {
  const frames = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  frames.advance(2100)
  frames.advance(2829)
  assert.equal(holdAt(frames, 0).tailJudged, false, '2829 < 2625 + 1.5 × 136.5')
  frames.advance(2830)
  assert.equal(holdAt(frames, 0).tailJudged, true)
  assert.equal(holdAt(frames, 0).resultTimeMs, 2830)

  const jump = rulesetOf('192,192,2250,128,0,2625:0:0:0:0:')
  jump.advance(2100)
  jump.advance(4000)
  assert.equal(holdAt(jump, 0).resultTimeMs, 2625 + W.miss * 1.5)
})

test('长条被强制 Miss：取触发它的那次按键的时刻', () => {
  const ruleset = rulesetOf('64,192,1000,128,0,1050:0:0:0:0:\n64,192,1080,1,0,0:0:0:0:0:')
  ruleset.advance(1000)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1080 })
  assert.equal(holdAt(ruleset, 0).tailJudged, true, '夹具前提：长条被强制判掉')
  assert.equal(holdAt(ruleset, 0).resultTimeMs, 1080)
})

test('往回 seek 到判定之前：判定撤销，resultTimeMs 清回 null；更早的判定不受影响', () => {
  const ruleset = rulesetOf('64,192,1000,1,0,0:0:0:0:0:\n192,192,2250,128,0,2625:0:0:0:0:')
  ruleset.advance(900)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(2240)
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 2250 })
  ruleset.applyInput({ column: 1, action: 'release', timeMs: 2625 })
  assert.equal(tapAt(ruleset, 0).resultTimeMs, 1000)
  assert.equal(holdAt(ruleset, 1).resultTimeMs, 2625)
  ruleset.seekTo(2600)
  assert.equal(tapAt(ruleset, 0).resultTimeMs, 1000, '1000 的判定仍在')
  assert.equal(holdAt(ruleset, 1).resultTimeMs, null, '尾判定被撤销')
  ruleset.seekTo(900)
  assert.equal(tapAt(ruleset, 0).resultTimeMs, null, '单点判定被撤销')
})
