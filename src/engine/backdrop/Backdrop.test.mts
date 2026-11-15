// 36c 2a：`Backdrop` 的单测——真实的 Pixi 场景树 + RenderTexture，假渲染器与假模糊滤镜（记录调用）。
// 钉死的行为：缓存只在需要时重画（稳态不重画、σ 过渡期每帧重画）、σ=0 时不走缓存、
// 重画时被画的容器必须可见（Pixi 的 `renderer.render` 对不可见容器直接返回）、dim 的 tint 与 OutQuint 过渡、
// 销毁顺序与幂等。真实滤镜的着色器能否编译只能在浏览器里验证（2b）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, RenderTexture, Sprite } from 'pixi.js'
import { Backdrop, backdropTint, type BackdropRenderer, type BlurFilterHandle } from './Backdrop.ts'
import { dimToTint } from './dimTransition.ts'
import { planBlur, type BlurPlan } from './officialBlur.ts'
import { makeTexture } from '../storyboardStage/fixtures.ts'
import { resourceCounts } from './resourceCounts.ts'

class FakeRenderer implements BackdropRenderer {
  calls: Array<{ container: Container; target: RenderTexture; clear: boolean; visibleAtCall: boolean; hadFilterHandle: boolean }> = []
  readonly blur: FakeBlur
  constructor(blur: FakeBlur) {
    this.blur = blur
  }
  render(options: { container: Container; target: RenderTexture; clear: boolean }): void {
    this.calls.push({ ...options, visibleAtCall: options.container.visible, hadFilterHandle: this.blur.attached })
  }
}

class FakeBlur implements BlurFilterHandle {
  plans: BlurPlan[] = []
  attached = false
  attachCount = 0
  detachCount = 0
  destroyCount = 0
  setPlan(plan: BlurPlan): void {
    this.plans.push(plan)
  }
  attach(): void {
    this.attached = true
    this.attachCount++
  }
  detach(): void {
    this.attached = false
    this.detachCount++
  }
  destroy(): void {
    this.destroyCount++
  }
}

function setup(options: { width?: number; height?: number; dpr?: number } = {}) {
  const blur = new FakeBlur()
  const renderer = new FakeRenderer(blur)
  const fallbackSizes: Array<[number, number]> = []
  const backdrop = new Backdrop({
    renderer,
    blur,
    width: options.width ?? 1280,
    height: options.height ?? 720,
    dpr: options.dpr ?? 1,
    createFallbackTexture: (w, h) => {
      fallbackSizes.push([w, h])
      return makeTexture(8, 8)
    },
  })
  return { backdrop, renderer, blur, fallbackSizes }
}

test('初始：没有背景图 → 渐变兜底；σ=0 不建缓存、不调渲染器', () => {
  const { backdrop, renderer, fallbackSizes } = setup({ dpr: 2 })
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 0, { snap: true })
  assert.equal(backdrop.update(0), true)
  const s = backdrop.getState(0)
  assert.equal(s.mode, 'fallback')
  assert.equal(s.cacheActive, false)
  assert.equal(s.cache, null)
  assert.equal(s.plan, null)
  assert.equal(s.redrawCount, 0)
  assert.equal(renderer.calls.length, 0)
  // 兜底纹理按**物理**像素尺寸生成（1280×720 @ DPR2）。
  assert.deepEqual(fallbackSizes, [[2560, 1440]])
})

