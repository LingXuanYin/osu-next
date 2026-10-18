// 16b S2：放行闸的契约——先到先赢、两种兑现都让 promise 兑现、幂等。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStartGate } from './startGate.ts'

async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false
  void promise.then(() => (done = true))
  await new Promise((resolve) => setImmediate(resolve))
  return done
}

test('gate 新建时是 pending，promise 未兑现', async () => {
  const gate = createStartGate()
  assert.equal(gate.state, 'pending')
  assert.equal(await settled(gate.promise), false)
})

test('release 兑现 promise，状态是 released', async () => {
  const gate = createStartGate()
  gate.release()
  assert.equal(gate.state, 'released')
  assert.equal(await settled(gate.promise), true)
})

test('cancel 同样兑现 promise（让 Gameplay 的 async 函数走 cancelled 分支退出），状态是 cancelled', async () => {
  const gate = createStartGate()
  gate.cancel()
  assert.equal(gate.state, 'cancelled')
  assert.equal(await settled(gate.promise), true)
})

test('先到先赢：release 之后的 cancel 不改状态；cancel 之后的 release 不改状态', () => {
  const a = createStartGate()
  a.release()
  a.cancel()
  assert.equal(a.state, 'released')
  const b = createStartGate()
  b.cancel()
  b.release()
  assert.equal(b.state, 'cancelled')
})
