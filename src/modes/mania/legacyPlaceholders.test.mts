// 39k：缺图替身的像素（纯函数）。期望值手算写死，不调被测函数的公式去算自己。
// 替身是预乘 alpha 的纯白（R = G = B = A）：颜色只来自渲染器给的 tint，所以像素本身必须无彩色。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COLUMN_LIGHT_PLACEHOLDER,
  HIT_EXPLOSION_PLACEHOLDER,
  HOLD_LIGHT_PLACEHOLDER,
  bakeColumnLightPlaceholder,
  bakeHitExplosionPlaceholder,
  bakeHoldLightPlaceholder,
} from './legacyPlaceholders.ts'

function bake(spec: { width: number; height: number }, fn: (out: Uint8Array) => void): Uint8Array {
  const out = new Uint8Array(spec.width * spec.height * 4)
  fn(out)
  return out
}

function alphaAt(data: Uint8Array, width: number, x: number, y: number): number {
  return data[(y * width + x) * 4 + 3]!
}

function assertAllWhitePremultiplied(data: Uint8Array): void {
  for (let p = 0; p < data.length; p += 4) {
    assert.equal(data[p], data[p + 3], `像素 ${p / 4} 的 R 应等于 A（无彩色）`)
    assert.equal(data[p + 1], data[p + 3], `像素 ${p / 4} 的 G 应等于 A（无彩色）`)
    assert.equal(data[p + 2], data[p + 3], `像素 ${p / 4} 的 B 应等于 A（无彩色）`)
  }
}

test('列光替身：8×300、无彩色；底边最亮、往上渐隐，横向均匀', () => {
  const { width, height } = COLUMN_LIGHT_PLACEHOLDER
  assert.deepEqual([width, height], [8, 300])
  const data = bake(COLUMN_LIGHT_PLACEHOLDER, bakeColumnLightPlaceholder)
  assertAllWhitePremultiplied(data)
  // 手算：底行 t = 299.5 / 300，alpha = 0.85 × t² × 255 = 216.03 → 216；顶行 t = 0.5 / 300，alpha = 0.0006 → 0；中间行 150（t = 0.5017）：0.85 × 0.25167 × 255 = 54.55 → 55。
  assert.equal(alphaAt(data, width, 0, 299), 216)
  assert.equal(alphaAt(data, width, 0, 0), 0)
  assert.equal(alphaAt(data, width, 0, 150), 55)
  for (let y = 1; y < height; y++) assert.ok(alphaAt(data, width, 3, y) >= alphaAt(data, width, 3, y - 1), `第 ${y} 行不应比上一行暗`)
  for (let x = 1; x < width; x++) assert.equal(alphaAt(data, width, x, 200), alphaAt(data, width, 0, 200), `第 ${x} 列应与第 0 列同值`)
})

test('打击光替身：64×64、无彩色；中心最亮、边缘与四角为 0，四向对称', () => {
  const { width, height, scale } = HIT_EXPLOSION_PLACEHOLDER
  assert.deepEqual([width, height, scale], [64, 64, 0.5])
  const data = bake(HIT_EXPLOSION_PLACEHOLDER, bakeHitExplosionPlaceholder)
  assertAllWhitePremultiplied(data)
  // 手算：中心四个像素距中心 (31.5, 31.5) 都是 0.7071，r = 0.7071 / 32 = 0.02210，0.9 × (1 − r)² × 255 = 219.47 → 219。
  for (const [x, y] of [[31, 31], [32, 31], [31, 32], [32, 32]] as const) assert.equal(alphaAt(data, width, x, y), 219, `中心 (${x}, ${y})`)
  // 四角 r = 1.39 → 0；边中点 (0, 31) r = 31.504 / 32 = 0.9845，0.9 × 0.0155² × 255 = 0.055 → 0。
  for (const [x, y] of [[0, 0], [63, 0], [0, 63], [63, 63], [0, 31], [31, 0]] as const) assert.equal(alphaAt(data, width, x, y), 0, `边缘 (${x}, ${y})`)
  for (let y = 0; y < height; y += 7) {
    for (let x = 0; x < width; x += 5) {
      assert.equal(alphaAt(data, width, x, y), alphaAt(data, width, width - 1 - x, y), `左右对称 (${x}, ${y})`)
      assert.equal(alphaAt(data, width, x, y), alphaAt(data, width, x, height - 1 - y), `上下对称 (${x}, ${y})`)
    }
  }
})

test('长条光替身：48×48、无彩色；中心 216，四角 0', () => {
  const { width, height, scale } = HOLD_LIGHT_PLACEHOLDER
  assert.deepEqual([width, height, scale], [48, 48, 0.5])
  const data = bake(HOLD_LIGHT_PLACEHOLDER, bakeHoldLightPlaceholder)
  assertAllWhitePremultiplied(data)
  // 手算：中心像素 (23, 23) 距中心 (23.5, 23.5) 为 0.7071，r = 0.7071 / 24 = 0.02946，0.9 × (1 − r)² × 255 = 216.18 → 216。
  assert.equal(alphaAt(data, width, 23, 23), 216)
  assert.equal(alphaAt(data, width, 0, 0), 0)
  assert.equal(alphaAt(data, width, 47, 47), 0)
})
