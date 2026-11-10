// 18b 块 B4（票面更正 2；D334 旧版外观）：小节线的外观与淡出。纯函数，只算数。位置由渲染器按 18h 的滚动公式算（不在本文件）。
//
// 官方出处（`pinned-b11b274d`，路径相对 osu.Game.Rulesets.Taiko/）：
//   - Objects/Drawables/DrawableBarLine.cs:24 tracker_width = 2f；:45 Width = tracker_width（大节与小节都是 2，不随大节变宽）；
//     :66-70 UpdateHitStateTransforms：using (BeginAbsoluteSequence(HitObject.StartTime)) this.FadeOutFromOne(150).Expire()。
//     淡出从物件时刻 S 起算，不随判定；不分状态（没有 switch）。
//   - Skinning/Argon/ArgonBarLine.cs:41 major_extension = 10；:78 mainLine.Alpha = major ? 1 : 0.5；
//     :79 topAnchor.Alpha = bottomAnchor.Alpha = major ? mainLine.Alpha × 0.3 : 0；锚为 Additive 的渐变（:47-52、:59-64）。
//   - Skinning/Legacy/LegacyBarLine.cs:17 Texture = taiko-barline；:22-23 RelativeSizeAxes = Both，Size = (1, 0.88)：
//     宽 = 父级（DrawableBarLine）的 2 单位，高 = 0.88 × 播放场高；:12-27 不读 major。
//   - UI/BarLinePlayfield.cs:16 RegisterPool<BarLine, DrawableBarLine>(15)：池的初值 15，可见数超过时增长（渲染器决定）。

/** 小节线宽度，单位是播放场高的 1/200（DrawableBarLine.cs:24）。 */
export const BAR_LINE_WIDTH_UNITS = 2
/** 小节线淡出时长（DrawableBarLine.cs:69）。 */
export const BAR_LINE_FADE_MS = 150
/** Argon 上下锚的高度（ArgonBarLine.cs:41、:50、:62）。 */
export const ARGON_MAJOR_ANCHOR_HEIGHT_UNITS = 10
/** 旧版小节线的高度占播放场高的比例（LegacyBarLine.cs:23）。 */
export const LEGACY_BAR_LINE_HEIGHT_RATIO = 0.88

export interface ArgonBarLineAppearance {
  /** 主线的 alpha：大节 1，小节 0.5（ArgonBarLine.cs:78）。 */
  readonly lineAlpha: number
  /** 上下锚的 alpha：大节为 主线 alpha × 0.3，小节为 0（ArgonBarLine.cs:79）。 */
  readonly anchorAlpha: number
  /** 上下锚的高度，单位是播放场高的 1/200（ArgonBarLine.cs:41）。 */
  readonly anchorHeightUnits: number
}

/** Argon 小节线的外观：只依赖 `major`。 */
export function argonBarLineAppearance(major: boolean): ArgonBarLineAppearance {
  const lineAlpha = major ? 1 : 0.5
  return {
    lineAlpha,
    anchorAlpha: major ? lineAlpha * 0.3 : 0,
    anchorHeightUnits: ARGON_MAJOR_ANCHOR_HEIGHT_UNITS,
  }
}

/**
 * 小节线的淡出 alpha：τ = 当前时刻 − S（DrawableBarLine.cs:68-69）；τ < 0 为 1；τ ≥ 150 为 0（之后 Expire）。
 * 线性：alpha = 1 − τ / 150。
 */
export function barLineFadeAlpha(trackTimeMs: number, startMs: number): number {
  const tau = trackTimeMs - startMs
  if (tau <= 0) return 1
  if (tau >= BAR_LINE_FADE_MS) return 0
  return 1 - tau / BAR_LINE_FADE_MS
}

/**
 * 旧版小节线精灵的屏上尺寸（18b D334）。`LegacyBarLine` 是 `FillMode.Fill`（LegacyBarLine.cs:24），framework `Drawable.ApplyRelativeAxes`（Drawable.cs:920-926）：
 * 宽 = max(盒宽, 盒高 × 宽高比)，高 = 宽 / 宽高比；`Sprite.FillAspectRatio` = 贴图显示宽 / 显示高（Sprite.cs:179）。
 * 盒 = 小节线（宽 2 单位）× `Size (1, 0.88)`：`boxWidth` 是 2 单位的像素数，`boxHeight` 是 0.88 × 播放场高的像素数。
 */
export function legacyBarLineSize(textureAspect: number, boxWidth: number, boxHeight: number): { readonly width: number; readonly height: number } {
  const aspect = Number.isFinite(textureAspect) && textureAspect > 0 ? textureAspect : 1
  const width = Math.max(boxWidth, boxHeight * aspect)
  return { width, height: width / aspect }
}

/** 小节线是否仍需绘制（τ < 150）；之后官方已 Expire，渲染器应回收。 */
export function barLineAlive(trackTimeMs: number, startMs: number): boolean {
  return trackTimeMs - startMs < BAR_LINE_FADE_MS
}
