// 21 号票：失败演出的**可听**三层叠加——频率补间 + 低通/高通对 + 音量砍半。逐字对照官方
// `osu.Game/Screens/Play/FailAnimationContainer.cs`（pinned-b11b274d）的 `Start()`：
//   - `track.AddAdjustment(AdjustableProperty.Frequency, trackFreq)` + `TransformBindableTo(trackFreq, 0, duration)`
//     → `AudioClock.rampFrequencyTo(0, FAIL_ANIMATION_DURATION_MS)`（09 号票建好的口子；21d 起它的斜坡
//     同时作用在谱面时间上，见 `AudioClock.rampFrequencyTo` 文档）。
//   - `track.AddAdjustment(AdjustableProperty.Volume, volumeAdjustment(0.5))` → `clock.setVolume(clock.volume * 0.5)`。
//   - `failHighPassFilter.CutoffTo(300)`（无 duration 参数＝瞬时跳变）→ `highpassFrequency.setValueAtTime(300, now)`。
//   - `failLowPassFilter.CutoffTo(300, duration, Easing.OutCubic)` → `lowpassFrequency.setValueCurveAtTime(...)`，
//     曲线在本模块里离散采样 `Easing.OutCubic` 后交给 Web Audio 的 `setValueCurveAtTime`
//     （osu-framework 没有原生的"缓动补间到某个 AudioParam"概念，这是移植到 Web Audio API 必须做的换算，
//     不是官方行为的一部分）。
//
// **判定时钟随斜坡减速**（21d）：本模块唯一触达"时钟"的方法是 `rampFrequencyTo`，它的斜坡同时作用在谱面时间上
// （`getCurrentTimeMs()`、`contextTimeAtTrackTime()`；`currentRate` 仍是基准速率）。依据官方 `Track.Rate => AggregateFrequency.Value * AggregateTempo.Value`
// （`pinned-framework-2026.629.0:osu.Framework/Audio/Track/Track.cs:110-112`）：音轨速率含频率调整，游戏时钟以音轨为源；
// 官方 `Player.cs:991` 启动演出，`:1020-1022` 演出结束才停钟，所以实况失败时物件越走越慢、停住。
// `HitEvent.gameplayRate` 不受影响：官方 `GetTrueGameplayRate()` 只乘 mod 的频率与速度（`GameplayClockExtensions.cs:14-22`），
// 不含音轨上挂的频率调整。本模块自己仍不读不写 `AudioClock` 的 `rate`/`play`/`pause`/`resume`/`setRate`。
//
// **不碰 `src/engine/AudioClock.ts`**：低通/高通两个 `BiquadFilterNode` 由 `Gameplay.svelte`
// 在构造 `AudioClock` 时以 `destination` 选项串联进音频图（`AudioClock` 的公开构造选项本来就接受
// 任意 `AudioNode`），本模块只操作调用方已经建好的两个 `AudioParam`，不需要改 `AudioClock` 的
// 公开接口——这是本票在"文件所有权不覆盖 `src/engine/`"约束下的解法，细节见最终报告。
// **27-1 例外**：`AudioClock.rampFrequencyTo` 增加了可选的 `fromRate`（回放扫频从中途续排时必需，见该方法文档）；
// 实况调用点仍只传两个参数，行为不变。

import { FAIL_INDICATOR_SWEEP_MS } from '../replay/failIndicator.ts'

/** 与官方 `duration = 2500`（`FailAnimationContainer.cs`）逐字相同。 */
export const FAIL_ANIMATION_DURATION_MS = 2500
/** 官方 `failHighPassFilter.CutoffTo(300)` / `failLowPassFilter.CutoffTo(300, ...)` 的共同终点。 */
export const FAIL_FILTER_CUTOFF_HZ = 300
/** 官方 `volumeAdjustment = new BindableDouble(0.5)`。 */
export const FAIL_VOLUME_MULTIPLIER = 0.5
/** 采样点数：Web Audio `setValueCurveAtTime` 要求离散数组，越多越贴近连续的 `Easing.OutCubic`
 *  曲线；64 点在 2.5 秒上相当于每 ~39ms 一个采样点，肉耳/滤波器听感差异可忽略。 */
const LOWPASS_CURVE_SAMPLES = 64

/** 复刻 osu-framework `Easing.OutCubic`：`f(t) = 1 - (1-t)^3`。 */
export function outCubic(t: number): number {
  const u = 1 - t
  return 1 - u * u * u
}

