// 24d 号票：把 `InterpolatingFramedClock` 的帧间插值算法搬进本仓「读时现算」的时钟模型。
//
// 官方链路 `DecouplingFramedClock` → `InterpolatingFramedClock` → 偏移校正
// （`pinned-b11b274d:osu.Game/Beatmaps/FramedBeatmapClock.cs:41-42, 74-88`）里，
// `InterpolatingFramedClock.ProcessFrame()`（`pinned-framework-2026.629.0:
// osu.Framework/Timing/InterpolatingFramedClock.cs:100-167`）每帧调用一次：用一个独立的
// 真实墙钟（`realtimeClock`，`StopwatchClock`）在两次源时钟读数之间平滑推进时间，
// 偏差一旦超过 `AllowableErrorMilliseconds` 就直接对齐回源时钟。这正是本票要补的东西——
// 本仓的 `AudioClock.getCurrentTimeMs()` 此前每次读都直接用 `AudioContext.currentTime`
// 外推，而 headless Chromium 上该值本身以约 20ms 为步长量化，读数因此跟着量化，
// 足以让 `MISTIMED_ALLOWANCE = 16ms` 的节拍器判定整帧跨过命中窗口（见票面 `.scratch/
// rebuild/issues/24d-gameplay-clock-interpolation.md` 的实测）。
//
// 本仓没有官方那种「每帧调用一次 ProcessFrame、帧内多次读值不变」的渲染主循环钩子可挂
// （`src/screens/Gameplay.svelte` 不在本票地盘内）。这里选择「读时懒更新」：把每一次
// `getCurrentTimeMs()` 调用本身当成一帧来处理，用两次调用之间的真实墙钟差值
// （`performance.now()` 之差）驱动插值。这比官方的「帧对齐」更细——同一渲染帧内的多次读
// 可能各自推进一点点——但方向是「更平滑」而不是「更粗糙」，且完全保留了官方的核心不变量：
// 平滑度由 `AllowableErrorMilliseconds`/`DriftRecoveryHalfLife` 这两个官方常量决定，
// 而不是发明新的容差。
//
// 本文件只放纯函数（状态是调用方持有的一个普通对象，不含任何计时器/DOM），可以完全脱离
// `AudioContext`/`performance` 独立单测——`AudioClock.ts` 是唯一的生产调用方。

/** `InterpolatingFramedClock.AllowableErrorMilliseconds` 的默认值（`InterpolatingFramedClock.cs:22`：
 *  `1000.0 / 60 * 2`）。`FramedBeatmapClock` 构造 `interpolatedTrack` 时没有覆盖它
 *  （`FramedBeatmapClock.cs:78-81` 只设置了 `DriftRecoveryHalfLife`），因此维持类默认，≈33.333ms。 */
export const ALLOWABLE_ERROR_MS = (1000 / 60) * 2

/** `InterpolatingFramedClock.DriftRecoveryHalfLife` 的类默认值是 50ms（`InterpolatingFramedClock.cs:46`），
 *  但 `FramedBeatmapClock`（游戏实际用的那条链路）显式覆盖成了 80（`FramedBeatmapClock.cs:78-81`：
 *  `new InterpolatingFramedClock(decoupledTrack) { DriftRecoveryHalfLife = 80 }`）——本仓只有一条
 *  谱面时钟链路，直接采用游戏实际生效的 80，不是类文档默认写的 50。 */
export const DRIFT_RECOVERY_HALF_LIFE_MS = 80

/**
 * 就地更新的插值状态，逐字对应 `InterpolatingFramedClock` 实例字段：
 * `isInterpolating` ↔ `IsInterpolating`，`currentTimeMs` ↔ `currentTime`，
 * `lastSourceTimeMs` ↔ 上一次读到的 `framedSourceClock.CurrentTime`（官方用
 * `framedSourceClock.ElapsedFrameTime` 直接拿到，本仓的源时钟没有帧概念，改为自己记录上一次读数
 * 再做差）。
 */
export interface ClockInterpolationState {
  isInterpolating: boolean
  currentTimeMs: number
  lastSourceTimeMs: number
}

export function createClockInterpolationState(initialSourceTimeMs: number): ClockInterpolationState {
  return {
    isInterpolating: false,
    currentTimeMs: initialSourceTimeMs,
    lastSourceTimeMs: initialSourceTimeMs,
  }
}

/**
 * 源时钟发生「重新起锚」（`AudioClock.play()`/播放中 `setRate()`）时调用，对应官方
 * `ChangeSource()` 里的复位（`InterpolatingFramedClock.cs`：`IsInterpolating = false;
 * currentTime = framedSourceClock.CurrentTime;`）——避免把重锚前后两个不相关的源时钟读数
 * 当成需要平滑过渡的漂移去插值。
 */
export function resetClockInterpolation(state: ClockInterpolationState, sourceTimeMs: number): void {
  state.isInterpolating = false
  state.currentTimeMs = sourceTimeMs
  state.lastSourceTimeMs = sourceTimeMs
}

/** `Interpolation.Damp`（`pinned-framework-2026.629.0:osu.Framework/Utils/Interpolation.cs:27`）
 *  在 `base = 0.5` 时的特化——`DampContinuously` 恒以 0.5 为底（见下）。导出只是为了让
 *  `tests/24d-clock-interpolation.spec.ts` 能把 `dampContinuously` 的真实源码整体
 *  `.toString()` 注入真实浏览器页面（同 `tests/helpers/trackTime.ts` 的既有手法）——
 *  `dampContinuously` 内部引用 `damp` 这个自由变量，没有导出就没法一起注入。 */
export function damp(start: number, final: number, base: number, exponent: number): number {
  return start + (final - start) * (1 - Math.pow(base, exponent))
}

