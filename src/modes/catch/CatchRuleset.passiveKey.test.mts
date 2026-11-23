// 334：同款问题在 catch 的被动路径。catch 没有批，判定按物件顺序直接入栈；果子 1000.4 排在整数时刻的果子 1001 之前，
// 它的键 `o.time + (T - o.time)` 在 T 上方 1 ulp 时，后判的 1001（键恰为 T）就倒序。栈键改取检测时刻 `trackTimeMs`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import type { JudgementStack } from '../judgementStack.ts'

const HEAD = `osu file format v14

[General]
Mode: 2

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
`

const OBJECTS = '64,192,1000.4,1,0,0:0:0:0:\n192,192,1001,1,0,0:0:0:0:'
const T = 2024.7

test('334：catch 分数时刻的果子先于整数时刻的果子判定：一次大跳不抛，栈键都是检测时刻', () => {
  assert.notEqual(1000.4 + (T - 1000.4), T, '前置条件：这组数的 `o.time + (T - o.time)` 与 T 不等，否则测不到舍入')
  const r = new CatchRuleset()
  r.loadBeatmap(parseBeatmap(`${HEAD}${OBJECTS}\n`, { onWarning: () => {} }))
  assert.doesNotThrow(() => r.advance(T), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  const stack = (r as unknown as { judgementStack: JudgementStack }).judgementStack
  assert.equal(stack.length, 2, '两个果子都被判定入栈')
  for (let i = 0; i < stack.length; i++) {
    assert.equal(stack.at(i)!.judgedAtMs, T, `判定栈第 ${i} 条的记账键应为检测时刻 ${T}`)
  }
})

test('334：catch 推到 T 再推到更晚，回退到 T：两个被动判定（键恰为 T）都保留；再向前推进，与同样推进序列的计分一致', () => {
  const load = (): CatchRuleset => {
    const r = new CatchRuleset()
    r.loadBeatmap(parseBeatmap(`${HEAD}${OBJECTS}\n`, { onWarning: () => {} }))
    return r
  }
  // 参照用的推进序列与被测相同（两次 advance），被动判定的检测时刻才一致（都在 T 检测到）。
  const later = T + 1000
  const r = load()
  r.advance(T)
  r.advance(later)
  r.seekTo(T)
  const stack = (r as unknown as { judgementStack: JudgementStack }).judgementStack
  assert.equal(stack.length, 2, '回退到 T：两个被动判定都保留（键恰为 T，不大于 T，seekTo 的撤销不弹出它们）')
  for (let i = 0; i < stack.length; i++) {
    assert.equal(stack.at(i)!.judgedAtMs, T, `回退后判定栈第 ${i} 条的记账键仍为 ${T}`)
  }
  const atT = load()
  atT.advance(T)
  assert.deepEqual(r.getScoreState(), atT.getScoreState(), '回退到 T 的计分与只推到 T 的一致')
  r.advance(later)
  const ref = load()
  ref.advance(T)
  ref.advance(later)
  assert.deepEqual(r.getScoreState(), ref.getScoreState(), '回退后再前进，与同样推进序列的计分一致')
})