/** 按 `Easing.OutCubic` 从 `startHz` 补间到 `endHz` 的离散曲线，供 `AudioParam.setValueCurveAtTime`
 *  使用。`startHz` 应该是调用方算出的"这个采样率下低通滤波器的空档位"（nyquist-1），不是写死的
 *  官方 `MAX_LOWPASS_CUTOFF=22049`——那个常量本身也只是官方在 44.1kHz 输出下的 nyquist-1。
 *
 *  `fromFraction`（27-1）：曲线起点在整条补间中的位置（0..1）。缺省 0 即整条曲线；给 φ/时长 时只采样
 *  `[fromFraction, 1]` 这一段并把它铺满 `samples` 个点，取值与整条曲线在同一时刻逐点相等（同一个
 *  OutCubic，不是另起一条曲线），所以"从扫频中途接着排"与"从头排"在任何时刻听到的低通值一样。 */
export function buildLowpassCutoffCurve(startHz: number, endHz: number, samples = LOWPASS_CURVE_SAMPLES, fromFraction = 0): Float32Array {
  const curve = new Float32Array(samples)
  for (let i = 0; i < samples; i++) {
    const u = samples === 1 ? 1 : i / (samples - 1)
    const t = fromFraction + (1 - fromFraction) * u
    curve[i] = startHz + (endHz - startHz) * outCubic(t)
  }
  return curve
}

/** `AudioClock` 暴露的、本模块需要的最小子集——不要求整个类，方便用一个假实现单测。
 *  `fromRate` 缺省时斜坡从播放器当前的 `playbackRate` 起算（实况的旧行为）；回放从扫频中途接着排时必须给出起点。 */
export interface FailAudioClock {
  rampFrequencyTo(targetRate: number, durationMs: number, fromRate?: number): void
  setVolume(volume: number): void
  readonly volume: number
}

/** 回放用的失败前基准值（27-1）。实况不传，沿用调用时刻的 `clock.volume` 与播放器当前速率。 */
export interface FailSequenceBase {
  /** 失败前的基准播放速率（mod 速率；27-3 再乘用户倍速）。扫频是它的乘数 1 → 0，起点与终点都相对它。 */
  readonly rate: number
  /** 失败前的音量。结果是 `volume × 0.5`，与调用次数无关（幂等，不累乘）。 */
  readonly volume: number
  /** 失败前的低通截止（Hz）：调用方按采样率算的空档位（nyquist-1），与 `lowpassStartHz` 同一口径。 */
  readonly lowpassHz: number
  /** 失败前的高通截止（Hz）：官方初值 1 Hz（`AudioFilter.cs:73`）。 */
  readonly highpassHz: number
}

export interface FailSequenceOptions {
  /** 扫频时长（ms）。缺省 `FAIL_ANIMATION_DURATION_MS`（实况 2500）；回放传 1000（`ReplayFailIndicator.cs:133`）。 */
  readonly durationMs?: number
  /** 扫频已经进行到的位置 φ（ms）。缺省 0；负数按 0；φ ≥ `durationMs` 时直接落到终值。φ > 0 必须同时给 `base`。 */
  readonly phaseMs?: number
  /** 失败前的基准值。缺省即实况的旧行为。 */
  readonly base?: FailSequenceBase
}

/** 一个可调度的音频参数——`AudioParam` 的最小子集，同样只为了能用假实现单测。 */
export interface FailAudioParam {
  setValueAtTime(value: number, startTime: number): void
  setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): void
  cancelScheduledValues(startTime: number): void
}

export interface FailAudioFilters {
  readonly lowpassFrequency: FailAudioParam
  readonly highpassFrequency: FailAudioParam
}

/**
 * 触发一次完整的三重叠加失败演出（副作用：真的去调度这些参数）。`nowSec` 必须是与两个
 * `FailAudioParam` 同一个时间基准的 `AudioContext.currentTime`（调用方传入，本模块不持有 context）。
 * `lowpassStartHz` 是调用时刻低通滤波器的"空档位"（nyquist-1），由调用方按当前采样率算好传入。
 *
 * `options` 缺省时的调用与改动前逐项相同（实况调用点不变）：2500 ms、斜坡从播放器当前速率起算、音量取
 * 调用时刻的 `clock.volume`。回放（27-1）传 `durationMs: 1000` 与 `base`：音量以 `base.volume` 为准、
 * 频率相对 `base.rate` 起算，`phaseMs` 让扫频从 φ 处接着走完剩下的时长。
 */
