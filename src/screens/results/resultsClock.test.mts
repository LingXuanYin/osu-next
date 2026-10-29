import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resultsNow } from './resultsClock.ts'

interface ClockHolder {
  __owResultsClock?: { now(): number }
}

const holder = globalThis as unknown as ClockHolder

test('没有注入时钟时读 performance.now()', () => {
  delete holder.__owResultsClock
  const before = performance.now()
  const t = resultsNow()
  const after = performance.now()
  assert.ok(t >= before && t <= after, `读数 ${t} 应在 [${before}, ${after}] 之间`)
})

test('注入了时钟就每次读它的 now()，不缓存、不读 performance.now()', () => {
  let t = 100
  holder.__owResultsClock = { now: () => t }
  try {
    assert.equal(resultsNow(), 100)
    t = 250.5
    assert.equal(resultsNow(), 250.5)
  } finally {
    delete holder.__owResultsClock
  }
})
