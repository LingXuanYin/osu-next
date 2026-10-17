// `catchHyperTint.ts` / `catchTransform.ts` / `catchGlow.ts` 单测（19f-a）。
// 这三份是从渲染器逐字抽出的（19f-a 接线后渲染器改成 re-export，与旧定义逐位相同的对拍测试已随之删除，因为接线后它们恒等）；
// 这里钉关键数值。裁定 6 的染色由 Pixi 容器 `tint` 相乘完成，不再有自己的相乘函数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hyperDashCatcherTint, lerpColourLinear, linearToSrgb, srgbToLinear } from './catchHyperTint.ts'
import { computeTransform, toCanvas } from './catchTransform.ts'
import { bakeGlowAlpha, edgeGlowExtent, edgeGlowFactor } from './catchGlow.ts'
import { HYPER_DASH_TRANSITION_DURATION_MS } from './geometry.ts'

test('过渡：180 ms、OutQuint、线性空间；端点精确', () => {
  assert.equal(HYPER_DASH_TRANSITION_DURATION_MS, 180)
  assert.equal(hyperDashCatcherTint(true, 1000, 0, 1000, 0xff0000), 0xffffff)
  assert.equal(hyperDashCatcherTint(true, 1000, 0, 1180, 0xff0000), 0xff0000)
  assert.equal(hyperDashCatcherTint(true, 1000, 0, 9000, 0xff0000), 0xff0000)
  assert.equal(hyperDashCatcherTint(false, 2000, 1, 2180, 0xff0000), 0xffffff)
  assert.equal(hyperDashCatcherTint(true, null, 0, 123, 0xff0000), 0xff0000)
  assert.equal(hyperDashCatcherTint(false, null, 0, 123, 0xff0000), 0xffffff)
  // 90 ms 处：OutQuint(0.5) = 0.96875，白 → 红的 G/B 在线性空间里 1 → 0.03125
  const mid = hyperDashCatcherTint(true, 1000, 0, 1090, 0xff0000)
  const g = (mid >> 8) & 0xff
  const expected = Math.round(linearToSrgb(1 - 0.96875) * 255)
  assert.equal(g, expected)
  assert.equal((mid >> 16) & 0xff, 0xff)
})

test('过渡时长是参数：360 ms 时 180 ms 处只走到一半的缓动位置', () => {
  const half = hyperDashCatcherTint(true, 1000, 0, 1180, 0xff0000, 360)
  assert.equal(half, hyperDashCatcherTint(true, 1000, 0, 1090, 0xff0000))
  assert.notEqual(half, 0xff0000)
  assert.equal(hyperDashCatcherTint(true, 1000, 0, 1360, 0xff0000, 360), 0xff0000)
})

test('线性空间转换与插值：往返、端点短路、白→红 0.5 处 G = 188（线性 0.5 → sRGB 0.7354）', () => {
  assert.equal(srgbToLinear(1), 1)
  assert.equal(linearToSrgb(1), 1)
  assert.ok(Math.abs(srgbToLinear(linearToSrgb(0.25)) - 0.25) < 1e-12)
  assert.equal(lerpColourLinear(0x123456, 0xabcdef, 0), 0x123456)
  assert.equal(lerpColourLinear(0x123456, 0xabcdef, 1), 0xabcdef)
  assert.equal(lerpColourLinear(0x123456, 0xabcdef, -3), 0x123456)
  const m = lerpColourLinear(0xffffff, 0xff0000, 0.5)
  assert.equal((m >> 16) & 0xff, 255)
  assert.ok(Math.abs(((m >> 8) & 0xff) - 188) <= 1, String((m >> 8) & 0xff))
})