export function startFailAudioSequence(
  clock: FailAudioClock,
  filters: FailAudioFilters,
  nowSec: number,
  lowpassStartHz: number,
  options: FailSequenceOptions = {},
): void {
  const durationMs = options.durationMs ?? FAIL_ANIMATION_DURATION_MS
  const phaseMs = Math.max(0, options.phaseMs ?? 0)
  const base = options.base
  if (phaseMs > 0 && base === undefined) {
    throw new Error('startFailAudioSequence: base is required when the sweep starts mid-way (phaseMs > 0), the start point is a multiplier relative to the base rate')
  }
  const finished = phaseMs >= durationMs

  // 频率补间：只影响可听播放速率，见文件头注释——判定时钟的 rate 字段完全不经过这条调用。
  // 实况（无 base）：与改动前一样，`rampFrequencyTo(0, duration)` 从播放器当前值起算。
  // 回放：扫频是基准速率的乘数 1 → 0（线性），φ 处的值为 base.rate × (1 − φ/duration)，剩下的斜坡从那里走到 0。
  if (base === undefined) {
    clock.rampFrequencyTo(0, durationMs)
  } else if (finished) {
    clock.rampFrequencyTo(0, 0, 0)
  } else {
    clock.rampFrequencyTo(0, durationMs - phaseMs, base.rate * (1 - phaseMs / durationMs))
  }

  // 音量砍半：官方是叠加一个恒 0.5 的乘法调整层，这里用"当前音量 × 0.5"近似同一件事
  // （本站没有官方那套分层 Bindable 音量聚合，`AudioClock.volume` 已经是最终值）。
  // 回放以调用方给出的基准音量为准：结果与调用次数无关，重复调用不累乘（音量幂等）。
  clock.setVolume((base?.volume ?? clock.volume) * FAIL_VOLUME_MULTIPLIER)

  // 高通：瞬时跳变到 300Hz，无补间（官方 `CutoffTo(300)` 不传 duration）。
  filters.highpassFrequency.cancelScheduledValues(nowSec)
  filters.highpassFrequency.setValueAtTime(FAIL_FILTER_CUTOFF_HZ, nowSec)

  // 低通：OutCubic 补间到 300Hz，历时 durationMs。φ > 0 时曲线从 φ 处的值接着走完剩下的时长。
  filters.lowpassFrequency.cancelScheduledValues(nowSec)
  if (finished) {
    filters.lowpassFrequency.setValueAtTime(FAIL_FILTER_CUTOFF_HZ, nowSec)
  } else {
    const curve = buildLowpassCutoffCurve(lowpassStartHz, FAIL_FILTER_CUTOFF_HZ, LOWPASS_CURVE_SAMPLES, phaseMs / durationMs)
    filters.lowpassFrequency.setValueCurveAtTime(curve, nowSec, (durationMs - phaseMs) / 1000)
  }
}

/**
 * 倒放越过 `T_fail` 时用（27-1）：撤掉排好的曲线，频率、低通、高通、音量回到失败前的值。
 *
 * 频率用 `rampFrequencyTo(base.rate, 0, base.rate)`：零长斜坡先撤掉原来的斜坡（`cancelScheduledValues`），
 * 然后立即落到基准速率。`AudioClock` 不为"撤斜坡"另加方法：27-1 对它的唯一改动是 `rampFrequencyTo` 的可选 `fromRate`。
 */
export function resetFailAudioSequence(clock: FailAudioClock, filters: FailAudioFilters, nowSec: number, base: FailSequenceBase): void {
  clock.rampFrequencyTo(base.rate, 0, base.rate)
  clock.setVolume(base.volume)
  filters.highpassFrequency.cancelScheduledValues(nowSec)
  filters.highpassFrequency.setValueAtTime(base.highpassHz, nowSec)
  filters.lowpassFrequency.cancelScheduledValues(nowSec)
  filters.lowpassFrequency.setValueAtTime(base.lowpassHz, nowSec)
}

