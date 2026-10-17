// 22h-1 单测：FL 光斑的烘焙（`flashlightBake.ts`，U9）。期望值手算：纹素坐标与距离在测试里写出来，不调用被测函数。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bakeFlashlightAlpha, flashlightEdgeWidth, flashlightRimAlpha } from './flashlightBake.ts'

/** 取 (i, j) 纹素的 A 通道（RGBA，行优先）。 */
function alphaAt(data: Uint8Array, w: number, i: number, j: number): number {
  return data[(j * w + i) * 4 + 3]!
}

const W = 201
const H = 201

test('U9 圆：中心 alpha 为 0，四角为 255（角上 ρ = √2 > 1）', () => {
  const circle = bakeFlashlightAlpha('circle', W, H, 1.4)
  assert.equal(alphaAt(circle, W, 100, 100), 0, '中心')
  assert.equal(alphaAt(circle, W, 0, 0), 255, '左上角')
  assert.equal(alphaAt(circle, W, 200, 0), 255, '右上角')
  assert.equal(alphaAt(circle, W, 0, 200), 255, '左下角')
  assert.equal(alphaAt(circle, W, 200, 200), 255, '右下角')
})

test('U9 圆：边缘中点（ρ=1）为 255；纹素 (170,100) 的 ρ=0.7，smoothness 1.4 时 (0.7−0.6)/0.4·255=63.75→64', () => {
  const circle = bakeFlashlightAlpha('circle', W, H, 1.4)
  assert.equal(alphaAt(circle, W, 0, 100), 255, '左边缘中点（ρ=1）')
  assert.equal(alphaAt(circle, W, 200, 100), 255, '右边缘中点（ρ=1）')
  assert.equal(alphaAt(circle, W, 170, 100), 64, 'ρ=0.7 的过渡中段')
})

test('U9 圆：沿半径单调不减（从中心到左边缘的一行，smoothness 1.4 与 1.1 都成立）', () => {
  for (const s of [1.4, 1.1]) {
    const circle = bakeFlashlightAlpha('circle', W, H, s)
    let prev = -1
    for (let i = 100; i >= 0; i--) {
      const a = alphaAt(circle, W, i, 100)
      assert.ok(a >= prev, `smoothness=${s} i=${i} a=${a} prev=${prev}`)
      prev = a
    }
  }
})

test('U9 圆：smoothness 1.1 与 1.4 的过渡宽度不同：ρ=0.7 处 1.1 为 0（0.7 < 0.9），1.4 为 64；ρ=0.92 处 1.1 为 51', () => {
  const s11 = bakeFlashlightAlpha('circle', W, H, 1.1)
  const s14 = bakeFlashlightAlpha('circle', W, H, 1.4)
  assert.equal(alphaAt(s11, W, 170, 100), 0, '1.1 在 ρ=0.7 为 0')
  assert.equal(alphaAt(s14, W, 170, 100), 64, '1.4 在 ρ=0.7 为 64')
  assert.equal(alphaAt(s11, W, 192, 100), 51, '1.1 在 ρ=0.92：(0.92−0.9)/0.1·255=51')
})

test('U9 圆：偶数尺寸的中心仍为 0（中心落在四个纹素之间，最近的 ρ≈0.007）', () => {
  const circle = bakeFlashlightAlpha('circle', 200, 200, 1.4)
  assert.equal(alphaAt(circle, 200, 99, 99), 0)
  assert.equal(alphaAt(circle, 200, 100, 100), 0)
  assert.equal(alphaAt(circle, 200, 0, 0), 255)
})

test('U9 带：中线为 0，上下边缘行为 255，横向铺满（同一行所有列相等）', () => {
  const band = bakeFlashlightAlpha('band', 3, H, 1.4)
  assert.equal(alphaAt(band, 3, 0, 100), 0, '中线')
  assert.equal(alphaAt(band, 3, 1, 100), 0, '中线（中间列）')
  assert.equal(alphaAt(band, 3, 0, 0), 255, '上边缘行')
  assert.equal(alphaAt(band, 3, 0, 200), 255, '下边缘行')
  for (let i = 0; i < 3; i++) assert.equal(alphaAt(band, 3, i, 0), 255, `上边缘第 ${i} 列`)
})

