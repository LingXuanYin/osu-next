// 17f：内置转盘（Argon）的 Pixi 节点与逐帧绘制。动画与时间线的数学在 `osuArgonSpinner.ts`（纯函数），这里只做映射：
// 盘（填充圆、25 根刻度、上下环弧、左右进度弧、遮罩）、中心环（两层）、bonus 读数。
//
// 结构照 `ArgonSpinnerDisc.cs:56-155`（`pinned-b11b274d`）：
//   disc（圆形容器，遮罩成圆，缩放走出现 / 结束时间线）
//     ├ 内边距 8：填充圆（`fill`）、刻度容器（`ticksContainer`，旋转 = 环境旋转 + 转盘视觉旋转量）
//     ├ 环弧（内边距 8，上下各一，下面一条纵向镜像）
//     └ 进度弧（左右各一，右边一条横向镜像）
//   centre（中心环：`RingPiece(10)` 占 0.8、`RingPiece(3)` 占 1，边宽不随尺寸变）
// 单位：`root` 里一律是 osu!px（root 自己乘画布比例），所以官方的数字可以原样写。bonus 读数是画布文字，放在 root 外面（文字在放大处要保持清晰）。
// 池化：节点只在 `new ArgonSpinnerView` 时建（全部经 `OsuNodeFactory`），之后每帧只改属性；Graphics 每帧 `clear()` 后重画，不新建。

import { Container, Graphics, Sprite, Text } from 'pixi.js'
import { canvasFontFamily } from '../../design/canvasText.ts'
import { cssColourToPixi } from '../../design/cssColour.ts'
import { getSkinTextureSync } from './skinTextureBridge.ts'
import type { OsuNodeFactory } from './osuFeedbackStats.ts'
import {
  ARGON_BONUS_SCORE_PER_TICK,
  ARGON_PROGRESS_ARC_RADIUS,
  ARGON_SPINNER_PADDING,
  ARGON_SPINNER_SIZE,
  ArgonSpinnerAnimator,
  argonBonusSpins,
  argonCentreScaleAt,
  argonDiscScaleAt,
  argonTicksRotationDeg,
  writeArgonBonusCounter,
  type ArgonSpinnerEnd,
  type MutableArgonBonusCounter,
} from './osuArgonSpinner.ts'
import { ARGON_SPINNER_FILL_FULL_SIZE, ARGON_SPINNER_TICK_GLOW, ARGON_SPINNER_TICK_HEIGHT, ARGON_SPINNER_TICK_WIDTH } from '../../skin/svg/osuTextures.ts'

export interface ArgonSpinnerColours {
  /** 填充圆的颜色（官方 `FC618F`，色值取设计令牌）。 */
  readonly fill: number
  /** 进度弧辉光的颜色（官方 (171, 255, 255, 180)，色值取设计令牌）。 */
  readonly glow: number
}

/**
 * 默认的颜色读法：设计令牌 `--accent`（填充圆）与 `--accent-text`（进度弧辉光）。官方是写死的 FC618F 与 (171, 255, 255)，SPEC §0「具体色值原创选取」，所以取本站令牌。
 * 渲染器构造时读一次。没有 DOM（节点单测）或读不出来时回落到白。
 */
export function readArgonSpinnerColoursFromTokens(): ArgonSpinnerColours {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return { fill: WHITE, glow: WHITE }
  const style = getComputedStyle(document.documentElement)
  const read = (token: string): number => cssColourToPixi(style.getPropertyValue(token)) ?? WHITE
  return { fill: read('--accent'), glow: read('--accent-text') }
}

/** 每帧的输入。渲染器每帧往 `view.frame` 里写字段再调 `update()`（复用对象，逐帧不分配）。 */
export interface ArgonSpinnerFrame {
  nowMs: number
  times: { startMs: number; endMs: number; preemptMs: number }
  end: ArgonSpinnerEnd
  /** `DrawableSpinner.Progress`、`RotationTracker.Tracking`、`Time.Current >= Result.TimeCompleted`、`(int)(TotalRotation / 360)`。 */
  progress: number
  tracking: boolean
  complete: boolean
  wholeRotations: number
  /** 画布坐标里的盘中心与画布缩放（1 个 osu!px 的画布像素数）。 */
  x: number
  y: number
  canvasScale: number
  /** 转盘整体的透明度（出现 / 结束淡入淡出，乘到 root 上）。 */
  alpha: number
  /** `RotationTracker.Rotation`（度，阻尼后的视觉旋转量）。 */
  trackerRotationDeg: number
  /** bonus 读数的输入：整圈数、需要圈数、最大加成圈数、整圈数最近一次变化的时刻。 */
  completedFullSpins: number
  spinsRequired: number
  maximumBonusSpins: number
  lastFullSpinChangeMs: number | null
}

