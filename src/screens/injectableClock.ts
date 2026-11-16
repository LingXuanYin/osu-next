// 可注入时钟的工厂（51 R3 / T1-12）：过渡屏、结算页、共享 logo 交接各有一个 `*Now()`，写法完全一样，只有全局键名不同，所以只留这一份。
//
// 测试往 `globalThis[key]` 塞一个自己控制的时钟 `{ now(): number }`（毫秒，必须单调不减），就能把任意一帧定格下来；
// 每次调用都重读全局键，装上、撤掉都即时生效。产品里没有人设它，缺省读 `performance.now()`。

/** 测试注入的时钟形状。 */
export interface InjectableClock {
  now(): number
}

/** 返回一个「此刻的毫秒数」函数：`globalThis[key]` 上注入了时钟就读它，否则读 `performance.now()`。 */
export function injectableClock(key: string): () => number {
  return () => {
    const injected = (globalThis as unknown as Record<string, InjectableClock | undefined>)[key]
    return injected ? injected.now() : performance.now()
  }
}

/** `globalThis[key]` 上此刻有没有注入的时钟（140：过渡屏的合成器动画据此决定自己走还是逐帧定位）。 */
export function injectableClockInjected(key: string): boolean {
  return (globalThis as unknown as Record<string, InjectableClock | undefined>)[key] !== undefined
}
