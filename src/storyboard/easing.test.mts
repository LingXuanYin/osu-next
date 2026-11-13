import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Easing, applyEasing, toEasing } from './easing.ts'

test('easing: None(0) is linear', () => {
  assert.equal(applyEasing(0, 0), 0)
  assert.equal(applyEasing(0, 0.5), 0.5)
  assert.equal(applyEasing(0, 1), 1)
})

test('easing: In(2)/InQuad(3) are t^2', () => {
  assert.equal(applyEasing(2, 0.5), 0.25)
  assert.equal(applyEasing(3, 0.5), 0.25)
})

test('easing: Out(1)/OutQuad(4) are t(2-t)', () => {
  assert.equal(applyEasing(1, 0.5), 0.75)
  assert.equal(applyEasing(4, 0.5), 0.75)
})

test('easing: every curve starts at (0,0) and ends at (1,1) except the deliberately-offset elastic/back/bounce curves which still round-trip within tolerance', () => {
  // 0..35 是合法 easing 序号（对应 Easing 枚举 None..OutPow10）。
  for (const e of Object.values(Easing)) {
    const start = applyEasing(e, 0)
    const end = applyEasing(e, 1)
    assert.ok(Math.abs(start - 0) < 1e-6, `easing ${e} should start at 0, got ${start}`)
    assert.ok(Math.abs(end - 1) < 1e-6, `easing ${e} should end at 1, got ${end}`)
  }
})

test('toEasing：故事板文件里的整数序号在系统边界收成 Easing，未知 / 越界 / 非整数退化成 None（官方 DefaultEasingFunction 的 default 分支返回 time）', () => {
  assert.equal(toEasing(13), Easing.OutQuint)
  assert.equal(toEasing(35), Easing.OutPow10)
  assert.equal(toEasing(0), Easing.None)
  assert.equal(toEasing(36), Easing.None)
  assert.equal(toEasing(999), Easing.None)
  assert.equal(toEasing(-1), Easing.None)
  assert.equal(toEasing(1.5), Easing.None)
  assert.equal(toEasing(Number.NaN), Easing.None)
  assert.equal(applyEasing(toEasing(999), 0.25), 0.25)
})

// 具名常量的顺序与序号逐字取自官方 `osu.Framework/Graphics/Easing.cs`（pinned-framework-2026.629.0）的 enum 声明顺序：
// 名字与序号错一位，所有用具名常量的地方会一起挪到别的曲线，所以这里把官方的声明顺序原样列一遍。
const OFFICIAL_EASING_ORDER = [
  'None', 'Out', 'In', 'InQuad', 'OutQuad', 'InOutQuad', 'InCubic', 'OutCubic', 'InOutCubic', 'InQuart', 'OutQuart', 'InOutQuart',
  'InQuint', 'OutQuint', 'InOutQuint', 'InSine', 'OutSine', 'InOutSine', 'InExpo', 'OutExpo', 'InOutExpo', 'InCirc', 'OutCirc', 'InOutCirc',
  'InElastic', 'OutElastic', 'OutElasticHalf', 'OutElasticQuarter', 'InOutElastic', 'InBack', 'OutBack', 'InOutBack', 'InBounce', 'OutBounce',
  'InOutBounce', 'OutPow10',
] as const

test('Easing 具名常量：名字与序号一一对应官方 Easing 枚举的声明顺序', () => {
  assert.equal(Object.keys(Easing).length, OFFICIAL_EASING_ORDER.length)
  OFFICIAL_EASING_ORDER.forEach((name, index) => {
    assert.equal(Easing[name], index, `Easing.${name}`)
  })
})

test('easing: InOutQuad is continuous at the midpoint (both branches agree at t=0.5)', () => {
  // InOutQuad: t<0.5 分支在 t=0.5 处（开区间边界）应该与 t>=0.5 分支给出的值一致。
  const justBelow = applyEasing(5, 0.5 - 1e-9)
  const at = applyEasing(5, 0.5)
  assert.ok(Math.abs(justBelow - at) < 1e-6)
})

test('easing: OutBounce ends exactly at 1 and InBounce starts exactly at 0', () => {
  assert.equal(applyEasing(33, 1), 1)
  assert.equal(applyEasing(32, 0), 0)
})

test('easing: InOutBounce is built from OutBounce halves (matches DefaultEasingFunction.cs decomposition)', () => {
  const t = 0.2
  const expectedLow = 0.5 - 0.5 * applyEasing(33, 1 - t * 2)
  assert.equal(applyEasing(34, t), expectedLow)
})
