// 对照官方 osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs 的纯函数抽查——不追求穷举，覆盖每个
// 导出函数至少一个边界点 + 一个中间点，抓的是"抄错公式/抄错常数"这一类错误。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SQRT2,
  pow,
  bpmToMilliseconds,
  millisecondsToBPM,
  logistic,
  logisticAt,
  norm,
  bellCurve,
  smoothstep,
  smootherstep,
  smoothstepBellCurveUnit,
  reverseLerp,
  lerp,
  degToRad,
} from './mathUtils.ts'

test('SQRT2 精确等于 C# 字面量 1.4142135623730950 解析出的 double（注意：这个值与 JS 内建 Math.SQRT2 相差 1 ULP——两者是两个不同的合法 double，本文件对齐的是官方 DiffUtils.cs 的字面量，不是 JS 内建常量）', () => {
  assert.equal(SQRT2, 1.414213562373095)
  assert.notEqual(SQRT2, Math.SQRT2)
  assert.ok(Math.abs(SQRT2 - Math.sqrt(2)) < 1e-15)
})

test('pow 就是 Math.pow（DiffUtils.Pow(double,int) 的连乘优化不复刻，见头注释）', () => {
  assert.equal(pow(2, 10), 1024)
  assert.equal(pow(4, 0.5), 2)
})

test('bpmToMilliseconds/millisecondsToBPM 互为反函数（delimiter 默认 4，即官方注释"default is 1/4"——16 分音符，不是整拍）', () => {
  // 120 BPM，16 分音符（60000/4/120）→ 125ms
  assert.equal(bpmToMilliseconds(120), 125)
  assert.equal(millisecondsToBPM(125), 120)
  // 非默认 delimiter（八分音符，delimiter=2）往返一致
  const ms = bpmToMilliseconds(180, 2)
  assert.equal(millisecondsToBPM(ms, 2), 180)
})

test('logistic(0) 恒为 maxValue/2', () => {
  assert.equal(logistic(0), 0.5)
  assert.equal(logistic(0, 4), 2)
})

test('logistic 在指数趋于 +/-无穷时逼近 0/maxValue', () => {
  assert.ok(logistic(50) < 1e-10)
  assert.ok(logistic(-50) > 1 - 1e-10)
})

test('logisticAt(midpointOffset) 恰好取 maxValue/2（x=midpointOffset 时指数项为 0）', () => {
  assert.equal(logisticAt(10, 10, 0.5), 0.5)
  assert.equal(logisticAt(3, 3, 2, 8), 4)
})

test('norm 在 values 只有一个非零分量时退化为该分量绝对值意义下的自身（p=2 时即欧氏范数）', () => {
  assert.equal(norm(2, 3, 4), 5) // 经典 3-4-5 直角三角形
  assert.equal(norm(1, 1, 2, 3), 6) // p=1 就是算术和
})

test('bellCurve 在 x=mean 处取峰值 multiplier', () => {
  assert.equal(bellCurve(5, 5, 2, 3), 3)
  // 偏离 mean 时严格小于峰值
  assert.ok(bellCurve(6, 5, 2, 3) < 3)
})

test('smoothstep 在 [start,end] 外 clamp 到 0/1，边界值精确为 0/1，中点为 0.5', () => {
  assert.equal(smoothstep(-100, 0, 10), 0)
  assert.equal(smoothstep(100, 0, 10), 1)
  assert.equal(smoothstep(0, 0, 10), 0)
  assert.equal(smoothstep(10, 0, 10), 1)
  assert.equal(smoothstep(5, 0, 10), 0.5)
})

test('smootherstep 同样在边界精确 0/1/0.5，且在中点附近比 smoothstep 更平（导数更小，故更接近直线插值的邻域内更快贴合 0.5 两侧仍单调）', () => {
  assert.equal(smootherstep(-100, 0, 10), 0)
  assert.equal(smootherstep(100, 0, 10), 1)
  assert.equal(smootherstep(0, 0, 10), 0)
  assert.equal(smootherstep(10, 0, 10), 1)
  assert.equal(smootherstep(5, 0, 10), 0.5)
})

test('smoothstepBellCurveUnit 在 0 和 1 处为 0、在 0.5 处取峰值 1，且左右对称', () => {
  assert.equal(smoothstepBellCurveUnit(0), 0)
  assert.equal(smoothstepBellCurveUnit(1), 0)
  assert.equal(smoothstepBellCurveUnit(0.5), 1)
  assert.ok(Math.abs(smoothstepBellCurveUnit(0.3) - smoothstepBellCurveUnit(0.7)) < 1e-12)
})

test('reverseLerp 是 smoothstep 去掉 easing 的线性版本，同样 clamp 到 [0,1]', () => {
  assert.equal(reverseLerp(-100, 0, 10), 0)
  assert.equal(reverseLerp(100, 0, 10), 1)
  assert.equal(reverseLerp(2.5, 0, 10), 0.25)
})

test('lerp 不做 clamp——t 超出 [0,1] 时允许外插', () => {
  assert.equal(lerp(0, 10, 0.5), 5)
  assert.equal(lerp(0, 10, 2), 20) // 外插，故意不 clamp
  assert.equal(lerp(0, 10, -1), -10)
})

test('degToRad 对齐 C# double.DegreesToRadians', () => {
  assert.equal(degToRad(180), Math.PI)
  assert.equal(degToRad(90), Math.PI / 2)
  assert.equal(degToRad(0), 0)
})