test('sRGB 线性段与幂段的官方常量（Color4Extensions.cs:23,39）：两段各取一个点钉死', () => {
  // 线性段：c <= 0.04045 ⇒ c / 12.92；linearToSrgb：c < 0.0031308 ⇒ 12.92 * c
  assert.ok(Math.abs(srgbToLinear(0.02) - 0.02 / 12.92) < 1e-15)
  assert.ok(Math.abs(linearToSrgb(0.002) - 0.002 * 12.92) < 1e-15)
  // 幂段：((c + 0.055) / 1.055) ^ 2.4；1.055 * c ^ (1/2.4) - 0.055
  assert.ok(Math.abs(srgbToLinear(0.5) - 0.21404114048223255) < 1e-12)
  assert.ok(Math.abs(linearToSrgb(0.5) - 0.7353569830524495) < 1e-12)
  // 分段点两侧连续（差 < 1e-6）：常量写错一位会在这里断开
  assert.ok(Math.abs(srgbToLinear(0.04045) - srgbToLinear(0.04045 + 1e-9)) < 1e-6)
  assert.ok(Math.abs(linearToSrgb(0.0031308 - 1e-9) - linearToSrgb(0.0031308 + 1e-9)) < 1e-6)
})

test('sRGB 分段点两侧各取一点（独立算式）：srgbToLinear 在 0.04045 之上走幂段、之下走线性段；linearToSrgb 在 0.0031308 同理', () => {
  const pow = (c: number): number => ((c + 0.055) / 1.055) ** 2.4
  assert.ok(Math.abs(srgbToLinear(0.045) - pow(0.045)) < 1e-14)
  assert.ok(Math.abs(srgbToLinear(0.04) - 0.04 / 12.92) < 1e-14)
  const inv = (c: number): number => 1.055 * c ** (1 / 2.4) - 0.055
  assert.ok(Math.abs(linearToSrgb(0.0035) - inv(0.0035)) < 1e-14)
  assert.ok(Math.abs(linearToSrgb(0.003) - 12.92 * 0.003) < 1e-14)
})

test('computeTransform / toCanvas：1920×1080 → 2.25 / (384, 162)；1280×720 → 1.5；800×600 → 1.25', () => {
  // 19h-b：垂直锚点 76.8 → 115.2（官方 `CatchPlayfieldAdjustmentContainer.cs:55`），1920×1080：gameScale = 1.40625，originY = 0 + 115.2·1.40625 = 162（旧值 108）。
  const t = computeTransform(1920, 1080)
  assert.equal(t.scale, 2.25)
  assert.equal(t.originX, 384)
  assert.ok(Math.abs(t.originY - 162) < 1e-9)
  assert.equal(computeTransform(1280, 720).scale, 1.5)
  assert.equal(computeTransform(800, 600).scale, 1.25)
  assert.deepEqual(toCanvas({ originX: 10, originY: 20, scale: 2 }, 3, 4), { x: 16, y: 28 })
})

test('edgeGlowFactor / edgeGlowExtent / bakeGlowAlpha：校准值与烘焙形状', () => {
  // 校准（头注释）：100×100 方盒、R=10、圆角 0 ⇒ 盒内 1、外 5 处 0.25、外 10 处 0
  assert.equal(edgeGlowFactor(0, 0, 100, 100, 0, 10, 0), 1)
  assert.ok(Math.abs(edgeGlowFactor(55, 0, 100, 100, 0, 10, 0) - 0.25) < 1e-12)
  assert.equal(edgeGlowFactor(60, 0, 100, 100, 0, 10, 0), 0)
})

// ---------------------------------------------------------------------------
// 19f-a 补：抽出模块后与旧渲染器的对拍测试删除了，原本由对拍杀死的变异在这里用独立算式 / 手算字面量重新钉死。
// ---------------------------------------------------------------------------

