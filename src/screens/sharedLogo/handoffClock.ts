// 共享 logo 交接的可注入时钟。写法照 `src/screens/loader/loaderClock.ts`：
// `window.__owHandoffClock` 存在就用它的 `now()`，缺省 `performance.now()`。
// 不改 loaderClock.ts：过渡屏与交接各管各的时钟，互不影响。

export interface HandoffClock {
  now(): number
}

interface HandoffClockWindow {
  __owHandoffClock?: HandoffClock
}

/** 交接与退场动画读取的当前时刻（ms）。注入的时钟优先，缺省 `performance.now()`。 */
export function handoffNow(): number {
  const injected = (globalThis as unknown as HandoffClockWindow).__owHandoffClock
  return injected ? injected.now() : performance.now()
}
