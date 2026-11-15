// 从某一刻起，用一条新曲线替换 AudioParam 上已经排着的一切。打断正在走的曲线也走这里（28e，DEBTS D278）。
//
// 为什么不用 cancelAndHoldAtTime：Chromium 149.0.7827.55 上，它打断一条正在走的曲线时，把截短后的曲线当作新事件重新插入
// （audio_param_handler.cc:1185-1217）。音频线程下一次渲染时，ClampNewEventsToCurrentTime（:1567-1584）把起点在过去的新事件
// 挪到当前时刻，截短的曲线就从头重放一遍。渲染若恰好插在主线程的两次调用之间，被挪过的那段盖住了 now，接着排的曲线就抛
// NotSupportedError（overlaps）。证据在仓库内的门禁目录：
//   .scratch/rebuild/lane-reports-2026-10-01/gate-2026-10-24/README.md 第 1 条（现象与机制）
//   .scratch/rebuild/lane-reports-2026-10-01/gate-2026-10-24/diag/curve-shift2.out.txt（截断点放在将来，30 ms 后截止频率从 18196 回升到 21016）
//   .scratch/rebuild/lane-reports-2026-10-01/gate-2026-10-24/diag/curve-race.out.txt（cancelScheduledValues 之后三次都不抛）
// cancelScheduledValues(now) 删掉 now 之后开始的事件；跨过 now 的那条曲线也整条删掉，不产生截短的曲线，所以本函数用它。
//
// 已知的一个量子（不为它改写曲线，票面 .scratch/rebuild/issues/28e-interrupt-param-curve.md「不做」一节有说明）：
// cancelScheduledValues 与下一次调用之间若插进一次渲染，这一个量子里参数用的是上一个事件的值；参数上没有别的事件时，
// 是它的内在值。最多约一个渲染量子（3 ms）。
//
// 调用方的责任：
//   - now 必须是这个 AudioContext 的 currentTime（不用主线程计时器，主线程被装配占满时曲线仍然准）；
//   - curve 的首点是 now 时刻的值，由调用方自己的模型算出（trackFilters 的 hzAt、musicDuck 的 valueAt 都已经这样算）；
//     末点是终值；
//   - durationSec <= 0 时只取 curve 的末点做一次瞬时赋值（setValueCurveAtTime 要求时长为正），此时 curve 只需要一个元素。

/**
 * 从 `now` 起用 `curve` 替换参数上已经排着的一切。调用方先算好曲线数组，再调用本函数。
 *  - `durationSec > 0`：`cancelScheduledValues(now)`，再 `setValueCurveAtTime(curve, now, durationSec)`；
 *  - `durationSec <= 0`：`cancelScheduledValues(now)`，再 `setValueAtTime(curve 的末点, now)`。
 */
export function replaceParamCurve(param: AudioParam, now: number, durationSec: number, curve: Float32Array): void {
  param.cancelScheduledValues(now)
  if (durationSec > 0) param.setValueCurveAtTime(curve, now, durationSec)
  else param.setValueAtTime(curve[curve.length - 1]!, now)
}

/**
 * 从 `now` 起取消参数上排着的一切，把它停在 `value`（63 号票：滤镜「摘掉」改为把截止停在恒等值）。
 * 用 `value` 的 setter 而不是 `setValueAtTime`：规范规定 setter 立即改 [[current value]]（读数马上就是 `value`），
 * 同时在 `currentTime` 排一次 `setValueAtTime`。`setValueAtTime` 只排事件，读数要等音频线程渲染过一个量子才变，
 * 同一个任务里读它的人（duck 的测试钩子、16b 的摘除探针）会读到停之前的值。
 * cancel 之后 setter 才排事件，所以不会与正在走的曲线重叠（重叠时 setter 与 `setValueAtTime` 一样抛 NotSupportedError）。
 */
export function holdParamValue(param: AudioParam, now: number, value: number): void {
  param.cancelScheduledValues(now)
  param.value = value
}
