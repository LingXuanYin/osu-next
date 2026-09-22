// 32 号票：FPS 表的纯计数逻辑（draft §2.8：双读数——渲染实际帧率 + 浏览器给出的 rAF 帧率）。
// 与 DOM/`requestAnimationFrame` 完全解耦，方便在 `node --test` 里用假时间戳断言，真正的 rAF 循环
// 由 `FpsMeter.svelte` 自己起一个、调用 `markRaf()`；渲染帧率由渲染主循环（`Gameplay.svelte` 的
// rAF 泵，不属于本票所有权）在每次真正画完一帧后调用 `markRender()`——接线点见最终报告。

export interface FrameRateSample {
  readonly renderFps: number
  readonly rafFps: number
}

function prune(timestampsMs: number[], nowMs: number, windowMs: number): void {
  while (timestampsMs.length > 0 && nowMs - timestampsMs[0] > windowMs) timestampsMs.shift()
}

/** 滑动窗口计数器：窗口内的时间戳个数 / 窗口时长 = 帧率。窗口默认 1000ms（"过去一秒有几帧"，
 *  与官方 FPS 表的直觉读数口径一致）。 */
export class FpsCounter {
  private readonly windowMs: number
  private readonly renderTimestampsMs: number[] = []
  private readonly rafTimestampsMs: number[] = []

  constructor(windowMs = 1000) {
    this.windowMs = windowMs
  }

  /** 渲染主循环真正画完一帧时调用。`nowMs` 可选，默认 `performance.now()`——测试传固定值。 */
  markRender(nowMs: number = performance.now()): void {
    this.renderTimestampsMs.push(nowMs)
    prune(this.renderTimestampsMs, nowMs, this.windowMs)
  }

  /** `requestAnimationFrame` 回调本身触发一次调用（不管这一帧渲染引擎有没有真的画东西）——
   *  这是"浏览器实际给出的 rAF 频率"这个独立读数，用来对照渲染主循环是否真的跟上了。 */
  markRaf(nowMs: number = performance.now()): void {
    this.rafTimestampsMs.push(nowMs)
    prune(this.rafTimestampsMs, nowMs, this.windowMs)
  }

  sample(nowMs: number = performance.now()): FrameRateSample {
    prune(this.renderTimestampsMs, nowMs, this.windowMs)
    prune(this.rafTimestampsMs, nowMs, this.windowMs)
    const scale = 1000 / this.windowMs
    return {
      renderFps: this.renderTimestampsMs.length * scale,
      rafFps: this.rafTimestampsMs.length * scale,
    }
  }
}

/** 32b 号票：全局单例——`FpsMeter.svelte` 全局挂一次（`App.svelte` 壳层，在任何画布宿主之外），
 *  `Gameplay.svelte` 的渲染主循环每帧调用它的 `markRender()`。两处必须共享同一个实例，
 *  渲染帧与 rAF 帧两条计数线才能在同一张读数上汇合——票面第 2 条"FPS 表全局挂一次"。 */
export const globalFpsCounter = new FpsCounter()
