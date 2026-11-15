// 36c 2a：游玩背景（背景图 / 渐变兜底 + dim + 官方模糊），画进游玩用的那一个 Pixi 帧缓冲。
//
// 官方对照：`BackgroundScreenBeatmap` 的 `DimmableBackground`（`osu.Game/Screens/Backgrounds/BackgroundScreenBeatmap.cs:127-205`）
//   + `Background.BlurTo`（`osu.Game/Graphics/Backgrounds/Background.cs:56-91`）。
//   - dim：对整块内容做灰阶颜色相乘 → 这里是容器 `tint`（Pixi 在顶点色里逐级相乘，不额外占一趟）。
//   - 模糊：官方只在 σ ≠ 0 时才建 `BufferedContainer(cachedFrameBuffer: true)`，σ 不变时帧缓冲不重画；
//     σ 变化（800 ms OutQuint 过渡期间每帧都在变）才重画。这里同构：`sourceRoot`（图 + 滤镜）只在需要时
//     画进缓存 RT，之后每帧只画一张贴着 RT 的 `cacheSprite`。**缓存里没有 dim**（dim 是每帧改的 tint，
//     也没有任何故事板或玩法内容），所以缓存不会含加法内容。
//   - 缓存 RT 的分辨率 = `DPR × scale`（官方 `FrameBufferScale`），滤镜继承它，再由线性采样放大到屏幕。
//
// 本类不 import 浏览器全局：渲染器、滤镜、兜底纹理都由调用方注入（默认值在 `createBackdrop`），
// 所以 node 单测可以用假渲染器逐帧数「重画了几次」。
//
// 纹理所有权：`setImage` 收到的纹理由调用方持有与销毁；兜底渐变纹理由本类创建、本类销毁。

import { Container, RenderTexture, Sprite, Texture } from 'pixi.js'
import type { Renderer } from 'pixi.js'
import { OfficialBlurFilter } from './blurFilter.ts'
import { createFallbackGradientTexture } from './fallbackTexture.ts'
import { Tween, dimToTint } from './dimTransition.ts'
import { trackResource } from './resourceCounts.ts'
import { coverFit } from './layout.ts'
import { planBlur, type BlurPlan } from './officialBlur.ts'

/** 本类需要的渲染器能力：把一个容器画进一张 RT。`Renderer` 满足它（见 `asBackdropRenderer`）。 */
export interface BackdropRenderer {
  render(options: { container: Container; target: RenderTexture; clear: boolean }): void
}

/** 编译期证明：真实的 Pixi `Renderer` 可以当 `BackdropRenderer` 用（2b 接线时调用）。 */
export function asBackdropRenderer(renderer: Renderer): BackdropRenderer {
  return renderer
}

/** 模糊滤镜的最小接口；默认实现包一个 `OfficialBlurFilter`，单测注入记录型假实现。 */
export interface BlurFilterHandle {
  setPlan(plan: BlurPlan): void
  attach(container: Container): void
  detach(container: Container): void
  destroy(): void
}

export function createOfficialBlurHandle(): BlurFilterHandle {
  const filter = new OfficialBlurFilter()
  return {
    setPlan: (plan) => filter.setPlan(plan),
    attach: (container) => {
      container.filters = [filter]
    },
    detach: (container) => {
      container.filters = null
    },
    destroy: () => filter.destroy(),
  }
}

export interface BackdropOptions {
  renderer: BackdropRenderer
  /** 视口尺寸（CSS 像素）与设备像素比。 */
  width: number
  height: number
  dpr: number
  blur?: BlurFilterHandle
  /** 兜底渐变纹理工厂，参数是**物理**像素尺寸。 */
  createFallbackTexture?: (pixelWidth: number, pixelHeight: number) => Texture
  /**
   * 50h：背景栈的视差（官方背景屏幕栈包在 `ParallaxContainer` 里，`OsuScreenStack.cs:28-31`）。每帧 `update` 读一次，偏移（CSS 像素）与缩放
   * 作用在 `root` 上、绕视口中心。缺省不动（偏移 0、缩放 1）；游玩屏注入全站共用的背景栈视差（`screens/background/parallaxDriver.ts`），单测注入固定值。
   */
  parallax?: () => BackdropParallaxFrame
}

/** 50h：作用在背景根上的视差（与 `screens/background/parallax.ts` 的 `ParallaxFrame` 同形；这里只要形状，不 import 屏幕层）。 */
export interface BackdropParallaxFrame {
  /** 偏移，CSS 像素。 */
  x: number
  y: number
  /** 缩放，绕视口中心。 */
  scale: number
}

