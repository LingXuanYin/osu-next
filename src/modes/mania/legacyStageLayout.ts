// 旧版舞台的几何（纯函数，不 import Pixi）。坐标是画布逻辑单位，y 向下为正，与 scrollDirection.ts 同一套。
// 方向符号共用 scrollDirection.ts 的 legacyVerticalScaleSign，不另立一张表。
//
// 官方依据（pinned-b11b274d，参照树只读）见每个函数旁的 文件:行。像素位置由官方的锚点与 Origin 推出，注释里标「推断」的待 B1 像素核对。

import { legacyVerticalScaleSign, type ScrollDirection } from './scrollDirection.ts'

/**
 * 舞台上下留白，恒为 0。官方只有 `osu.Game.Rulesets.Mania/UI/Stage.cs:176-177` 与 Argon 的变换器
 * （`Skinning/Argon/ManiaArgonSkinTransformer.cs:146-147`）读 `StagePaddingTop/Bottom`；旧版的 `LegacySkin.lookupForMania`
 * （`osu.Game/Skinning/LegacySkin.cs:136` 起）没有这两个键的分支，`Stage.cs` 取到 null 按 0 处理。
 */
export const LEGACY_STAGE_PADDING = { top: 0, bottom: 0 } as const

/** 判定线 hint 图的纵向缩放（官方 `osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyHitTarget.cs:45`，`0.9f * 1.6025f`）。 */
export const JUDGEMENT_HINT_SCALE_Y = 0.9 * 1.6025
/** 判定线显示时的透明度（官方 `LegacyHitTarget.cs:55`，`ShowJudgementLine ? 0.9f : 0`）。 */
export const JUDGEMENT_LINE_ALPHA = 0.9
/** 判定线的高度（官方 `LegacyHitTarget.cs:53`，`Height = 1`）。 */
export const JUDGEMENT_LINE_HEIGHT_PX = 1

/** 小节线淡出时长（官方 `osu.Game.Rulesets.Mania/Objects/Drawables/DrawableBarLine.cs:54`，`this.FadeOut(150)`）。 */
export const BAR_LINE_FADE_MS = 150

/** 舞台边的 X 偏移（官方 `LegacyStageBackground.cs:45` 的 `X = 0.05f`，`:52` 的 `X = -0.05f`）。Sprite 没设 RelativePositionAxes，是像素。 */
export const STAGE_EDGE_X_OFFSET_PX = 0.05

/** 舞台前景的缩放（官方 `LegacyStageForeground.cs:31`，`Scale = new Vector2(1.6f)`）。 */
export const STAGE_FOREGROUND_SCALE = 1.6

/**
 * 判定线（1 px 的线）的上缘与透明度。
 *
 * 线的 Box 锚在 directionContainer 的中心（`LegacyHitTarget.cs:49-52`：Anchor CentreLeft，Origin 取默认 TopLeft），
 * directionContainer 的 Origin 是 CentreLeft（`:37`），锚在判定区的边缘：下行是底（`:73` BottomLeft），
 * 上行是顶（`:68` TopLeft）。判定区的边缘就是判定线（`HitTargetInsetContainer.cs:41-43`，Padding 底或顶 = HitPosition）。
 * 下行线在判定线之下：[hitLineY, hitLineY + 1]。上行经 `:69` 的 Scale −1 翻到判定线之上：[hitLineY − 1, hitLineY]。
 * 推断：这一像素的偏移由上面的 Origin 与 Scale 推出，B1 像素核对。
 */
export function judgementLineSpec(args: { direction: ScrollDirection; hitLineY: number; show: boolean }): { topY: number; alpha: number; heightPx: number } {
  const topY = args.direction === 'down' ? args.hitLineY : args.hitLineY - JUDGEMENT_LINE_HEIGHT_PX
  return { topY, alpha: args.show ? JUDGEMENT_LINE_ALPHA : 0, heightPx: JUDGEMENT_LINE_HEIGHT_PX }
}

/**
 * 判定线的 hint 图：中心在判定线上，宽度铺满（`LegacyHitTarget.cs:42-48`，`RelativeSizeAxes = X`，`Width = 1`），
 * 纵向缩放 `JUDGEMENT_HINT_SCALE_Y`，上行经同一个 directionContainer 的 Scale −1（`:64-76`）。
 * 推断：中心在判定线上，来自 directionContainer 的 Origin CentreLeft 与 AutoSize 的高度等于图的高度，B1 像素核对。
 */
export function judgementHintSpec(args: { direction: ScrollDirection; hitLineY: number }): { centreY: number; scaleY: number } {
  return {
    centreY: args.hitLineY,
    scaleY: legacyVerticalScaleSign('judgementLine', args.direction) * JUDGEMENT_HINT_SCALE_Y,
  }
}

