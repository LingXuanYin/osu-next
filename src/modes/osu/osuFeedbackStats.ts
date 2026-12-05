// 17b S2a：osu 渲染器的 Pixi 节点计数工厂与测试钩子 `window.__owOsuFeedbackStats()`。
//
// 渲染器里所有 `new Sprite / Graphics / Text / Container` 都经 `OsuNodeFactory` 建。工厂只做"计数加一再 new"，
// 不做池化（池化由渲染器自己做，池空时才调到这里）。计数是整数，不分配。
//
// 钩子形态照 `shared/failDropHook.ts`：渲染器构造时装、`dispose()` 时按身份摘（`installOsuFeedbackStatsHook` 返回卸载函数）。
// 产品里没有读取方，只给节点单测与 S3 端到端用。读数在调用时才分配。
//
// 判据（17b 设计 §2.4、票面验收 3）：同一张谱面第二轮播放时，`created` 不增长，每个池的 live + free 不增长。

import { Container, Graphics, Sprite, Text, type Texture, type TextOptions } from 'pixi.js'
import { SmoothPathView } from '../../engine/smoothPathView.ts'
import { ClippedSprite, SmoothShapes, type WorldCircleClip } from '../../engine/smoothShapesView.ts'
import type { ArgonSpinnerReading } from './osuArgonSpinnerView.ts'
import type { LegacySpinnerReading } from './osuLegacySpinnerView.ts'
import type { ArgonBallReading, ArrowReading } from './osuSliderPartsView.ts'

export type OsuNodeKind = 'Sprite' | 'Graphics' | 'Text' | 'Container' | 'SmoothPath'

/** 渲染器里的可视对象池：圆（含滑条头；导入皮肤与内置 Argon 两种合计）、滑条、转盘、跟随点；17b S2b 加判定文字、环爆环、tick miss 圆点三个池；48w 加判定光（皮肤带 `lighting` 才有节点）。 */
export type OsuPoolName = 'circle' | 'slider' | 'spinner' | 'follow' | 'judgementText' | 'judgementRing' | 'judgementDot' | 'judgementLighting'

export interface OsuPoolReading {
  /** 正在显示（分配给某个物件）的对象数。 */
  readonly live: number
  /** 池里空闲的对象数（已回池）。 */
  readonly free: number
}

export interface OsuFeedbackStatsSnapshot {
  /** 渲染器构造以来，各种类的 Pixi 节点累计新建数（经工厂建的）。 */
  readonly created: Readonly<Record<OsuNodeKind, number>>
  /** 17b S2b-F1：内置跟随圈时间线累计编译次数。事件列表（按下、松开、tick、尾）变了才加一，逐帧读不加；节点单测用它证明「逐帧不重编」。 */
  readonly followCircleBuilds: number
  readonly pools: Readonly<Record<OsuPoolName, OsuPoolReading>>
}

/** 渲染器里所有 Pixi 节点的唯一建造入口，按种类计数。 */
export class OsuNodeFactory {
  private readonly counts: Record<OsuNodeKind, number> = { Sprite: 0, Graphics: 0, Text: 0, Container: 0, SmoothPath: 0 }

  sprite(texture: Texture): Sprite {
    this.counts.Sprite += 1
    return new Sprite(texture)
  }

  graphics(): Graphics {
    this.counts.Graphics += 1
    return new Graphics()
  }

  /** 173：带抗锯齿的圆 / 环 / 弧（顶替靠 MSAA 抹边的 `Graphics`，计在 Graphics 名下）。 */
  smoothShapes(clip: WorldCircleClip | null = null): SmoothShapes {
    this.counts.Graphics += 1
    return new SmoothShapes(clip)
  }

  /** 185：被圆形裁剪抹边的贴图精灵（计在 Sprite 名下）。 */
  clippedSprite(texture: Texture, clip: WorldCircleClip): ClippedSprite {
    this.counts.Sprite += 1
    return new ClippedSprite(texture, clip)
  }

  /** 173：滑条体（官方平滑路径：网格 + 着色趟滤镜 + 路径纹理）。 */
  smoothPath(): SmoothPathView {
    this.counts.SmoothPath += 1
    return new SmoothPathView()
  }

  text(options: TextOptions): Text {
    this.counts.Text += 1
    return new Text(options)
  }

  container(): Container {
    this.counts.Container += 1
    return new Container()
  }

  /** 调用时才分配：返回当前计数的副本。 */
  created(): Record<OsuNodeKind, number> {
    return { ...this.counts }
  }
}

