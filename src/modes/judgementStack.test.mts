// 26b-fix 号：`JudgementStack`/`mergeRevertSteps` 的直接单元测试——不经过任何具体 ruleset，
// 纯粹核对本文件自己的不变量。opus 核实指出 M9（去掉单调性检查）在四个 ruleset 的 seek 测试下
// 全绿，这里直接测 `checkMonotonic`/`push` 本身，不依赖任何 ruleset 恰好触发到违规场景。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JudgementStack, mergeRevertSteps, judgedAtMsOf, type JudgementStackEntry } from './judgementStack.ts'
import { createJudgementResult } from '../scoring/judgementResult.ts'
import { HitResult } from '../scoring/hitResult.ts'

function fakeEntry(judgedAtMs: number): JudgementStackEntry {
  const result = createJudgementResult({
    type: HitResult.Great,
    maxResult: HitResult.Great,
    timeOffsetMs: 0,
    endTimeMs: judgedAtMs,
    gameplayRate: 1,
    hasHitWindows: true,
  })
  return { judgedAtMs, result, undo: () => {} }
}

test('push()：新条目 judgedAtMs 早于栈顶时抛错——M9（去掉这条检查）的直接靶子', () => {
  const stack = new JudgementStack()
  stack.push(fakeEntry(100))
  assert.throws(() => stack.push(fakeEntry(50)), /monotonicity violated/)
  // 抛错不应该污染栈——失败的 push 没有把条目留在栈里。
  assert.equal(stack.length, 1)
})

test('push()：相等的 judgedAtMs 允许入栈（同一帧内多条判定共享同一个真实时刻）', () => {
  const stack = new JudgementStack()
  stack.push(fakeEntry(100))
  stack.push(fakeEntry(100))
  assert.equal(stack.length, 2)
})

test('checkMonotonic()：纯校验，不产生副作用——校验失败不会把栈弄脏，也不需要真的调用 push 才能测', () => {
  const stack = new JudgementStack()
  stack.push(fakeEntry(100))
  assert.throws(() => stack.checkMonotonic(50), /monotonicity violated/)
  assert.doesNotThrow(() => stack.checkMonotonic(100))
  assert.doesNotThrow(() => stack.checkMonotonic(150))
  assert.equal(stack.length, 1, 'checkMonotonic 本身不应该改变栈')
})

test('judgedAtMsOf()：等于 endTimeMs+timeOffsetMs', () => {
  const jr = createJudgementResult({
    type: HitResult.Great,
    maxResult: HitResult.Great,
    timeOffsetMs: -7,
    endTimeMs: 1000,
    gameplayRate: 1,
    hasHitWindows: true,
  })
  assert.equal(judgedAtMsOf(jr), 993)
})

test('popAbove()：严格大于 targetMs 的条目按 LIFO 弹出,等于 targetMs 的条目保留', () => {
  const stack = new JudgementStack()
  stack.push(fakeEntry(100))
  stack.push(fakeEntry(200))
  stack.push(fakeEntry(200))
  stack.push(fakeEntry(300))
  const popped = stack.popAbove(200)
  assert.equal(popped.length, 1)
  assert.equal(popped[0]!.judgedAtMs, 300)
  assert.equal(stack.length, 3)
})

test('mergeRevertSteps()：按真实发生时刻整体倒序归并,时间戳相等时判定排在掉血步进之前', () => {
  const judgements = [fakeEntry(300), fakeEntry(200), fakeEntry(200)] // 已经是 popAbove 的 LIFO 输出（倒序）
  const drainSteps = [
    { atMs: 250, healthBefore: 0.9 },
    { atMs: 200, healthBefore: 0.95 },
    { atMs: 100, healthBefore: 1 },
  ]
  const steps = mergeRevertSteps(judgements, drainSteps)
  const shape = steps.map((s) => (s.kind === 'judgement' ? `j${s.entry.judgedAtMs}` : `d${s.entry.atMs}`))
  // 期望整体按时间倒序：300(j) 250(d) 200(j) 200(j) 200(d) 100(d)
  assert.deepEqual(shape, ['j300', 'd250', 'j200', 'j200', 'd200', 'd100'])
})