/** 钩子 `window.__owOsuFeedback().spinners[].argon` 读到的：这一帧真正写进节点 / 画进 Graphics 的值（弧长是占整圈的比例，内径是官方的相对内径）。 */
export interface ArgonSpinnerReading {
  readonly ringFill: number
  readonly ringInnerRadius: number
  /** 环弧实际描边宽（osu!px）= 0.5 × 内径 × 368。 */
  readonly ringThickness: number
  readonly progressBackgroundAlpha: number
  readonly progressBackgroundVisible: boolean
  readonly progressFillAlpha: number
  readonly progressFillArc: number
  readonly fillAlpha: number
  readonly fillScale: number
  readonly centreSize: number
  readonly discScale: number
  readonly centreScale: number
  readonly ticksRotationDeg: number
  readonly tickCount: number
  readonly bonusText: string
  readonly bonusScale: number
  readonly bonusAlpha: number
  readonly bonusTint: number
}

const TICK_COUNT = 25
const WHITE = 0xffffff
const DEG = Math.PI / 180

/** 刻度 / 填充圆 / 环弧所在容器的边长（盘 384 − 2 × 内边距 8）。 */
const INNER_SIZE = ARGON_SPINNER_SIZE - 2 * ARGON_SPINNER_PADDING
/** 刻度沿盘半径 0.75 倍的圆均布（`ArgonSpinnerTicks.cs:43-46`：`0.5 + sin / 2 × 0.75`）。 */
const TICK_RING_RADIUS = (INNER_SIZE / 2) * 0.75

const BONUS_FONT_SIZE = 28
/** bonus 读数放大到 2.8（满额 `MAX`）：文字按这个倍数栅格化，之后只缩小，放大处才不发糊。 */
const BONUS_SUPERSAMPLE = 2.8
/** `ArgonSpinner.cs:44` `Y = -100`。 */
const BONUS_OFFSET_Y = -100

/** 辉光的几层（比描边宽出的 osu!px，每层的透明度）：官方是一张大的模糊贴图（`Blur.KernelSize(50)` 一半的核），这里用叠加的宽描边逼近。 */
const GLOW_LAYERS: ReadonlyArray<readonly [number, number]> = Array.from({ length: 16 }, (_, i) => [6.5 * (i + 1), 0.025] as const)

export class ArgonSpinnerView {
  readonly root: Container
  readonly bonus: Text
  readonly anim = new ArgonSpinnerAnimator()
  /** 渲染器每帧往里写，再调 `update()`。 */
  readonly frame: ArgonSpinnerFrame = {
    nowMs: 0,
    times: { startMs: 0, endMs: 0, preemptMs: 0 },
    end: 'idle',
    progress: 0,
    tracking: false,
    complete: false,
    wholeRotations: 0,
    x: 0,
    y: 0,
    canvasScale: 1,
    alpha: 1,
    trackerRotationDeg: 0,
    completedFullSpins: 0,
    spinsRequired: 1,
    maximumBonusSpins: 0,
    lastFullSpinChangeMs: null,
  }
  private readonly bonusOut: MutableArgonBonusCounter = { text: '', scale: 1, alpha: 0, colour: WHITE }
  readonly reading: { -readonly [K in keyof ArgonSpinnerReading]: ArgonSpinnerReading[K] } = {
    ringFill: 0,
    ringInnerRadius: 0,
    ringThickness: 0,
    progressBackgroundAlpha: 0,
    progressBackgroundVisible: false,
    progressFillAlpha: 0,
    progressFillArc: 0,
    fillAlpha: 0,
    fillScale: 0,
    centreSize: 0,
    discScale: 0,
    centreScale: 0,
    ticksRotationDeg: 0,
    tickCount: TICK_COUNT,
    bonusText: '',
    bonusScale: 1,
    bonusAlpha: 0,
    bonusTint: WHITE,
  }

  private readonly discBox: Container
  private readonly fill: Sprite
  private readonly ticksBox: Container
  private readonly ringArcs: Graphics
  private readonly progressArcs: Graphics
  private readonly progressGlow: Graphics
  private readonly centreBox: Container
  private readonly centreRings: Graphics
  private readonly colours: ArgonSpinnerColours

