// 18b 块 B6 单测（proxyRules.ts）：什么时候把音符容器搬进代理层、什么时候搬回。
//
// **预期值纪律**：边界来自 DrawableSwell.cs:26 与 :187-190，DrawableHit.cs:173-175 与 fetched-fc819e0 :176-187。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DRUM_ROLL_PROXIED, SWELL_RING_APPEAR_OFFSET_MS, hitShouldBeProxied, swellShouldBeProxied } from './proxyRules.ts'

test('命中音符：已判定、命中、开关开才代理（DrawableHit.cs:173-175；fetched-fc819e0 :176-187）', () => {
  assert.equal(hitShouldBeProxied({ judged: true, isHit: true, hitAnimations: true }), true)
  assert.equal(hitShouldBeProxied({ judged: true, isHit: false, hitAnimations: true }), false, '漏判不代理')
  assert.equal(hitShouldBeProxied({ judged: false, isHit: true, hitAnimations: true }), false, 'Idle 不代理')
  assert.equal(hitShouldBeProxied({ judged: true, isHit: true, hitAnimations: false }), false, '开关关不代理')
})

test('摇铃：t ≥ S − 100 代理，之前不代理（DrawableSwell.cs:26、:187-190）；边界 S−100 含、S−101 不含', () => {
  assert.equal(SWELL_RING_APPEAR_OFFSET_MS, 100)
  assert.equal(swellShouldBeProxied(900, 1000), true, 't = S − 100')
  assert.equal(swellShouldBeProxied(899, 1000), false, 't = S − 101')
  assert.equal(swellShouldBeProxied(1000, 1000), true, 't = S')
  assert.equal(swellShouldBeProxied(700, 1000), false, '远早于起始')
})

test('鼓卷永不代理（taiko 的 ProxyContent 调用只有 DrawableHit.cs:175 与 DrawableSwell.cs:188）', () => {
  assert.equal(DRUM_ROLL_PROXIED, false)
})