/**
 * 旧版小节线：高 BarLineHeight，透明度 1，大小节同样式。官方 `osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyBarLine.cs:19-22`
 * （`Height = skinHeight`，`RelativeSizeAxes = X`），`:26-35` 的 Box 填满，不引用 Major。
 * 大 1.7、小 1.2 与 alpha 0.5、0.2 只在 `Skinning/Default/DefaultBarLine.cs:76-82`，不属于这里。
 */
export function barLineSpec(args: { heightPx: number }): { heightPx: number; alpha: 1 } {
  return { heightPx: args.heightPx, alpha: 1 }
}

/**
 * 小节线的淡出：从小节线的起始时刻起 150 ms 线性到 0；起始之前为 1。`sinceStartMs` 为距起始的毫秒数，null 为尚未到起始。
 * 官方 `Objects/Drawables/DrawableBarLine.cs:54` `UpdateStartTimeStateTransforms() => this.FadeOut(150)`，
 * 由 `osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:479-480` 在 `StateUpdateTime`（`:682` = `HitObject.StartTime`）处排期。
 * 所有皮肤共用（D409）。
 */
export function barLineAlphaAt(sinceStartMs: number | null): number {
  if (sinceStartMs === null || sinceStartMs <= 0) return 1
  if (sinceStartMs >= BAR_LINE_FADE_MS) return 0
  return 1 - sinceStartMs / BAR_LINE_FADE_MS
}

/**
 * 舞台边（左右两侧的装饰图），返回图的左上角 (x, y) 与纵向缩放。
 *
 * 官方 `osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyStageBackground.cs:41-54`：左图 Anchor TopLeft、Origin TopRight、X = +0.05，
 * 所以它的右边落在舞台左边 + 0.05 px（略伸进舞台 0.05 px，官方如此）；右图 Anchor TopRight、Origin TopLeft、X = −0.05，
 * 左边落在舞台右边 − 0.05 px，对称。
 * 纵向 `:74-78`：`Scale = (1, DrawHeight / Height)`，Height > 0 时才设；横向不拉伸；上缘贴舞台顶。
 */
export function stageEdgeSpec(args: {
  side: 'left' | 'right'
  stageLeftX: number
  stageRightX: number
  stageTopY: number
  stageHeightPx: number
  textureWidthPx: number
  textureHeightPx: number
}): { x: number; y: number; scaleY: number } {
  const x = args.side === 'left'
    ? args.stageLeftX + STAGE_EDGE_X_OFFSET_PX - args.textureWidthPx
    : args.stageRightX - STAGE_EDGE_X_OFFSET_PX
  const scaleY = args.textureHeightPx > 0 ? args.stageHeightPx / args.textureHeightPx : 1
  return { x, y: args.stageTopY, scaleY }
}

/**
 * 舞台前景：缩放 1.6，只贴舞台的一端，不翻转。官方 `LegacyStageForeground.cs:45-48`：上行 Anchor = Origin = TopCentre，
 * 下行 BottomCentre。返回锚点（0 为上缘、1 为下缘）与它所在的 y。
 */
export function stageForegroundSpec(args: { direction: ScrollDirection; stageTopY: number; stageBottomY: number }): { anchorY: 0 | 1; y: number; scale: number } {
  return args.direction === 'up'
    ? { anchorY: 0, y: args.stageTopY, scale: STAGE_FOREGROUND_SCALE }
    : { anchorY: 1, y: args.stageBottomY, scale: STAGE_FOREGROUND_SCALE }
}

/**
 * 键位区的图（D394）：宽铺满列宽，高照图高（不乘缩放）。官方 `osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyKeyArea.cs:51-65`：
 * 两张图的 Origin 都是 BottomCentre，所以 `anchorY` 恒为 1（图的底边是原点）。
 * 下行（`:84-88`）：directionContainer 贴列底，原点在列底，图向上画，`y` = 列底。
 * 上行（`:76-83`）：directionContainer 贴列顶，两张图 Scale (1, −1)（符号来自 scrollDirection 的 `keyArea` 行），
 * 原点仍在 `y` = 列顶，图向下画。
 */
export function keyImageSpec(args: {
  direction: ScrollDirection
  columnTopY: number
  columnBottomY: number
  columnWidthPx: number
  textureHeightPx: number
}): { anchorY: 1; y: number; scaleY: 1 | -1; widthPx: number; heightPx: number } {
  return {
    anchorY: 1,
    y: args.direction === 'up' ? args.columnTopY : args.columnBottomY,
    scaleY: legacyVerticalScaleSign('keyArea', args.direction),
    widthPx: args.columnWidthPx,
    heightPx: args.textureHeightPx,
  }
}