// ---------------------------------------------------------------------------
// 27-2：回放失败指示器的音频。与实况（上面 `startFailAudioSequence`）不同：扫频挂在**游戏时钟**上，
// 官方 `ReplayFailIndicator.cs:137` 的 `trackFreq` 按游戏时间线性 1 → 0（1000 ms）；墙钟上因此是指数衰减，
// 永远到不了 0（`AudioClock.rampFrequencyByGameTime`）。低通 `:140` 同样按游戏时间 OutCubic，本段换成墙钟曲线。
// 音量与高通是瞬时的（`:138-139`，无时长参数）。
// ---------------------------------------------------------------------------

/** 回放扫频的游戏时长（ms）：`ReplayFailIndicator.cs:133` 的 `audio_sweep_duration`（注释「intentionally shorter than the actual fail animation」）。 */
export const REPLAY_SWEEP_DURATION_MS = FAIL_INDICATOR_SWEEP_MS
/** 墙钟低通曲线的采样点数。点在游戏时间上取均匀步长，墙钟间距随 m 指数变大；分段线性的误差上界见 `REPLAY_LOWPASS_TOLERANCE_HZ`。 */
export const REPLAY_LOWPASS_CURVE_SAMPLES = 128
/** 曲线取到游戏进度 q = 0.999 为止（渐近线之前）。之后保持最后一个点的值：OutCubic(0.999) 与 1 的差是 1e-9 量级，截止频率差 < 1e-4 Hz。 */
export const REPLAY_LOWPASS_END_Q = 0.999
/**
 * 墙钟低通的容差（Hz）：分段线性插值相对于 `OutCubic(q)` 的最大偏差。曲线在 q ∈ [q₀, 0.999] 上均匀取 N 点，
 * 相邻点墙钟间距 Δt，偏差 ≤ Δt²/8 · max|f″(t)|，f(t) = 300 + (S−300)·e^(−3t)（r·m₀ = 1 时），max|f″| = 9·(S−300) ≈ 2·10⁵ Hz/s²，
 * q₀ = 0 时 N = 128 的 Δt ≈ 7.8 ms，偏差 ≈ 1.5 Hz。取 2 Hz 作上界（截止频率 300…22049 Hz，相对误差 < 0.01%）。
 * 第二阶段在浏览器里逐点读 `BiquadFilterNode.frequency` 对此上界核一次。
 */
export const REPLAY_LOWPASS_TOLERANCE_HZ = 2

/** 墙钟低通用的 `AudioParam` 最小子集：除了实况用的三个方法，还需要线性斜坡。 */
export interface ReplayLowpassParam extends FailAudioParam {
  linearRampToValueAtTime(value: number, endTime: number): void
}

/** 回放用的 `AudioClock` 最小子集（`AudioClock` 本身满足）。 */
export interface ReplayAudioClock extends FailAudioClock {
  /** `fromRate` 给成函数时，在锚点那一刻、换斜坡之前的读数上求值（见 `AudioClock.rampFrequencyByGameTime`）。 */
  rampFrequencyByGameTime(spanMs: number, fromRate?: number | ((readingMs: number) => number)): void
  /** 输出延迟 + 用户偏移（真实毫秒），读数里减去的是它 × 有效速率（D352）。 */
  readonly totalOffsetMs: number
  /**
   * 读数（`getCurrentTimeMs()` 的源时钟值，游戏时间的语言）→ `AudioContext` 时刻：`AudioClock.contextTimeAtReading()`，
   * 读数 R(t) = track(t) − (L + U)·r(t) 的精确逆（D352）。扫频期间有效速率 r(t) 随斜坡乘数变，所以这里不能用
   * 「`contextTimeAtTrackTime(g + L × 基准速率)`」那种恒速近似。
   */
  contextTimeAtReading(readingMs: number): number | null
  readonly currentRate: number
  readonly isPlaying: boolean
}

/**
 * 回放扫频的乘数 m(g) = 1 − (g − T_fail)/D（官方 `trackFreq` 1 → 0，线性，`ReplayFailIndicator.cs:137`），
 * 钳到 [0, 1]：T_fail 之前为 1（还没开始），越过 T_fail + D 为 0。
 */
export function replaySweepMultiplier(nowMs: number, failTimeMs: number, durationMs = REPLAY_SWEEP_DURATION_MS): number {
  const progress = (nowMs - failTimeMs) / durationMs
  return Math.min(1, Math.max(0, 1 - progress))
}