test('U9 带：ν=|y|/半高；smoothness 1.4 时 ν=0.7 为 (0.7−0.2)/0.8·255=159.375→159，ν=0.5 为 (0.5−0.2)/0.8·255=95.625→96', () => {
  const band = bakeFlashlightAlpha('band', 3, H, 1.4)
  assert.equal(alphaAt(band, 3, 0, 170), 159, 'ν=0.7')
  assert.equal(alphaAt(band, 3, 0, 150), 96, 'ν=0.5')
  assert.equal(alphaAt(band, 3, 2, 170), 159, 'ν=0.7 的另一列也相同')
})

test('U9 带：smoothness 1.1 与 1.4 的过渡宽度不同：ν=0.7 处 1.1 为 0，ν=0.92 处 1.1 为 153（(0.92−0.8)/0.2·255）', () => {
  const s11 = bakeFlashlightAlpha('band', 3, H, 1.1)
  assert.equal(alphaAt(s11, 3, 0, 170), 0, '1.1 在 ν=0.7 为 0')
  assert.equal(alphaAt(s11, 3, 0, 192), 153, '1.1 在 ν=0.92')
})

test('U9 带：沿竖直方向从中线到边缘单调不减', () => {
  const band = bakeFlashlightAlpha('band', 3, H, 1.4)
  let prev = -1
  for (let j = 100; j >= 0; j--) {
    const a = alphaAt(band, 3, 0, j)
    assert.ok(a >= prev, `j=${j} a=${a} prev=${prev}`)
    prev = a
  }
})

test('U9 输出：RGBA，长度 w·h·4，RGB 恒为 0（黑、无彩色，允许 ruleset tint）', () => {
  const circle = bakeFlashlightAlpha('circle', 17, 9, 1.4)
  assert.equal(circle.length, 17 * 9 * 4)
  for (let p = 0; p < 17 * 9; p++) {
    assert.equal(circle[p * 4], 0)
    assert.equal(circle[p * 4 + 1], 0)
    assert.equal(circle[p * 4 + 2], 0)
  }
})

test('U9 边缘宽：圆 1.1→0.1、1.4→0.4；带 1.1→0.2、1.4→0.8（带的边缘宽按半高归一化，2(s−1)）', () => {
  assert.ok(Math.abs(flashlightEdgeWidth('circle', 1.1) - 0.1) < 1e-9)
  assert.ok(Math.abs(flashlightEdgeWidth('circle', 1.4) - 0.4) < 1e-9)
  assert.ok(Math.abs(flashlightEdgeWidth('band', 1.1) - 0.2) < 1e-9)
  assert.ok(Math.abs(flashlightEdgeWidth('band', 1.4) - 0.8) < 1e-9)
  assert.equal(flashlightEdgeWidth('band', 2), 1, '夹到 1，中线仍为 0')
})

test('U9 smoothness=1 为硬边：ρ<1 为 0，ρ≥1 为 255；rimAlpha 在过渡宽为 0 时不做插值', () => {
  const hard = bakeFlashlightAlpha('circle', W, H, 1)
  assert.equal(alphaAt(hard, W, 170, 100), 0)
  assert.equal(alphaAt(hard, W, 199, 100), 0, 'ρ=0.99')
  assert.equal(alphaAt(hard, W, 0, 100), 255, 'ρ=1')
  assert.equal(flashlightRimAlpha(0.999, 0), 0)
  assert.equal(flashlightRimAlpha(1, 0), 255)
})

test('U9 输入校验：纹理尺寸须为 ≥2 的整数，smoothness 须有限', () => {
  assert.throws(() => bakeFlashlightAlpha('circle', 1, 5, 1.4), RangeError)
  assert.throws(() => bakeFlashlightAlpha('band', 4, 4.5, 1.4), RangeError)
  assert.throws(() => bakeFlashlightAlpha('circle', 8, 8, Number.NaN), RangeError)
})
