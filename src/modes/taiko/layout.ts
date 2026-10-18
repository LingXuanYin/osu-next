// taiko playfield 布局：官方 `TaikoPlayfieldAdjustmentContainer`/`TaikoPlayfield` 的逐层拆解
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/UI/TaikoPlayfieldAdjustmentContainer.cs`
// 只读核对）。
//
// **taiko 是四个模式里唯一反解父级 letterbox、直接在真实屏幕 CSS 像素里排版的模式**（18 号票
// 正文）：不复用 `src/engine/PlayfieldTransform.ts`（那是 osu! 专属的 512×384 letterbox 换算，
// 本票禁止触碰 `src/engine/`），本文件是 taiko 自己的姊妹换算器，只服务 `src/modes/taiko/`。
// 坐标系是"真实屏幕像素"而不是共享的 4:3 虚拟空间，这是有意的架构差异；**比例照官方**（观感 parity：
// 版式、比例、间距照官方）：官方 playfield 的局部单位高 `BASE_HEIGHT = 200`，缩放到屏幕后一个单位 =
// `barHeight / 200` 像素，下面各个 x 位置都是"官方局部单位数 × barHeight / 200"（18c 号票把判定线
// 从 210 单位改成官方的 256 单位，见 `TaikoLayout.hitTargetX`）。

import { VELOCITY_MULTIPLIER } from './convert.ts'

/** `TaikoPlayfieldAdjustmentContainer.MAXIMUM_ASPECT`。 */
export const MAXIMUM_ASPECT = 16 / 9
/** `TaikoPlayfieldAdjustmentContainer.MINIMUM_ASPECT`。 */
export const MINIMUM_ASPECT = 5 / 4

const STABLE_GAMEFIELD_HEIGHT = 480
/** `TaikoPlayfield.BASE_HEIGHT`。 */
const BASE_HEIGHT = 200
const STABLE_HIT_LOCATION = 160
/** `TaikoPlayfieldAdjustmentContainer` 构造函数：`Y = 135f / stable_gamefield_height`。 */
const TOP_OFFSET_RATIO = 135 / STABLE_GAMEFIELD_HEIGHT

// 判定线在 playfield 局部单位里的 x（`TaikoPlayfield.cs`，`pinned-b11b274d`）：
/** `TaikoPlayfield.INPUT_DRUM_WIDTH`（`:32`）：左侧鼓面宽，右区（`"Right area"`）也由它左缩（`:95`）。 */
const INPUT_DRUM_WIDTH = 180
/** `hit_target_width = BASE_HEIGHT`（`:57`）。 */
const HIT_TARGET_WIDTH = BASE_HEIGHT
/** `hit_target_offset = -24f`（`:58`）。 */
const HIT_TARGET_OFFSET = -24
/** 物件容器（`"Masked hit objects content"`）再左缩 `hit_target_width / 2 + hit_target_offset`（`:138`）——它的左缘就是判定线，
 *  物件在 `ScrollingHitObjectContainer` 里以这个左缘为 x = 0（`OverlappingScrollAlgorithm.PositionAt`）。 */
const HIT_OBJECT_CONTAINER_LEFT_PADDING = HIT_TARGET_WIDTH / 2 + HIT_TARGET_OFFSET
/** 判定线的 x：180 + 76 = 256 局部单位 = `1.28 × barHeight`（1280×720 下 240 px）。 */
const HIT_TARGET_X_UNITS = INPUT_DRUM_WIDTH + HIT_OBJECT_CONTAINER_LEFT_PADDING

function clampAspect(aspect: number): number {
  return Math.min(MAXIMUM_ASPECT, Math.max(MINIMUM_ASPECT, aspect))
}

/** `TaikoPlayfieldAdjustmentContainer.Update`：相对高度按当前宽高比在 `[5:4,16:9]` 区间内夹紧，
 *  超出区间时按"越界比例"整体缩放 relativeHeight，再统一封顶到可用高度的三分之一。 */
export function computeTaikoBarHeightRatio(canvasWidth: number, canvasHeight: number): number {
  const baseRelativeHeight = BASE_HEIGHT / 768
  const aspect = canvasWidth / Math.max(1, canvasHeight)
  let relativeHeight = baseRelativeHeight
  if (aspect > MAXIMUM_ASPECT) relativeHeight *= aspect / MAXIMUM_ASPECT
  else if (aspect < MINIMUM_ASPECT) relativeHeight *= aspect / MINIMUM_ASPECT
  return Math.min(relativeHeight, 1 / 3)
}

/**
 * `TaikoPlayfieldAdjustmentContainer.ComputeTimeRange`：音符预判提前量（taiko 版 AR/preempt
 * 等价物）——只随当前屏幕宽高比（同样夹紧到 `[5:4,16:9]`）变化，与谱面的 SV/滚动速度无关。
 * **不要套用 `difficultyRanges.ts` 等价物**去算这个值——taiko 没有独立的 AR 数值。
 */
export function computeTaikoTimeRangeMs(canvasWidth: number, canvasHeight: number): number {
  const aspect = clampAspect(canvasWidth / Math.max(1, canvasHeight))
  const widthScaled = aspect * STABLE_GAMEFIELD_HEIGHT
  const inLength = widthScaled - STABLE_HIT_LOCATION
  const inMsLength = (inLength / 100) * 1000
  return inMsLength / VELOCITY_MULTIPLIER
}

/** 供 `TaikoRuleset.getRecommendedStartTimeMs()` 使用的、不依赖真实画布尺寸的安全上界——
 *  16:9 是 `MAXIMUM_ASPECT`，任何真实宽高比夹紧后的 `computeTaikoTimeRangeMs` 都 `<=` 这个值，
 *  用它保证"起播时间足够早"这条不变量，不需要 ruleset（纯逻辑层，加载谱面时还不知道画布尺寸）
 *  依赖渲染器才能算出的真实宽高比。渲染器自己用真实画布尺寸另算一份精确值用于摆放坐标，
 *  两者不需要相等，只需要这个上界不小于渲染器算出的那份。 */
export function computeTaikoMaxPreemptMs(): number {
  return computeTaikoTimeRangeMs(MAXIMUM_ASPECT, 1)
}

export interface TaikoLayout {
  readonly barTop: number
  readonly barHeight: number
  /** 判定线在通栏内的 x（画布像素，从左边算）= `barHeight × 256 / 200`：官方判定线在 playfield 局部单位 256 处
   *  （`TaikoPlayfield.cs:32,95` 鼓面 180 + `:57-58,138` 物件容器左缩 `200/2 − 24 = 76`），一个局部单位 = `barHeight / 200` 像素。
   *  18c 之前是 `drumWidth + 0.15·barHeight`（210 单位），比官方靠左 46 单位。物件的滚动长度 = 画布右缘 − 这个 x。 */
  readonly hitTargetX: number
  readonly drumWidth: number
  readonly timeRangeMs: number
}

export function computeTaikoLayout(canvasWidth: number, canvasHeight: number): TaikoLayout {
  const barHeight = canvasHeight * computeTaikoBarHeightRatio(canvasWidth, canvasHeight)
  const barTop = canvasHeight * TOP_OFFSET_RATIO
  const drumWidth = barHeight * 0.9
  return {
    barTop,
    barHeight,
    drumWidth,
    hitTargetX: (barHeight * HIT_TARGET_X_UNITS) / BASE_HEIGHT,
    timeRangeMs: computeTaikoTimeRangeMs(canvasWidth, canvasHeight),
  }
}