const NO_PARALLAX: BackdropParallaxFrame = { x: 0, y: 0, scale: 1 }

export interface BackdropTargets {
  /** `DimLevel`，0..1。 */
  dim: number
  /** 屏幕物理像素的模糊 σ（≥ 0）。 */
  blurSigma: number
}

/** 状态钩子的载荷（只读快照，不含任何会被误改的引用）。 */
export interface BackdropState {
  mode: 'image' | 'fallback'
  viewport: { width: number; height: number; dpr: number }
  dim: number
  tint: number
  blurSigma: number
  blurTarget: number
  /** 当前采样计划；σ = 0 时为 `null`（不模糊，直接画未缓存的图）。 */
  plan: { scale: number; sigmaTexels: number; radius: number; pairs: number } | null
  /** 缓存 RT 是否正在显示（σ > 0）。 */
  cacheActive: boolean
  cache: { width: number; height: number; resolution: number } | null
  /** 缓存 RT 自创建以来被重画的次数。稳态下不变，σ 过渡期间每帧 +1。 */
  redrawCount: number
  imageSize: { width: number; height: number } | null
  /** 50h：这一帧作用在 `root` 上的视差（偏移为 CSS 像素，缩放绕视口中心）。 */
  parallax: BackdropParallaxFrame
}

/**
 * 背景的 tint：dim 的灰阶（`dimToTint`）再逐通道乘上失败乘子。`factor = 1` 时与 `dimToTint(dim)` 完全相同。
 * 乘在灰阶上而不是替换 dim，对应官方 `FadeColour` 的乘色语义（`FailAnimationContainer.cs:152` 与 dim 相乘）。
 */
export function backdropTint(dim: number, factor: number): number {
  const base = dimToTint(dim) & 0xff
  const f = Math.min(1, Math.max(0, factor))
  const g = Math.round(base * f)
  return (g << 16) | (g << 8) | g
}

export class Backdrop {
  /** 加进场景树的根；`tint` 即 dim。 */
  readonly root = new Container({ label: 'backdrop' })

  readonly #renderer: BackdropRenderer
  readonly #blur: BlurFilterHandle
  readonly #createFallbackTexture: (pixelWidth: number, pixelHeight: number) => Texture
  readonly #parallax: () => BackdropParallaxFrame
  #lastParallax: BackdropParallaxFrame = { ...NO_PARALLAX }
  readonly #sourceRoot = new Container({ label: 'backdrop-source' })
  readonly #imageSprite = new Sprite()
  readonly #fallbackSprite = new Sprite()
  readonly #cacheSprite = new Sprite()
  readonly #dim = new Tween(0)
  readonly #blurSigma = new Tween(0)

  #width: number
  #height: number
  #dpr: number
  #image: Texture | null = null
  #fallbackTexture: Texture | null = null
  #cacheTexture: RenderTexture | null = null
  #bakedSigma = Number.NaN
  #dirty = true
  #filterAttached = false
  #redrawCount = 0
  #lastPlan: BlurPlan | null = null
  #lastDim = 0
  /** 失败演出的背景乘子（`failBackdropFactorAt`），默认 1。与 dim 相乘，不替换 dim（`FailAnimationContainer.cs:152`）。 */
  #failFactor = 1
  #layoutVersion = 0
  #lastFrameKey = ''
  #disposed = false

