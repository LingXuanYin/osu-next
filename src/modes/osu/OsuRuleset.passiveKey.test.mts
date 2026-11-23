// 334：同款问题在 osu 的被动路径（转盘、圆圈、滑条、转盘刻度）。被动判定的记账键取检测时刻，不取 `time + (T - time)`。
// 转盘在分数时刻 1000.4 结束，它的规范时刻就是结束时刻；晚于它的圆圈规范时刻更晚。转盘先判、键为 T；
// 减加舍入后转盘的键比 T 高 1 ulp 时，圆圈（键恰为 T）排在它之后就倒序入栈。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { JudgementStack } from '../judgementStack.ts'

const HEAD = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
`

const OBJECTS = '256,192,500,12,0,1000.4,0:0:0:0:\n256,192,1100,1,0,0:0:0:0:'
const T = 2024.7

function load(): OsuRuleset {
  const r = new OsuRuleset()
  r.loadBeatmap(parseBeatmap(`${HEAD}${OBJECTS}\n`, { onWarning: () => {} }))
  return r
}

function assertAllKeysAt(r: OsuRuleset, at: number): void {
  const stack = (r as unknown as { judgementStack: JudgementStack }).judgementStack
  assert.ok(stack.length >= 2, '转盘与圆圈两条被动判定都应入栈')
  for (let i = 0; i < stack.length; i++) {
    assert.equal(stack.at(i)!.judgedAtMs, at, `判定栈第 ${i} 条的记账键应为检测时刻 ${at}`)
  }
}

test('334：osu 转盘结束于分数时刻、圆圈晚于它：一次大跳不抛，所有被动判定的记账键都是检测时刻', () => {
  assert.notEqual(1000.4 + (T - 1000.4), T, '前置条件：这组数的 `end + (T - end)` 与 T 不等，否则测不到舍入')
  const r = load()
  assert.doesNotThrow(() => r.advance(T), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(r, T)
})

test('334：同一组夹具，输入扫除（osu 的任何输入先经 sweepPassiveBefore）不抛，记账键是输入时刻', () => {
  const r = load()
  assert.doesNotThrow(() => r.applyInput({ kind: 'move', timeMs: T, x: 256, y: 192 }), '输入扫除不应该抛')
  assertAllKeysAt(r, T)
})

// 334：随机构造出的转盘刻度抛错（转盘结束于分数时刻 1497.6，同批有圆圈与滑条；在 T = 2020.7 大跳即抛）。
const TICK_T = 2020.7
const TICK_OBJECTS = '256,192,807.0,12,0,1497.6,0:0:0:0:\n256,192,958.9,1,0,0:0:0:0:\n448,192,815.3,2,0,L|548:192,1,100,0:0:0:0:'

function loadTick(): OsuRuleset {
  const r = new OsuRuleset()
  r.loadBeatmap(parseBeatmap(`${HEAD}${TICK_OBJECTS}\n`, { onWarning: () => {} }))
  return r
}

test('334：osu 转盘刻度（随机构造）：一次大跳不抛，所有被动判定的记账键都是检测时刻', () => {
  assert.notEqual(958.9 + (TICK_T - 958.9), TICK_T, '前置条件：圆圈 958.9 的 `t + (T - t)` 与 T 不等（大跳的减加舍入），否则测不到舍入')
  const r = loadTick()
  assert.doesNotThrow(() => r.advance(TICK_T), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(r, TICK_T)
})

test('334：同一组转盘刻度夹具，输入扫除（osu 的任何输入先经 sweepPassiveBefore）不抛，记账键是输入时刻', () => {
  assert.notEqual(958.9 + (TICK_T - 958.9), TICK_T, '前置条件：圆圈 958.9 的 `t + (T - t)` 与 T 不等（大跳的减加舍入），否则测不到舍入')
  const r = loadTick()
  assert.doesNotThrow(() => r.applyInput({ kind: 'move', timeMs: TICK_T, x: 256, y: 192 }), '输入扫除不应该抛')
  assertAllKeysAt(r, TICK_T)
})

// 334：滑条嵌套 tick 的减加舍入后比 T 高 1 ulp。tick 的规范时刻被它前面的滑条头卡住（不早于头），
// 圆圈晚于头、规范时刻又晚于 tick：tick 先出批，若它的键高于圆圈的键就倒序抛错。
const NESTED_T = 2001.2
const NESTED_HEAD = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,100.1,4,2,0,70,1,0

[HitObjects]
`
const NESTED_OBJECTS = '192,192,500.3,2,0,L|592:192,1,400,0:0:0:0:\n256,192,520.8,1,0,0:0:0:0:'

function loadNested(): OsuRuleset {
  const r = new OsuRuleset()
  r.loadBeatmap(parseBeatmap(`${NESTED_HEAD}${NESTED_OBJECTS}\n`, { onWarning: () => {} }))
  return r
}

test('334：滑条嵌套 tick 与圆圈同批（tick 被头卡住，规范时刻先于圆圈）：一次大跳不抛，所有被动判定的记账键都是检测时刻', () => {
  const r = loadNested()
  const tick = (r as unknown as { sliders: Array<{ nested: Array<{ time: number }> }> }).sliders[0]!.nested[0]!.time
  assert.notEqual(tick + (NESTED_T - tick), NESTED_T, '前置条件：这个 tick 的 `t + (T - t)` 与 T 不等，否则测不到舍入')
  assert.doesNotThrow(() => r.advance(NESTED_T), '一次大跳不应该抛"JudgementStack 单调性被违反"')
  assertAllKeysAt(r, NESTED_T)
})
