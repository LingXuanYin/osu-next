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