test('σ>0：第一次 update 画一次缓存 RT（分辨率 = DPR × scale），之后稳态 60 帧不再重画', () => {
  const { backdrop, renderer, blur } = setup({ dpr: 2 })
  backdrop.setTargets({ dim: 0.7, blurSigma: 25 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(renderer.calls.length, 1)
  const call = renderer.calls[0]
  assert.equal(call.clear, true)
  assert.equal(call.visibleAtCall, true, 'Pixi 的 renderer.render 对不可见容器直接返回，被画的容器必须是可见的')
  assert.equal(call.hadFilterHandle, true, '重画时滤镜必须已经挂上')
  assert.equal(blur.plans.length, 1)
  assert.equal(blur.plans[0].sigmaScreen, 25)
  const s = backdrop.getState(0)
  assert.equal(s.cacheActive, true)
  assert.equal(s.redrawCount, 1)
  // 画面上只显示缓存：源内容（图 / 兜底）被藏起来，否则缓存的模糊图会叠在未模糊的原图上。
  assert.equal(backdrop.root.getChildByLabel('backdrop-source')?.visible, false)
  assert.equal(backdrop.root.getChildByLabel('backdrop-cache')?.visible, true)
  assert.ok(s.cache)
  assert.ok(Math.abs(s.cache.width - 1280) < 1e-6 && Math.abs(s.cache.height - 720) < 1e-6)
  assert.ok(Math.abs(s.cache.resolution - 2 * 0.4) < 1e-12, `分辨率 ${s.cache.resolution}`)
  // 物理像素尺寸恰为 屏幕物理像素 × scale：1280×2×0.4 = 1024，720×2×0.4 = 576（官方 FrameBufferScale）。
  assert.equal(call.target.source.pixelWidth, 1024)
  assert.equal(call.target.source.pixelHeight, 576)

  for (let f = 1; f <= 60; f++) backdrop.update(f * 16)
  assert.equal(renderer.calls.length, 1, '稳态不得重画缓存')
  assert.equal(backdrop.getState(1000).redrawCount, 1)
  assert.equal(blur.plans.length, 1, '稳态不得重设采样表')
})

test('σ 过渡期（800 ms OutQuint）每帧重画，到位后停止；σ→0 时摘掉滤镜、显示直画内容', () => {
  const { backdrop, renderer, blur } = setup()
  backdrop.setTargets({ dim: 0.7, blurSigma: 15 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(renderer.calls.length, 1)

  backdrop.setTargets({ dim: 0.7, blurSigma: 0 }, 1000, { durationMs: 800 })
  const sigmas: number[] = []
  for (let t = 1000; t <= 1800; t += 16) {
    backdrop.update(t)
    sigmas.push(backdrop.getState(t).blurSigma)
  }
  // σ 单调下降，到位时恰好为 0。
  for (let i = 1; i < sigmas.length; i++) assert.ok(sigmas[i] <= sigmas[i - 1])
  backdrop.update(1900)
  assert.equal(backdrop.getState(1900).blurSigma, 0)
  assert.equal(backdrop.getState(1900).cacheActive, false)
  assert.equal(backdrop.getState(1900).plan, null)
  assert.ok(blur.detachCount >= 1, 'σ=0 时必须摘掉滤镜')
  assert.equal(backdrop.root.getChildByLabel('backdrop-source')?.visible, true, 'σ=0 时直接显示源内容')
  assert.equal(backdrop.root.getChildByLabel('backdrop-cache')?.visible, false)
  const redrawsAtEnd = renderer.calls.length
  assert.ok(redrawsAtEnd > 20, `过渡期应逐帧重画，实际 ${redrawsAtEnd - 1} 次`)
  for (let t = 1916; t < 3000; t += 16) backdrop.update(t)
  assert.equal(renderer.calls.length, redrawsAtEnd, 'σ=0 稳态不得再重画')
})

test('σ=0 → σ>0：重新画缓存；之后每次被画的容器都可见', () => {
  const { backdrop, renderer } = setup()
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(renderer.calls.length, 0)
  backdrop.setTargets({ dim: 0, blurSigma: 25 }, 100, { durationMs: 800 })
  for (let t = 100; t <= 1000; t += 16) backdrop.update(t)
  assert.ok(renderer.calls.length > 5)
  for (const c of renderer.calls) assert.equal(c.visibleAtCall, true)
})

test('换背景图 / 改视口都会让缓存失效并重画一次；视口改变后 RT 跟着改尺寸与分辨率', () => {
  const { backdrop, renderer } = setup({ dpr: 1 })
  backdrop.setTargets({ dim: 0.7, blurSigma: 25 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(renderer.calls.length, 1)

  backdrop.setImage(makeTexture(1920, 1080))
  backdrop.update(16)
  assert.equal(renderer.calls.length, 2)
  assert.equal(backdrop.getState(16).mode, 'image')
  assert.deepEqual(backdrop.getState(16).imageSize, { width: 1920, height: 1080 })
  backdrop.update(32)
  assert.equal(renderer.calls.length, 2)

  backdrop.resize(1920, 1080, 2)
  backdrop.update(48)
  assert.equal(renderer.calls.length, 3)
  const s = backdrop.getState(48)
  assert.ok(s.cache && Math.abs(s.cache.width - 1920) < 1e-6 && Math.abs(s.cache.height - 1080) < 1e-6)
  assert.ok(s.cache && Math.abs(s.cache.resolution - 0.8) < 1e-12)
  assert.equal(renderer.calls[2].target.source.pixelWidth, 1536)
  assert.equal(renderer.calls[2].target.source.pixelHeight, 864)
  // 相同尺寸再 resize 不算改变。
  backdrop.resize(1920, 1080, 2)
  backdrop.update(64)
  assert.equal(renderer.calls.length, 3)
})

test('背景图按 cover 铺满：缩放取较大比例、居中；换回 null 回到兜底', () => {
  const { backdrop } = setup({ width: 1280, height: 720 })
  backdrop.setImage(makeTexture(2000, 1000))
  const img = backdrop.root.getChildByLabel('backdrop-image', true) as Sprite
  assert.ok(Math.abs(img.scale.x - 0.72) < 1e-12)
  assert.equal(img.position.x, 640)
  assert.equal(img.position.y, 360)
  assert.equal(img.visible, true)
  const box = img.getBounds()
  assert.ok(Math.abs(box.x + box.width / 2 - 640) < 1e-9 && Math.abs(box.y + box.height / 2 - 360) < 1e-9, '图的包围盒中心必须是视口中心')
  assert.ok(box.width >= 1280 - 1e-9 && box.height >= 720 - 1e-9, '必须盖住视口')
  backdrop.resize(640, 640)
  assert.ok(Math.abs(img.scale.x - 0.64) < 1e-12)
  backdrop.setImage(null)
  assert.equal(img.visible, false)
  assert.equal(backdrop.getState(0).mode, 'fallback')
})

test('dim：root.tint = Gray(1-dim)；snap 立即到位，retarget 走 OutQuint 且到位后恰好是目标', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0.7, blurSigma: 0 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(backdrop.root.tint, 0x4d4d4d)

  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 1000, { durationMs: 800 })
  backdrop.update(1400)
  // t=0.5 → OutQuint 0.96875：dim = 0.7 − 0.7×0.96875 = 0.0218750。
  assert.equal(backdrop.root.tint, dimToTint(0.7 - 0.7 * 0.96875))
  backdrop.update(1800)
  assert.equal(backdrop.root.tint, 0xffffff)
  assert.equal(backdrop.getState(1800).dim, 0)
})

test('失败乘子：f = 0.3 时 tint 是 dim 灰阶的 0.3 倍（与 dim 相乘，不替换），回到 1 时复原', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0.7, blurSigma: 0 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(backdrop.root.tint, 0x4d4d4d)
  // 手算：dim 0.7 的灰阶 round(0.3 × 255) = 77（0x4d）；77 × 0.3 = 23.1 → 23（0x17）。
  backdrop.setFailFactor(0.3)
  backdrop.update(0)
  assert.equal(backdrop.root.tint, 0x171717)
  // getState 不含失败乘子：dim 与 tint 仍是平时的值（别的钩子读它们）。
  assert.equal(backdrop.getState(0).dim, 0.7)
  assert.equal(backdrop.getState(0).tint, 0x4d4d4d)
  backdrop.setFailFactor(1)
  backdrop.update(0)
  assert.equal(backdrop.root.tint, 0x4d4d4d)
})

test('失败乘子夹到 [0, 1]：负数当 0，大于 1 当 1', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 0, { snap: true })
  backdrop.setFailFactor(-2)
  backdrop.update(0)
  assert.equal(backdrop.root.tint, 0x000000)
  backdrop.setFailFactor(5)
  backdrop.update(0)
  assert.equal(backdrop.root.tint, 0xffffff)
})

test('backdropTint：factor = 1 时与 dimToTint 逐位相同；dim 0 / 0.5 下乘 0.3 的手算值', () => {
  assert.equal(backdropTint(0.7, 1), dimToTint(0.7))
  assert.equal(backdropTint(0, 1), 0xffffff)
  // dim 0：灰阶 255，× 0.3 = 76.5 → 77（0x4d）。
  assert.equal(backdropTint(0, 0.3), 0x4d4d4d)
  // dim 0.5：灰阶 round(127.5) = 128，× 0.3 = 38.4 → 38（0x26）。
  assert.equal(backdropTint(0.5, 0.3), 0x262626)
})

test('update 的返回值：画面没变化时为 false，过渡期与脏变更为 true', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0.7, blurSigma: 0 }, 0, { snap: true })
  assert.equal(backdrop.update(0), true)
  assert.equal(backdrop.update(16), false)
  assert.equal(backdrop.update(32), false)
  backdrop.setTargets({ dim: 0.2, blurSigma: 0 }, 100, { durationMs: 800 })
  assert.equal(backdrop.update(116), true)
  assert.equal(backdrop.update(1000), true) // 最后一次到位的那一帧
  assert.equal(backdrop.update(1016), false)
  backdrop.setImage(makeTexture(100, 100))
  assert.equal(backdrop.update(1032), true)
})

