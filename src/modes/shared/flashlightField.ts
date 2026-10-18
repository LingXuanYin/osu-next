// 22h-2：FL 层（Pixi），圆斑与光带共用一个类（报告 §3.4）。
//
// 结构（从下到上，全是兄弟节点，挂在一个 `container` 里）：
//   dim 精灵   整幅黑，`alpha = dim`（osu! 滑条跟踪时 0.8，其余为 0）。洞里透出它。
//   四个黑矩形  把「洞的外接盒」以外的画布盖满（`Texture.WHITE` 染黑）。
//   洞精灵     `flashlightBake.ts` 烘好的纹理：洞心 A = 0，洞沿过渡到 A = 255。
// 洞内总 alpha = dim；过渡区 = `1 − (1 − A_f)(1 − dim)`；洞外 = 1。
//
// 光斑形状与过渡宽度都是自写、**未回源**（票面裁定第 2 条：着色器不在两棵参照树里）：
//   - 圆：半径 = size；过渡宽 = `(smoothness − 1) × size`；
//   - 带：总高 = size；过渡宽同上，横向铺满画布。
//
// 纹素中心约定（22h-1 交接，`flashlightBake.ts` 头注释）：最外一圈纹素的中心恰好落在形状边缘上。
// 一张 n 纹素宽的纹理，显示成 `D` 像素时纹素间距是 `D/n`；要让第 0 与第 n−1 个纹素中心落在 ±半径处，
// 需要 `2·半径 = (n−1)·D/n`，即 `D = 2·半径·n/(n−1)`（`flashlightHoleExtentPx`）。不这样放，边缘会差半个纹素。
//
// 稳态每帧零分配：`place` 只写位置、宽高、alpha。构造时烘一次纹理，帧内不烘。

import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js'
import { bakeFlashlightAlpha, type FlashlightShape } from '../flashlightBake.ts'

/** 圆斑纹理边长（纹素，正方形）。 */
export const FLASHLIGHT_CIRCLE_TEXELS = 128
/** 光带纹理高度（纹素）；宽度只需 2（横向均匀，拉伸铺满）。 */
export const FLASHLIGHT_BAND_TEXELS = 128
export const FLASHLIGHT_BAND_TEXEL_WIDTH = 2

/**
 * 洞精灵在「垂直于形状边缘」方向上的显示尺寸：`2·halfExtentPx·n/(n−1)`，`n` 是该方向的纹素数。
 * 圆取直径方向（`halfExtentPx` = 半径），带取竖直方向（`halfExtentPx` = 半高 = size/2）。
 */
export function flashlightHoleExtentPx(halfExtentPx: number, texels: number): number {
  return (2 * halfExtentPx * texels) / (texels - 1)
}

/** 反过来：从洞精灵的显示尺寸读回半径 / 半高（`flashlightHoleExtentPx` 的逆）。 */
export function flashlightHalfExtentFromHolePx(holeExtentPx: number, texels: number): number {
  return (holeExtentPx * (texels - 1)) / (2 * texels)
}

export interface FlashlightSnapshot {
  readonly shape: FlashlightShape
  /** 洞心（画布像素），读自洞精灵的真实位置。 */
  readonly cx: number
  readonly cy: number
  /** 圆：半径；带：半高（= 总高 / 2）。读自洞精灵的真实显示尺寸，按纹素约定换算。 */
  readonly radiusPx: number
  /** dim 精灵的真实 alpha。 */
  readonly dim: number
  readonly canvasWidth: number
  readonly canvasHeight: number
  /** 洞精灵的真实显示宽高（含半个纹素的外延）。 */
  readonly holeWidthPx: number
  readonly holeHeightPx: number
}

function makeTexture(data: Uint8Array, w: number, h: number): Texture {
  return new Texture({ source: new BufferImageSource({ resource: data, width: w, height: h, alphaMode: 'premultiplied-alpha' }) })
}

function blackRect(): Sprite {
  const s = new Sprite(Texture.WHITE)
  s.tint = 0x000000
  s.visible = false
  return s
}

export class FlashlightField {
  readonly container: Container
  readonly shape: FlashlightShape
  private readonly dimSprite: Sprite
  private readonly top: Sprite
  private readonly bottom: Sprite
  private readonly left: Sprite
  private readonly right: Sprite
  private readonly hole: Sprite
  private readonly holeTexture: Texture
  private readonly holeTexels: number
  private canvasWidth: number
  private canvasHeight: number

