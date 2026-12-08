// #158：Rotten Fruits 的画面纯函数（`rottenFruitsLook.ts`）。期望值手写，出处 tag 2026.1204.0-tachyon 的 `CatchModRottenFruits.cs`（行号见被测文件头）。
// OutElastic 的值取框架公式的手算：`2^(-10t) · sin((t − 0.075) · 2π / 0.3) + 1 − 2^(-11) · t`（`Easing.cs`；本仓 `storyboard/easing.ts`），t = 0.5 时正弦的相位是 5π/6（sin = 0.5），值恰为 1 + 2^(-6) − 2^(-12) = 1.015380859375。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ROTTEN_FRUITS_MISS_TINT,
  ROTTEN_FRUITS_TINT,
  multiplyTint,
  rottenFruitsAfterImageScale,
  rottenFruitsLook,
  rottenFruitsRotationTargetDeg,
} from './rottenFruitsLook.ts'

const base = { judgedAtMs: null, isHit: true, nested: false, groupJudgedAtMs: null, rotationTargetDeg: 40, trackTimeMs: 1000 } as const
const close = (actual: number, expected: number, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} ≈ ${expected}`)

test('颜色：米褐色 237, 215, 163（0xEDD7A3）；漏接是纯红', () => {
  assert.equal(ROTTEN_FRUITS_TINT, (237 << 16) | (215 << 8) | 163)
  assert.equal(ROTTEN_FRUITS_MISS_TINT, 0xff0000)
})

test('未判定：可见、alpha 1、不缩放不旋转、米褐色；嵌套物件再乘一层父物件的米褐色', () => {
  assert.deepEqual(rottenFruitsLook(base), { visible: true, alpha: 1, scale: 1, rotationDeg: 0, tint: 0xedd7a3 })
  const nested = rottenFruitsLook({ ...base, nested: true })
  // 237²/255 = 220.27 → 220（0xdc）；215²/255 = 181.27 → 181（0xb5）；163²/255 = 104.19 → 104（0x68）。
  assert.equal(nested.tint, 0xdcb568)
})

test('命中（躲开）之后：alpha 回到 1（官方 FadeIn 盖掉命中的 FadeOut），缩放 1 → 1.5、旋转 0 → 目标，都走 OutElastic，500 ms 后不再画', () => {
  const at = (ms: number) => rottenFruitsLook({ ...base, judgedAtMs: 1000, trackTimeMs: 1000 + ms })
  assert.deepEqual(at(0), { visible: true, alpha: 1, scale: 1, rotationDeg: 0, tint: 0xedd7a3 })
  const half = at(250)
  const eased = Math.pow(2, -5) * Math.sin((0.5 - 0.075) * ((2 * Math.PI) / 0.3)) + 1 - Math.pow(2, -11) * 0.5
  close(eased, 1.015380859375, 1e-12)
  close(half.scale, 1 + 0.5 * eased)
  close(half.rotationDeg, 40 * eased)
  assert.equal(half.alpha, 1)
  assert.equal(at(499).visible, true)
  assert.equal(at(500).visible, false)
})

test('漏接（接住）之后：同样的弹出，颜色换成红；不是默认的 250 ms 淡出', () => {
  const look = rottenFruitsLook({ ...base, isHit: false, judgedAtMs: 1000, trackTimeMs: 1300 })
  assert.equal(look.visible, true)
  assert.equal(look.alpha, 1)
  assert.equal(look.tint, 0xff0000)
  // 嵌套物件：父物件的米褐色 × 红 = (237, 0, 0)。
  assert.equal(rottenFruitsLook({ ...base, nested: true, isHit: false, judgedAtMs: 1000, trackTimeMs: 1300 }).tint, 0xed0000)
})

test('嵌套物件：父物件（果汁流 / 香蕉雨）判定后整串在 500 ms 里线性淡出', () => {
  const look = (t: number) => rottenFruitsLook({ ...base, nested: true, judgedAtMs: 2000, groupJudgedAtMs: 2000, trackTimeMs: t })
  close(look(2100).alpha, 0.8)
  close(look(2400).alpha, 0.2)
  assert.equal(look(2500).visible, false)
  // 父物件还没判定完：不淡。
  assert.equal(rottenFruitsLook({ ...base, nested: true, judgedAtMs: 2000, groupJudgedAtMs: null, trackTimeMs: 2100 }).alpha, 1)
})

test('向后 seek 之后判定时刻还在未来：按未判定画', () => {
  assert.deepEqual(rottenFruitsLook({ ...base, isHit: false, judgedAtMs: 1500, trackTimeMs: 1000 }), { visible: true, alpha: 1, scale: 1, rotationDeg: 0, tint: 0xedd7a3 })
})

test('旋转目标：[0, 1) 线性映射到 [-50, 50)', () => {
  assert.equal(rottenFruitsRotationTargetDeg(0), -50)
  assert.equal(rottenFruitsRotationTargetDeg(0.5), 0)
  close(rottenFruitsRotationTargetDeg(0.999), 49.9, 1e-9)
})

test('Fail 残影缩放 = 1.1 − (CS/10 − 0.1) + 0.3（float），即 1.5 − CS/10：CS 5 时 1.0、CS 4 时 1.1、CS 2 时 1.3', () => {
  close(rottenFruitsAfterImageScale(5), 1.0, 1e-6)
  close(rottenFruitsAfterImageScale(4), 1.1, 1e-6)
  close(rottenFruitsAfterImageScale(2), 1.3, 1e-6)
  assert.equal(rottenFruitsAfterImageScale(5), Math.fround(rottenFruitsAfterImageScale(5)), 'float 值')
})

test('multiplyTint：逐通道相乘', () => {
  assert.equal(multiplyTint(0xffffff, 0x123456), 0x123456)
  assert.equal(multiplyTint(0x000000, 0xffffff), 0)
  assert.equal(multiplyTint(0x808080, 0xff0000), 0x800000)
})
