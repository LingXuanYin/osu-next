// 148：点唱机浮层剩下三项官方行为的纯计算（拖动橡皮筋、跑马灯时间线、背景换曲滑动）。浮层 `JukeboxPopover.svelte` 与跑马灯组件 `Marquee.svelte` 只管接线。
// 官方依据（`pinned-b11b274d`）：`osu.Game/Overlays/NowPlayingOverlay.cs:380-399`、`:460-523`，`osu.Game/Overlays/MarqueeContainer.cs`。

/** 官方 `player_width`（`NowPlayingOverlay.cs:32`）：播放器宽 400，背景换曲时滑过的距离。 */
export const PLAYER_WIDTH = 400
/** 官方换曲背景滑动时长（`NowPlayingOverlay.cs:387-395`）：500 ms OutCubic。 */
export const BACKGROUND_SLIDE_MS = 500
/** 官方松手回位（`NowPlayingOverlay.cs:521`）：`MoveTo(Vector2.Zero, 800, Easing.OutElastic)`。 */
export const RUBBER_BAND_RECOVER_MS = 800
/** 官方 `MarqueeContainer.pixels_per_second`（`MarqueeContainer.cs:60`）。 */
export const MARQUEE_PIXELS_PER_SECOND = 50
/** 官方 `MarqueeContainer.OverflowSpacing`（`MarqueeContainer.cs:57`）：两份内容之间的间距。 */
export const MARQUEE_OVERFLOW_SPACING = 15
/** 官方 `MarqueeContainer` 不滚动时回位：300 ms OutQuint（`MarqueeContainer.cs:127`）。 */
export const MARQUEE_RESET_MS = 300

/**
 * 拖动的橡皮筋（`DragContainer.OnDrag`，`NowPlayingOverlay.cs:508-516`）：位移向量 `change = 鼠标位置 − 按下位置`，长度 L 缩成 L^0.7、方向不变
 * （`change *= change.Length <= 0 ? 0 : MathF.Pow(change.Length, 0.7f) / change.Length`），浮层平移到这个位置。单位是调用方的坐标单位（浮层的官方单位）。
 */
export function rubberBand(dx: number, dy: number): { x: number; y: number } {
  const length = Math.hypot(dx, dy)
  if (length <= 0) return { x: 0, y: 0 }
  const k = Math.pow(length, 0.7) / length
  return { x: dx * k, y: dy * k }
}

export interface MarqueeInput {
  /** 内容（主份）的自然宽。 */
  readonly contentWidth: number
  /** 容器去掉左右内边距之后的宽（官方 `DrawWidth`：`Padding` 已经扣掉）。 */
  readonly containerWidth: number
  /** 官方 `AllowScrolling`。 */
  readonly allowScrolling: boolean
  /** 官方 `InitialMoveDelay`（毫秒）：标题 / 艺术家 1000，列表行 0。 */
  readonly initialDelayMs: number
  /** 一个官方单位对应多少像素（外层缩放 s1）。间距与速度都按官方单位算，缺省 1。 */
  readonly unitPx?: number
  /** 官方 `OverflowSpacing`（单位）：两份内容之间的间距，缺省 15（点唱机）；选歌页标题楔形取 50（`BeatmapTitleWedge.cs:57-59`）。 */
  readonly overflowSpacing?: number
}

export interface MarqueeTimeline {
  /** 一圈里内容左移的距离 = 内容宽 + 间距。 */
  readonly travelPx: number
  /** 一圈里移动的时长（毫秒）= 位移 / 速度，线性。 */
  readonly moveMs: number
  /** 每一圈开头停在 0 的时长。官方 `MoveToX(0).Delay(d).MoveToX(-target, t).Loop()` 把这段停留放在每一圈里（`Loop()` 重复整段），不只是第一次。 */
  readonly delayMs: number
  /** 一圈总长 = 停留 + 移动。 */
  readonly cycleMs: number
}

/**
 * 跑马灯一圈的时间线（`MarqueeContainer.UpdateAfterChildren`，`MarqueeContainer.cs:107-136`）：内容宽 > 容器宽（`overflowWidth > 0`）且允许滚动时，
 * 内容复制一份、相隔 `OverflowSpacing`，以 50 px/s 向左移 `内容宽 + 间距`，无缝循环；否则不滚动（返回 `null`）。
 */
export function marqueeTimeline(input: MarqueeInput): MarqueeTimeline | null {
  if (!input.allowScrolling) return null
  if (!(input.contentWidth - input.containerWidth > 0)) return null
  const unit = input.unitPx ?? 1
  const travelPx = input.contentWidth + (input.overflowSpacing ?? MARQUEE_OVERFLOW_SPACING) * unit
  const moveMs = (travelPx * 1000) / (MARQUEE_PIXELS_PER_SECOND * unit)
  const delayMs = Math.max(0, input.initialDelayMs)
  return { travelPx, moveMs, delayMs, cycleMs: delayMs + moveMs }
}

export type TrackChangeDirection = 'next' | 'prev' | 'none'

export interface BackgroundSlide {
  /** 新背景的起止 x（官方单位，相对播放器）。 */
  readonly incoming: { readonly from: number; readonly to: number }
  /** 旧背景的起止 x。 */
  readonly outgoing: { readonly from: number; readonly to: number }
}

/**
 * 换曲时播放器背景的滑动（`NowPlayingOverlay.trackChanged`，`:386-396`）：Next——新背景从右（x = 400）滑到 0，旧的滑到 −400；Prev 反向；
 * 方向为 None（队列重置、第一次）不滑，直接换（返回 `null`）。时长 500 ms OutCubic（`BACKGROUND_SLIDE_MS`）。
 */
export function backgroundSlide(direction: TrackChangeDirection): BackgroundSlide | null {
  switch (direction) {
    case 'next':
      return { incoming: { from: PLAYER_WIDTH, to: 0 }, outgoing: { from: 0, to: -PLAYER_WIDTH } }
    case 'prev':
      return { incoming: { from: -PLAYER_WIDTH, to: 0 }, outgoing: { from: 0, to: PLAYER_WIDTH } }
    case 'none':
      return null
  }
}