test('50h 视差：根节点绕视口中心缩放、按偏移平移（官方背景栈包在 ParallaxContainer 里，OsuScreenStack.cs:28-31）；变了 update 返回 true，钩子读得到', () => {
  const blur = new FakeBlur()
  let frame = { x: 0, y: 0, scale: 1 }
  const backdrop = new Backdrop({
    renderer: new FakeRenderer(blur),
    blur,
    width: 1280,
    height: 720,
    dpr: 1,
    createFallbackTexture: () => makeTexture(8, 8),
    parallax: () => frame,
  })
  backdrop.setTargets({ dim: 0.7, blurSigma: 0 }, 0, { snap: true })
  assert.equal(backdrop.update(0), true)
  assert.equal(backdrop.update(16), false, '视差不变、别的也不变：没有变化')
  frame = { x: 1.5, y: -0.5, scale: 1.002 }
  assert.equal(backdrop.update(32), true, '视差变了要重画这一帧')
  // 内容中心（640, 360）落在视口中心 + 偏移；绕中心缩放 1.002。
  assert.deepEqual([backdrop.root.pivot.x, backdrop.root.pivot.y], [640, 360])
  assert.deepEqual([backdrop.root.position.x, backdrop.root.position.y], [641.5, 359.5])
  assert.deepEqual([backdrop.root.scale.x, backdrop.root.scale.y], [1.002, 1.002])
  assert.deepEqual(backdrop.getState(32).parallax, { x: 1.5, y: -0.5, scale: 1.002 })
  assert.equal(backdrop.update(48), false)
  // 视口变了：中心跟着变。
  backdrop.resize(1000, 500)
  backdrop.update(64)
  assert.deepEqual([backdrop.root.pivot.x, backdrop.root.pivot.y], [500, 250])
  assert.deepEqual([backdrop.root.position.x, backdrop.root.position.y], [501.5, 249.5])
})