  constructor(options: BackdropOptions) {
    this.#renderer = options.renderer
    this.#blur = options.blur ?? createOfficialBlurHandle()
    this.#createFallbackTexture = options.createFallbackTexture ?? createFallbackGradientTexture
    this.#parallax = options.parallax ?? (() => NO_PARALLAX)
    this.#width = Math.max(1, options.width)
    this.#height = Math.max(1, options.height)
    this.#dpr = options.dpr > 0 ? options.dpr : 1

    this.#imageSprite.anchor.set(0.5, 0.5)
    this.#imageSprite.label = 'backdrop-image'
    this.#fallbackSprite.label = 'backdrop-fallback'
    this.#cacheSprite.label = 'backdrop-cache'
    this.#cacheSprite.visible = false
    this.#sourceRoot.addChild(this.#fallbackSprite, this.#imageSprite)
    this.#imageSprite.visible = false
    this.root.addChild(this.#sourceRoot, this.#cacheSprite)
    this.#layout()
  }

  /** `null` = 没有背景图，用渐变兜底。切换会让缓存失效。 */
  setImage(texture: Texture | null): void {
    if (this.#disposed) return
    this.#image = texture
    this.#imageSprite.texture = texture ?? Texture.EMPTY
    this.#dirty = true
    this.#layoutVersion++
    this.#layout()
    // 背景图到位之后渐变兜底不再显示：释放它的纹理（整屏物理分辨率的 RGBA，DPR 2 的 1080p 约 33 MB），
    // 精灵先改指空纹理，免得挂着一个被销毁的纹理。`setImage(null)` 时 `#layout()` 会按需重建。
    if (texture) {
      this.#fallbackSprite.texture = Texture.EMPTY
      this.#destroyFallback()
    }
  }

  /**
   * 设新的 dim / 模糊目标。`snap: true`（首次出现、不带过渡）立即到位；否则从当前值起 800 ms 级的 OutQuint 过渡，
   * 时长由调用方传入（`BACKGROUND_FADE_DURATION_MS`）。
   */
  setTargets(targets: BackdropTargets, nowMs: number, options: { snap?: boolean; durationMs?: number } = {}): void {
    if (this.#disposed) return
    const sigma = Math.max(0, targets.blurSigma)
    if (options.snap) {
      this.#dim.snap(targets.dim)
      this.#blurSigma.snap(sigma)
    } else {
      const duration = options.durationMs ?? 0
      this.#dim.retarget(targets.dim, nowMs, duration)
      this.#blurSigma.retarget(sigma, nowMs, duration)
    }
  }

  /**
   * 失败演出的背景乘子（`failBackdropFactorAt`，`FailAnimationContainer.cs:152` 的 `Background?.FadeColour(Gray(0.3), 60)`）。
   * 与 dim 相乘：`update` 里 tint 先由 dim 算出，再逐通道乘上它。`1` 即无乘子（平时的值）。夹到 [0, 1]。
   */
  setFailFactor(factor: number): void {
    if (this.#disposed) return
    this.#failFactor = Math.min(1, Math.max(0, factor))
  }

  resize(width: number, height: number, dpr: number = this.#dpr): void {
    if (this.#disposed) return
    const w = Math.max(1, width)
    const h = Math.max(1, height)
    if (w === this.#width && h === this.#height && dpr === this.#dpr) return
    this.#width = w
    this.#height = h
    this.#dpr = dpr > 0 ? dpr : 1
    this.#destroyFallback()
    this.#dirty = true
    this.#layoutVersion++
    this.#layout()
  }

  /**
   * 每帧调用一次（在 `pixiApp.render()` 之前）。推进过渡、更新 tint、需要时重画缓存。
   * 返回「这一帧的画面相对上一次调用有没有变」——游玩主循环还没开始跑的加载期靠它决定要不要补一次
   * `pixiApp.render()`（背景要在加载期可见，见 2b 接线计划）。
   */
  update(nowMs: number): boolean {
    if (this.#disposed) return false
    this.#lastDim = this.#dim.valueAt(nowMs)
    this.root.tint = backdropTint(this.#lastDim, this.#failFactor)

    const sigma = this.#blurSigma.valueAt(nowMs)
    const plan = planBlur(sigma)
    this.#lastPlan = plan
    if (plan === null) {
      // σ = 0：官方这时不画模糊趟，直接显示内容。缓存留着不动：它的内容只取决于（图、视口、σ），
      // 图 / 视口变了会置脏标，所以 σ 回到 > 0 时要不要重画只看脏标与 σ、scale 是否与上次烘焙一致。
      this.#sourceRoot.visible = true
      this.#cacheSprite.visible = false
      this.#detachFilter()
    } else {
      if (this.#dirty || plan.sigmaScreen !== this.#bakedSigma) {
        this.#bake(plan)
      }
      this.#sourceRoot.visible = false
      this.#cacheSprite.visible = true
    }
    // 50h：视差。内容中心（视口中心）落在视口中心 + 偏移，绕它缩放（官方内容容器 Anchor / Origin = Centre，`ParallaxContainer.cs:36-41`）。
    const p = this.#parallax()
    this.#lastParallax = { x: p.x, y: p.y, scale: p.scale }
    this.root.pivot.set(this.#width / 2, this.#height / 2)
    this.root.position.set(this.#width / 2 + p.x, this.#height / 2 + p.y)
    this.root.scale.set(p.scale)
    const key = `${this.root.tint}|${plan?.sigmaScreen ?? 0}|${this.#redrawCount}|${this.#layoutVersion}|${p.x}|${p.y}|${p.scale}`
    const changed = key !== this.#lastFrameKey
    this.#lastFrameKey = key
    return changed
  }

  getState(nowMs: number): BackdropState {
    const rt = this.#cacheTexture
    const plan = this.#lastPlan
    return {
      mode: this.#image ? 'image' : 'fallback',
      viewport: { width: this.#width, height: this.#height, dpr: this.#dpr },
      dim: this.#lastDim,
      tint: dimToTint(this.#lastDim),
      blurSigma: this.#blurSigma.valueAt(nowMs),
      blurTarget: this.#blurSigma.target,
      plan: plan ? { scale: plan.scale, sigmaTexels: plan.sigmaTexels, radius: plan.radius, pairs: plan.offsets.length } : null,
      cacheActive: this.#cacheSprite.visible,
      cache: rt ? { width: rt.width, height: rt.height, resolution: rt.source.resolution } : null,
      redrawCount: this.#redrawCount,
      imageSize: this.#image ? { width: this.#image.width, height: this.#image.height } : null,
      parallax: { ...this.#lastParallax },
    }
  }

  /** 先销毁自己建的子对象，再销毁根，最后置空（项目记忆 feedback-pixi-resource-cleanup-order）。可重复调用。 */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#detachFilter()
    this.#blur.destroy()
    this.root.removeChild(this.#sourceRoot, this.#cacheSprite)
    this.#sourceRoot.removeChild(this.#fallbackSprite, this.#imageSprite)
    // 纹理引用先断开再销毁精灵，精灵销毁时不连带销毁纹理（纹理各有主人）。
    this.#cacheSprite.destroy({ texture: false })
    this.#imageSprite.destroy({ texture: false })
    this.#fallbackSprite.destroy({ texture: false })
    if (this.#cacheTexture) trackResource('renderTextures', -1)
    this.#cacheTexture?.destroy(true)
    this.#destroyFallback()
    this.#sourceRoot.destroy()
    this.root.destroy()
    this.#cacheTexture = null
    this.#image = null
    this.#lastPlan = null
  }

  #layout(): void {
    const w = this.#width
    const h = this.#height
    if (this.#image) {
      const fit = coverFit(this.#image.width, this.#image.height, w, h)
      this.#imageSprite.position.set(fit.centerX, fit.centerY)
      this.#imageSprite.scale.set(fit.scale)
      this.#imageSprite.visible = true
      this.#fallbackSprite.visible = false
    } else {
      if (!this.#fallbackTexture) {
        this.#fallbackTexture = this.#createFallbackTexture(Math.round(w * this.#dpr), Math.round(h * this.#dpr))
        trackResource('fallbackTextures', 1)
      }
      this.#fallbackSprite.texture = this.#fallbackTexture
      this.#fallbackSprite.position.set(0, 0)
      this.#fallbackSprite.width = w
      this.#fallbackSprite.height = h
      this.#fallbackSprite.visible = true
      this.#imageSprite.visible = false
    }
  }

  #destroyFallback(): void {
    if (!this.#fallbackTexture) return
    this.#fallbackTexture.destroy(true)
    this.#fallbackTexture = null
    trackResource('fallbackTextures', -1)
  }

  /** 只在真的挂着时才摘：Pixi 的 `filters` 赋值会让渲染组重建指令，σ = 0 的稳态下不该每帧触发。 */
  #detachFilter(): void {
    if (!this.#filterAttached) return
    this.#blur.detach(this.#sourceRoot)
    this.#filterAttached = false
  }

  #bake(plan: BlurPlan): void {
    const resolution = this.#dpr * plan.scale
    let rt = this.#cacheTexture
    if (!rt) {
      rt = RenderTexture.create({ width: this.#width, height: this.#height, resolution })
      trackResource('renderTextures', 1)
      this.#cacheTexture = rt
      this.#cacheSprite.texture = rt
    } else if (rt.width !== this.#width || rt.height !== this.#height || rt.source.resolution !== resolution) {
      rt.source.resize(this.#width, this.#height, resolution)
    }
    this.#cacheSprite.position.set(0, 0)
    this.#cacheSprite.width = this.#width
    this.#cacheSprite.height = this.#height

    this.#blur.setPlan(plan)
    if (!this.#filterAttached) {
      this.#blur.attach(this.#sourceRoot)
      this.#filterAttached = true
    }
    this.#sourceRoot.visible = true
    this.#renderer.render({ container: this.#sourceRoot, target: rt, clear: true })

    this.#bakedSigma = plan.sigmaScreen
    this.#dirty = false
    this.#redrawCount++
  }
}

/** 用真实渲染器创建（默认注入）。 */
export function createBackdrop(renderer: Renderer, width: number, height: number): Backdrop {
  return new Backdrop({ renderer: asBackdropRenderer(renderer), width, height, dpr: renderer.resolution })
}
