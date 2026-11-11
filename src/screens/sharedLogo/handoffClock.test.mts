// 共享 logo 交接时钟的 seam：`handoffNow()`。
// 缺省读 `performance.now()`；`globalThis.__owHandoffClock` 注入时优先，且每次调用都重读。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handoffNow } from './handoffClock.ts'

interface InjectableGlobal {
  __owHandoffClock?: { now(): number }
}
const g = globalThis as unknown as InjectableGlobal

test('缺省：没有注入时读 performance.now()，读数落在前后两次 performance.now() 之间', () => {
  delete g.__owHandoffClock
  const before = performance.now()
  const t = handoffNow()
  const after = performance.now()
  assert.ok(t >= before && t <= after, `handoffNow() = ${t}，不在 [${before}, ${after}] 之内`)
})

test('注入：__owHandoffClock.now() 优先，每次调用都重读，不缓存第一次的读数', () => {
  let reading = 100
  g.__owHandoffClock = { now: () => reading }
  try {
    assert.equal(handoffNow(), 100)
    reading = 250
    assert.equal(handoffNow(), 250)
  } finally {
    delete g.__owHandoffClock
  }
})

test('注入的读数原样返回：不取整、不换算单位', () => {
  g.__owHandoffClock = { now: () => 1234.5678 }
  try {
    assert.equal(handoffNow(), 1234.5678)
  } finally {
    delete g.__owHandoffClock
  }
})

test('注入撤掉之后回到 performance.now()', () => {
  g.__owHandoffClock = { now: () => 42 }
  delete g.__owHandoffClock
  const before = performance.now()
  const t = handoffNow()
  const after = performance.now()
  assert.ok(t >= before && t <= after, `撤掉注入后 handoffNow() = ${t}，应回到 performance.now()`)
})
