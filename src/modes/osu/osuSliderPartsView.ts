// 17f：内置外观（Argon）的滑条球与折返箭头的 Pixi 节点。动画与时间线的数学在 `osuSliderParts.ts`（纯函数），这里只做映射。
//
// 结构照官方（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/Skinning/Argon/`）：
//   滑条球 `ArgonSliderBall.cs:19-45`：圆形容器（直径 `OUTER_GRADIENT_SIZE`），白色边框宽 `GRADIENT_THICKNESS` 画在内侧，里面是竖直渐变填充（球转它不转）和一个 48 的单箭头（缩放 (0.6, 0.8)，随球转）。
//   折返箭头 `ArgonReverseArrow.cs:37-62`：`main`（40 × 20 的白色胶囊 + 16 的双箭头图标）与 `side`（边饰贴图，直径 `OUTER_GRADIENT_SIZE`，沿箭头局部 x 轴位移）。
// 单位：`root` 里一律是 osu!px（root 自己乘「物件缩放 × 画布比例」），所以官方的数字可以原样写。
// 池化：节点只在构造时经 `OsuNodeFactory` 建，之后每帧只改属性。

import { Container, Sprite } from 'pixi.js'
import { getSkinTextureSync } from './skinTextureBridge.ts'
import type { OsuNodeFactory } from './osuFeedbackStats.ts'
import { ARGON_GRADIENT_THICKNESS, ARGON_OUTER_GRADIENT_SIZE, ARGON_SLIDER_BALL_ARROW_HEIGHT, ARGON_SLIDER_BALL_ARROW_WIDTH } from '../../skin/svg/osuTextures.ts'

/** 一条滑条上同时可见的折返箭头至多这么多个（出现时刻 `StartTime − 2 × 一段时长`、判定后再淡出 ≤ 一段时长：任一时刻可见的折返序号是连续的至多 4 个），按序号取模分槽。 */
export const ARGON_ARROW_SLOTS = 4

/** 滑条球（Argon）的读数：这一帧写进节点的值。尺寸是画布像素。 */
export interface ArgonBallReading {
  diameterPx: number
  borderPx: number
  alpha: number
  /** 方向箭头相对默认缩放的倍数（0 → 1 → 0.9）。 */
  arrowScale: number
  /** 球的旋转（度，顺时针为正）；填充不随它转。 */
  rotationDeg: number
  arrowWidthPx: number
  arrowHeightPx: number
  fillTint: number
}

export class ArgonBallView {
  readonly root: Container
  private readonly fill: Sprite
  private readonly border: Sprite
  private readonly arrow: Sprite
  readonly reading: ArgonBallReading = { diameterPx: 0, borderPx: 0, alpha: 0, arrowScale: 0, rotationDeg: 0, arrowWidthPx: 0, arrowHeightPx: 0, fillTint: 0xffffff }

  constructor(nodes: OsuNodeFactory) {
    this.root = nodes.container()
    this.root.label = 'osu-argon-sliderball'
    this.fill = nodes.sprite(getSkinTextureSync('argon-sliderball-fill'))
    this.border = nodes.sprite(getSkinTextureSync('argon-sliderball-border'))
    this.arrow = nodes.sprite(getSkinTextureSync('argon-sliderball-arrow'))
    for (const sprite of [this.fill, this.border, this.arrow]) sprite.anchor.set(0.5)
    this.fill.width = this.fill.height = ARGON_OUTER_GRADIENT_SIZE
    this.border.width = this.border.height = ARGON_OUTER_GRADIENT_SIZE
    this.arrow.width = ARGON_SLIDER_BALL_ARROW_WIDTH
    this.arrow.height = ARGON_SLIDER_BALL_ARROW_HEIGHT
    this.root.addChild(this.fill, this.arrow, this.border)
    this.root.visible = false
  }

  hide(): void {
    this.root.visible = false
  }

  /** 先销毁精灵（共用的皮肤纹理不销毁），再销毁容器本身。 */
  destroy(): void {
    this.fill.destroy()
    this.border.destroy()
    this.arrow.destroy()
    this.root.destroy({ children: false })
  }

  /** `unitPx` = 物件缩放 × 画布比例（1 个「物件 osu!px」的画布像素数）；`x`、`y` 是球心的画布坐标。 */
  update(x: number, y: number, unitPx: number, alpha: number, arrowScale: number, rotationDeg: number, fillTint: number): void {
    const root = this.root
    root.visible = true
    root.position.set(x, y)
    root.scale.set(unitPx)
    root.alpha = alpha
    this.fill.tint = fillTint
    // 方向箭头随球转；填充（竖直渐变）与边框（圆环）不转：这里没有把它们挂在会转的节点下，所以不需要抵消。
    this.arrow.rotation = (rotationDeg * Math.PI) / 180
    this.arrow.scale.set((ARGON_SLIDER_BALL_ARROW_WIDTH / this.arrow.texture.width) * arrowScale, (ARGON_SLIDER_BALL_ARROW_HEIGHT / this.arrow.texture.height) * arrowScale)
    const r = this.reading
    r.diameterPx = ARGON_OUTER_GRADIENT_SIZE * unitPx
    r.borderPx = ARGON_GRADIENT_THICKNESS * unitPx
    r.alpha = alpha
    r.arrowScale = arrowScale
    r.rotationDeg = rotationDeg
    r.arrowWidthPx = ARGON_SLIDER_BALL_ARROW_WIDTH * arrowScale * unitPx
    r.arrowHeightPx = ARGON_SLIDER_BALL_ARROW_HEIGHT * arrowScale * unitPx
    r.fillTint = fillTint
  }
}