  constructor(nodes: OsuNodeFactory, colours: ArgonSpinnerColours) {
    this.colours = colours
    this.root = nodes.container()
    this.root.label = 'osu-argon-spinner'
    this.discBox = nodes.container()
    this.fill = nodes.sprite(getSkinTextureSync('argon-spinner-fill'))
    this.fill.anchor.set(0.5)
    this.fill.tint = colours.fill
    this.ticksBox = nodes.container()
    const tickTexture = getSkinTextureSync('argon-spinner-tick')
    const tickWidth = ARGON_SPINNER_TICK_WIDTH + 2 * ARGON_SPINNER_TICK_GLOW
    const tickHeight = ARGON_SPINNER_TICK_HEIGHT + 2 * ARGON_SPINNER_TICK_GLOW
    for (let i = 0; i < TICK_COUNT; i++) {
      const tick = nodes.sprite(tickTexture)
      tick.anchor.set(0.5)
      tick.width = tickWidth
      tick.height = tickHeight
      const angle = (i / TICK_COUNT) * 2 * Math.PI
      tick.position.set(Math.sin(angle) * TICK_RING_RADIUS, Math.cos(angle) * TICK_RING_RADIUS)
      tick.rotation = (-(i / TICK_COUNT) * 360 - 120) * DEG
      this.ticksBox.addChild(tick)
    }
    this.ringArcs = nodes.graphics()
    this.progressGlow = nodes.graphics()
    this.progressGlow.blendMode = 'add'
    this.progressArcs = nodes.graphics()
    // 盘是圆形容器（`CircularContainer` 自带遮罩）：填充圆的发光、刻度的发光都被盘的圆边裁掉。
    const mask = nodes.graphics()
    mask.circle(0, 0, ARGON_SPINNER_SIZE / 2).fill({ color: WHITE })
    this.discBox.addChild(this.fill, this.ticksBox, this.ringArcs, this.progressGlow, this.progressArcs, mask)
    this.discBox.mask = mask
    this.centreBox = nodes.container()
    this.centreRings = nodes.graphics()
    this.centreBox.addChild(this.centreRings)
    this.bonus = nodes.text({ text: '', style: { fill: WHITE, fontFamily: canvasFontFamily(), fontWeight: '700', fontSize: BONUS_FONT_SIZE } })
    this.bonus.anchor.set(0.5)
    this.bonus.visible = false
    this.root.addChild(this.discBox, this.centreBox, this.bonus)
  }

  /** 池里取出时复位（`appearAtMs` = 物件出现时刻）。 */
  reset(appearAtMs: number): void {
    this.anim.reset(appearAtMs)
  }

  /** 回池：隐藏，不销毁。 */
  hide(): void {
    this.root.visible = false
  }

  update(): void {
    const f = this.frame
    const a = this.anim
    a.step(f.nowMs, f)
    const root = this.root
    root.visible = true
    root.position.set(f.x, f.y)
    root.scale.set(f.canvasScale)
    root.alpha = f.alpha

    const r = this.reading
    r.discScale = argonDiscScaleAt(f.nowMs, f.times, f.end)
    r.centreScale = argonCentreScaleAt(f.nowMs, f.times)
    r.ticksRotationDeg = argonTicksRotationDeg(f.nowMs, f.times, f.end)
    this.discBox.scale.set(r.discScale)
    this.centreBox.scale.set(r.centreScale)

    // 填充圆
    this.fill.width = this.fill.height = ARGON_SPINNER_FILL_FULL_SIZE * a.fillScale
    this.fill.alpha = a.fillAlpha
    r.fillAlpha = a.fillAlpha
    r.fillScale = a.fillScale

    // 刻度：环境旋转 + 转盘视觉旋转量，相加（`ArgonSpinnerDisc.cs:213` 的 `ticks.Rotation` 在刻度本身上，环境旋转在它外面的容器上）
    this.ticksBox.rotation = (r.ticksRotationDeg + f.trackerRotationDeg) * DEG

    this.drawRingArcs(a.ringFill, a.ringInnerRadius)
    this.drawProgressArcs(a.progressBackgroundAlpha, a.progressFillAlpha, a.progressFillArc)
    this.drawCentre(a.centreSize)
    r.ringFill = a.ringFill
    r.ringInnerRadius = a.ringInnerRadius
    r.progressBackgroundAlpha = a.progressBackgroundAlpha
    r.progressFillAlpha = a.progressFillAlpha
    r.progressFillArc = a.progressFillArc
    r.centreSize = a.centreSize

    // bonus 读数：盘中心上方 100 个 osu!px。
    const b = this.bonusOut
    const bonusSpins = argonBonusSpins(f.completedFullSpins, f.spinsRequired, f.maximumBonusSpins)
    writeArgonBonusCounter(
      b,
      f.nowMs,
      f.lastFullSpinChangeMs,
      ARGON_BONUS_SCORE_PER_TICK * bonusSpins,
      ARGON_BONUS_SCORE_PER_TICK * f.maximumBonusSpins,
    )
    const text = this.bonus
    text.visible = b.alpha > 0
    r.bonusText = b.text
    r.bonusScale = b.scale
    r.bonusAlpha = b.alpha
    r.bonusTint = b.colour
    if (b.alpha > 0) {
      // 文字在 root 里（root 乘画布比例 k）：按 28 × k × 2.8 栅格化，缩放抵掉 k 与 2.8，屏上字号 = 28 × k × 当前缩放。
      text.text = b.text
      text.style.fontSize = BONUS_FONT_SIZE * f.canvasScale * BONUS_SUPERSAMPLE
      text.scale.set(b.scale / (BONUS_SUPERSAMPLE * f.canvasScale))
      text.tint = b.colour
      text.alpha = b.alpha
      text.position.set(0, BONUS_OFFSET_Y)
    }
  }