/** 逐字对应 `Interpolation.DampContinuously`（`Interpolation.cs:47-51`）：误差每过
 *  `halfLifeMs` 毫秒衰减一半，是指数趋近而不是线性插值。 */
export function dampContinuously(current: number, target: number, halfLifeMs: number, elapsedMs: number): number {
  const exponent = elapsedMs / halfLifeMs
  return damp(current, target, 0.5, exponent)
}

export interface ClockInterpolationConfig {
  allowableErrorMs: number
  driftRecoveryHalfLifeMs: number
}

export const DEFAULT_CLOCK_INTERPOLATION_CONFIG: ClockInterpolationConfig = {
  allowableErrorMs: ALLOWABLE_ERROR_MS,
  driftRecoveryHalfLifeMs: DRIFT_RECOVERY_HALF_LIFE_MS,
}

/**
 * 逐字对应 `InterpolatingFramedClock.ProcessFrame()` 的核心分支
 * （`InterpolatingFramedClock.cs:100-167`），把「一帧」换成「一次调用」：
 *
 *  - `realElapsedMs`：对应 `realtimeClock.ElapsedFrameTime`——两次调用之间流逝的真实墙钟毫秒数。
 *  - `sourceTimeMs`：对应 `framedSourceClock.CurrentTime`——本次调用时的源时钟真值。
 *  - `rate`：对应 `Rate`（= `framedSourceClock.Rate`）。本仓传入的是 `AudioClock` 此刻的有效速率（基准速率 × 失败斜坡
 *    的乘数，21d），与官方 `Track.Rate`（含频率调整）同义。
 *  - `sourceIsRunning`：对应 `framedSourceClock.IsRunning`——见下方「源不走时不插值」一节
 *    （24d 号票修复轮 4，核实第 3 轮遗留缺陷 5）。
 *
 * 未插值分支直接返回源时钟真值（`:148` `currentTime = framedSourceClock.CurrentTime;`），
 * 插值分支先按墙钟推进再用 `DampContinuously` 拉向源时钟（`:129-135`），偏差超出
 * `config.allowableErrorMs * rate` 就放弃插值直接对齐（`:137-144`，**逐字保留官方在这里没有
 * 对 `rate` 取绝对值这一点**——`Rate` 在本仓与官方一样恒为正，两者都不需要处理负速率）。
 * 末尾的单调性钳制（`:156-159`）防止非「源时钟本身在反向」的情况下时间倒退。
 *
 * **源不走时不插值**（官方 `:111-121`：`if (!sourceIsRunning) { if (sourceHasElapsed) {
 * IsInterpolating = false; currentTime = framedSourceClock.CurrentTime; } return; }`）：
 * `AudioContext` 在 `suspend()` 期间 `ctx.currentTime` 冻结，但驱动插值的真实墙钟
 * （`performance.now()`）不会跟着冻结——如果这里不管"源是否在走"、一律按插值分支的墙钟外推逻辑
 * 推进，插值读数会在 suspend 期间持续凭空往前走，直到偏差超过 `allowableErrorMs*rate`（约
 * 33ms）才被强制钳回源时钟真值（核实方 P-suspend 实测：suspend 期间插值多走约 27ms 才被钳住）。
 * 官方对此的处理是"源不走的这段时间里，保持当前插值模式不变，除非源本身发生了跳变（seek）"——
 * 不推进也不衰减，`return` 前甚至不做本函数末尾那段单调性钳制（官方原样如此：`!sourceIsRunning`
 * 分支自己 `return`，不会执行到后面 `elapsedInOpposingDirection`/`Math.Max` 那段）。
 */
export function stepClockInterpolation(
  state: ClockInterpolationState,
  sourceTimeMs: number,
  realElapsedMs: number,
  rate: number,
  sourceIsRunning: boolean,
  config: ClockInterpolationConfig = DEFAULT_CLOCK_INTERPOLATION_CONFIG,
): number {
  const sourceElapsedMs = sourceTimeMs - state.lastSourceTimeMs
  const sourceHasElapsed = sourceElapsedMs !== 0

  if (!sourceIsRunning) {
    if (sourceHasElapsed) {
      state.isInterpolating = false
      state.currentTimeMs = sourceTimeMs
    }
    state.lastSourceTimeMs = sourceTimeMs
    return state.currentTimeMs
  }

  const lastTimeMs = state.currentTimeMs
  let currentTimeMs: number
  if (state.isInterpolating) {
    currentTimeMs = state.currentTimeMs + realElapsedMs * rate
    currentTimeMs = dampContinuously(currentTimeMs, sourceTimeMs, config.driftRecoveryHalfLifeMs, realElapsedMs)

    const withinAllowableError = Math.abs(sourceTimeMs - currentTimeMs) <= config.allowableErrorMs * rate
    if (!withinAllowableError) {
      state.isInterpolating = false
      currentTimeMs = sourceTimeMs
    }
  } else {
    currentTimeMs = sourceTimeMs
    // 只从下一次调用开始插值（`:150-153` 的注释：重锚后第一次读数可能因为锚点本身刚发生
    // seek 而不可靠）。
    if (sourceHasElapsed) state.isInterpolating = true
  }

  const elapsedInOpposingDirection = sourceHasElapsed && Math.sign(sourceElapsedMs) !== Math.sign(rate)
  if (!elapsedInOpposingDirection) {
    currentTimeMs = rate >= 0 ? Math.max(lastTimeMs, currentTimeMs) : Math.min(lastTimeMs, currentTimeMs)
  }

  state.currentTimeMs = currentTimeMs
  state.lastSourceTimeMs = sourceTimeMs
  return currentTimeMs
}
