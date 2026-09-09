import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOsuPlayfieldTransform, GAME_AREA_SIZE, OSU_PLAYFIELD_BASE_SIZE } from './PlayfieldTransform.ts'

test('toCanvas/toOsuPixel 互为精确逆变换', () => {
  const t = createOsuPlayfieldTransform(1920, 1080)
  for (const [x, y] of [
    [0, 0],
    [512, 384],
    [256, 192],
    [-100, -50], // approach circle 起手的合法溢出：负坐标也要能算
    [700, 500],
  ]) {
    const canvas = t.toCanvas(x!, y!)
    const back = t.toOsuPixel(canvas.x, canvas.y)
    assert.ok(Math.abs(back.x - x!) < 1e-9, `x round-trip: ${back.x} vs ${x}`)
    assert.ok(Math.abs(back.y - y!) < 1e-9, `y round-trip: ${back.y} vs ${y}`)
  }
})

test('画布恰好是 1024x768 时，顶部留白 ≈ 12%（(76.8+8*1.6)/768），不是对称居中的 10%', () => {
  const t = createOsuPlayfieldTransform(GAME_AREA_SIZE.width, GAME_AREA_SIZE.height)
  const topOfPlayfield = t.toCanvas(0, 0).y
  const topInsetRatio = topOfPlayfield / GAME_AREA_SIZE.height
  assert.ok(Math.abs(topInsetRatio - (76.8 + 8 * 1.6) / 768) < 1e-9)
  assert.ok(Math.abs(topInsetRatio - 0.11666666666) < 1e-6, `实测顶部留白比例 ${topInsetRatio}`)

  const bottomOfPlayfield = t.toCanvas(0, OSU_PLAYFIELD_BASE_SIZE.height).y
  const bottomInset = GAME_AREA_SIZE.height - bottomOfPlayfield
  // 下移让顶部留白 > 底部留白（不是对称居中）——这正是"顶部内缩"这个说法成立的原因。
  assert.ok(topOfPlayfield > bottomInset, 'AlignWithStoryboard 下移后顶部留白应该比底部留白大')
})

test('scale 与 toCanvas 用的是同一个线性系数：两点距离按 scale 缩放', () => {
  const t = createOsuPlayfieldTransform(1600, 900)
  const a = t.toCanvas(100, 100)
  const b = t.toCanvas(100 + 64, 100) // 64 osu!pixel ≈ OBJECT_RADIUS
  assert.ok(Math.abs(b.x - a.x - 64 * t.scale) < 1e-9)
})

test('画布比 4:3 更宽（16:9）时，高度轴是约束轴——1024x768 逻辑区域的高度恰好等于画布高度', () => {
  const t = createOsuPlayfieldTransform(1920, 1080)
  // gameScale = min(1920/1024, 1080/768) = min(1.875, 1.40625) = 1.40625（高度轴更紧）。
  const gameScale = 1080 / 768
  // 用 (0,0)→(512,0) 与 (0,0)→(0,384) 两段距离反推 gameScale*contentScale，contentScale=1.6 恒定。
  const originCanvas = t.toCanvas(0, 0)
  const xEdge = t.toCanvas(OSU_PLAYFIELD_BASE_SIZE.width, 0)
  const totalScale = (xEdge.x - originCanvas.x) / OSU_PLAYFIELD_BASE_SIZE.width
  assert.ok(Math.abs(totalScale - gameScale * 1.6) < 1e-9)
})

test('比 4:3 更窄（竖屏）时同样只在一处换算：不抛错、round-trip 仍然精确', () => {
  const t = createOsuPlayfieldTransform(600, 1200)
  const canvas = t.toCanvas(256, 192)
  const back = t.toOsuPixel(canvas.x, canvas.y)
  assert.ok(Math.abs(back.x - 256) < 1e-9)
  assert.ok(Math.abs(back.y - 192) < 1e-9)
})