  /** `parent`：FL 层挂进去的容器（调用方决定层级：物件层的兄弟、在其上）。 */
  constructor(parent: Container, shape: FlashlightShape, smoothness: number, canvasWidth: number, canvasHeight: number) {
    this.shape = shape
    this.canvasWidth = canvasWidth
    this.canvasHeight = canvasHeight
    this.container = new Container()
    this.container.label = 'flashlight'

    const w = shape === 'circle' ? FLASHLIGHT_CIRCLE_TEXELS : FLASHLIGHT_BAND_TEXEL_WIDTH
    const h = shape === 'circle' ? FLASHLIGHT_CIRCLE_TEXELS : FLASHLIGHT_BAND_TEXELS
    this.holeTexels = h
    this.holeTexture = makeTexture(bakeFlashlightAlpha(shape, w, h, smoothness), w, h)

    this.dimSprite = blackRect()
    this.top = blackRect()
    this.bottom = blackRect()
    this.left = blackRect()
    this.right = blackRect()
    this.hole = new Sprite(this.holeTexture)
    this.hole.anchor.set(0.5)
    this.hole.visible = false
    this.container.addChild(this.dimSprite, this.top, this.bottom, this.left, this.right, this.hole)
    parent.addChild(this.container)
  }

  resize(canvasWidth: number, canvasHeight: number): void {
    this.canvasWidth = canvasWidth
    this.canvasHeight = canvasHeight
  }

  /**
   * 摆放。`sizePx`：圆是半径，带是总高（都是已乘过 playfield 单位的画布像素）。`cx` 只有圆读，带恒居画布水平中心。
   * 不分配：只写 position / width / height / alpha / visible。
   */
  place(cx: number, cy: number, sizePx: number, dim: number): void {
    const W = this.canvasWidth
    const H = this.canvasHeight
    let holeW: number
    let holeH: number
    let hx: number
    if (this.shape === 'circle') {
      holeW = holeH = flashlightHoleExtentPx(sizePx, this.holeTexels)
      hx = cx
    } else {
      holeW = W
      holeH = flashlightHoleExtentPx(sizePx / 2, this.holeTexels)
      hx = W / 2
    }
    this.hole.position.set(hx, cy)
    this.hole.width = holeW
    this.hole.height = holeH
    this.hole.visible = holeW > 0 && holeH > 0

    // 洞的外接盒夹到画布内；四个矩形盖住盒外。
    const l = Math.min(W, Math.max(0, hx - holeW / 2))
    const r = Math.min(W, Math.max(0, hx + holeW / 2))
    const t = Math.min(H, Math.max(0, cy - holeH / 2))
    const b = Math.min(H, Math.max(0, cy + holeH / 2))
    setRect(this.top, 0, 0, W, t)
    setRect(this.bottom, 0, b, W, H - b)
    setRect(this.left, 0, t, l, b - t)
    setRect(this.right, r, t, W - r, b - t)

    this.dimSprite.position.set(0, 0)
    this.dimSprite.width = W
    this.dimSprite.height = H
    this.dimSprite.alpha = dim
    this.dimSprite.visible = dim > 0
  }

  /** 真实 Pixi 状态的只读快照（测试钩子用，调用时才分配）。 */
  snapshot(): FlashlightSnapshot {
    return {
      shape: this.shape,
      cx: this.hole.x,
      cy: this.hole.y,
      radiusPx: flashlightHalfExtentFromHolePx(this.shape === 'circle' ? this.hole.width : this.hole.height, this.holeTexels),
      dim: this.dimSprite.alpha,
      canvasWidth: this.canvasWidth,
      canvasHeight: this.canvasHeight,
      holeWidthPx: this.hole.width,
      holeHeightPx: this.hole.height,
    }
  }

  dispose(): void {
    this.container.destroy({ children: true })
    this.holeTexture.destroy(true)
  }
}

function setRect(s: Sprite, x: number, y: number, w: number, h: number): void {
  const visible = w > 0 && h > 0
  s.visible = visible
  if (!visible) return
  s.position.set(x, y)
  s.width = w
  s.height = h
}
