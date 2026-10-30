// 故事板视频的纯函数（37b 段 A）：淡入淡出的不透明度与故事板画布的宽高比。不碰 DOM、Pixi 与时钟，node 可测。
//
// 官方出处（pinned-b11b274d）：
//   osu.Game/Storyboards/Drawables/DrawableStoryboardVideo.cs:56  Alpha = 0（初始）
//   :68   BeginAbsoluteSequence(Video.StartTime)
//   :72   drawableVideo.FadeIn(500)：从起点起线性 500 ms（缺省缓动 Easing.None，TransformableExtensions.cs:291；
//         DefaultEasingFunction.cs:43-44 的 default 分支返回 time 本身）
//   :74-75  BeginDelayedSequence(Duration - 500) → FadeOut(500)：在 起点 + Duration - 500 起线性 500 ms 淡出到 0
//   osu.Game/Storyboards/Drawables/DrawableStoryboard.cs:66-70  画布宽高比

const FADE_MS = 500

/**
 * 视频在 `trackMs` 时刻的不透明度（0 到 1）。
 * - 起点（`startMs`）之前为 0；从起点起线性淡入 500 ms。
 * - `durationMs` 已知时，在 `startMs + durationMs - 500` 起线性淡出 500 ms，到 `startMs + durationMs` 为 0，之后保持 0。
 * - `durationMs` 为 `null`（时长还没解码出来）时只有淡入。
 *
 * 淡入淡出是同一个 Alpha 上的两段 transform：官方按开始时刻排序、后开始的覆盖先开始的，淡出的起点取淡入在那一刻的值。
 * 所以 `durationMs >= 1000`（两段不重叠）时就是 `min(淡入, 淡出)`；更短时淡出从淡入当时的值降下来。
 * 重叠的那一支只是按 transform 语义推的，没有逐帧核过，见交付报告。
 */
export function videoAlpha(trackMs: number, startMs: number, durationMs: number | null): number {
  const t = trackMs - startMs
  if (t <= 0) return 0
  const fadeIn = Math.min(1, t / FADE_MS)
  if (durationMs === null) return fadeIn
  const fadeOutStart = durationMs - FADE_MS
  if (t < fadeOutStart) return fadeIn
  if (t >= durationMs) return 0
  const startValue = Math.min(1, Math.max(0, fadeOutStart / FADE_MS))
  return startValue * (1 - (t - fadeOutStart) / FADE_MS)
}

/**
 * 故事板画布的宽高比（宽 / 高）。官方 `DrawableStoryboard.cs:66-70`：`WidescreenStoryboard` 为真，
 * 或者故事板里所有元素都是视频（`onlyVideo`，空故事板也算）时为 16:9，否则 4:3。
 */
export function storyboardCanvasAspect(input: { readonly widescreen: boolean; readonly onlyVideo: boolean }): number {
  return input.widescreen || input.onlyVideo ? 16 / 9 : 4 / 3
}
