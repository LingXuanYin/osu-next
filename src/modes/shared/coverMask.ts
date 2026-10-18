// 22h-2：mania 的覆盖遮罩（HD / FI / CO 共用），官方 `PlayfieldCoveringWrapper` 的本仓对应物。
//
// 官方是 `BufferedContainer{ content, cover }`，`cover` 用 `DestinationAlpha = OneMinusSrcAlpha` 的混合把已渲染内容「挖空」
// （`PlayfieldCoveringWrapper.cs:52-72`）。本仓用 Pixi 的 `setMask({ mask: sprite, inverse: true, channel: 'alpha' })`：
// 内容可见度 = `1 − 遮罩 A`，与「目标 alpha 乘 `1 − cover.alpha`、颜色不变」等价（报告 §3.6，Pixi 8.19 的
// `mask.frag.js`：`a = masky.a · clip`，`inverse` 时 `a = 1 − a`）。
//
// 遮罩精灵只有一张固定烘焙的纹理，每帧只移动位置、改纵向缩放：
//   行 0..G−1   渐变，A = 255·g·(j+0.5)/G（纹素中心处线性 0→255；`g` 是官方 `gradient.Alpha` 的当前值）
//   行 G..      实心 A = 255，长度 `SOLID_ROWS`（够盖住最大覆盖量）
// 纵向缩放让渐变段恰为 `0.25 × 滚动长度`（`PlayfieldCoveringWrapper.cs:82`）。
//   - `against`（贴判定线侧，HD）：精灵正向，渐变在上、实心在下；
//   - `along`（贴出生侧，FI、CO 默认）：精灵纵向翻转（`scale.y < 0`，锚点在顶），渐变在下、实心在上。
//
// 偏离「纹理只烘一次、只移动位置」的唯一一处：官方 `gradient.Alpha` 与覆盖量一起被阻尼（`:132-133`），休息时渐变会淡到 0。
// Pixi 的精灵遮罩只读纹理自己的 A，没有地方乘一个运行时的 alpha，所以渐变段的 A 随 `g` 重写。重写只发生在 `g` 变化
// 的那几帧（休息起止，约 150 ms），每次 64×2×4 = 512 字节，原地写同一个 `Uint8Array`，不分配。

import { BufferImageSource, Sprite, Texture, type Container } from 'pixi.js'
import { coverDamp, coverFilledPx, coverGradientPx, coverGradientStartPx, type CoverDirection } from '../../mods/visibility.ts'

export const COVER_MASK_GRADIENT_ROWS = 64
export const COVER_MASK_SOLID_ROWS = 256
export const COVER_MASK_ROWS = COVER_MASK_GRADIENT_ROWS + COVER_MASK_SOLID_ROWS
export const COVER_MASK_TEXEL_WIDTH = 2

/** 把渐变段与实心段写进 `out`（长度 `W·ROWS·4` 的 RGBA）。RGB 恒为 0；`gradientScale` 夹到 [0, 1]。 */
export function bakeCoverMaskAlpha(gradientScale: number, out: Uint8Array): void {
  const g = gradientScale <= 0 ? 0 : gradientScale >= 1 ? 1 : gradientScale
  for (let j = 0; j < COVER_MASK_ROWS; j++) {
    const a = j < COVER_MASK_GRADIENT_ROWS ? Math.round(255 * g * ((j + 0.5) / COVER_MASK_GRADIENT_ROWS)) : 255
    for (let i = 0; i < COVER_MASK_TEXEL_WIDTH; i++) {
      const o = (j * COVER_MASK_TEXEL_WIDTH + i) * 4
      out[o] = 0
      out[o + 1] = 0
      out[o + 2] = 0
      out[o + 3] = a
    }
  }
}

/**
 * 覆盖量与渐变 alpha 的阻尼状态（纯状态）。官方 `updateCoverSize`（`PlayfieldCoveringWrapper.cs:120-141`）：
 * 加载时瞬时到位（`:125-129`）；之后 `DampContinuously(.., 25, |Time.Elapsed|)`，渐变 alpha 的目标是 `Coverage > 0 ? 1 : 0`。
 * `|Δt|` 取谱面时间差：暂停时为 0（冻结），seek 时很大（直接收敛到目标）。
 */
export class CoverMaskState {
  coverage = 0
  gradientAlpha = 0
  private lastTrackTimeMs: number | null = null

  step(targetCoverage: number, trackTimeMs: number): void {
    const targetAlpha = targetCoverage > 0 ? 1 : 0
    if (this.lastTrackTimeMs === null) {
      this.coverage = targetCoverage
      this.gradientAlpha = targetAlpha
    } else {
      const dt = trackTimeMs - this.lastTrackTimeMs
      this.coverage = coverDamp(this.coverage, targetCoverage, dt)
      this.gradientAlpha = coverDamp(this.gradientAlpha, targetAlpha, dt)
    }
    this.lastTrackTimeMs = trackTimeMs
  }
}

export interface CoverPlacement {
  /** 实心（`filled`）段的像素高度。 */
  filledPx: number
  /** 渐变段的像素高度 = 0.25 × 滚动长度。 */
  gradientPx: number
  /** 精灵的 y（`against`：精灵顶边，即渐变起点；`along`：精灵锚点，即渐变底边，精灵向上画）。 */
  spriteY: number
  /** 精灵每个纹素行的像素高度，`along` 为负（纵向翻转）。 */
  rowPitchPx: number
}

/**
 * 摆放几何（纯函数，写进调用方给的 `out`）。区域是 `[scrollTopPx, scrollTopPx + scrollLengthPx]`（本仓的音符路径，
 * 对应官方 HitObjectContainer，报告 §3.6）；`filledFraction` 夹到 [0, 1]。
 * 位置关系出自 `visibility.ts` 的 `coverFilledStartPx` / `coverGradientStartPx`（`PlayfieldCoveringWrapper.cs:88-93,137,146,153`）。
 */
