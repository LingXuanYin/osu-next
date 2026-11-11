// 07b：Argon 计数器的滚动值。出处见 `counterRolling.test.mts` 头注释。

export const COUNTER_ROLLING_MS = 250

/**
 * 开始一次滚动：每个动画帧把当前值交给 `onValue`，滚完停。返回取消函数。
 * 滚动中途又有新目标时调用方先取消、再从此刻显示的值起滚（官方 `TransformTo(DisplayedCount, …)` 同样从当前值起）。
 */
export function startRolling(from: number, to: number, onValue: (value: number) => void, durationMs = COUNTER_ROLLING_MS): () => void {
  if (from === to) return () => {}
  const t0 = performance.now()
  let frame = 0
  const step = (now: number): void => {
    onValue(rollOutQuad(from, to, now - t0, durationMs))
    if (now - t0 < durationMs) frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
  return () => cancelAnimationFrame(frame)
}

/** 从 `from` 滚向 `to`，`elapsedMs` 是滚动开始后经过的时间；OutQuad。 */
export function rollOutQuad(from: number, to: number, elapsedMs: number, durationMs = COUNTER_ROLLING_MS): number {
  if (elapsedMs <= 0) return from
  if (elapsedMs >= durationMs) return to
  const t = elapsedMs / durationMs
  return from + (to - from) * (t * (2 - t))
}