/**
 * 排回放扫频（`Gameplay.svelte` 的 `rampFrequency` 动作）：在 `clock` 上装谱面斜坡，让可听速率的乘数 m 与低通曲线
 * （`buildReplayLowpassWallCurve` + `contextTimeAtReading`）在任一时刻同一个进度上，即 m = 1 − (R − T_fail)/D，R 为读数。
 *
 * 为什么跨度不是 `durationMs`：官方的两条补间——`trackFreq` 1 → 0（`ReplayFailIndicator.cs:137`）与低通 OutCubic（`:140`）——都挂在游戏时钟上
 * （`:48` `Clock = gameplayClockContainer`），读同一个读数 R，进度 q = (R − T_fail)/D，所以任一时刻乘数 m = 1 − q、低通 = 300 + (S − 300)·m³。
 * D352 之后读数 R = track − T·r（T = `totalOffsetMs`，真实毫秒；r = 有效速率 = 基准速率 r₀ × m；官方 `OffsetCorrectionClock.cs:39-43` 的 Offset × Rate），
 * 而 `rampFrequencyByGameTime` 的斜率按谱面位置 track 走：跨度取 D 的话 m = 1 − Δtrack/D，与低通用的 q = ΔR/D 之间差 T·r₀·(1 − m)/D
 * （低通比音高早，m 在 0.3–0.7 时差 T 的几倍墙钟）。令 m = 1 − (R − R_f)/D 代回 R = track − T·r₀·m、R_f = track_f − T·r₀，
 * 解得 m = 1 − (track − track_f)/(D − T·r₀)：斜坡跨度取 D − T·r₀（谱面位置毫秒），起点乘数 m₀ = 1 − (R₀ − R_f)/(D − T·r₀)，
 * R₀ 是装斜坡之前的读数（此刻 r = r₀）。这样 R 走完 D 的那一刻乘数恰好到 0，任一时刻 q = 1 − m 严格成立；墙钟上 m 的衰减率是
 * k = r₀·D/(D − T·r₀)（每秒），T = 0 时退回 r₀。
 *
 * R₀ 由 `clock` 在锚点那一刻自己读（`fromRate` 给成读数的函数）：这里先读 `currentTime` 再换算的话，与锚点之间音频时钟可能已经走过
 * 一次回调，起点乘数对应的是锚点之前 Δ 毫秒，此后低通一直比音高超前 c = r₀·Δ/D 的乘数（门禁修复 09b 本机一次实测 Δ = 8.71 ms，
 * 27-2 端到端「低通与音轨频率按墙钟排程」最坏比值 7.4）。
 */
export function startReplaySweep(clock: ReplayAudioClock, failTimeMs: number, baseRate: number, durationMs = REPLAY_SWEEP_DURATION_MS): void {
  const spanMs = durationMs - clock.totalOffsetMs * baseRate
  clock.rampFrequencyByGameTime(spanMs, (readingMs) => baseRate * replaySweepMultiplier(readingMs, failTimeMs, spanMs))
}

/** 墙钟曲线的一个点：AudioContext 时刻（秒）与截止频率（Hz）。 */
export interface ReplayLowpassPoint {
  readonly ctxTimeSec: number
  readonly hz: number
}

/**
 * 回放低通的墙钟曲线（27 票面「27-2 开工前的裁定」第 1 条）：在游戏时间上取样，用调用方给的 `contextTimeOfGameMs`
 * 换成墙钟时刻。调用方必须传与扫频同一个游戏时间基的映射（Gameplay 里是 `AudioClock.contextTimeAtReading(g)`：
 * 扫频的游戏时间是 `getCurrentTimeMs()` 的读数，即音轨位置减去 totalOffset × 有效速率，`contextTimeAtReading` 是这个读数的精确逆，
 * 扫频中 r(t) 随时间变也成立，见 Gameplay 的 `lowpassFollow`）。
 *
 * 截止频率与游戏时间的关系与 `failIndicatorStateAt().lowpassHz` 逐点相同：q = (g − T_fail)/D，
 * hz = S + (300 − S)·OutCubic(q)；所以墙钟上 hz(t) = OutCubic(p(t)) 中的 p(t) = q(g(t))，p 就是
 * 27 票面的 1 − m₀·e^(−r·t/1000)。
 *
 * 返回 `contextTimeOfGameMs` 给出 `null` 或非有限值的样本直接截断（渐近线之外，或 AudioClock 不在播放）。
 */
