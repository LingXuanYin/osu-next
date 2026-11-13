// 共享 logo 交接的可注入时钟：`window.__owHandoffClock` 存在就用它的 `now()`，缺省 `performance.now()`（写法见 `../injectableClock.ts`）。
// 与过渡屏的 `loaderClock.ts` 各管各的时钟（全局键名不同），互不影响。
import { injectableClock } from '../injectableClock.ts'

/** 交接与退场动画读取的当前时刻（ms）。注入的时钟优先，缺省 `performance.now()`。 */
export const handoffNow: () => number = injectableClock('__owHandoffClock')
