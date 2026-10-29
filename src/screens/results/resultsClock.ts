// 结算页的**可注入时钟**（46g 修复轮 B）：准确率圈的入场时间线、成绩面板的数值淡入与直方图的载入共用。
//
// 为什么要它：这些动画都是「时刻 → 数值」的纯函数（见 `resultsAccuracyTimeline.ts`、`resultsHistogram.ts`），
// 组件每帧读一次时钟、算一次。测试往 `window.__owResultsClock` 塞一个自己控制的时钟，就能把任意一帧定格下来，
// 在同一次 `page.evaluate` 里读 `data-elapsed` 与各层的计算样式，再和官方曲线比（46g 验收「按时刻读数」）。
// 产品里没有人设它，缺省读 `performance.now()`，与 `src/screens/loader/loaderClock.ts` 同一个写法。

/** 测试注入的时钟形状。`now()` 返回毫秒，必须单调不减。 */
export interface ResultsClock {
  now(): number
}

interface ResultsClockWindow {
  __owResultsClock?: ResultsClock
}

/** 此刻的毫秒数：注入了时钟就读它，否则读 `performance.now()`。 */
export function resultsNow(): number {
  const injected = (globalThis as unknown as ResultsClockWindow).__owResultsClock
  return injected ? injected.now() : performance.now()
}