/** 折返箭头读数（e2e 用）：位置与尺寸是画布像素，`edgeX`、`mainScale` 照官方的循环量。 */
export interface ArrowReading {
  repeatIndex: number
  kind: 'argon' | 'legacy'
  x: number
  y: number
  alpha: number
  /** 整个箭头的缩放（命中 1 → 1.5）。 */
  scale: number
  /** 主体（胶囊加图标）的循环缩放。 */
  mainScale: number
  /** 边饰沿箭头局部 x 轴的位移（osu!px，随物件缩放前的值）。 */
  edgeX: number
  rotationRad: number
  /** 物件缩放 × 画布比例。 */
  unitPx: number
  /** 双箭头图标的着色（Argon：连击色 `Darken(4)`；导入皮肤那一路为白）。 */
  iconTint: number
  /** #123：折返整体的压暗（0xRRGGBB 灰，`DrawableSlider.cs:44-50` 的 repeatContainer）：Argon 写在根容器的 tint，导入皮肤写在箭头精灵的 tint。 */
  dimTint: number
}

/** 一个折返箭头的节点：Argon 的（边饰 + 胶囊 + 图标）与导入皮肤的（一张精灵）共存，每帧按皮肤切显隐。 */
export class ArrowSlot {
  /** Argon 的箭头：位置、旋转、整体缩放（命中放大）都在这个根上。 */
  readonly root: Container
  private readonly mainBox: Container
  private readonly edge: Sprite
  private readonly capsule: Sprite
  private readonly icon: Sprite
  /** 导入皮肤的箭头（贴图指向右，旋转 = 朝向角）。 */
  readonly legacy: Sprite
  /** 本帧有没有折返占用这一槽（渲染器每帧开头清零、结尾把没占用的藏掉）。 */
  used = false
  readonly reading: ArrowReading = { repeatIndex: -1, kind: 'argon', x: 0, y: 0, alpha: 0, scale: 1, mainScale: 1, edgeX: 0, rotationRad: 0, unitPx: 1, iconTint: 0xffffff, dimTint: 0xffffff }

  constructor(nodes: OsuNodeFactory) {
    this.root = nodes.container()
    this.root.label = 'osu-argon-reversearrow'
    this.mainBox = nodes.container()
    this.capsule = nodes.sprite(getSkinTextureSync('argon-reversearrow-capsule'))
    this.icon = nodes.sprite(getSkinTextureSync('argon-reversearrow-icon'))
    this.edge = nodes.sprite(getSkinTextureSync('argon-reversearrow-edge'))
    this.legacy = nodes.sprite(getSkinTextureSync('reversearrow'))
    for (const sprite of [this.capsule, this.icon, this.edge, this.legacy]) sprite.anchor.set(0.5)
    this.capsule.width = 40
    this.capsule.height = 20
    this.icon.width = this.icon.height = 16
    this.edge.width = this.edge.height = ARGON_OUTER_GRADIENT_SIZE
    this.mainBox.addChild(this.capsule, this.icon)
    this.root.addChild(this.mainBox, this.edge) // 官方 `InternalChildren = [main, side]`：边饰在主体之上
    this.root.visible = false
    this.legacy.visible = false
  }

  hide(): void {
    this.root.visible = false
    this.legacy.visible = false
    this.reading.repeatIndex = -1
  }

  /** 先销毁精灵（共用的皮肤纹理不销毁），再销毁容器本身。 */
  destroy(): void {
    this.capsule.destroy()
    this.icon.destroy()
    this.edge.destroy()
    this.legacy.destroy()
    this.mainBox.destroy({ children: false })
    this.root.destroy({ children: false })
  }

  /** Argon 的箭头。`unitPx` = 物件缩放 × 画布比例；`iconTint` = 连击色 `Darken(4)`；`dimTint` = 压暗（整个箭头乘它）。 */
  updateArgon(repeatIndex: number, x: number, y: number, rotationRad: number, unitPx: number, alpha: number, scale: number, mainScale: number, edgeX: number, iconTint: number, dimTint: number): void {
    this.legacy.visible = false
    const root = this.root
    root.visible = true
    root.position.set(x, y)
    root.rotation = rotationRad
    root.scale.set(unitPx * scale)
    root.alpha = alpha
    this.mainBox.scale.set(mainScale)
    this.edge.position.x = edgeX
    this.icon.tint = iconTint
    root.tint = dimTint
    this.fillReading(repeatIndex, 'argon', x, y, rotationRad, unitPx, alpha, scale, mainScale, edgeX, iconTint, dimTint)
  }

  /** 导入皮肤的箭头：位置、尺寸（由调用方按贴图算好）、朝向、透明度；不做循环与放大。 */
  updateLegacy(repeatIndex: number, x: number, y: number, rotationRad: number, widthPx: number, heightPx: number, alpha: number, dimTint: number): void {
    this.root.visible = false
    const sprite = this.legacy
    sprite.visible = true
    sprite.position.set(x, y)
    sprite.rotation = rotationRad
    sprite.width = widthPx
    sprite.height = heightPx
    sprite.alpha = alpha
    sprite.tint = dimTint
    this.fillReading(repeatIndex, 'legacy', x, y, rotationRad, 1, alpha, 1, 1, 0, 0xffffff, dimTint)
  }

  private fillReading(repeatIndex: number, kind: 'argon' | 'legacy', x: number, y: number, rotationRad: number, unitPx: number, alpha: number, scale: number, mainScale: number, edgeX: number, iconTint: number, dimTint: number): void {
    const r = this.reading
    r.repeatIndex = repeatIndex
    r.kind = kind
    r.x = x
    r.y = y
    r.rotationRad = rotationRad
    r.unitPx = unitPx
    r.alpha = alpha
    r.scale = scale
    r.mainScale = mainScale
    r.edgeX = edgeX
    r.iconTint = iconTint
    r.dimTint = dimTint
  }
}
