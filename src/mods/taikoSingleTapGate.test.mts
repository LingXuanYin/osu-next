import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTaikoNonGameplayPeriods, createTaikoSingleTapGate } from './taikoSingleTapGate.ts'

const OK_MS = 40

test('buildTaikoNonGameplayPeriods：与 osu 版算法一致，只是换成 Ok 窗口', () => {
  const periods = buildTaikoNonGameplayPeriods([1000], [], OK_MS)
  assert.deepEqual(periods, [{ startTime: -Infinity, endTime: 1000 - OK_MS - 1 }])
})

test('centre 与 rim 各自独立锁定：连续两个不同的 centre 键被挡，同时 rim 完全不受影响', () => {
  const gate = createTaikoSingleTapGate([])
  assert.equal(gate.checkAction('centreLeft', 100, false), true)
  assert.equal(gate.checkAction('centreRight', 200, false), false) // centre 锁已经是 centreLeft
  assert.equal(gate.checkAction('rimLeft', 300, false), true) // rim 还没锁过，第一次总放行
  assert.equal(gate.checkAction('rimRight', 400, false), false) // rim 锁已经是 rimLeft
})

test('centre 同键连续按下放行（don 音一直用同一个键）', () => {
  const gate = createTaikoSingleTapGate([])
  assert.equal(gate.checkAction('centreLeft', 100, false), true)
  assert.equal(gate.checkAction('centreLeft', 200, false), true)
  assert.equal(gate.checkAction('centreLeft', 300, false), true)
})

test('强音符（非鼓卷）例外：即使违反锁定也放行，且不更新锁定状态', () => {
  const gate = createTaikoSingleTapGate([])
  assert.equal(gate.checkAction('centreLeft', 100, false), true)
  assert.equal(gate.checkAction('centreRight', 200, true), true) // 强音符例外，放行
  // 例外通道不更新锁定——下一次非强音符输入仍然按 centreLeft 的锁定判断。
  assert.equal(gate.checkAction('centreRight', 300, false), false)
  assert.equal(gate.checkAction('centreLeft', 400, false), true)
})

test('非游玩时段豁免：intro 期间任意键都放行，且不更新锁定', () => {
  const periods = buildTaikoNonGameplayPeriods([1000], [], OK_MS)
  const gate = createTaikoSingleTapGate(periods)
  assert.equal(gate.checkAction('centreLeft', 100, false), true)
  assert.equal(gate.checkAction('centreRight', 200, false), true) // 仍在豁免区间内
})

test('update：处在非游玩时段时清空 centre/rim 两个锁定', () => {
  const periods = buildTaikoNonGameplayPeriods([2000], [], OK_MS)
  const gate = createTaikoSingleTapGate(periods)
  assert.equal(gate.checkAction('centreLeft', 2000, false), true) // 在豁免区间之外，真正锁定
  assert.equal(gate.checkAction('centreRight', 2100, false), false) // 锁定生效，换键被挡
  gate.update(0) // 时间回到豁免区间内
  assert.equal(gate.checkAction('centreRight', 2100, false), true) // 锁定已被清空
})

test('update：仍在正常游玩时段时不清空锁定', () => {
  const gate = createTaikoSingleTapGate([])
  gate.checkAction('centreLeft', 100, false)
  gate.update(200)
  assert.equal(gate.checkAction('centreRight', 300, false), false)
})
