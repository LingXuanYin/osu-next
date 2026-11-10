import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bodyLightAlphaAt, explosionAlphaAt, legacyColumnLightFrameLengthMs, legacyLightFrameIndex, legacyLightFrameLengthMs, legacyLightScale } from './legacyLights.ts'

// 期望值一律写成字面量，手算过程写在注释里。
// 打击光帧长 max(1000/60, 170/帧数)（LegacyHitExplosion.cs:41-44）；打击光透明度 80 ms 淡入、120 ms 淡出（:66-72）。
// 长条光透明度：按住 80 ms 淡入、松开 120 ms 淡出（LegacyBodyPiece.cs:119-138）。缩放（LegacySkin.cs:285-305）。

const EPS = 1e-6

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${label}: got ${actual}, want ${expected}`)
}

test('打击光帧长：帧数 3 → 56.666…，帧数 12 → 16.666…，帧数 10 → 17，帧数 0 → 0', () => {
  // 手算：170/3 = 56.666…，与 1000/60 = 16.666… 取大 → 56.666…。
  //       170/12 = 14.166…，与 16.666… 取大 → 16.666…。
  //       170/10 = 17，与 16.666… 取大 → 17。帧数 0 按官方为 0。
  close(legacyLightFrameLengthMs(3), 56.6666666667, 'frames 3')
  close(legacyLightFrameLengthMs(12), 16.6666666667, 'frames 12')
  close(legacyLightFrameLengthMs(10), 17, 'frames 10')
  assert.equal(legacyLightFrameLengthMs(0), 0)
})

test('列光帧长：fps 60 → 16.666…，fps 24 → 41.666…', () => {
  // 手算：1000/60 = 16.666…；1000/24 = 41.666…。
  close(legacyColumnLightFrameLengthMs(60), 16.6666666667, 'fps 60')
  close(legacyColumnLightFrameLengthMs(24), 41.6666666667, 'fps 24')
})

test('帧号：不循环时停在最后一帧（3 帧、每帧 100 ms）', () => {
  // 手算：250 ms → floor(2.5) = 2；350 ms → floor(3.5) = 3，超过末帧 2，停在 2；1000 ms → 10，停在 2。
  const common = { frameCount: 3, frameLengthMs: 100, looping: false }
  assert.equal(legacyLightFrameIndex({ elapsedMs: 0, ...common }), 0)
  assert.equal(legacyLightFrameIndex({ elapsedMs: 250, ...common }), 2)
  assert.equal(legacyLightFrameIndex({ elapsedMs: 350, ...common }), 2)
  assert.equal(legacyLightFrameIndex({ elapsedMs: 1000, ...common }), 2)
})

test('帧号：循环时取模（3 帧、每帧 100 ms）', () => {
  // 手算：250 ms → 2；350 ms → floor(3.5) = 3，3 % 3 = 0；1050 ms → 10，10 % 3 = 1。
  const common = { frameCount: 3, frameLengthMs: 100, looping: true }
  assert.equal(legacyLightFrameIndex({ elapsedMs: 250, ...common }), 2)
  assert.equal(legacyLightFrameIndex({ elapsedMs: 350, ...common }), 0)
  assert.equal(legacyLightFrameIndex({ elapsedMs: 1050, ...common }), 1)
})

test('打击光透明度：0、40、80、140、200、250 ms 为 0、0.5、1、0.5、0、0；命中前为 0', () => {
  // 手算：0 → 0/80 = 0；40 → 40/80 = 0.5；80 → 1 − 0/120 = 1；140 → 1 − 60/120 = 0.5；
  //       200 → 满 200 ms，为 0；250 → 0；−1（命中前）→ 0。
  assert.equal(explosionAlphaAt(0), 0)
  assert.equal(explosionAlphaAt(40), 0.5)
  assert.equal(explosionAlphaAt(80), 1)
  assert.equal(explosionAlphaAt(140), 0.5)
  assert.equal(explosionAlphaAt(200), 0)
  assert.equal(explosionAlphaAt(250), 0)
  assert.equal(explosionAlphaAt(-1), 0)
})

test('长条光：按住 40 ms 为 0.5，按住 200 ms 为 1', () => {
  // 手算：40 ms → 40/80 = 0.5；200 ms → min(1, 200/80) = 1。
  assert.equal(bodyLightAlphaAt({ holdStartMs: 0, holdEndMs: null, nowMs: 40 }), 0.5)
  assert.equal(bodyLightAlphaAt({ holdStartMs: 0, holdEndMs: null, nowMs: 200 }), 1)
})

test('长条光：按住到 200 ms 后松开，松开后 60 ms 为 0.5，120 ms 为 0', () => {
  // 手算：松开于 200，那时已淡入到 min(1, 200/80) = 1。60 ms 后 1 × (1 − 60/120) = 0.5；120 ms 后 1 × 0 = 0。
  const base = { holdStartMs: 0, holdEndMs: 200 }
  assert.equal(bodyLightAlphaAt({ ...base, nowMs: 260 }), 0.5)
  assert.equal(bodyLightAlphaAt({ ...base, nowMs: 320 }), 0)
})

test('长条光：淡入一半时松开，从 0.5 开始淡出，松开后 60 ms 为 0.25', () => {
  // 手算：松开于 40，那时淡入到 40/80 = 0.5。之后 60 ms：0.5 × (1 − 60/120) = 0.25。
  assert.equal(bodyLightAlphaAt({ holdStartMs: 0, holdEndMs: 40, nowMs: 100 }), 0.25)
})

test('长条光：淡出中再按下，从淡出到的 0.5 起淡入，按住 40 ms 为 0.75、80 ms 为 1', () => {
  // 手算：第一次按住 0–200，松开于 200，松开后 60 ms（260）为 0.5。
  // 260 再按下，startAlpha = 0.5。按住 40 ms（300）：0.5 + (1 − 0.5) × 40/80 = 0.75。
  // 按住 80 ms（340）：0.5 + 0.5 × 1 = 1。
  assert.equal(bodyLightAlphaAt({ holdStartMs: 260, holdEndMs: null, nowMs: 300, startAlpha: 0.5 }), 0.75)
  assert.equal(bodyLightAlphaAt({ holdStartMs: 260, holdEndMs: null, nowMs: 340, startAlpha: 0.5 }), 1)
})

test('长条光：按住开始之前为 0', () => {
  assert.equal(bodyLightAlphaAt({ holdStartMs: 100, holdEndMs: null, nowMs: 50 }), 0)
  assert.equal(bodyLightAlphaAt({ holdStartMs: null, holdEndMs: null, nowMs: 50 }), 0)
})

test('缩放：Version 2.4 → 1（任何宽度）', () => {
  // 手算：2.4 < 2.5，直接为 1，不看宽度。
  assert.equal(legacyLightScale({ version: 2.4, widthPx: 72, columnWidthPx: 48 }), 1)
})

test('缩放：Version 2.7 且宽度 0、列宽 48 → 1', () => {
  // 手算：宽度为 0，取列宽 48；48 / 48 = 1。
  assert.equal(legacyLightScale({ version: 2.7, widthPx: 0, columnWidthPx: 48 }), 1)
})

test('缩放：Version 2.7、宽度 0、列宽 60 → 1.25', () => {
  // 手算：60 / 48 = 1.25。
  assert.equal(legacyLightScale({ version: 2.7, widthPx: 0, columnWidthPx: 60 }), 1.25)
})

test('缩放：Version 2.7、宽度 72 → 1.5（宽度非 0 时用宽度，不用列宽）', () => {
  // 手算：72 / 48 = 1.5（列宽为 48 也一样，本例取列宽 48 以证明取的是宽度）。
  assert.equal(legacyLightScale({ version: 2.7, widthPx: 72, columnWidthPx: 48 }), 1.5)
})
