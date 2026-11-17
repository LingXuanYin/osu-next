// 200：事件时刻与 rAF 帧时刻不是同一个相位，不能直接比大小。
//
// 页内逐帧采样器给每一帧记的是 rAF 回调的参数 `ts`（这一帧的起点，动画时间线按它取值）；输入事件在页面里记的是 `event.timeStamp` 或处理时的 `performance.now()`。
// 输入可以落在「一帧开始之后、同一帧的 rAF 回调之前」：这一帧的 `ts` 比事件时刻早，可是它采到的已经是事件处理之后的状态（Svelte 的刷新是事件之后的微任务，
// CSS 过渡 / 退场动画在这一帧的样式更新里就建好了）。按 `frame.t >= event.t` 划「动作之后的帧」会把这一帧滤掉；拿事件时刻当动画起点的拟合，起点偏移会出现 −1 帧。
// 195 在 120 里查明并改为按事件到达时已采的帧数划分；本文件是其余 spec 的共用做法：
//
//   1. 事件到达时记下采样器已有的帧数 `frameIndex`（= 事件之后第一条采样的下标），「动作之后的帧」按下标切，不按时刻比；
//   2. 要拿事件当时间原点（动画名义起点 = 事件 + 官方延迟）时，用「事件时刻与事件之后第一帧 `ts` 的较小者」（`eventOnFrameClock`）：
//      帧在事件之前开始（相位正常）时它就是事件时刻；帧在事件之后才开始、却已采到事件之后的状态（帧中输入）时它是这一帧的 `ts`，动画就是从这一刻起算的。
//
// 造相位：设 `OW_EVENT_PHASE_LAG_MS=30`（约一帧；本机远程桌面一帧 31 ms），采样器把事件时刻记成「实际到达 + 30 ms」，
// 效果与「事件落在帧开始之后 30 ms 才到」相同：按 `frame.t >= event.t` 划帧的写法会丢掉事件之后头一到两帧，按下标划的照常。没设就什么都不做。

/** `OW_EVENT_PHASE_LAG_MS`：事件时刻比实际到达时刻晚多少毫秒；没设（或不是正数）为 0 = 关。 */
export function eventPhaseLagMs(): number {
  const ms = Number(process.env.OW_EVENT_PHASE_LAG_MS ?? 0)
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

/**
 * 事件时刻换算到帧时钟：`min(事件时刻, 事件之后第一帧的 ts)`。没有后续帧（事件在采样结束之后）时原样返回。
 * `firstFrameAfter` 取 `frames[event.frameIndex]`。
 */
export function eventOnFrameClock(eventT: number, firstFrameAfter: number | undefined): number {
  return firstFrameAfter === undefined ? eventT : Math.min(eventT, firstFrameAfter)
}
