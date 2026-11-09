// 18b 块 B2 单测（hitExplosion.ts）：Argon 的 Great/Ok 爆炸曲线、大音符第二击外环、旧版 LegacyHitExplosion 的时间表。
//
// **预期值纪律**：期望值从官方公式手算写成字面量（过程写在注释里），不 import 被测模块的常数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  argonExplosionAlpha,
  argonExplosionDurationMs,
  argonStrongRingScale,
  legacyExplosionEnvelope,
  legacyExplosionScale,
  legacySecondHitSprites,
} from './hitExplosion.ts'

const EPS = 1e-6

function near(actual: number, expected: number, msg: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg}：实际 ${actual}，期望 ${expected}`)
}

test('Argon Great：FadeIn(30, In) 接 FadeOut(450, OutQuint)，峰值 1（ArgonHitExplosion.cs:69-71）', () => {
  // τ = 15：(15/30)² = 0.25（InQuad）。
  near(argonExplosionAlpha('great', 15), 0.25, 'Great τ = 15')
  // τ = 30：峰值，1 − OutQuint(0) = 1。
  near(argonExplosionAlpha('great', 30), 1, 'Great 峰值')
  // τ = 255：p = (255 − 30)/450 = 0.5，1 − OutQuint(0.5) = 1 − (1 + (−0.5)^5) = 0.03125。
  near(argonExplosionAlpha('great', 255), 0.03125, 'Great τ = 255')
  // τ = 480：p = 1，归零；之后保持 0。
  near(argonExplosionAlpha('great', 480), 0, 'Great τ = 480')
  near(argonExplosionAlpha('great', 500), 0, 'Great τ = 500')
  near(argonExplosionAlpha('great', 0), 0, 'Great τ = 0（FadeOut() 之后的起点）')
  assert.equal(argonExplosionDurationMs('great'), 480)
})

test('Argon Ok：FadeTo(0.2, 30, In) 接 FadeOut(200, OutQuint)，峰值 0.2（ArgonHitExplosion.cs:74-77）', () => {
  // τ = 15：0.2 · (15/30)² = 0.05。
  near(argonExplosionAlpha('ok', 15), 0.05, 'Ok τ = 15')
  near(argonExplosionAlpha('ok', 30), 0.2, 'Ok 峰值')
  // τ = 130：p = (130 − 30)/200 = 0.5，0.2 · (1 − OutQuint(0.5)) = 0.2 · 0.03125 = 0.00625。
  near(argonExplosionAlpha('ok', 130), 0.00625, 'Ok τ = 130')
  near(argonExplosionAlpha('ok', 230), 0, 'Ok τ = 230')
  assert.equal(argonExplosionDurationMs('ok'), 230)
})

test('Argon Miss：恒为 0，不画（ArgonHitExplosion.cs:54 只有 FadeOut()；票面裁定 4）', () => {
  for (const t of [0, 15, 30, 100, 480]) near(argonExplosionAlpha('miss', t), 0, `Miss τ = ${t}`)
  assert.equal(argonExplosionDurationMs('miss'), 0)
})

test('Argon 第二击外环：ResizeTo(1/0.65, 500, OutQuint)（ArgonHitExplosion.cs:84；TaikoStrongableHitObject.cs:20）', () => {
  // 没有第二击：1。
  near(argonStrongRingScale(null), 1, '无第二击')
  near(argonStrongRingScale(0), 1, '第二击瞬间')
  // τ2 = 250：p = 0.5，1 + (1/0.65 − 1) · OutQuint(0.5) = 1 + 0.538461538 · 0.96875 = 1.521634615。
  near(argonStrongRingScale(250), 1.521634615, 'τ2 = 250')
  // τ2 = 500：1/0.65 = 1.538461538。
  near(argonStrongRingScale(500), 1 / 0.65, 'τ2 = 500')
  near(argonStrongRingScale(900), 1 / 0.65, 'τ2 > 500 保持')
})

test('旧版 LegacyHitExplosion：包络 τ/120 → 1 → 线性淡出 180 ms，总长 300（LegacyHitExplosion.cs:61、:68）', () => {
  near(legacyExplosionEnvelope(0), 0, 'τ = 0')
  near(legacyExplosionEnvelope(60), 0.5, 'τ = 60')
  near(legacyExplosionEnvelope(120), 1, 'τ = 120（峰值）')
  near(legacyExplosionEnvelope(210), 0.5, 'τ = 210')
  near(legacyExplosionEnvelope(300), 0, 'τ = 300')
  near(legacyExplosionEnvelope(-5), 0, '早于判定')
})

test('旧版缩放（单帧）：0.6 → 1.1（τ=96）→ 0.9（τ=144）→ 1（τ=168）；多帧不缩放（LegacyHitExplosion.cs:71-77）', () => {
  near(legacyExplosionScale(0, false), 0.6, 'τ = 0')
  near(legacyExplosionScale(48, false), 0.85, 'τ = 48，0.6 → 1.1 的中点')
  near(legacyExplosionScale(96, false), 1.1, 'τ = 96')
  near(legacyExplosionScale(120, false), 1.0, 'τ = 120，1.1 → 0.9 的中点')
  near(legacyExplosionScale(144, false), 0.9, 'τ = 144')
  near(legacyExplosionScale(156, false), 0.95, 'τ = 156，0.9 → 1 的中点')
  near(legacyExplosionScale(168, false), 1, 'τ = 168')
  near(legacyExplosionScale(96, true), 1, '多帧（FrameCount > 1）不缩放')
})

test('旧版第二击：sprite FadeOut(50, OutQuint)，strongSprite FadeIn(50, OutQuint)；没有强击贴图时不做（LegacyHitExplosion.cs:82-86）', () => {
  assert.deepEqual(legacySecondHitSprites(null, true), { normalAlpha: 1, strongAlpha: 0 })
  // τ2 = 25：p = 0.5，normal = 1 − OutQuint(0.5) = 0.03125，strong = OutQuint(0.5) = 0.96875。
  const mid = legacySecondHitSprites(25, true)
  near(mid.normalAlpha, 0.03125, 'τ2 = 25 的普通贴图')
  near(mid.strongAlpha, 0.96875, 'τ2 = 25 的强击贴图')
  assert.deepEqual(legacySecondHitSprites(50, true), { normalAlpha: 0, strongAlpha: 1 })
  assert.deepEqual(legacySecondHitSprites(25, false), { normalAlpha: 1, strongAlpha: 0 })
})
