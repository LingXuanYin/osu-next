import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldAllowGameplayScroll } from './gameplayScrollWheelHandling.ts'

test('暂停中恒放行，不管 locksVolume/altPressed', () => {
  assert.equal(shouldAllowGameplayScroll(true, true, false), true)
  assert.equal(shouldAllowGameplayScroll(false, true, false), true)
})

test('未暂停、locksVolume=true 且未按 Alt → 拦截', () => {
  assert.equal(shouldAllowGameplayScroll(true, false, false), false)
})

test('未暂停、locksVolume=true 但按住 Alt → 放行', () => {
  assert.equal(shouldAllowGameplayScroll(true, false, true), true)
})

test('locksVolume=false（关闭锁定）→ 恒放行', () => {
  assert.equal(shouldAllowGameplayScroll(false, false, false), true)
  assert.equal(shouldAllowGameplayScroll(false, false, true), true)
})