type HookWindow = { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测无 window）什么也不做。 */
export function installOsuFeedbackStatsHook(read: () => OsuFeedbackStatsSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owOsuFeedbackStats = read
  return () => {
    if (w.__owOsuFeedbackStats === read) delete w.__owOsuFeedbackStats
  }
}

// ---------------------------------------------------------------------------------------------
// 17b S3：读数钩子 `window.__owOsuFeedback()`。端到端（`tests/17b-osu-play-feedback.spec.ts`）读每个物件的反馈状态：
// 字段都是渲染器这一帧实际写进 Pixi 节点的值（画布像素），不是公式副本。形态照 `shared/failDropHook.ts`：渲染器构造时装、`dispose()` 按身份摘；
// 读数在调用时才分配，渲染的逐帧路径不碰它。
// ---------------------------------------------------------------------------------------------

/** 一个在场的圆（含滑条头）。`kind`：内置外观（Argon 分层）或导入皮肤（旧版）；只有 Argon 才有的字段在旧版里为 0 / -1。 */
export interface OsuCircleReading {
  readonly index: number
  readonly kind: 'argon' | 'legacy'
  readonly sliderHead: boolean
  /** 22l：这个圈的强调色（0xRRGGBB）：开 SY 是时值色，否则是皮肤的连击色。内置外观读外填充的 tint，旧版读圈体的 tint。 */
  readonly accentTint: number
  /** #123：出场压暗这一帧的颜色（0xRRGGBB 灰，`DrawableOsuHitObject.cs:116-120`）：Argon 读圈体容器 `piece` 的 tint，旧版读 overlay 的 tint（overlay 本身不着色，只乘压暗）。 */
  readonly dimTint: number
  /** #123：approach 圈的 tint 与 alpha（不压暗，只有强调色；alpha 满值 0.9）。 */
  readonly approachTint: number
  readonly approachAlpha: number
  /** 物件容器的位置（画布像素）：摇晃不动它（失败掉落才写它）。 */
  readonly x: number
  readonly y: number
  /** 摇晃内层 `shakeBox.position.x`（画布像素）。 */
  readonly shakeX: number
  /** 圈体的整体透明度：Argon 是 `piece.alpha`，旧版是 `body.alpha`。 */
  readonly alpha: number
  /** Argon 的 kiai 精灵 alpha（`KiaiFlash`）；旧版为 0。 */
  readonly kiaiAlpha: number
  /** 圈未缩放时的整圈直径（画布像素）= 2 × 半径 × 画布缩放。 */
  readonly diameterPx: number
  /** Argon 边框的外径（画布像素，命中后随 `argonBorderSizeAt` 缩小）；旧版为 0。#123：是环的外径（精灵边长 × 128 / 134，贴图四周留了透明边），不是精灵边长。 */
  readonly borderWidthPx: number
  /** Argon 边框用的厚度档（0 起）；旧版为 -1。 */
  readonly borderBank: number
  readonly borderTint: number
  readonly borderAlpha: number
  readonly outerFillVisible: boolean
  readonly outerFillAlpha: number
  readonly outerGradientWidthPx: number
  readonly outerGradientAlpha: number
  readonly outerGradientTint: number
  readonly numberAlpha: number
  readonly flashAlpha: number
  /** 69：Argon 闪光精灵的边长（画布像素，不可见时也读真实值）；设置「命中光效」开 = 218 / 128 × `diameterPx`，关 = 142 / 128 × `diameterPx`（发光半径 1.2 / 0.6 倍）。旧版为 0。 */
  readonly flashWidthPx: number
  readonly approachVisible: boolean
  readonly approachWidthPx: number
  /** 物件容器、摇晃内层、（Argon 的）圈体容器三层的旋转之和与缩放之积：miss 不旋转不缩放（官方只有淡出），这里读到 0 与 1 才算数。 */
  readonly rotation: number
  readonly scaleX: number
  /** 39m：导入皮肤那一路的命中后变换与 kiai 闪的读数；内置（Argon）为 null。 */
  readonly legacy: OsuLegacyCircleReading | null
}

/** 39m：旧版命中圈这一帧的读数（画布像素）。命中后圆与 overlay 同一条 240 ms 淡出 + 放大，数字按皮肤 `Version` 走；kiai 闪是圆上方加色的一张圆图。 */
export interface OsuLegacyCircleReading {
  /** 圆本体的当前宽（画布像素）= 显示尺寸 × 物件缩放 × 画布比例 × 命中后缩放。 */
  readonly bodyWidthPx: number
  /** #123：圆体的 tint = 强调色 × 压暗；数字（皮肤字形行或内置数字文字）的 tint = 压暗。 */
  readonly bodyTint: number
  readonly numberTint: number
  readonly overlayAlpha: number
  readonly overlayWidthPx: number
  readonly numberScale: number
  /** 39g：overlay 与数字（皮肤字形行或内置数字文字）在圈内层里的下标；下标大的画在上面（`HitCircleOverlayAboveNumber`）。 */
  readonly overlayChildIndex: number
  readonly numberChildIndex: number
  /** kiai 闪的精灵；不可见时 alpha 也读真实值。 */
  readonly flash: OsuLegacyFlashReading
}

export interface OsuLegacyFlashReading {
  readonly visible: boolean
  readonly alpha: number
  readonly tint: number
  readonly blend: string
  readonly widthPx: number
  /** 在圈内层里的下标；与圈内其余可见层的最大下标比较，得知它是否画在 overlay 与数字之上。 */
  readonly childIndex: number
  readonly siblingCount: number
}

export interface OsuSliderReading {
  readonly index: number
  /** 身体、其余部件两个摇晃内层的 x（画布像素）；球与跟随圈不在内层里，所以不摇。 */
  readonly bodyShakeX: number
  readonly partsShakeX: number
  readonly bodyAlpha: number
  /** 325：本帧滑条身画的是路径进度 [snakeStart, snakeEnd]（蛇形出现 / 收回，官方 `SnakingSliderBody` 的 SnakedStart / SnakedEnd）。 */
  readonly snakeStart: number
  readonly snakeEnd: number
  /** 22l：本帧写进滑条身的强调色（0xRRGGBB，滑条开始时刻的颜色；球与跟随圈同取这个）。 */
  readonly bodyTint: number
  /** 39g：旧版滑条体这一帧用的边框色（0xRRGGBB，`[Colours] SliderBorder`，没声明为白）；内置外观的滑条体没有这个概念，读到的是上一次写进去的值（缺省白）。 */
  readonly bodyBorderTint: number
  /** 22l：导入皮肤的尾圆片 tint（尾自己的强调色：开 SY 取滑条结束时刻的时值色）；尾不显示时是上一次的值。 */
  readonly tailTint: number
  /** #123：导入皮肤的尾这一帧的压暗（尾 overlay 的 tint；尾圆片 = `tailTint` × 它）；尾不显示时是上一次的值。 */
  readonly tailDimTint: number
  /** #123：滑条身这一帧的压暗（身体所在内层容器的 tint）。 */
  readonly bodyDimTint: number
  /** 17f：内置滑条体淡入 / 淡出时整体透明度滤镜的 alpha；稳态（不经滤镜）与导入皮肤为 null。 */
  readonly bodyFadeFilterAlpha: number | null
  readonly ballVisible: boolean
  readonly ballX: number
  readonly ballY: number
  /** 39g：导入皮肤的球（旧版，一张精灵）这一帧的宽（画布像素）、着色（0xRRGGBB）与帧序号（`sliderb0` 起；单张为 0；内置的 Argon 球为 -1）。 */
  readonly ballWidthPx: number
  readonly ballTint: number
  readonly ballFrame: number
  readonly followVisible: boolean
  /** 跟随圈直径 / 整圈直径（`2 × 半径 × 画布缩放`）。 */
  readonly followScale: number
  readonly followAlpha: number
  readonly followBlend: string
  readonly tailVisible: boolean
  readonly tailAlpha: number
  /** 39m：导入皮肤跟随圈的帧序号（内置那一路为 -1）与尾圆片的命中后缩放（未命中 / 内置为 1）。 */
  readonly followFrame: number
  readonly tailScale: number
  readonly tailFlashAlpha: number
  /** 17f：内置滑条球（Argon）的读数；导入皮肤的球（一张精灵）为 null。 */
  readonly argonBall: ArgonBallReading | null
  /** 17f：这一帧在场的折返箭头（Argon 与导入皮肤的都在，`kind` 区分）。 */
  readonly arrows: readonly ArrowReading[]
  /** 17f：这一帧画出来的 tick 圈（含判定后还在淡出的）。 */
  readonly ticks: readonly OsuSliderTickReading[]
}

/** 17f：一个 tick 圈这一帧的读数。位置与尺寸是画布像素；`kind` = 内置（Argon 彩色环）或导入皮肤那一路（白色细环）。 */
export interface OsuSliderTickReading {
  kind: 'argon' | 'legacy'
  x: number
  y: number
  alpha: number
  /** 弹出 / 命中放大的缩放（0.5 → 1 → 命中 1.5 倍）。 */
  scale: number
  outerDiameterPx: number
  borderPx: number
  tint: number
}

export interface OsuSpinnerReading {
  readonly index: number
  readonly rpmText: string
  readonly labelText: string
  readonly rpmVisible: boolean
  readonly rpmAlpha: number
  /** 这一帧写给整个转盘的透明度（出现 / 结束淡入淡出）。 */
  readonly alpha: number
  /** 17f：内置转盘（Argon）的读数；画导入皮肤的旧版转盘（39f）时为 null。 */
  readonly argon: ArgonSpinnerReading | null
  /** 39f：导入皮肤的旧版转盘（新式 / 旧式）的读数；画内置转盘时为 null。 */
  readonly legacy: LegacySpinnerReading | null
}

export interface OsuFollowPointReading {
  readonly x: number
  readonly y: number
  readonly alpha: number
  readonly rotationDeg: number
  readonly widthPx: number
  readonly heightPx: number
  readonly blend: string
  /** 39m：导入皮肤跟随点动画当前的帧序号；内置（Argon）为 -1。 */
  readonly frame: number
}

export interface OsuJudgementRingReading {
  readonly x: number
  readonly y: number
  readonly alpha: number
  readonly widthPx: number
}

/** 判定层的一条记录：`text`（文字，含命中的环爆）、`dot`（滑条 tick miss 的圆点），或 `legacy`（39m：导入皮肤的判定贴图，细节在 `legacy` 字段）。 */
export interface OsuJudgementReading {
  readonly kind: 'text' | 'dot' | 'legacy'
  /** `HitResult` 的数值。 */
  readonly result: number
  /** 判定时刻（谱面时间，ms）。 */
  readonly hitMs: number
  readonly text: string
  readonly x: number
  readonly y: number
  /** 文字的 `scale.x`；圆点是 1（圆点的大小在 `sizePx` 里）。 */
  readonly scale: number
  readonly alpha: number
  readonly rotation: number
  /** 文字：实际字号（`fontSize × scale.x`，画布像素；不读 `Text.width`，那要量字体）；圆点：直径。 */
  readonly sizePx: number
  readonly tint: number
  readonly rings: readonly OsuJudgementRingReading[]
  /** 39m：只有 `kind === 'legacy'` 才有。 */
  readonly legacy?: OsuLegacyJudgementReading
}

/** 39m：旧版判定这一帧写进 Pixi 的值。`style`：`old` 旧式、`new` 新式（主体 + 加色叠层 + 粒子）、`tick` 滑条 tick / 尾命中的单张图。 */
export interface OsuLegacyJudgementReading {
  readonly style: 'old' | 'new' | 'tick'
  readonly frame: number
  readonly frameCount: number
  /** 主体精灵的宽高（画布像素，含当前缩放）。`x`、`y`、`alpha`、`rotation` 在外层字段。 */
  readonly widthPx: number
  readonly heightPx: number
  /** 主体画在物件层之下（`below`）还是之上（`above`）。 */
  readonly layer: 'above' | 'below'
  readonly blend: string
  /** 新式的叠层（加色、在物件层之上）；旧式与 tick 为 null。 */
  readonly overlay: { readonly alpha: number; readonly widthPx: number; readonly y: number; readonly blend: string; readonly layer: 'above' | 'below' } | null
  /** 新式的粒子；旧式与 tick 为 null。 */
  readonly particles: { readonly count: number; readonly alphaMax: number; readonly widthPx: number; readonly blend: string; readonly layer: 'above' | 'below' } | null
}

/** 48w：一条判定光（皮肤元素 `lighting`）这一帧写进 Pixi 的值（画布像素）。 */
export interface OsuJudgementLightingReading {
  /** `HitResult` 的数值与判定时刻（谱面时间，ms）。 */
  readonly result: number
  readonly hitMs: number
  readonly x: number
  readonly y: number
  readonly alpha: number
  /** 光自己的缩放过渡（0.8 → 1.2）当前值，已含在 `widthPx` / `heightPx` 里。 */
  readonly scale: number
  readonly widthPx: number
  readonly heightPx: number
  /** 着色（0xRRGGBB）：物件的强调色（开 SY 是时值色）。 */
  readonly tint: number
  readonly blend: string
  /** 画在物件层之下（`below`，官方光是判定自己的子节点，只有判定文字代理到物件层之上）还是之上。 */
  readonly layer: 'above' | 'below'
}

export interface OsuFeedbackSnapshot {
  /** 渲染器最近一次 `render` 收到的谱面时间。 */
  readonly trackTimeMs: number
  readonly canvasScale: number
  readonly circles: readonly OsuCircleReading[]
  readonly sliders: readonly OsuSliderReading[]
  readonly spinners: readonly OsuSpinnerReading[]
  readonly followPoints: readonly OsuFollowPointReading[]
  readonly judgements: readonly OsuJudgementReading[]
  /** 48w：在场的判定光；皮肤没有 `lighting`（或「命中光效」关）时恒为空。 */
  readonly lightings: readonly OsuJudgementLightingReading[]
}

type FeedbackHookWindow = { __owOsuFeedback?: () => OsuFeedbackSnapshot }

/** 装读数钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测无 window）什么也不做。 */
export function installOsuFeedbackHook(read: () => OsuFeedbackSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as FeedbackHookWindow
  w.__owOsuFeedback = read
  return () => {
    if (w.__owOsuFeedback === read) delete w.__owOsuFeedback
  }
}