test('mergeRevertSteps()：其中一路为空时退化成另一路原样输出', () => {
  const judgements = [fakeEntry(200), fakeEntry(100)]
  assert.equal(mergeRevertSteps(judgements, []).length, 2)
  const drainSteps = [{ atMs: 200, healthBefore: 1 }]
  const onlyDrain = mergeRevertSteps([], drainSteps)
  assert.equal(onlyDrain.length, 1)
  assert.equal(onlyDrain[0]!.kind, 'drain')
})

// 20h 段 2：只读访问器 at(index) 与 mania 用的 column。at() 返回栈里那条的引用，不复制。

function columnEntry(judgedAtMs: number, column: number): JudgementStackEntry {
  return { ...fakeEntry(judgedAtMs), column }
}

test('at(i)：带 column 入栈，按入栈顺序读回 column；读到的就是入栈时那个对象（同一引用，不复制）', () => {
  const stack = new JudgementStack()
  const e0 = columnEntry(100, 0)
  const e1 = columnEntry(200, 3)
  const e2 = columnEntry(300, 1)
  stack.push(e0)
  stack.push(e1)
  stack.push(e2)
  assert.equal(stack.at(0)?.column, 0)
  assert.equal(stack.at(1)?.column, 3)
  assert.equal(stack.at(2)?.column, 1)
  assert.equal(stack.at(0), e0, '下标 0 是栈底，返回的是入栈时那个对象')
  assert.equal(stack.at(2), e2, '下标 length − 1 是栈顶')
})

test('at()：popAbove 之后 at(length) 为 undefined，at(length − 1) 是剩下的栈顶（弹出前先读一次，防止读到旧快照）', () => {
  const stack = new JudgementStack()
  stack.push(columnEntry(100, 0))
  stack.push(columnEntry(200, 1))
  stack.push(columnEntry(300, 2))
  assert.equal(stack.at(2)?.judgedAtMs, 300)
  const popped = stack.popAbove(150)
  assert.deepEqual(popped.map((e) => e.judgedAtMs), [300, 200])
  assert.equal(stack.length, 1)
  assert.equal(stack.at(stack.length), undefined, 'at(length) 越界')
  assert.equal(stack.at(stack.length - 1)?.judgedAtMs, 100, '剩下的栈顶')
  assert.equal(stack.at(1), undefined, '被弹出的下标不再有条目')
})

test('at()：不带 column 的入栈照常工作：column 为 undefined，popAbove 与 length 不变', () => {
  const stack = new JudgementStack()
  stack.push(fakeEntry(100))
  stack.push(fakeEntry(200))
  assert.equal(stack.length, 2)
  assert.equal(stack.at(0)?.column, undefined)
  assert.equal(stack.at(1)?.column, undefined)
  assert.equal(stack.popAbove(100).length, 1)
  assert.equal(stack.length, 1)
  assert.equal(stack.at(0)?.judgedAtMs, 100)
})

test('at()：空栈、越界、负下标、非整数都返回 undefined', () => {
  const empty = new JudgementStack()
  assert.equal(empty.at(0), undefined, '空栈')
  assert.equal(empty.at(-1), undefined, '空栈的负下标')
  const stack = new JudgementStack()
  stack.push(fakeEntry(100))
  stack.push(fakeEntry(200))
  assert.equal(stack.at(2), undefined, '下标等于长度')
  assert.equal(stack.at(99), undefined, '远超长度')
  assert.equal(stack.at(-1), undefined, '不支持负下标，-1 不是栈顶')
  assert.equal(stack.at(0.5), undefined, '非整数')
  assert.equal(stack.at(Number.NaN), undefined, 'NaN')
})
