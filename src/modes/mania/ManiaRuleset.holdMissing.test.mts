// 81：`ManiaHoldState` 的「出问题的起点」——官方 `DrawableHoldNote.MissingStartTime`（pinned-b11b274d，`DrawableHoldNote.cs:222-230`）：
// 头判为非命中、身体判为 ComboBreak（`HasHoldBreak`，`DrawableHoldNoteBody.cs:10`）、尾判为非命中，三者里最先发生那次判定的 `Result.TimeAbsolute`
// （`JudgementResult.cs:55`：`min(RawTime, End + MaximumJudgementOffset)`；头上限 = Miss 窗，身体上限 0，尾上限 = Miss 窗 × 1.5）。
// 旧版皮肤的头、身、尾从这一刻起 60 ms 内染成 DarkGray（渲染见 `ManiaPlayfieldRenderer.holdMissingDim.test.mts`）。
// 数值手算：OD 5 的 Meh 窗 136.5、Miss 窗 173.5；尾被动判 Miss 的第一个整数毫秒帧 = 尾时刻 + 205（1.5 × 136.5 = 204.75）。
// 夹具：4K 第 2 列（x=192）一条长条 1400 → 1800。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, holdMissingStartMs, type ManiaHoldState } from './ManiaRuleset.ts'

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

const HOLD = '192,192,1400,128,0,1800:0:0:0:0:'
const holdAt = (ruleset: ManiaRuleset, index = 0): ManiaHoldState => ruleset.columnObjects[index] as ManiaHoldState

test('全程命中（头命中、按住、尾在窗内松手）：永远没有出问题的起点', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1390)
  rs.applyInput({ column: 1, action: 'press', timeMs: 1400 })
  rs.advance(1700)
  assert.equal(holdMissingStartMs(holdAt(rs)), null, '按住途中')
  rs.advance(1800)
  rs.applyInput({ column: 1, action: 'release', timeMs: 1800 })
  assert.equal(holdAt(rs).tailJudged, true, '夹具前提：尾已判')
  rs.advance(3000)
  assert.equal(holdMissingStartMs(holdAt(rs)), null, '结束之后')
})

test('头漏：判头 Miss 的那一帧起算（头时刻 + 偏移，偏移钳到 Miss 窗）；之后尾 / 身体的判定不改它', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1000)
  rs.advance(1536)
  assert.equal(holdAt(rs).headJudged, false, '1536 还在 Meh 窗（136.5）里')
  assert.equal(holdMissingStartMs(holdAt(rs)), null, '头判之前')
  rs.advance(1537)
  assert.equal(holdAt(rs).headJudged, true, '夹具前提：1537 头被动判 Miss')
  assert.equal(holdAt(rs).headMissedAtMs, 1537)
  assert.equal(holdMissingStartMs(holdAt(rs)), 1537)
  rs.advance(3000)
  assert.equal(holdAt(rs).tailJudged, true, '夹具前提：尾也判了')
  assert.equal(holdMissingStartMs(holdAt(rs)), 1537, '三者里最先的是头')
})

test('头漏：一次跳得很远，头的时刻钳到 Miss 窗（官方 TimeAbsolute 的上限）', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1000)
  rs.advance(1700)
  assert.equal(holdAt(rs).headMissedAtMs, 1400 + 173.5)
})

test('提前松手：身体断的时刻是松手那一刻（身体上限 0，早于尾时刻不钳）；之后尾被动判 Miss 不改它', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1390)
  rs.applyInput({ column: 1, action: 'press', timeMs: 1400 })
  rs.advance(1490)
  assert.equal(holdMissingStartMs(holdAt(rs)), null, '松手之前')
  rs.applyInput({ column: 1, action: 'release', timeMs: 1500 })
  assert.equal(holdAt(rs).bodyBroken, true, '夹具前提：早松手身体断')
  assert.equal(holdAt(rs).tailJudged, false, '夹具前提：尾还没判')
  assert.equal(holdMissingStartMs(holdAt(rs)), 1500)
  rs.advance(2004)
  rs.advance(2005)
  assert.equal(holdAt(rs).tailMissedAtMs, 1800 + 205, '尾被动判 Miss 的第一个整数帧')
  assert.equal(holdMissingStartMs(holdAt(rs)), 1500, '三者里最先的是身体断')
})

test('尾漏（按住不放到尾过期）：身体断的时刻 = 尾时刻，早于尾判 Miss 的那一帧，取先发生的', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1390)
  rs.applyInput({ column: 1, action: 'press', timeMs: 1400 })
  rs.advance(2004)
  assert.equal(holdMissingStartMs(holdAt(rs)), null, '尾判 Miss 之前')
  rs.advance(2005)
  assert.equal(holdAt(rs).tailJudged, true, '夹具前提：2005 尾被动判 Miss')
  assert.equal(holdAt(rs).tailMissedAtMs, 2005)
  assert.equal(holdAt(rs).bodyBrokenAtMs, 1800)
  assert.equal(holdMissingStartMs(holdAt(rs)), 1800)
})

test('被后一个音符的命中强制 Miss：头、尾、身体三项都记按键那一刻，起点就是它', () => {
  const rs = rulesetOf(`${HOLD}\n192,192,1850,1,0,0:0:0:0:0:`)
  rs.advance(1840)
  rs.applyInput({ column: 1, action: 'press', timeMs: 1850 })
  const h = holdAt(rs)
  assert.equal(h.tailJudged, true, '夹具前提：长条被强制判掉')
  assert.equal(h.headMissedAtMs, 1400 + 173.5, '头：偏移 450 钳到 Miss 窗')
  assert.equal(h.bodyBrokenAtMs, 1800, '身体：判定时刻 1850 晚于尾时刻，上限 0 钳到 1800')
  assert.equal(holdMissingStartMs(h), 1573.5)
})

test('seek：倒到出问题之前，三项与起点全回 null；倒到之后、再前进回来，与直接播放一致', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1390)
  rs.applyInput({ column: 1, action: 'press', timeMs: 1400 })
  rs.applyInput({ column: 1, action: 'release', timeMs: 1500 })
  rs.advance(3000)
  assert.equal(holdMissingStartMs(holdAt(rs)), 1500)
  assert.notEqual(holdAt(rs).tailMissedAtMs, null)

  rs.seekTo(1650)
  assert.equal(holdAt(rs).tailMissedAtMs, null, '尾判定被撤销')
  assert.equal(holdMissingStartMs(holdAt(rs)), 1500, '早松手在 1650 之前，身体断还在')

  rs.seekTo(1450)
  const h = holdAt(rs)
  assert.equal(h.bodyBrokenAtMs, null)
  assert.equal(h.headMissedAtMs, null)
  assert.equal(h.tailMissedAtMs, null)
  assert.equal(holdMissingStartMs(h), null, '倒到松手之前，起点回 null')
})

test('seek：头漏之后倒回头判之前，起点回 null', () => {
  const rs = rulesetOf(HOLD)
  rs.advance(1000)
  rs.advance(1700)
  assert.equal(holdMissingStartMs(holdAt(rs)), 1573.5)
  rs.seekTo(1450)
  assert.equal(holdMissingStartMs(holdAt(rs)), null)
})
