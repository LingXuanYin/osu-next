// 22h-2 单测：mania 覆盖遮罩（`coverMask.ts`）。官方 `PlayfieldCoveringWrapper.cs`（`pinned-b11b274d`）：
// 渐变段高 = 0.25 × 滚动长度（`:82`）；覆盖量与 `gradient.Alpha` 一起按半衰期 25 ms 阻尼（`:132-133`），加载时瞬时到位（`:125-129`）。
// 期望值手算（滚动区域取 top = 100、length = 400 ⇒ 渐变 100 px，每行 100/64 = 1.5625 px）：
//   against、占比 0.5：实心 200，渐变起点 100 + (400 − 200 − 100) = 200，渐变 [200, 300]，实心 [300, 500]；
//   along、占比 0.5：渐变起点 100 + 200 = 300，渐变 [300, 400]，实心 [100, 300]（精灵纵向翻转，锚点在渐变底边 400）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite } from 'pixi.js'
import {
  COVER_MASK_GRADIENT_ROWS,
  COVER_MASK_ROWS,
  COVER_MASK_TEXEL_WIDTH,
  CoverMask,
  CoverMaskState,
  bakeCoverMaskAlpha,
  coverMaskPlacement,
  type CoverPlacement,
} from './coverMask.ts'

function near(actual: number, expected: number, tol = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} ≉ ${expected}`)
}

function alphaAt(data: Uint8Array, row: number, col = 0): number {
  return data[(row * COVER_MASK_TEXEL_WIDTH + col) * 4 + 3]
}

test('bake：渐变行的 A = round(255·g·(j+0.5)/64)，实心行 255，RGB 恒 0，两列相同', () => {
  const data = new Uint8Array(COVER_MASK_TEXEL_WIDTH * COVER_MASK_ROWS * 4)
  bakeCoverMaskAlpha(1, data)
  assert.equal(alphaAt(data, 0), 2) // 255·0.5/64 = 1.99
  assert.equal(alphaAt(data, 31), 126) // 255·31.5/64 = 125.51
  assert.equal(alphaAt(data, 63), 253) // 255·63.5/64 = 253.01
  assert.equal(alphaAt(data, COVER_MASK_GRADIENT_ROWS), 255)
  assert.equal(alphaAt(data, COVER_MASK_ROWS - 1), 255)
  for (let j = 0; j < COVER_MASK_ROWS; j++) {
    assert.equal(alphaAt(data, j, 0), alphaAt(data, j, 1))
    assert.equal(data[j * COVER_MASK_TEXEL_WIDTH * 4], 0)
  }
})

test('bake：g = 0.5 时渐变减半（实心不变）；g = 0 时渐变全 0；g 夹到 [0, 1]', () => {
  const data = new Uint8Array(COVER_MASK_TEXEL_WIDTH * COVER_MASK_ROWS * 4)
  bakeCoverMaskAlpha(0.5, data)
  assert.equal(alphaAt(data, 0), 1) // 255·0.5·0.5/64 = 1.0
  assert.equal(alphaAt(data, 63), 127) // 126.50
  assert.equal(alphaAt(data, 64), 255)
  bakeCoverMaskAlpha(0, data)
  for (let j = 0; j < COVER_MASK_GRADIENT_ROWS; j++) assert.equal(alphaAt(data, j), 0)
  assert.equal(alphaAt(data, 64), 255)
  bakeCoverMaskAlpha(7, data)
  assert.equal(alphaAt(data, 63), 253)
  bakeCoverMaskAlpha(-3, data)
  assert.equal(alphaAt(data, 63), 0)
})

test('阻尼状态：第一次 step 瞬时到位，渐变 alpha 的目标是 覆盖量 > 0 ? 1 : 0', () => {
  const s = new CoverMaskState()
  s.step(0.3, 1000)
  assert.equal(s.coverage, 0.3)
  assert.equal(s.gradientAlpha, 1)
  const z = new CoverMaskState()
  z.step(0, 1000)
  assert.equal(z.gradientAlpha, 0)
})

test('阻尼状态：Δt = 25 ms 走一半；连续两个 25 ms 走四分之三；覆盖量与渐变 alpha 各自阻尼', () => {
  const s = new CoverMaskState()
  s.step(0.3, 1000)
  s.step(0.5, 1025)
  near(s.coverage, 0.4) // 0.5 + (0.3 − 0.5)·0.5
  assert.equal(s.gradientAlpha, 1)
  s.step(0, 1050) // 休息：覆盖量目标 0
  near(s.coverage, 0.2) // 0.4·0.5
  near(s.gradientAlpha, 0.5) // 1·0.5
  s.step(0, 1075)
  near(s.coverage, 0.1)
  near(s.gradientAlpha, 0.25)
})

test('阻尼状态：暂停（Δt = 0）冻结；seek（|Δt| 很大，含倒退）直接收敛到目标', () => {
  const s = new CoverMaskState()
  s.step(0.3, 1000)
  s.step(0.5, 1000)
  assert.equal(s.coverage, 0.3)
  s.step(0.5, 1000 + 10_000)
  near(s.coverage, 0.5, 1e-9)
  s.step(0.1, 1000) // 倒退 9 s：|Δt| 仍然很大
  near(s.coverage, 0.1, 1e-9)
})

test('placement against：渐变在上、实心在下贴判定线；pitch 为正', () => {
  const out: CoverPlacement = { filledPx: 0, gradientPx: 0, spriteY: 0, rowPitchPx: 0 }
  coverMaskPlacement('against', 0.5, 100, 400, out)
  assert.equal(out.filledPx, 200)
  assert.equal(out.gradientPx, 100)
  assert.equal(out.spriteY, 200)
  assert.equal(out.rowPitchPx, 100 / 64)
})

test('placement along：渐变在下、实心在上贴出生侧；精灵翻转（pitch 为负），锚点在渐变底边', () => {
  const out: CoverPlacement = { filledPx: 0, gradientPx: 0, spriteY: 0, rowPitchPx: 0 }
  coverMaskPlacement('along', 0.5, 100, 400, out)
  assert.equal(out.filledPx, 200)
  assert.equal(out.spriteY, 400)
  assert.equal(out.rowPitchPx, -100 / 64)
})

test('placement：占比夹到 [0, 1]；占比 0 的 against 渐变贴在区域最末端', () => {
  const out: CoverPlacement = { filledPx: 0, gradientPx: 0, spriteY: 0, rowPitchPx: 0 }
  coverMaskPlacement('against', -1, 100, 400, out)
  assert.equal(out.filledPx, 0)
  assert.equal(out.spriteY, 400) // 100 + (400 − 0 − 100)
  coverMaskPlacement('against', 5, 100, 400, out)
  assert.equal(out.filledPx, 400)
})

test('CoverMask：构造即把遮罩挂在被遮罩容器上；apply(against) 的真实精灵位置与缩放', () => {
  const target = new Container()
  const parent = new Container()
  const cm = new CoverMask(target, parent)
  assert.equal(target.mask != null, true)
  assert.equal(parent.children.length, 1)
  cm.state.step(0.3, 0)
  cm.apply('against', 0.5, 100, 400, 800)
  const sprite = parent.children[0] as Sprite
  assert.equal(sprite.y, 200)
  assert.equal(sprite.scale.x, 800 / COVER_MASK_TEXEL_WIDTH)
  assert.equal(sprite.scale.y, 100 / 64)
  const s = cm.snapshot()
  assert.equal(s.mounted, true)
  assert.equal(s.direction, 'against')
  assert.equal(s.gradientTopPx, 200)
  assert.equal(s.gradientBottomPx, 300)
  assert.equal(s.filledEdgePx, 300) // 实心 [300, 500]
  assert.equal(s.scrollTopPx, 100)
  assert.equal(s.scrollLengthPx, 400)
  assert.equal(s.coverage, 0.3)
  assert.equal(s.gradientAlpha, 1)
})

test('CoverMask：apply(along) 的快照——渐变 [300, 400]，实心边在渐变上边 300', () => {
  const target = new Container()
  const parent = new Container()
  const cm = new CoverMask(target, parent)
  cm.state.step(0.3, 0)
  cm.apply('along', 0.5, 100, 400, 800)
  const s = cm.snapshot()
  assert.equal(s.direction, 'along')
  assert.equal(s.gradientTopPx, 300)
  assert.equal(s.gradientBottomPx, 400)
  assert.equal(s.filledEdgePx, 300)
})

test('CoverMask：渐变 alpha 变化时重写纹理数据（量化到 1/255），不变时不动', () => {
  const target = new Container()
  const parent = new Container()
  const cm = new CoverMask(target, parent)
  const sprite = parent.children[0] as Sprite
  const data = (sprite.texture.source as unknown as { resource: Uint8Array }).resource
  assert.equal(alphaAt(data, 63), 253, '初始烘 g = 1')
  cm.state.step(0, 0) // 第一次：目标 0 → gradientAlpha 瞬时 0
  cm.apply('against', 0, 100, 400, 800)
  assert.equal(cm.snapshot().bakedGradientScale, 0)
  assert.equal(alphaAt(data, 63), 0, '渐变行被清零（休息时渐变淡到 0）')
  assert.equal(alphaAt(data, 64), 255, '实心行不变')
  cm.state.step(0.5, 25) // gradientAlpha：0 → 0.5
  cm.apply('against', 0.5, 100, 400, 800)
  assert.equal(cm.snapshot().bakedGradientScale, 128 / 255) // round(127.5) = 128
  assert.equal(alphaAt(data, 0), 1) // round(128·0.5/64) = 1
  assert.equal(alphaAt(data, 63), 127) // round(128·63.5/64) = 127
  const before = cm.snapshot().bakedGradientScale
  cm.apply('against', 0.5, 100, 400, 800) // 状态没变：不重写
  assert.equal(cm.snapshot().bakedGradientScale, before)
})

test('CoverMask.dispose：摘下遮罩，遮罩精灵从父容器移除', () => {
  const target = new Container()
  const parent = new Container()
  const cm = new CoverMask(target, parent)
  cm.dispose()
  assert.equal(target.mask == null, true)
  assert.equal(parent.children.length, 0)
})