test('50h 视差：不注入时背景不动（偏移 0、缩放 1），由游玩屏决定接不接全站背景栈视差', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0.7, blurSigma: 0 }, 0, { snap: true })
  backdrop.update(0)
  assert.deepEqual(backdrop.getState(0).parallax, { x: 0, y: 0, scale: 1 })
  assert.deepEqual([backdrop.root.scale.x, backdrop.root.scale.y], [1, 1])
  // 平移为 0：内容中心与视口中心重合，等于没有变换。
  assert.deepEqual([backdrop.root.position.x - backdrop.root.pivot.x, backdrop.root.position.y - backdrop.root.pivot.y], [0, 0])
})

test('getState 的 plan 与 officialBlur 的 planBlur 一致（σ=25）', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0.7, blurSigma: 25 }, 0, { snap: true })
  backdrop.update(0)
  const p = planBlur(25) as BlurPlan
  assert.deepEqual(backdrop.getState(0).plan, { scale: p.scale, sigmaTexels: p.sigmaTexels, radius: p.radius, pairs: p.offsets.length })
})

test('dispose：销毁滤镜一次、不再渲染、可重复调用；调用方持有的纹理不被销毁，自建的兜底纹理被销毁', () => {
  const { backdrop, renderer, blur } = setup()
  const image = makeTexture(100, 100)
  backdrop.setImage(image)
  backdrop.setTargets({ dim: 0.7, blurSigma: 25 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(renderer.calls.length, 1)
  const parent = new Container()
  parent.addChild(backdrop.root)
  const bakedTarget = renderer.calls[0].target
  backdrop.dispose()
  backdrop.dispose()
  assert.equal(blur.destroyCount, 1)
  assert.equal(bakedTarget.destroyed, true, '缓存 RT 必须销毁')
  assert.equal(image.destroyed, false, '纹理归调用方')
  assert.equal(parent.children.length, 0, '根必须从父节点摘掉')
  assert.equal(backdrop.root.destroyed, true)
  assert.equal(backdrop.update(100), false)
  assert.equal(renderer.calls.length, 1)
  backdrop.setImage(null) // 销毁后的调用是空操作，不抛
  backdrop.resize(10, 10)
})

test('dispose 销毁自己创建的兜底纹理', () => {
  const blur = new FakeBlur()
  const created: ReturnType<typeof makeTexture>[] = []
  const backdrop = new Backdrop({
    renderer: new FakeRenderer(blur),
    blur,
    width: 100,
    height: 100,
    dpr: 1,
    createFallbackTexture: () => {
      const t = makeTexture(4, 4)
      created.push(t)
      return t
    },
  })
  assert.equal(created.length, 1)
  backdrop.resize(200, 200) // 视口变了：旧兜底纹理销毁、按新尺寸再建
  assert.equal(created.length, 2)
  assert.equal(created[0].destroyed, true)
  backdrop.dispose()
  assert.equal(created[1].destroyed, true)
})

test('σ 先到 0 再回到同一个值、期间图与视口都没变：缓存仍有效，不重画；期间换了图则必须重画', () => {
  const { backdrop, renderer } = setup()
  backdrop.setTargets({ dim: 0, blurSigma: 15 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(renderer.calls.length, 1)
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 100, { snap: true })
  backdrop.update(100)
  backdrop.setTargets({ dim: 0, blurSigma: 15 }, 200, { snap: true })
  backdrop.update(200)
  assert.equal(renderer.calls.length, 1)
  assert.equal(backdrop.getState(200).cacheActive, true)

  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 300, { snap: true })
  backdrop.update(300)
  backdrop.setImage(makeTexture(50, 50)) // σ=0 期间换图
  backdrop.setTargets({ dim: 0, blurSigma: 15 }, 400, { snap: true })
  backdrop.update(400)
  assert.equal(renderer.calls.length, 2, '期间换过图，必须重画')
})

test('滤镜只在需要时挂 / 摘：稳态各一次，σ=0 稳态不每帧摘', () => {
  const { backdrop, blur } = setup()
  backdrop.setTargets({ dim: 0, blurSigma: 25 }, 0, { snap: true })
  for (let t = 0; t < 200; t += 16) backdrop.update(t)
  assert.equal(blur.attachCount, 1)
  assert.equal(blur.detachCount, 0)
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 300, { snap: true })
  for (let t = 300; t < 600; t += 16) backdrop.update(t)
  assert.equal(blur.detachCount, 1, 'σ=0 稳态只摘一次')
  backdrop.setTargets({ dim: 0, blurSigma: 20 }, 700, { snap: true })
  backdrop.update(700)
  assert.equal(blur.attachCount, 2, '摘过之后再要烘焙，就要重新挂')
  assert.equal(blur.attached, true)
})

test('滤镜在整个过渡期（每帧重画）里只挂一次', () => {
  const { backdrop, blur, renderer } = setup()
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 0, { snap: true })
  backdrop.update(0)
  backdrop.setTargets({ dim: 0, blurSigma: 25 }, 100, { durationMs: 800 })
  for (let t = 100; t <= 1000; t += 16) backdrop.update(t)
  assert.ok(renderer.calls.length > 20, '过渡期每帧都重画')
  assert.equal(blur.attachCount, 1, '每次重画都重新挂会让 Pixi 反复重建渲染指令')
  assert.equal(blur.detachCount, 0)
})

