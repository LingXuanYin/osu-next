// 16b S2：过渡屏、玩家入场动画与加载指示共用的**可注入时钟**。
//
// 为什么要它：过渡屏的推进（1800 / 2300 ms 的边界）与全部动画都是「时刻 → 数值」的纯函数（见 `loaderTimeline.ts`），
// 调用方每帧读一次时钟、算一次。测试往 `window.__owLoaderClock` 塞一个自己控制的时钟，就能把任意一帧定格下来
// 断言边界（1799 / 1800 ms），也能让既有 spec 用快进时钟瞬间走完过渡屏（S3 在 `tests/helpers/navigation.ts` 里装）。
// 产品里没有人设它，缺省读 `performance.now()`（写法见 `../injectableClock.ts`）。
//
// 与 `beatSync.ts` 的 `BeatSyncScheduler.now()` 同一个写法（测试可注入可控时钟）。**不用 CSS keyframes**：
// keyframes 走的是文档时间线，注入的时钟管不到它，快进时钟下退场动画就不会瞬间收尾。
import { injectableClock, injectableClockInjected } from '../injectableClock.ts'

/** 此刻的毫秒数：注入了时钟就读它，否则读 `performance.now()`。 */
export const loaderNow: () => number = __OW_TEST_HOOKS__ ? injectableClock('__owLoaderClock') : () => performance.now()

/** 测试注入了过渡屏时钟（手动 / 快进）。产品里恒为 false。 */
export const loaderClockInjected: () => boolean = () => __OW_TEST_HOOKS__ && injectableClockInjected('__owLoaderClock')