test('lerpColourLinear 逐通道四舍五入（独立算式 + 手算字面量）：0x10a0f0 → 0xf0c010 在 0.5 处三个通道的小数部分都 > 0.5，floor 与 round 差 1', () => {
  const dec = (b: number): number => {
    const c = b / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const enc = (l: number): number => 255 * (l < 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)
  const from = 0x10a0f0
  const to = 0xf0c010
  const ch = [16, 8, 0].map((s) => enc(dec((from >> s) & 255) + (dec((to >> s) & 255) - dec((from >> s) & 255)) * 0.5))
  for (const v of ch) assert.ok(v - Math.floor(v) > 0.5, `夹具前提：该点必须落在 .5 之上才能区分 floor 与 round，实际 ${v}`)
  assert.equal(lerpColourLinear(from, to, 0.5), (Math.round(ch[0]!) << 16) | (Math.round(ch[1]!) << 8) | Math.round(ch[2]!))
  assert.equal(lerpColourLinear(from, to, 0.5), 0xb1b1b1)
})

test('computeTransform 在上下留黑 / 左右留黑的画布上：1000×1000 → (100, 237.5)、1.5625；1600×600 → (480, 90)、1.25（手算）', () => {
  // 1000×1000：gameScale = 1000/1024，scale = 1.6·gameScale = 1.5625；gameOffsetX = 0，gameOffsetY = (1000 − 768·gameScale)/2 = 125；
  // originX = 0 + 102.4·gameScale = 100，originY = 125 + 115.2·gameScale = 237.5（19h-b：旧值 200，锚点 76.8 → 115.2）。
  const a = computeTransform(1000, 1000)
  assert.ok(Math.abs(a.scale - 1.5625) < 1e-9)
  assert.ok(Math.abs(a.originX - 100) < 1e-9)
  assert.ok(Math.abs(a.originY - 237.5) < 1e-9)
  // 1600×600：gameScale = 600/768 = 0.78125，scale = 1.25；gameOffsetX = (1600 − 800)/2 = 400，gameOffsetY = 0；originX = 400 + 80 = 480，originY = 115.2·0.78125 = 90（旧值 60）。
  const b = computeTransform(1600, 600)
  assert.ok(Math.abs(b.scale - 1.25) < 1e-9)
  assert.ok(Math.abs(b.originX - 480) < 1e-9)
  assert.ok(Math.abs(b.originY - 90) < 1e-9)
})

test('edgeGlowFactor 关于盒心上下左右对称（负 y、负 x 与正的取值相同；点取在盒内外都有非平凡系数处）', () => {
  const g = [40, 20, 5, 15, 3] as const // boxW, boxH, cornerRadius, radius, roundness
  const pts: [number, number][] = [
    [2, 12],
    [0, 20],
    [24, 4],
    [25, 12],
    [30, 3],
  ]
  for (const [x, y] of pts) {
    const f = edgeGlowFactor(x, y, ...g)
    assert.ok(f > 0 && f < 1, `点 (${x}, ${y}) 的系数应非平凡，实际 ${f}`)
    assert.equal(edgeGlowFactor(x, -y, ...g), f, `(${x}, ${-y})`)
    assert.equal(edgeGlowFactor(-x, y, ...g), f, `(${-x}, ${y})`)
    assert.equal(edgeGlowFactor(-x, -y, ...g), f, `(${-x}, ${-y})`)
  }
})

test('bakeGlowAlpha：每个纹素 = round(255·系数(纹素中心))，A=R=G=B，上下左右对称（纹素中心采样、四舍五入）', () => {
  const glow = { boxW: 40, boxH: 20, cornerRadius: 5, radius: 15, roundness: 3 }
  const w = 24
  const h = 16
  const data = bakeGlowAlpha(glow, w, h)
  assert.equal(data.length, w * h * 4)
  const halfW = edgeGlowExtent(glow, 'x')
  const halfH = edgeGlowExtent(glow, 'y')
  let fractional = 0
  for (let j = 0; j < h; j++) {
    const y = -halfH + ((j + 0.5) / h) * 2 * halfH
    for (let i = 0; i < w; i++) {
      const x = -halfW + ((i + 0.5) / w) * 2 * halfW
      const raw = 255 * edgeGlowFactor(x, y, glow.boxW, glow.boxH, glow.cornerRadius, glow.radius, glow.roundness)
      if (raw - Math.floor(raw) > 0.5) fractional++
      const o = (j * w + i) * 4
      assert.equal(data[o], Math.round(raw), `纹素 (${i}, ${j})`)
      assert.equal(data[o + 1], data[o])
      assert.equal(data[o + 2], data[o])
      assert.equal(data[o + 3], data[o])
      // 对称：纹素中心关于盒心对称
      assert.equal(data[o], data[(j * w + (w - 1 - i)) * 4], `左右对称 (${i}, ${j})`)
      assert.equal(data[o], data[((h - 1 - j) * w + i) * 4], `上下对称 (${i}, ${j})`)
    }
  }
  assert.ok(fractional > 5, `夹具前提：应有若干纹素的小数部分 > 0.5（区分 floor 与 round），实际 ${fractional}`)
})
