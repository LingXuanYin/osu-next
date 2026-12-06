// #159：taiko 触屏鼓区（官方 `osu.Game.Rulesets.Taiko/UI/DrumTouchInputArea.cs`，`latest-20261126`）的纯逻辑：几何、分区命中、动作方案、多指跟踪。
// DOM 挂接与显示在 `touchDrumLayer.ts`；触摸进判定输入的那一段（与键盘同一条路径）在 `TaikoPlayfieldRenderer.attachInput`。
//
// 官方结构（逐行对照）：
//   - 整个区域（铺满游玩画面）都接触摸（`RelativeSizeAxes = Both`，`:55`）；画出来的鼓在底部：一个锚在底边中点、高 `0.45`、`Y = 20` 的裁切容器（`:61-68`），
//     里面四块 `DrumSegment`（`FillMode.Fit` 的正方形，原点右下、锚在底边中点，左边两块 `X = −2`、右边两块 `X = 2` 且 `Rotation = 90`，中心两块再 `Scale = 0.8`，`:69-104`）。
//     每块里是一个 `Scale = 2` 的圆（`:255-268`），圆心落在正方形的右下角 ⇒ 屏幕上是左右两个四分之一圆，中心那两块是 0.8 倍半径的同心四分之一圆。
//   - 命中（`getTaikoActionFromPosition`，`:180-189`）：在任一中心圆内 = 中心；左右看触点在不在区域的左半边。中心圆外（包括远离鼓的地方）一律算边。
//   - 方案（`TaikoTouchControlScheme`，缺省 KDDK，`TaikoRulesetConfigManager.cs:20`）：四个位置（左边、左中、右中、右边）对应的动作（`:136-170`）。
//   - 多指：每个触点按下时定下动作、记进 `trackedActions`，同一触点重复按下直接返回（`:166-176`）；抬起时松开它自己的动作（`:174-178`）。
//     每个触点按下都 `TriggerPressed` 一次——动作已经按着时不再触发，是 `KeyBindingContainer` 的 `SimultaneousBindingMode.Unique` 做的（`TaikoInputManager.cs:16`），
//     不是这里；所以这里逐指发事件，去重留给判定输入那一层（与键盘共用）。
// 单位：官方的 `Y = 20`、`X = ±2` 是屏幕层的逻辑单位（1024×768 参考画布按短边缩放），1 单位 = min(宽/1024, 高/768) 像素。
// 官方的 `TouchDrumSize`（缺省 1.0）是 `mainContent` 的缩放，本仓没有这项设置，按缺省 1 画。
//
// 纵向轨道（#159 新增，官方没有）：两块四分之一圆并起来正好铺满屏幕宽（边长 = min(宽/2 − 2 单位, 0.45 × 高)）；照官方的 `FillMode.Fit`，
// 竖屏上正方形会是 0.45 × 高、两边都伸出屏幕，鼓区顶边会压到屏幕中部，留给轨道的长度不够。

import { PointerZoneTracker } from '../../platform/pointerZones.ts'
import type { TaikoAction } from './TaikoRuleset.ts'
import type { TaikoTrackDirection } from './trackFrame.ts'

/** 官方 `TaikoTouchControlScheme`。 */
export type TaikoTouchControlScheme = 'KDDK' | 'DDKK' | 'KKDD'

/** 官方 `getOrderedActionsForScheme`：四个位置依次是 左边、左中、右中、右边。 */
export function orderedActionsForScheme(scheme: TaikoTouchControlScheme): readonly [TaikoAction, TaikoAction, TaikoAction, TaikoAction] {
  switch (scheme) {
    case 'DDKK':
      return ['centreLeft', 'centreRight', 'rimLeft', 'rimRight']
    case 'KKDD':
      return ['rimLeft', 'rimRight', 'centreLeft', 'centreRight']
    case 'KDDK':
    default:
      return ['rimLeft', 'centreLeft', 'centreRight', 'rimRight']
  }
}

/** 官方 `centre_region`（`:52`）：中心块相对边块的缩放。 */
export const DRUM_TOUCH_CENTRE_REGION = 0.8
/** 鼓区容器高 / 屏幕高（`:63`）。 */
const MAIN_HEIGHT_RATIO = 0.45
/** 鼓区容器往下挪的逻辑单位（`:64`）。 */
const DROP_UNITS = 20
/** 左右两块离中线的逻辑单位（`:74,80`）。 */
const SPLIT_UNITS = 2

export interface DrumTouchGeometry {
  /** 区域宽高（CSS 像素）：整个游玩画面。 */
  readonly width: number
  readonly height: number
  /** 左、右四分之一圆的圆心 x 与共同的圆心 y（屏幕底边往下 20 单位）。 */
  readonly leftX: number
  readonly rightX: number
  readonly centreY: number
  /** 边（咔）圈半径与中心（咚）圈半径。 */
  readonly rimRadius: number
  readonly centreRadius: number
}

export function computeDrumTouchGeometry(width: number, height: number, direction: TaikoTrackDirection): DrumTouchGeometry {
  const unit = Math.min(width / 1024, height / 768)
  const mainHeight = height * MAIN_HEIGHT_RATIO
  const side = direction === 'vertical' ? Math.max(0, Math.min(width / 2 - SPLIT_UNITS * unit, mainHeight)) : Math.min(width, mainHeight)
  return {
    width,
    height,
    leftX: width / 2 - SPLIT_UNITS * unit,
    rightX: width / 2 + SPLIT_UNITS * unit,
    centreY: height + DROP_UNITS * unit,
    rimRadius: side,
    centreRadius: side * DRUM_TOUCH_CENTRE_REGION,
  }
}

