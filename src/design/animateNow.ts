// 208：WAAPI 动画在创建的同一刻定起点，不等合成器回报。
//
// `element.animate()` 返回的动画默认是 pending：要等合成器把这条轨接过去、第一次提交之后才定起点，走合成器的轨（`opacity` / `transform` / `translate` 等）
// 的 `currentTime` 要到创建之后第 3 帧才大于 0（199 / 202 在远端暖档量到的，见 `close-2026-11-14/c-start.md`）。
// 官方的变换在调度那一帧的 `Update` 里就从 0 起步（`Transformable` 按帧时钟，`Toolbar.cs:287-298`、`ToolbarButton.cs:73-115`），没有这段等待。
// 起点提前定下后，合成器按这个起点算每一帧的值（与主线程读 `currentTime` 的是同一条时间线），第一帧画出来时已经走了一两帧的量，而不是从 0 起再晚两帧。
//
// 不适用：要等合成器的回报来对齐别的东西的轨，以及 `SongSelect.svelte` 的挂起淡出 / `Results.svelte` 的退场淡出（139 / 186 自己回填起点为 `document.timeline.currentTime`）。

/**
 * 把一条刚创建的动画的起点定在此刻（`performance.now()` 与 `document.timeline.currentTime` 同一条时间线）。
 *
 * 起点定在「此刻」，而下一帧的帧时间是 vsync 时刻、可以比此刻早（主线程被占住时）：那一帧里动画的 `currentTime` 为负，处在「起点之前」的阶段，
 * 没有向前填充（`fill` 缺省 / `none`）就不套用任何关键帧，元素露出基础样式，下一帧才跳到第一个关键帧（121 的恢复门光标 4→1 在远端就读到过一帧缩放 1）。
 * 所以这里把填充补成向前也填充：`none` / 缺省 → `backwards`，`forwards` → `both`。结束后的行为不变。
 */
export function startNow<T extends Animation>(animation: T): T {
  const timing = animation.effect?.getTiming()
  if (timing) {
    if (timing.fill === 'auto' || timing.fill === 'none') animation.effect?.updateTiming({ fill: 'backwards' })
    else if (timing.fill === 'forwards') animation.effect?.updateTiming({ fill: 'both' })
  }
  animation.startTime = performance.now()
  return animation
}

/** `element.animate(...)` 加上创建即起步。参数、返回值与原生一致。 */
export function animateNow(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
  return startNow(el.animate(keyframes, options))
}
