// 36c 2a：背景几何与兜底渐变颜色的单测。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FALLBACK_INNER_RGB, FALLBACK_OUTER_RGB, coverFit, fallbackGradientGeometry, hslToRgb8 } from './layout.ts'

test('coverFit：取较大的缩放比，纹理中心落在视口中心', () => {
  // 2000×1000 放进 1280×720：宽比 0.64、高比 0.72 → 取 0.72（高度刚好铺满，左右溢出被裁）。
  const a = coverFit(2000, 1000, 1280, 720)
  assert.ok(Math.abs(a.scale - 0.72) < 1e-12)
  assert.equal(a.centerX, 640)
  assert.equal(a.centerY, 360)
  // 竖图：1000×2000 → 宽比 1.28、高比 0.36 → 取 1.28。
  assert.ok(Math.abs(coverFit(1000, 2000, 1280, 720).scale - 1.28) < 1e-12)
  // 正好同比例：缩放 = 比例本身。
  assert.equal(coverFit(1920, 1080, 960, 540).scale, 0.5)
})

test('coverFit：缩放后的图总是盖住整个视口', () => {
  for (const [tw, th, vw, vh] of [
    [1920, 1080, 800, 600],
    [640, 480, 1920, 1080],
    [300, 3000, 1000, 500],
  ] as const) {
    const fit = coverFit(tw, th, vw, vh)
    assert.ok(tw * fit.scale >= vw - 1e-9 && th * fit.scale >= vh - 1e-9)
  }
})

test('coverFit：非法尺寸返回零缩放（不抛、不产生 NaN）', () => {
  const bad: Array<[number, number, number, number]> = [
    [0, 100, 100, 100],
    [100, 0, 100, 100],
    [100, 100, 0, 100],
    [100, 100, 100, -1],
  ]
  for (const [a, b, c, d] of bad) {
    const fit = coverFit(a, b, c, d)
    assert.equal(fit.scale, 0)
    assert.ok(Number.isFinite(fit.centerX) && Number.isFinite(fit.centerY))
  }
})

test('fallbackGradientGeometry：圆心 (50%, 40%)，半径 = 到最远角的距离（CSS circle 的 farthest-corner）', () => {
  const g = fallbackGradientGeometry(1000, 500)
  assert.equal(g.cx, 500)
  assert.equal(g.cy, 200)
  // 最远角是左下 / 右下：dx = 500，dy = 300。
  assert.ok(Math.abs(g.radius - Math.hypot(500, 300)) < 1e-9)
  // 圆心偏左：最远角在右侧。
  const h = fallbackGradientGeometry(100, 100)
  assert.ok(Math.abs(h.radius - Math.hypot(50, 60)) < 1e-9)
})

test('hslToRgb8：几个已知换算（CSS Color 4 §7.2）', () => {
  assert.deepEqual(hslToRgb8(0, 100, 50), [255, 0, 0])
  assert.deepEqual(hslToRgb8(120, 100, 25), [0, 128, 0])
  assert.deepEqual(hslToRgb8(240, 100, 50), [0, 0, 255])
  assert.deepEqual(hslToRgb8(0, 0, 50), [128, 128, 128])
  assert.deepEqual(hslToRgb8(0, 0, 100), [255, 255, 255])
  assert.deepEqual(hslToRgb8(0, 0, 0), [0, 0, 0])
  // 色相环绕：360 与 0 相同；负数同理。
  assert.deepEqual(hslToRgb8(360, 100, 50), hslToRgb8(0, 100, 50))
  assert.deepEqual(hslToRgb8(-120, 100, 50), hslToRgb8(240, 100, 50))
})

test('兜底渐变的两个端点颜色与 src/app.css 的 --gray-800 / --gray-950 令牌一致（令牌改了这里要红）', () => {
  const css = readFileSync(fileURLToPath(new URL('../../app.css', import.meta.url)), 'utf8')
  const token = (name: string): [number, number, number] => {
    const m = css.match(new RegExp(`${name}:\\s*hsl\\(\\s*(\\d+(?:\\.\\d+)?)\\s+(\\d+(?:\\.\\d+)?)%\\s+(\\d+(?:\\.\\d+)?)%\\s*\\)`))
    assert.ok(m, `app.css 里找不到 ${name}`)
    return hslToRgb8(Number(m[1]), Number(m[2]), Number(m[3]))
  }
  assert.deepEqual([...FALLBACK_INNER_RGB], token('--gray-800'))
  assert.deepEqual([...FALLBACK_OUTER_RGB], token('--gray-950'))
})
