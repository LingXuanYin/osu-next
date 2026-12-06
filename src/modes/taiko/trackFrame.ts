// #159：taiko 轨道的横 / 纵变换。官方没有纵向 taiko，这是本仓新增的显示方式（PRODUCT.md 偏离登记）。
//
// 渲染器（`TaikoPlayfieldRenderer.ts`）一直在一块「横放的轨道画布」里排版：x 沿轨道（判定线在左、音符从右边来），y 横跨轨道。
// 这里把这块画布到屏幕的映射收成一个变换，渲染器的排版、滚动、判定、计分代码一行不改：
//   - 横向：轨道画布就是屏幕（恒等变换），布局照旧是 `computeTaikoLayout(屏幕宽, 屏幕高)`，桌面逐像素不变。
//   - 纵向：轨道画布 = 屏幕顺时针放倒（宽 = 沿轨道的长度 = 屏幕高减去底部预留，高 = 屏幕宽）；画布整体转 −90° 立起来，
//     原点放在预留区顶边（没有预留就是屏幕底边）。于是轨道上 x 增大 = 屏幕上往上：音符从顶边落到底部的判定圈，
//     音符位置仍是「判定线 + (物件时刻 − 当前时刻) × 滚速」，按时间的距离语义原样复用。
//
// 纵向的排版规则（官方没有对应物，各条的理由）：
//   - 车道宽（`barHeight`）照官方 `TaikoPlayfieldAdjustmentContainer` 的公式，只是喂给它的是轨道画布的宽高比——同一块画布横放时官方就会这么排；
//     `timeRangeMs` 同理（官方 `ComputeTimeRange`），所以纵向下一个音符从进场到判定线所用的时间与同宽高比的横屏一致。
//   - 车道在屏幕水平居中（官方横向的 `Y = 135/480` 是给上方 HUD 让位，纵向下 HUD 在两侧之外，居中最对称）。
//   - 有触屏鼓区（`bottomReservePx > 0`）时不画左侧的输入鼓面（触屏鼓区就是鼓，并且已经照官方给按下反馈），
//     判定线放在鼓区顶边往上 76 单位（官方判定线离输入鼓面右缘的距离，`TaikoPlayfield.cs:57-58,138`）；
//     没有鼓区（「总是」纵向的桌面）时保留输入鼓面，它在车道底端、判定圈之下，判定线照官方 256 单位。
//   - 横向不看预留：横屏触屏下鼓区照官方叠在屏幕底部（`DrumTouchInputArea.cs:56-64`），轨道位置不动。
//
// 纵向下各元素的朝向（整棵轨道子树一起转，下面是转完之后在屏幕上的样子）：
//   - 音符：圆形，转了也一样；Argon 音符上的「<」箭头随轨道转成朝下，指向下落方向。
//   - 连打（drum roll）：胶囊沿轨道竖起来，头在下、尾在上，tick 在胶囊中线上。
//   - 转盘（swell）：在判定圈处的圆，转了也一样；旧版皮肤的转盘计数图层反向转回正（`uprightRotation`），文字与数字正着读。
//   - 判定圈与命中爆炸、kiai 光：都在判定圈 / 车道上，随轨道转（圆形的部分看不出差别，车道背景与 kiai 光变成竖条）。
//   - 小节线：垂直于轨道，纵向下是横跨车道的水平线。
//   - 命中弹跳与命中后飞出的音符：官方朝轨道的「上方」（横跨轨道的方向）飞，纵向下随轨道转成朝屏幕左侧；判定文字转回正着显示。
//   - 失败时物件掉落（`FailAnimation`）：仍朝屏幕下方掉（渲染器把掉落位移换到轨道的 x 上），不随轨道转成横着掉。
//   - 左侧输入鼓面（只在没有触屏鼓区时画）：整块反向转回正，左右两半仍是屏幕上的左右手。
//   - Flashlight：遮罩不在轨道子树里，圆心按本变换算到屏幕上的判定圈（`trackPointToScreen`）。

import type { Orientation } from '../../platform/deviceProfile.ts'
import { computeTaikoLayout, TAIKO_HIT_TARGET_FROM_DRUM_UNITS, type TaikoLayout } from './layout.ts'

/** 设置「纵向下落轨道」的三个值：自动（竖屏时纵向）/ 总是 / 从不。 */
export type TaikoVerticalTrackSetting = 'auto' | 'always' | 'never'