test('σ 目标为负时按 0 处理（不模糊、目标记为 0）', () => {
  const { backdrop } = setup()
  backdrop.setTargets({ dim: 0, blurSigma: -5 }, 0, { snap: true })
  backdrop.update(0)
  const s = backdrop.getState(0)
  assert.equal(s.blurTarget, 0)
  assert.equal(s.blurSigma, 0)
  assert.equal(s.plan, null)
})

test('兜底精灵铺满视口，resize 后跟着变；dpr 非法时按 1', () => {
  const { backdrop } = setup({ width: 1280, height: 720 })
  const fallback = backdrop.root.getChildByLabel('backdrop-fallback', true) as Sprite
  assert.equal(fallback.width, 1280)
  assert.equal(fallback.height, 720)
  assert.equal(fallback.position.x, 0)
  assert.equal(fallback.position.y, 0)
  backdrop.resize(640, 360)
  assert.equal(fallback.width, 640)
  assert.equal(fallback.height, 360)
  backdrop.resize(640, 360, 0)
  assert.equal(backdrop.getState(0).viewport.dpr, 1)
  backdrop.resize(640, 360, -2)
  assert.equal(backdrop.getState(0).viewport.dpr, 1)
})

test('只改视口尺寸（DPR 与 σ 都不变）：缓存 RT 的尺寸也要跟着变', () => {
  const { backdrop } = setup({ width: 1280, height: 720, dpr: 1 })
  backdrop.setTargets({ dim: 0, blurSigma: 25 }, 0, { snap: true })
  backdrop.update(0)
  backdrop.resize(1920, 1080, 1)
  backdrop.update(16)
  const s = backdrop.getState(16)
  assert.ok(s.cache)
  assert.equal(s.cache.width, 1920)
  assert.equal(s.cache.height, 1080)
  assert.equal(s.redrawCount, 2)
})