export function coverMaskPlacement(direction: CoverDirection, filledFraction: number, scrollTopPx: number, scrollLengthPx: number, out: CoverPlacement): CoverPlacement {
  const fraction = filledFraction <= 0 ? 0 : filledFraction >= 1 ? 1 : filledFraction
  const filledPx = coverFilledPx(fraction, scrollLengthPx)
  const gradientPx = coverGradientPx(scrollLengthPx)
  const pitch = gradientPx / COVER_MASK_GRADIENT_ROWS
  const gradientStart = scrollTopPx + coverGradientStartPx(direction, filledPx, scrollLengthPx)
  out.filledPx = filledPx
  out.gradientPx = gradientPx
  out.spriteY = direction === 'against' ? gradientStart : gradientStart + gradientPx
  out.rowPitchPx = direction === 'against' ? pitch : -pitch
  return out
}

export interface CoverSnapshot {
  /** 被遮罩容器上真的挂着遮罩（`container.mask != null`，读自 Pixi）。 */
  readonly mounted: boolean
  readonly direction: CoverDirection
  /** 渐变段的上、下边（画布像素），读自遮罩精灵的真实 y 与纵向缩放。 */
  readonly gradientTopPx: number
  readonly gradientBottomPx: number
  /** 实心段紧邻渐变的那条边：`along` 是渐变上边（实心在其上），`against` 是渐变下边（实心在其下）。 */
  readonly filledEdgePx: number
  /** 当前覆盖量（相对，官方 `Coverage` 阻尼后的值）与渐变 alpha。 */
  readonly coverage: number
  readonly gradientAlpha: number
  /** 最近一次 `apply` 收到的滚动区域（画布像素），用来把边读数换算成实心段高度。 */
  readonly scrollTopPx: number
  readonly scrollLengthPx: number
  /** 当前烘进纹理的渐变 A 缩放（0..255 量化后 / 255）。 */
  readonly bakedGradientScale: number
}

export class CoverMask {
  private readonly target: Container
  private readonly sprite: Sprite
  private readonly texture: Texture
  private readonly source: BufferImageSource
  private readonly data: Uint8Array
  private readonly placement: CoverPlacement = { filledPx: 0, gradientPx: 0, spriteY: 0, rowPitchPx: 0 }
  private bakedGradientLevel = -1
  private scrollTopPx = 0
  private scrollLengthPx = 0
  readonly state = new CoverMaskState()

  /** `target`：被遮罩的容器（mania 的 `notesLayer`）；`maskParent`：遮罩精灵挂进去的容器（须在场景树里，Pixi 读它的世界变换）。 */
  constructor(target: Container, maskParent: Container) {
    this.target = target
    this.data = new Uint8Array(COVER_MASK_TEXEL_WIDTH * COVER_MASK_ROWS * 4)
    bakeCoverMaskAlpha(1, this.data)
    this.bakedGradientLevel = 255
    this.source = new BufferImageSource({ resource: this.data, width: COVER_MASK_TEXEL_WIDTH, height: COVER_MASK_ROWS, alphaMode: 'premultiplied-alpha' })
    this.texture = new Texture({ source: this.source })
    this.sprite = new Sprite(this.texture)
    this.sprite.label = 'mania-cover-mask'
    maskParent.addChild(this.sprite)
    target.setMask({ mask: this.sprite, inverse: true, channel: 'alpha' })
  }

  /**
   * 每帧一次：把已阻尼的覆盖状态摆到画布上。`filledFraction` 是实心段占滚动长度的比例（HD / FI 用
   * `maniaHdFilledFraction`，CO 用 `maniaCoverFilledFraction`，由调用方按阻尼后的 `state.coverage` 算）。
   */
  apply(direction: CoverDirection, filledFraction: number, scrollTopPx: number, scrollLengthPx: number, canvasWidth: number): void {
    this.scrollTopPx = scrollTopPx
    this.scrollLengthPx = scrollLengthPx
    const p = coverMaskPlacement(direction, filledFraction, scrollTopPx, scrollLengthPx, this.placement)
    this.sprite.position.set(0, p.spriteY)
    this.sprite.scale.set(canvasWidth / COVER_MASK_TEXEL_WIDTH, p.rowPitchPx)

    const level = Math.round(255 * (this.state.gradientAlpha <= 0 ? 0 : this.state.gradientAlpha >= 1 ? 1 : this.state.gradientAlpha))
    if (level !== this.bakedGradientLevel) {
      bakeCoverMaskAlpha(level / 255, this.data)
      this.bakedGradientLevel = level
      this.source.update()
    }
  }

  snapshot(): CoverSnapshot {
    const pitch = Math.abs(this.sprite.scale.y)
    const along = this.sprite.scale.y < 0
    const gradientPx = pitch * COVER_MASK_GRADIENT_ROWS
    const gradientTopPx = along ? this.sprite.y - gradientPx : this.sprite.y
    const gradientBottomPx = along ? this.sprite.y : this.sprite.y + gradientPx
    return {
      mounted: this.target.mask != null,
      direction: along ? 'along' : 'against',
      gradientTopPx,
      gradientBottomPx,
      filledEdgePx: along ? gradientTopPx : gradientBottomPx,
      coverage: this.state.coverage,
      gradientAlpha: this.state.gradientAlpha,
      scrollTopPx: this.scrollTopPx,
      scrollLengthPx: this.scrollLengthPx,
      bakedGradientScale: this.bakedGradientLevel / 255,
    }
  }

  dispose(): void {
    this.target.mask = null
    this.sprite.destroy()
    this.texture.destroy(true)
  }
}