export type TaikoTrackDirection = 'horizontal' | 'vertical'

/** 设置 + 屏幕方向 → 轨道方向。 */
export function resolveTaikoTrackDirection(setting: TaikoVerticalTrackSetting, orientation: Orientation): TaikoTrackDirection {
  if (setting === 'always') return 'vertical'
  if (setting === 'never') return 'horizontal'
  return orientation === 'portrait' ? 'vertical' : 'horizontal'
}

export interface TaikoTrackFrame {
  readonly direction: TaikoTrackDirection
  /** 轨道画布的宽（沿轨道）与高（横跨轨道），CSS 像素。横向时就是屏幕宽高。 */
  readonly trackWidth: number
  readonly trackHeight: number
  /** 轨道画布里的布局（判定线、车道、鼓面、timeRange），与横向的 `TaikoLayout` 同一个形状。 */
  readonly layout: TaikoLayout
  /** 轨道画布 → 屏幕：屏幕点 = 旋转(rotation) · 轨道点 + (originX, originY)。即轨道根容器的 `position` 与 `rotation`。 */
  readonly originX: number
  readonly originY: number
  readonly rotation: number
  /** 轨道画布里的元素要在屏幕上保持正立时自己加的旋转（= −rotation）：判定字、旧版摇铃的数字、输入鼓面的左右两半。 */
  readonly uprightRotation: number
  /** 画不画左侧的输入鼓面（纵向且有触屏鼓区时不画，见文件头）。 */
  readonly inputDrum: boolean
}

export interface TaikoTrackFrameOptions {
  /** 屏幕底部留给触屏鼓区的高度（CSS 像素）；只在纵向时生效。没有鼓区为 0。 */
  readonly bottomReservePx: number
}

export function computeTaikoTrackFrame(screenWidth: number, screenHeight: number, direction: TaikoTrackDirection, options: TaikoTrackFrameOptions): TaikoTrackFrame {
  if (direction === 'horizontal') {
    return {
      direction,
      trackWidth: screenWidth,
      trackHeight: screenHeight,
      layout: computeTaikoLayout(screenWidth, screenHeight),
      originX: 0,
      originY: 0,
      rotation: 0,
      uprightRotation: 0,
      inputDrum: true,
    }
  }
  const reserve = Math.max(0, options.bottomReservePx)
  const trackWidth = Math.max(1, screenHeight - reserve)
  const trackHeight = Math.max(1, screenWidth)
  // 车道宽、判定线、鼓面宽、timeRange 都照官方公式算在轨道画布上（`computeTaikoLayout`），只换掉车道的横向位置与无鼓面时的判定线。
  const base = computeTaikoLayout(trackWidth, trackHeight)
  const inputDrum = reserve <= 0
  const layout: TaikoLayout = {
    barTop: (trackHeight - base.barHeight) / 2,
    barHeight: base.barHeight,
    drumWidth: inputDrum ? base.drumWidth : 0,
    hitTargetX: inputDrum ? base.hitTargetX : (TAIKO_HIT_TARGET_FROM_DRUM_UNITS * base.barHeight) / 200,
    timeRangeMs: base.timeRangeMs,
  }
  return {
    direction,
    trackWidth,
    trackHeight,
    layout,
    originX: 0,
    originY: trackWidth,
    rotation: -Math.PI / 2,
    uprightRotation: Math.PI / 2,
    inputDrum,
  }
}

/** 轨道画布上的点 → 屏幕点（与 Pixi 给轨道根容器设 `position = origin`、`rotation` 的结果相同，只是没有三角函数的舍入）。 */
export function trackPointToScreen(frame: TaikoTrackFrame, x: number, y: number): { x: number; y: number } {
  if (frame.direction === 'horizontal') return { x: x + frame.originX, y: y + frame.originY }
  return { x: frame.originX + y, y: frame.originY - x }
}

/** 屏幕上的位移 → 轨道画布里的位移（飘字往下、失败掉落往下这类「按屏幕方向」的动效用）。 */
export function screenVectorToTrack(frame: TaikoTrackFrame, dx: number, dy: number): { x: number; y: number } {
  if (frame.direction === 'horizontal') return { x: dx, y: dy }
  return { x: -dy, y: dx }
}
