import { test } from 'node:test'
import assert from 'node:assert/strict'
import { argonHoldHitAlpha, lightenAccent } from './argonHoldHighlight.ts'

// 期望值一律写成字面量，手算过程写在注释里，不 import 被测模块的常数来算期望。
// 周期 160 ms、每段 80 ms 来自 ArgonHoldNoteHittingLayer.cs:35、:42。
// 升段 OutSine：sin(p·π/2)；降段 InSine：1 − cos(p·π/2)。

const EPS = 1e-9

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${label}: got ${actual}, want ${expected}`)
}

const HOLD_1000 = { pressTime: 1000, releaseTime: null, pressAlpha: 0, releaseAlpha: 0 } as const
const HOLD_1120 = { pressTime: 1120, releaseTime: null, pressAlpha: 0, releaseAlpha: 0 } as const

test('按下 1000 ms：下一个 160 倍数是 1120（1000 % 160 = 40，offset = 120）', () => {
  // 手算：160 − 1000 % 160 = 160 − 40 = 120，开始 = 1000 + 120 = 1120。
  // 延迟期间（1000 到 1120 之前）Alpha 保持按下时的 0。
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1000 }), 0, '1000')
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1040 }), 0, '1040 in delay')
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1119 }), 0, '1119 in delay')
})

test('按下正好在 1120：等到下一个倍数 1280（1120 % 160 = 0，offset = 160）', () => {
  // 手算：160 − 0 = 160，开始 = 1120 + 160 = 1280。
  close(argonHoldHitAlpha({ ...HOLD_1120, playTime: 1120 }), 0, '1120 press moment')
  close(argonHoldHitAlpha({ ...HOLD_1120, playTime: 1200 }), 0, '1200 in delay')
  close(argonHoldHitAlpha({ ...HOLD_1120, playTime: 1279 }), 0, '1279 in delay')
  close(argonHoldHitAlpha({ ...HOLD_1120, playTime: 1280 }), 0, '1280 first segment start')
})

// 以开始时刻 1120 为基准（即按下 1000 的情形）。
test('开始后 +40：升段中点，OutSine(0.5) = sin(π/4) ≈ 0.70710678', () => {
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1160 }), 0.7071067811865476, '1120+40')
})

test('开始后 +80：升段到 1，降段起点', () => {
  // 手算：段 0 终点 = 1；段 1 起点 = 1 − 0.5 × InSine(0) = 1。
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1200 }), 1, '1120+80')
})

test('开始后 +120：降段中点，1 − 0.5 × (1 − cos(π/4)) ≈ 0.85355339', () => {
  // 手算：1 − 0.5 × (1 − 0.70710678) = 1 − 0.14644661 = 0.85355339。
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1240 }), 0.8535533905932737, '1120+120')
})

test('开始后 +160：第二个周期起点，回到 0.5', () => {
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1280 }), 0.5, '1120+160')
})

test('开始后 +240：第三段（降段）起点，回到 1', () => {
  // 段划分：段 0 [0,80) 升、段 1 [80,160) 降、段 2 [160,240) 升、段 3 [240,320) 降。
  // +240 恰是段 3 的起点，值 = 1 − 0.5 × InSine(0) = 1。
  close(argonHoldHitAlpha({ ...HOLD_1000, playTime: 1360 }), 1, '1120+240')
})

test('按下时 Alpha 为 0.5 时，第一段从 0.5 起升到 1', () => {
  // 手算：from = 0.5，进度 0.5 → 0.5 + 0.5 × sin(π/4) = 0.5 + 0.35355339 = 0.85355339。
  const input = { pressTime: 1000, releaseTime: null, pressAlpha: 0.5, releaseAlpha: 0, playTime: 1160 } as const
  close(argonHoldHitAlpha(input), 0.8535533905932737, 'pressAlpha 0.5 at 1120+40')
})

test('松手后 0、40、80 ms：从松手时的 0.8 线性淡出到 0', () => {
  // 手算：0.8 × (1 − 0/80) = 0.8；0.8 × (1 − 40/80) = 0.4；0.8 × (1 − 80/80) = 0。
  const input = { pressTime: 1000, releaseTime: 1500, pressAlpha: 0, releaseAlpha: 0.8 } as const
  close(argonHoldHitAlpha({ ...input, playTime: 1500 }), 0.8, 'release +0')
  close(argonHoldHitAlpha({ ...input, playTime: 1540 }), 0.4, 'release +40')
  close(argonHoldHitAlpha({ ...input, playTime: 1580 }), 0, 'release +80')
})

test('延迟期间松手：从按下时的 Alpha 淡出，不进入循环', () => {
  // 按下 1000，松手 1050（在开始 1120 之前）。Alpha 一直是 pressAlpha 0.5，松手后从 0.5 线性淡出。
  // 手算：1050 + 40 = 1090 → 0.5 × (1 − 40/80) = 0.25。
  const input = { pressTime: 1000, releaseTime: 1050, pressAlpha: 0.5, releaseAlpha: 0.5 } as const
  close(argonHoldHitAlpha({ ...input, playTime: 1090 }), 0.25, 'release during delay +40')
})

test('颜色：accent 的 Lighten(0.2)，RGB 各乘 1.2 截到 1', () => {
  // 手算：0.5 × 1.2 = 0.6；0.25 × 1.2 = 0.3；1.0 × 1.2 = 1.2 截到 1。
  const got = lightenAccent([0.5, 0.25, 1.0])
  close(got[0], 0.6, 'R')
  close(got[1], 0.3, 'G')
  close(got[2], 1, 'B clamped')
})

test('颜色：0.9 × 1.2 = 1.08 截到 1，0.1 × 1.2 = 0.12', () => {
  const got = lightenAccent([0.9, 0.5, 0.1])
  close(got[0], 1, 'R clamped')
  close(got[1], 0.6, 'G')
  close(got[2], 0.12, 'B')
})
