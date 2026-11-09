// 39e 段 3：taiko 旧版摇铃的剩余次数数字（官方 `LegacySwell.remainingHitsText`，D337）。摇铃本体与游玩中的端到端归 39j，这里钉本票交付的那串数字。
//
// 期望值是照官方源码手算的字面数字（pinned-b11b274d `LegacySwell.cs`）：
//   - 文字 = RequiredHits - numHits（:120 `animateSwellProgress`）；一次没打 = RequiredHits（:149 Idle 分支）；
//   - 缩放目标 = 1.6 - 0.6 × remaining / required，每帧 DampContinuously(当前, 目标, 17.5, |Time.Elapsed|)（:130-131）；初始缩放 1（:97）；
//   - 位置：摇铃主体中心下方 130 单位、居中（:90-96 `Anchor = Centre, Origin = Centre, Position = (0, 130)`）；
//   - 字体：Score 字体，不定宽（`new LegacySpriteText(LegacyFont.Score)`，没设 FixedWidth）。
// DampContinuously(c, t, h, dt) = c + (t - c) × (1 - 0.5^(dt / h))（framework Interpolation.cs:47-51）；dt 取整个半衰期的倍数时结果是精确的二进制小数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture, TextureSource } from 'pixi.js'
import type { LegacyFontKit } from '../../skin/legacyFontKit.ts'
import type { LegacyGlyphTexture } from '../../skin/legacyGlyphTexture.ts'
import { LegacySwellRemainingHits, remainingHitsScaleTarget, remainingHitsText } from './legacySwellRemainingHits.ts'

test('文字 = 所需次数 - 已打次数：所需 10，没打是 10，打 5 次是 5，打满是 0', () => {
  assert.equal(remainingHitsText(10, 0), '10')
  assert.equal(remainingHitsText(10, 5), '5')
  assert.equal(remainingHitsText(10, 10), '0')
})

test('缩放目标 = 1.6 - 0.6 × 剩余 / 所需：没打 1.0，打 5 次 1.3，打满 1.6', () => {
  assert.equal(remainingHitsScaleTarget(10, 0), 1)
  assert.ok(Math.abs(remainingHitsScaleTarget(10, 5) - 1.3) < 1e-12)
  assert.equal(remainingHitsScaleTarget(10, 10), 1.6)
  assert.ok(Math.abs(remainingHitsScaleTarget(4, 1) - (1.6 - 0.6 * 0.75)) < 1e-12)
})

// 字形宽 = 20 + 数字，高 30；分数字体字距缺省 0
function kit(overlap = 0): LegacyFontKit {
  const glyphs = new Map<string, LegacyGlyphTexture | null>()
  for (let i = 0; i < 10; i++) {
    const texture = new Texture({ source: new TextureSource({ width: 20 + i, height: 30, resolution: 1 }) })
    glyphs.set(`score-${i}`, { textureName: `score-${i}`, url: `url:score-${i}`, scale: 1, texture, width: 20 + i, height: 30 })
  }
  return { kind: 'score', prefix: 'score', overlap, glyphs }
}

test('初始：缩放 1（Scale = Vector2.One），文字空，直到第一次 update', () => {
  const hits = new LegacySwellRemainingHits(kit())
  assert.equal(hits.scale, 1)
  assert.equal(hits.read().text, '')
})

test('每帧按 DampContinuously(当前, 目标, 17.5, |帧时间|) 逼近：整半衰期的帧时间给精确值', () => {
  const hits = new LegacySwellRemainingHits(kit())
  hits.update(10, 5, 17.5) // 目标 1.3：1 + 0.3 × 0.5 = 1.15
  assert.ok(Math.abs(hits.scale - 1.15) < 1e-12, `第一帧：${hits.scale}`)
  hits.update(10, 5, 17.5) // 误差再减半：1.3 - 0.075 = 1.225
  assert.ok(Math.abs(hits.scale - 1.225) < 1e-12, `第二帧：${hits.scale}`)
  hits.update(10, 5, 35) // 两个半衰期：误差 0.075 / 4 = 0.01875 → 1.28125
  assert.ok(Math.abs(hits.scale - 1.28125) < 1e-12, `第三帧：${hits.scale}`)
})

test('帧时间取绝对值（回退时同样逼近）；帧时间 0 时缩放不动', () => {
  const hits = new LegacySwellRemainingHits(kit())
  hits.update(10, 5, -17.5)
  assert.ok(Math.abs(hits.scale - 1.15) < 1e-12)
  hits.update(10, 5, 0)
  assert.ok(Math.abs(hits.scale - 1.15) < 1e-12)
})

test('不同帧率逼近同一条曲线：两帧 8.75ms 与一帧 17.5ms 的结果相同', () => {
  const a = new LegacySwellRemainingHits(kit())
  a.update(10, 5, 8.75)
  a.update(10, 5, 8.75)
  const b = new LegacySwellRemainingHits(kit())
  b.update(10, 5, 17.5)
  assert.ok(Math.abs(a.scale - b.scale) < 1e-12)
})

test('文字跟着打击次数：打到第 5 下变成 5，打满变成 0', () => {
  const hits = new LegacySwellRemainingHits(kit())
  hits.update(10, 0, 16)
  assert.equal(hits.read().text, '10')
  hits.update(10, 5, 16)
  assert.equal(hits.read().text, '5')
  hits.update(10, 10, 16)
  assert.equal(hits.read().text, '0')
})

test('数字行：字形取自皮肤的 score-N 贴图，居中，位置在摇铃主体中心下方 130 单位，缩放 = 逼近出的缩放 × 单位像素', () => {
  const k = kit()
  const hits = new LegacySwellRemainingHits(k)
  hits.update(12, 0, 16) // 文字 "12"
  hits.place(500, 300, 2) // 主体中心 (500, 300)，每单位 2 像素
  assert.deepEqual([hits.container.position.x, hits.container.position.y], [500, 300 + 130 * 2])
  assert.equal(hits.container.scale.x, 1 * 2, '没打：目标 1.0，初始 1，不动')
  const reading = hits.read()
  assert.deepEqual(reading.glyphs.map((g) => g.textureName), ['score-1', 'score-2'])
  // 整行宽 21 + 22 = 43，缩放 2 → 86，以 x = 500 为中心；高 30 → 60，以 y = 560 为中心
  assert.deepEqual(reading.bounds, { x: 500 - 43, y: 560 - 30, width: 86, height: 60 })
})

test('字距用 ScoreOverlap：正数拉近', () => {
  const hits = new LegacySwellRemainingHits(kit(3))
  hits.update(12, 0, 16)
  hits.place(0, 0, 1)
  const [a, b] = hits.container.children
  assert.equal(b!.x - a!.x, 21 - 3)
})

test('缺个别字形跳过那一位（同字体层）', () => {
  const k = kit()
  ;(k.glyphs as Map<string, LegacyGlyphTexture | null>).set('score-2', null)
  const hits = new LegacySwellRemainingHits(k)
  hits.update(12, 0, 16)
  assert.deepEqual(hits.read().glyphs.map((g) => g.textureName), ['score-1'])
})