/** 鼓区顶边（圆的最高点）到屏幕底边的距离：纵向轨道把判定线放在它上面（`trackFrame.ts` 的 `bottomReservePx`）。 */
export function drumTouchReservePx(g: DrumTouchGeometry): number {
  return Math.max(0, g.height - (g.centreY - g.rimRadius))
}

/** 触点 → 动作（官方 `getTaikoActionFromPosition`）。整块区域都是输入，永不为空。 */
export function drumTouchActionAt(g: DrumTouchGeometry, x: number, y: number, scheme: TaikoTouchControlScheme): TaikoAction {
  const [leftRim, leftCentre, rightCentre, rightRim] = orderedActionsForScheme(scheme)
  const r2 = g.centreRadius * g.centreRadius
  const dy = y - g.centreY
  const centreHit = (x - g.leftX) ** 2 + dy * dy <= r2 || (x - g.rightX) ** 2 + dy * dy <= r2
  const leftSide = x < g.width / 2
  if (leftSide) return centreHit ? leftCentre : leftRim
  return centreHit ? rightCentre : rightRim
}

/** 鼓块的颜色（`getColourFromTaikoAction`，`:322-336`）：边 = `colours.Blue`、中心 = `colours.Pink`。
 *  粉色照官方 `OsuColour.Pink`（`#ff66aa`）；蓝色不照抄官方蓝（`docs/asset-rules.md`「色值」），用本仓咔音符的蓝（`TaikoPlayfieldRenderer.ts` 的 `KAT_TINT`）。 */
export const DRUM_TOUCH_RIM_COLOUR = 0x2f9fe0
export const DRUM_TOUCH_CENTRE_COLOUR = 0xff66aa

export function drumTouchColourOf(action: TaikoAction): number {
  return action === 'rimLeft' || action === 'rimRight' ? DRUM_TOUCH_RIM_COLOUR : DRUM_TOUCH_CENTRE_COLOUR
}

/** 鼓块底色：`colour.Multiply(1.4f).Darken(2.8f)`（`:315`）。`Multiply` 每个通道封顶 1，`Darken(a)` = 乘 1/(1 + a)（framework `Color4Extensions.cs:113-128`）。 */
export function drumSegmentBaseColour(rgb: number): number {
  const channel = (c: number): number => Math.round((Math.min(1, (c / 255) * 1.4) / 3.8) * 255)
  return (channel((rgb >> 16) & 0xff) << 16) | (channel((rgb >> 8) & 0xff) << 8) | channel(rgb & 0xff)
}

/** 一次触点按下或抬起：每根手指各发各的（见文件头「多指」）。 */
export interface DrumTouchEvent {
  readonly kind: 'press' | 'release'
  readonly action: TaikoAction
  readonly pointerId: number
  readonly time: number
}

/**
 * 多指跟踪：手指按下时定下动作，之后滑动不换区，抬起时松开它自己的动作；每根手指都发自己的 press / release。
 * 共用的 `PointerZoneTracker`（`src/platform/pointerZones.ts`）只在一个区 0→1 时发 press、1→0 时发 release，同一区第二根手指不发事件——
 * 官方是逐指 `TriggerPressed`，所以这里在它外面包一层：区的按住计数（`isHeld`）、按 `pointerId` 的记录与命中仍交给它，事件按指自己发。
 */
export class DrumTouchTracker {
  readonly #hitTest: (x: number, y: number) => TaikoAction
  readonly #zones: PointerZoneTracker<TaikoAction>
  /** 官方 `trackedActions`：触点 → 按下时定下的动作。 */
  readonly #actions = new Map<number, TaikoAction>()

  constructor(hitTest: (x: number, y: number) => TaikoAction) {
    this.#hitTest = hitTest
    this.#zones = new PointerZoneTracker<TaikoAction>(hitTest)
  }

  down(pointerId: number, x: number, y: number, time: number): DrumTouchEvent[] {
    if (this.#actions.has(pointerId)) return []
    const action = this.#hitTest(x, y)
    this.#zones.down(pointerId, x, y, time)
    this.#actions.set(pointerId, action)
    return [{ kind: 'press', action, pointerId, time }]
  }

  up(pointerId: number, time: number): DrumTouchEvent[] {
    const action = this.#actions.get(pointerId)
    if (action === undefined) return []
    this.#actions.delete(pointerId)
    this.#zones.up(pointerId, time)
    return [{ kind: 'release', action, pointerId, time }]
  }

  /** 失焦、暂停、离场：每根还按着的手指各发一个 release，之后什么也不跟踪。 */
  releaseAll(time: number): DrumTouchEvent[] {
    const events: DrumTouchEvent[] = []
    for (const [pointerId, action] of this.#actions) events.push({ kind: 'release', action, pointerId, time })
    this.#actions.clear()
    this.#zones.releaseAll(time)
    return events
  }

  /** 这个动作的区上还有没有手指。 */
  isHeld(action: TaikoAction): boolean {
    return this.#zones.isPressed(action)
  }

  get activePointerCount(): number {
    return this.#actions.size
  }
}