export function buildReplayLowpassWallCurve(input: {
  readonly nowMs: number
  readonly failTimeMs: number
  readonly startHz: number
  readonly contextTimeOfGameMs: (gameMs: number) => number | null
  readonly samples?: number
  readonly durationMs?: number
}): ReplayLowpassPoint[] {
  const samples = Math.max(2, input.samples ?? REPLAY_LOWPASS_CURVE_SAMPLES)
  const duration = input.durationMs ?? REPLAY_SWEEP_DURATION_MS
  const qNow = Math.min(REPLAY_LOWPASS_END_Q, Math.max(0, (input.nowMs - input.failTimeMs) / duration))
  const points: ReplayLowpassPoint[] = []
  for (let i = 0; i < samples; i++) {
    const q = qNow + ((REPLAY_LOWPASS_END_Q - qNow) * i) / (samples - 1)
    const ctxTimeSec = input.contextTimeOfGameMs(input.failTimeMs + q * duration)
    if (ctxTimeSec === null || !Number.isFinite(ctxTimeSec)) break
    points.push({ ctxTimeSec, hz: input.startHz + (FAIL_FILTER_CUTOFF_HZ - input.startHz) * outCubic(q) })
  }
  return points
}

/**
 * 把墙钟曲线排进低通：先在 `nowSec` 定格到第一个点的值（撤掉之前排的全部自动化），再逐点线性接到之后的点。
 * 时刻不晚于 `nowSec` 的点跳过（它们已经过去；第一个点的值就是此刻的值）。每帧调用一次即可跟随游戏时钟的速率变化。
 */
export function applyReplayLowpassWallCurve(param: ReplayLowpassParam, nowSec: number, points: readonly ReplayLowpassPoint[]): void {
  param.cancelScheduledValues(nowSec)
  if (points.length === 0) return
  param.setValueAtTime(points[0]!.hz, nowSec)
  for (let i = 1; i < points.length; i++) {
    const point = points[i]!
    if (point.ctxTimeSec <= nowSec) continue
    param.linearRampToValueAtTime(point.hz, point.ctxTimeSec)
  }
}

/** 暂停时定格低通：撤掉曲线，停在 `hz`。暂停中 AudioContext 仍在走，不定格的话排好的曲线会在没有声音的时候继续演。 */
export function holdReplayLowpass(param: ReplayLowpassParam, nowSec: number, hz: number): void {
  param.cancelScheduledValues(nowSec)
  param.setValueAtTime(hz, nowSec)
}

/**
 * 回放失败的瞬时效果（越过 T_fail 时执行一次）：音量乘 0.5、高通瞬时到 300 Hz。音量以 `baseVolume`（失败前的音量）为准，
 * 与调用次数无关（幂等，不累乘）。扫频斜坡与低通曲线由调用方另排（`ReplayAudioClock.rampFrequencyByGameTime`、`applyReplayLowpassWallCurve`）。
 */
export function engageReplayFailAudio(
  clock: Pick<ReplayAudioClock, 'setVolume'>,
  highpass: FailAudioParam,
  nowSec: number,
  baseVolume: number,
): void {
  clock.setVolume(baseVolume * FAIL_VOLUME_MULTIPLIER)
  highpass.cancelScheduledValues(nowSec)
  highpass.setValueAtTime(FAIL_FILTER_CUTOFF_HZ, nowSec)
}

/**
 * 音频时刻 → 游戏时间的逆映射（二分）：求 g 使 `ctxOfGameMs(g)` 等于 `ctxSec`。`ctxOfGameMs` 单调递增（`AudioClock.contextTimeAtReading`
 * 在读数单调时如此），区间两端没有夹住 `ctxSec` 时返回 `null`。用来把「此刻的音频时刻」换回与扫频同一个音频时钟映射下的游戏时间，
 * 不取视图的插值读数（那个读数与音频映射之间有偏差，见 Gameplay 的 `lowpassFollow`）。
 */
export function gameMsAtContextTime(
  ctxSec: number,
  ctxOfGameMs: (gameMs: number) => number | null,
  loMs: number,
  hiMs: number,
  iterations = 48,
): number | null {
  const loCtx = ctxOfGameMs(loMs)
  const hiCtx = ctxOfGameMs(hiMs)
  if (loCtx === null || hiCtx === null || !(loCtx <= ctxSec && ctxSec <= hiCtx)) return null
  let lo = loMs
  let hi = hiMs
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2
    const c = ctxOfGameMs(mid)
    if (c === null) return null
    if (c < ctxSec) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