test('资源计数：缓存 RT 与兜底纹理各自成对增减（resize 重建兜底纹理不涨），销毁后回到基线', () => {
  const base = resourceCounts()
  const { backdrop } = setup()
  assert.equal(resourceCounts().fallbackTextures - base.fallbackTextures, 1)
  assert.equal(resourceCounts().renderTextures - base.renderTextures, 0, 'σ=0 时没有缓存 RT')
  backdrop.setTargets({ dim: 0, blurSigma: 25 }, 0, { snap: true })
  backdrop.update(0)
  assert.equal(resourceCounts().renderTextures - base.renderTextures, 1)
  backdrop.setTargets({ dim: 0, blurSigma: 15 }, 100, { snap: true })
  backdrop.update(100) // 再画一次：RT 复用，不新建
  backdrop.resize(640, 360)
  assert.equal(resourceCounts().fallbackTextures - base.fallbackTextures, 1, 'resize 销毁旧兜底纹理、建新的，总数不变')
  assert.equal(resourceCounts().renderTextures - base.renderTextures, 1)
  backdrop.dispose()
  backdrop.dispose()
  assert.deepEqual(resourceCounts(), base)
})

test('资源计数：背景图到位后兜底纹理立即释放，换回 null 时重建，销毁后回到基线', () => {
  const base = resourceCounts()
  const { backdrop, fallbackSizes } = setup()
  assert.equal(resourceCounts().fallbackTextures - base.fallbackTextures, 1, '加载期（图还没到）：兜底在显示')
  backdrop.setImage(makeTexture(1920, 1080))
  assert.equal(resourceCounts().fallbackTextures - base.fallbackTextures, 0, '图到位：兜底释放')
  backdrop.setTargets({ dim: 0, blurSigma: 0 }, 0, { snap: true })
  backdrop.update(0)
  backdrop.resize(640, 360)
  assert.equal(resourceCounts().fallbackTextures - base.fallbackTextures, 0, '有图时 resize 不会把兜底建回来')
  backdrop.setImage(null)
  assert.equal(resourceCounts().fallbackTextures - base.fallbackTextures, 1, '回到没有图：重建兜底')
  assert.equal(fallbackSizes.length, 2, '共建过两次（初始 + 换回 null）')
  backdrop.dispose()
  assert.deepEqual(resourceCounts(), base)
})