  /** 上下环弧（`ArgonSpinnerRingArc.cs:20-50`）：在 368 的容器里，描边宽 = `0.5 × 内径 × 368`（`CircularProgress` 的 `pathRadius = 0.25 × innerRadius`），圆头。弧长 `fill` 占整圈，上面一条以 12 点钟为中心，下面一条纵向镜像。 */
  private drawRingArcs(fill: number, innerRadius: number): void {
    const g = this.ringArcs
    g.clear()
    const thickness = 0.5 * innerRadius * INNER_SIZE
    const radius = INNER_SIZE / 2 - thickness / 2
    this.reading.ringThickness = thickness
    const half = fill * Math.PI
    // 每条弧单独描边，且每条前 `beginPath()`、不 `moveTo`：Pixi 8 的 `stroke()` 之后新路径会带着上一笔的终点（第二条弧的首点读成 undefined），
    // 先 `moveTo` 到弧起点则在起点留一段零长线段；两种都让圆头在起点那一端退化成平头（视觉验证两轮里弧的一端都是平的）。`beginPath()` 后直接 `arc` 的多边形没有这两个毛病（节点探针核过）。
    for (const centre of [-Math.PI / 2, Math.PI / 2]) {
      g.beginPath()
      g.arc(0, 0, radius, centre - half, centre + half)
      g.stroke({ width: thickness, color: WHITE, cap: 'round' })
    }
  }

  /** 左右进度弧（`ArgonSpinnerProgressArc.cs:25-72`）：在 384 的容器里，描边宽 = `0.5 × 0.12 × 384`，圆头。背景（白 0.25，弧长 0.15）与填充都以 3 点钟为中心，另一条横向镜像。 */
  private drawProgressArcs(backgroundAlpha: number, fillAlpha: number, fillArc: number): void {
    const bg = this.progressArcs
    const glow = this.progressGlow
    bg.clear()
    glow.clear()
    const thickness = 0.5 * ARGON_PROGRESS_ARC_RADIUS * ARGON_SPINNER_SIZE
    const radius = ARGON_SPINNER_SIZE / 2 - thickness / 2
    // 每条弧单独描边、`beginPath()` 后直接 `arc`（原因见 `drawRingArcs`）；两条弧画在同一个 Graphics 里，各自一笔。
    const strokeArc = (g: Graphics, centre: number, half: number, width: number, color: number, alpha: number): void => {
      g.beginPath()
      g.arc(0, 0, radius, centre - half, centre + half)
      g.stroke({ width, color, alpha, cap: 'round' })
    }
    const reading = this.reading
    reading.progressBackgroundVisible = backgroundAlpha > 0
    if (backgroundAlpha > 0) {
      const half = 0.15 * Math.PI
      strokeArc(bg, 0, half, thickness, WHITE, 0.25 * backgroundAlpha)
      strokeArc(bg, Math.PI, half, thickness, WHITE, 0.25 * backgroundAlpha)
    }
    if (fillAlpha > 0.002) {
      const half = fillArc * Math.PI
      for (const [extra, alpha] of GLOW_LAYERS) {
        strokeArc(glow, 0, half, thickness + extra, this.colours.glow, alpha * fillAlpha)
        strokeArc(glow, Math.PI, half, thickness + extra, this.colours.glow, alpha * fillAlpha)
      }
      strokeArc(bg, 0, half, thickness, WHITE, fillAlpha)
      strokeArc(bg, Math.PI, half, thickness, WHITE, fillAlpha)
    }
  }

  /** 中心环（`ArgonSpinnerDisc.cs:138-154`）：`RingPiece(10)` 占 0.8、`RingPiece(3)` 占 1 的尺寸，边宽画在圆内侧；整体缩放走 `centreBox`。 */
  private drawCentre(size: number): void {
    const g = this.centreRings
    g.clear()
    for (const [diameter, border] of [
      [size * 0.8, 10],
      [size, 3],
    ] as const) {
      g.circle(0, 0, Math.max(0, diameter / 2 - border / 2)).stroke({ width: border, color: WHITE })
    }
  }
}
