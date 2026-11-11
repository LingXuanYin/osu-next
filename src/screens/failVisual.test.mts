// 21e 第一阶段 1b-A1：失败演出画面一层的数值。全部是时刻 → 数值的纯函数。
// 期望值按公式手算写死在这里（不调被测函数），出处见 `failVisual.ts` 文件头与各常量的注释。
//
// 手算的依据：
//   - OutQuart(t) = 1 − (1 − t)^4（`src/storyboard/easing.ts` 的序号 10）。t = 0.5 时 = 1 − 0.5^4 = 0.9375。
//   - 缩放：1 + (0.85 − 1) × OutQuart(t)；旋转：1 × OutQuart(t)；颜色：1 − (1 − 128/255) × t（线性）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failBackdropFactorAt, failContentAt, failRedFlashAlphaAt, failRedFlashAlphaWhen } from './failVisual.ts'

function near(actual: number, expected: number, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `期望 ${expected}，实际 ${actual}`)
}

test('内容层 1250 ms（t = 0.5）：缩放 0.859375，旋转 0.9375°，颜色 1 − (1 − 128/255) × 0.5', () => {
  const v = failContentAt(1250)
  // 手算：OutQuart(0.5) = 0.9375；缩放 1 − 0.15 × 0.9375 = 0.859375；旋转 1 × 0.9375 = 0.9375。
  near(v.scale, 0.859375)
  near(v.rotationDeg, 0.9375)
  // 手算：颜色线性，1 − (127/255) × 0.5 = 383/510。
  near(v.colour, 1 - (1 - 128 / 255) * 0.5)
  near(v.colour, 383 / 510)
})

test('内容层 0 ms：恒等（缩放 1、旋转 0、颜色 1）', () => {
  const v = failContentAt(0)
  near(v.scale, 1)
  near(v.rotationDeg, 0)
  near(v.colour, 1)
})

test('内容层 2500 ms：终态（缩放 0.85、旋转 1°、颜色 128/255，即 tint 0x808080）', () => {
  const v = failContentAt(2500)
  near(v.scale, 0.85)
  near(v.rotationDeg, 1)
  near(v.colour, 128 / 255)
  // tint 三通道 round(colour × 255) = 128 = 0x80。
  assert.equal(Math.round(v.colour * 255), 0x80)
})

test('内容层超出 2500 ms 时等于 2500 ms（夹到终点）；负数等于 0 ms', () => {
  assert.deepEqual(failContentAt(3000), failContentAt(2500))
  assert.deepEqual(failContentAt(99999), failContentAt(2500))
  assert.deepEqual(failContentAt(-100), failContentAt(0))
})

test('内容层缩放与旋转走 OutQuart（不是线性）：1250 ms 处的缩放不等于线性插值的 0.925', () => {
  // 线性插值 1 − 0.15 × 0.5 = 0.925；OutQuart 给 0.859375。两者必须不同，否则说明误用了线性。
  const v = failContentAt(1250)
  assert.ok(Math.abs(v.scale - 0.925) > 0.05)
  // 颜色是线性的：1250 ms 处恰好是两端的中点。
  near(v.colour, (1 + 128 / 255) / 2)
})

test('背景乘子：0 → 1 为 1，60 ms 处为 0.3，之后恒为 0.3（线性，60 ms）', () => {
  near(failBackdropFactorAt(0), 1)
  // 手算：30 ms 处 t = 0.5，1 − 0.7 × 0.5 = 0.65。
  near(failBackdropFactorAt(30), 0.65)
  near(failBackdropFactorAt(60), 0.3)
  near(failBackdropFactorAt(1000), 0.3)
  near(failBackdropFactorAt(2500), 0.3)
  near(failBackdropFactorAt(-5), 1)
})

test('红闪透明度：0 → 1 为 1，1000 ms 线性到 0，之后恒为 0', () => {
  near(failRedFlashAlphaAt(0), 1)
  near(failRedFlashAlphaAt(500), 0.5)
  near(failRedFlashAlphaAt(1000), 0)
  near(failRedFlashAlphaAt(2500), 0)
  near(failRedFlashAlphaAt(-1), 1)
})

// 37b：红闪只在开着 `FadePlayfieldWhenHealthLow` 时出现（FailAnimationContainer.cs:135-136：`if (fadePlayfieldWhenHealthLow.Value) redFlashLayer.FadeOutFromOne(1000)`）。
test('红闪：开关关着时恒为 0，开着时同 failRedFlashAlphaAt', () => {
  for (const t of [0, 300, 999, 1000, 2500]) {
    assert.equal(failRedFlashAlphaWhen(false, t), 0, `关着 ${t}`)
    near(failRedFlashAlphaWhen(true, t), failRedFlashAlphaAt(t))
  }
})
