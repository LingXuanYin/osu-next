// 18b 块 B3 单测（kiaiFlash.ts）：Argon 逐音符 kiai 闪。拍的时刻与拍长由参数注入，不 import beatSync.ts。
//
// **预期值纪律**：期望值从 ArgonCirclePiece.cs:22、:24、:55、:105-113 的常数手算，过程写在用例注释里。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kiaiFlashAlpha, kiaiFlashStartMs, type KiaiBeat } from './kiaiFlash.ts'

const EPS = 1e-6

function near(actual: number, expected: number, msg: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg}：实际 ${actual}，期望 ${expected}`)
}

/** 拍 b = 1000，BL = 500，kiai 段内（默认）：f = 920，淡出 0.75 × 500 = 375，到 1295 结束。 */
const KIAI_BEAT_1000: KiaiBeat = { timeMs: 1000, beatLengthMs: 500, kiai: true }

test('拍提前 80 ms：闪的起点 f = b − 80（ArgonCirclePiece.cs:22、:55；BeatSyncedContainer.cs:149-150）', () => {
  assert.equal(kiaiFlashStartMs(1000), 920)
})

test('闪的起点：t = 920 时 alpha = 0.15（FadeTo(0.15) 瞬时）；t = 919 尚未闪', () => {
  const base = { appearAtMs: 0, judgedAtMs: null, latestBeat: KIAI_BEAT_1000 }
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 920 }), 0.15, 'f 处')
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 919 }), 0, 'f 之前')
})

test('淡出 0.75·BL（OutSine）：τ = 187.5 时 0.15 · (1 − sin(π/4)) = 0.04393398；τ = 375 时归零', () => {
  // p = 187.5 / 375 = 0.5，OutSine(0.5) = sin(π/4) = 0.70710678。
  const base = { appearAtMs: 0, judgedAtMs: null, latestBeat: KIAI_BEAT_1000 }
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 1107.5 }), 0.15 * (1 - Math.sin(Math.PI / 4)), 'τ = 187.5')
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 1295 }), 0, 'τ = 375')
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 1300 }), 0, 'τ > 375')
})

test('非 kiai 拍、没有拍：不闪（ArgonCirclePiece.cs:105-106）', () => {
  near(kiaiFlashAlpha({ trackTimeMs: 920, appearAtMs: 0, judgedAtMs: null, latestBeat: { ...KIAI_BEAT_1000, kiai: false } }), 0, '非 kiai 拍')
  near(kiaiFlashAlpha({ trackTimeMs: 920, appearAtMs: 0, judgedAtMs: null, latestBeat: null }), 0, '没有拍')
})

test('入场晚于拍的闪起点：这一拍不闪（ArgonCirclePiece 只在活着时收到拍）', () => {
  near(kiaiFlashAlpha({ trackTimeMs: 920, appearAtMs: 921, judgedAtMs: null, latestBeat: KIAI_BEAT_1000 }), 0, '入场在 f 之后')
  near(kiaiFlashAlpha({ trackTimeMs: 920, appearAtMs: 920, judgedAtMs: null, latestBeat: KIAI_BEAT_1000 }), 0.15, '入场恰在 f')
})

test('判定：拍时刻已判定（非 Idle）不闪；判定之后不再是拍闪（白闪接管）', () => {
  // 判定于 900（早于 f = 920）：整段都不闪。
  near(kiaiFlashAlpha({ trackTimeMs: 920, appearAtMs: 0, judgedAtMs: 900, latestBeat: KIAI_BEAT_1000 }), 0, '拍前已判定')
  // 判定于 1000（晚于 f）：闪到 1000 为止，之后为 0。
  near(kiaiFlashAlpha({ trackTimeMs: 920, appearAtMs: 0, judgedAtMs: 1000, latestBeat: KIAI_BEAT_1000 }), 0.15, '拍后判定，判定前')
  near(kiaiFlashAlpha({ trackTimeMs: 1000, appearAtMs: 0, judgedAtMs: 1000, latestBeat: KIAI_BEAT_1000 }), 0, '判定时刻起不再是拍闪')
})

test('连着两拍：新一拍的 FadeTo(0.15) 把旧拍的淡出截断在 f_new（TargetGroupingTransformTracker.cs:128-143、:153-157）', () => {
  // 旧拍 b1 = 1000、BL 500，f1 = 920，淡出到 1295。新拍 b2 = 1100、BL 100，f2 = 1020，淡出 75 ms。
  // 旧拍在 1020 的值是 0.15 · (1 − sin(π/2 · 100/375)) = 0.08898950；截断后 alpha 直接是新拍的 0.15，旧曲线不再出现。
  const latest: KiaiBeat = { timeMs: 1100, beatLengthMs: 100, kiai: true }
  const base = { appearAtMs: 0, judgedAtMs: null }
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 1020, latestBeat: latest }), 0.15, '新拍的起点（不是旧曲线的 0.0890）')
  // τ2 = 37.5 = 0.5 · 75，新拍的 OutSine 中点 0.15 · (1 − sin(π/4)) = 0.04393398。
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 1057.5, latestBeat: latest }), 0.15 * (1 - Math.sin(Math.PI / 4)), '新拍的中点')
  near(kiaiFlashAlpha({ ...base, trackTimeMs: 1095, latestBeat: latest }), 0, '新拍的淡出结束')
})
