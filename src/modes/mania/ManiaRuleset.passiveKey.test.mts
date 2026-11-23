// 334：同款问题在 mania 的被动路径。嵌套长条：外长条（整数尾 1000）先开始；内长条（分数尾 900.4）后开始、更早结束。
// 尾的规范时刻是尾时刻加上 1.5 倍尾窗，内长条的尾规范时刻更早；它的键 `tailTime + (T - tailTime)` 在 T 上方 1 ulp 时，
// 外长条的尾（键恰为 T、规范时刻更晚）先入栈，内长条的尾就倒序。被动到期的尾、身体与长条本身都取检测时刻 T。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { JudgementStack } from '../judgementStack.ts'

const HEAD = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
`

const OBJECTS = '64,192,500,128,0,1000:0:0:0:0:\n192,192,600,128,0,900.4:0:0:0:0:'
const T = 2001.2

function load(): ManiaRuleset {
  const r = new ManiaRuleset()
  r.loadBeatmap(parseBeatmap(`${HEAD}${OBJECTS}\n`, { onWarning: () => {} }))
  return r
}

function assertAllKeysAt(r: ManiaRuleset, at: number): void {
  const stack = (r as unknown as { judgementStack: JudgementStack }).judgementStack
  assert.ok(stack.length > 0, '应有判定入栈')
  for (let i = 0; i < stack.length; i++) {
    assert.equal(stack.at(i)!.judgedAtMs, at, `判定栈第 ${i} 条的记账键应为检测时刻 ${at}`)
  }
}

test('334：mania 嵌套长条（内尾为分数时刻）：一次大跳不抛，所有被动判定的记账键都是检测时刻', () => {
  assert.notEqual(900.4 + (T - 900.4), T, '前置条件：这组数的 `tail + (T - tail)` 与 T 不等，否则测不到舍入')
  const r = load()
  assert.doesNotThrow(() => r.advance(T), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(r, T)
})

test('334：同一组夹具，输入扫除（释放第 0 列，先经 sweepPassiveBefore）不抛，记账键是输入时刻', () => {
  const r = load()
  assert.doesNotThrow(() => r.applyInput({ column: 0, action: 'release', timeMs: T }), '输入扫除不应该抛')
  assertAllKeysAt(r, T)
})

// 334：外层长条（整数尾 1000）先开始；之后的点或长条头时刻为 1000.4，规范时刻比外层尾的规范时刻早，却在外层尾之后被调用。
// 它的键 `time + (T - time)` 在 T 上方 1 ulp 时，外层尾（键恰为 T）就倒序。被动的点与头都取检测时刻 T2。
const T2 = 2024.7
const TAP_AFTER_HOLD = '64,192,500,128,0,1000:0:0:0:0:\n192,192,1000.4,1,0,0:0:0:0:'
const HEAD_AFTER_HOLD = '64,192,500,128,0,1000:0:0:0:0:\n192,192,1000.4,128,0,1100:0:0:0:0:'

function loadWith(objects: string): ManiaRuleset {
  const r = new ManiaRuleset()
  r.loadBeatmap(parseBeatmap(`${HEAD}${objects}\n`, { onWarning: () => {} }))
  return r
}

test('334：mania 外层长条（整数尾）之后、分数时刻的点：一次大跳不抛，所有被动判定的记账键都是检测时刻', () => {
  assert.notEqual(1000.4 + (T2 - 1000.4), T2, '前置条件：这组数的 `time + (T - time)` 与 T 不等，否则测不到舍入')
  const r = loadWith(TAP_AFTER_HOLD)
  assert.doesNotThrow(() => r.advance(T2), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(r, T2)
})

test('334：同一组夹具（点），输入扫除（释放第 3 列，先经 sweepPassiveBefore）不抛，记账键是输入时刻', () => {
  const r = loadWith(TAP_AFTER_HOLD)
  assert.doesNotThrow(() => r.applyInput({ column: 3, action: 'release', timeMs: T2 }), '输入扫除不应该抛')
  assertAllKeysAt(r, T2)
})

test('334：mania 外层长条（整数尾）之后、分数时刻的长条头：一次大跳不抛，所有被动判定的记账键都是检测时刻', () => {
  const r = loadWith(HEAD_AFTER_HOLD)
  assert.doesNotThrow(() => r.advance(T2), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(r, T2)
})
