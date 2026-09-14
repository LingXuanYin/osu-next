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
  assert.throws(() => stack.push(fakeEntry(50)), /单调性被违反/)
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
  assert.throws(() => stack.checkMonotonic(50), /单调性被违反/)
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
