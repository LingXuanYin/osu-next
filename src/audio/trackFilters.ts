// 16b S1：游玩前过渡屏的进场 / 退场扫频（Web Audio 滤镜链）。纯排程与拓扑管理：不开 AudioContext，
// 不 import 游玩时钟。调用方把 `BaseAudioContext`、音乐总线（`musicGain`）与主总线（`masterGain`）传进来；
// 产品接线（插在哪两个节点之间）归 S2，本模块只保证「挂上、排程、摘掉」的声音语义与官方一致。
//
// 官方出处（`pinned-b11b274d`）：
//   - `osu.Game/Screens/Play/PlayerLoader.cs`
//       :634-635 两个 `AudioFilter` 接在 `audioManager.TrackMixer` 上，低通在前、高通在后（按加入顺序；
//                BASS 是否严格按加入顺序应用效果未核，推断）；
//       :638    低通 `CutoffTo(1000, 650, Easing.OutQuint)`，起点是构造时的 22049；
//       :639    高通 `CutoffTo(300).Then().CutoffTo(0, 1250)`：先瞬时到 300，再 1250 ms **线性**降到 0
//               （第二段缺省 easing = None；注释原话 "1250 is to line up with the appearance of MetadataInfo"）；
//       :668-669 退场 `CutoffTo(MAX_LOWPASS_CUTOFF, 300)` / `CutoffTo(0, 300)`，缺省 easing（线性），从**当前值**起步；
//       :425-426 放行（`OnSuspending`）：立即摘掉两个滤镜；:654-661 退场淡出结束时再摘一次（安全网）。
//   - `osu.Game/Audio/Effects/AudioFilter.cs`
//       :16   `MAX_LOWPASS_CUTOFF = 22049`；:55-61 BQF 参数（`fBandwidth = 0`，`:60` `fQ = 0.7`）；
//       :63   构造时的初值；:68-81 `getInitialCutoff`：高通 1、低通 22049（都是直通值）；
//       :83-112 `updateFilter`：低通 ≥ 22049 时摘掉（:87-93），高通 ≤ 1 时摘掉（:98-103），其余时候挂上并设频率。
//   - `osu.Game/Audio/Effects/ITransformableFilter.cs:23-42`：`CutoffTo(newCutoff, duration = 0, easing = None)`，
//     实际是 `TransformTo(nameof(Cutoff), …)`。`Cutoff` 是 `int`，框架 `osu.Framework/Utils/Interpolation.cs:316-317`
//     对 int 的做法是「先在赫兹上线性插值，再把 easing 套在时间进度上，最后四舍五入」。
//
// 不碰判定时钟：本文件不 import 游玩时钟，不改任何节点的播放速率；源码守卫见 `trackFilters.test.mts`。
// 所有排程都用调用方给的 ctx 时间（`ctx.currentTime`，秒），不读主线程计时器——主线程被装配占满时曲线仍然准（票面要求）。
//
// 推断 / 没核过的点：
//   - Q 的单位：MDN `BiquadFilterNode/Q` 写明 lowpass / highpass 的 Q「以 dB 解释」（已核）。
//     这里把 `FILTER_Q = 0.7` 当成线性 Q 换算成 `20·log10(0.7)`，**BASS 的 fQ 是不是线性 Q 没有核过**。
//   - 摘除时机：官方在 Cutoff 跨过阈值的那一帧摘。这里由调用方调 `detachSettled()`，可能晚一点；
//     晚了声音不变，因为阈值之外两个滤镜都接近直通（低通在扫频上限 0.45 × sampleRate、高通在 0 附近）。
//     阈值按官方 `Cutoff` 的整数口径取（`LOWPASS_PASS_THROUGH_HZ` / `HIGHPASS_PASS_THROUGH_HZ`）：
//     票面字面写的是「≥ 22049」「≤ 1」，官方的 Cutoff 是 int、`TransformTo` 对它四舍五入（`Interpolation.cs:316-317`），
//     所以高通实际在连续值降到 1.5 Hz 以下时摘掉，约 1243.75 ms，比「降到 1 Hz」早约 2 ms。这是有意的偏离，理由就是这一条。
//   - 「摘」的做法（63 号票，已知偏离）：官方把效果从混音器上摘掉；这里滤镜不再生效时截止停到恒等值（低通 sampleRate / 2、高通 0，
//     见 `lowpassIdentityHz` / `HIGHPASS_IDENTITY_HZ`），留在链上，两个都停了整条链才离开链路（这时离开前后声音逐样本相同）。
//     Web Audio 里断开、重接本身会产生瞬态；载入期间链路因此只在挂接与放行（或退场收尾）时各改一次。低通写进参数的扫频值夹到
//     0.45 × sampleRate（`lowpassSweepCapHz`），不扫过、也不停在贴近奈奎斯特的值；模型（`lowPassCutoffAt` 等、直通判据）仍是官方的 22049。
//   - 挂接时两个滤镜先接上、放在官方构造时的值（低通 22049、高通 1，`AudioFilter.cs:68-81`）。官方构造时两个滤镜都是 `ensureDetached`
//     （不在链上），到 `CutoffTo` 才挂。产品里挂接与进场排程在同一段同步代码里（`loaderSweep.ts` 的 `beginLoaderSweep`），进场曲线从挂接那一刻起盖住初值，
//     22049 不会停在参数上（16b 的用例断言挂接时第一次赋的值就是这两个数）。
//   - 退场的高通：官方进场那段走完后高通已经是 0 并且已经摘掉，`ContentOut` 对它的 `CutoffTo(0, 300)` 实际不起作用。
//     本实现对「已摘掉的滤镜」不再排退场曲线，与此等价；只有进场没走完时 Esc 才会让高通真的动起来。
//   - `BiquadFilterNode.frequency` 的默认值是 350 Hz（MDN 已核），所以挂接时必须显式设成直通值，否则整首曲子会被闷掉。

import { Easing, applyEasing } from '../storyboard/easing.ts'
import { holdParamValue, replaceParamCurve } from './paramCurve.ts'

/** `AudioFilter.cs:16`。 */
export const MAX_LOWPASS_CUTOFF = 22049
/** `AudioFilter.cs:73`：高通的直通值（构造时的值）。 */
export const MIN_HIGHPASS_CUTOFF = 1
/** `AudioFilter.cs:60`：`fQ = 0.7f`（线性）。 */
export const FILTER_Q = 0.7

/** `PlayerLoader.cs:638`。 */
export const LOWPASS_ENTRY_HZ = 1000
export const LOWPASS_ENTRY_MS = 650
/** `PlayerLoader.cs:639`。 */
export const HIGHPASS_ENTRY_HZ = 300
export const HIGHPASS_ENTRY_MS = 1250
/** `PlayerLoader.cs:668-669`：退场回落的时长（`CONTENT_OUT_DURATION`）。 */
export const FILTER_EXIT_MS = 300

/** 曲线的采样点数。`setValueCurveAtTime` 在采样点之间做线性插值，64 点在 650 ms 上误差远低于可听范围。 */
const CURVE_SAMPLES = 64

/**
 * 「直通」的判定阈值，取的是官方 `Cutoff` 四舍五入后的整数（见文件头）：
 *  - 低通：`Cutoff >= 22049`（`AudioFilter.cs:89`）⇔ 连续值 ≥ 22048.5；
 *  - 高通：`Cutoff <= 1`（`AudioFilter.cs:99`）⇔ 连续值 < 1.5。
 * 比票面字面的「≥ 22049」「≤ 1」早/晚半个赫兹，换来的是与官方同一个整数口径（也顺便消掉浮点尾巴）。
 */
const LOWPASS_PASS_THROUGH_HZ = MAX_LOWPASS_CUTOFF - 0.5
const HIGHPASS_PASS_THROUGH_HZ = MIN_HIGHPASS_CUTOFF + 0.5

/**
 * 63 号票：写进低通 `frequency` 的扫频值的上限是 0.45 × sampleRate（44.1 kHz 下 19845，48 kHz 下 21600）。
 * 官方的 22049 在 44.1 kHz 下只比奈奎斯特低 1 Hz：Chromium 的 lowpass 在这里极点半径约 0.9999，扫频逼近它时残留的奈奎斯特振荡
 * 要约 0.2 s 才衰减（官方 `AudioFilter.cs:88` 的注释说的就是这种怪行为，所以官方一到 22049 就当帧摘掉）。0.45 处极点半径约 0.8，几个采样就衰减完，
 * 19.8 kHz 以上的衰减听不出来。模型（官方的 22049、直通判据）不变，只夹写进参数的值。取证：`close-2026-11-14/c-meas.md` 63 一节（V4 / V5）。
 */
export const LOWPASS_SWEEP_CAP_RATIO = 0.45

export function lowpassSweepCapHz(sampleRate: number): number {
  return LOWPASS_SWEEP_CAP_RATIO * sampleRate
}

/**
 * 低通的恒等截止：恰为 sampleRate / 2（`BiquadFilterNode.frequency` 名义范围的上端）。Chromium `Biquad::SetLowpassParams` 在归一化截止
 * （frequency / nyquist）为 1 时把系数设成恒等（b0 = 1、其余 0），输出逐样本等于输入，与内部状态无关。63 号票起低通「摘掉」改为停在这里，
 * 不再断开重接：Web Audio 里断开、重接本身就会产生瞬态。只在 Chromium 上验证过（Firefox / WebKit 的 Biquad 源自同一份代码，没测）。
 */
export function lowpassIdentityHz(sampleRate: number): number {
  return sampleRate / 2
}

/** 高通的恒等截止：0。Chromium `Biquad::SetHighpassParams` 在截止为 0 时同样把系数设成恒等（b0 = 1、其余 0）。进场 / 退场曲线的终点本来就是 0。 */
export const HIGHPASS_IDENTITY_HZ = 0

/** 曲线逐点夹到 `cap` 以下（原地改，返回同一个数组）。 */
export function capCurve(curve: Float32Array, cap: number): Float32Array {
  for (let i = 0; i < curve.length; i++) if (curve[i]! > cap) curve[i] = cap
  return curve
}

/** 线性 Q → Web Audio 的 Q（dB）：`20·log10(q)`。 */
export function qDbFromLinearQ(q: number): number {
  return 20 * Math.log10(q)
}

/**
 * Web Audio 侧的 `Q` 值（dB）。推断：BASS 的 `fQ` 按线性 Q 理解，所以这里取 `20·log10(FILTER_Q)`（≈ -3.098）。
 * 要改口径只改这一处。
 */
export const WEB_AUDIO_FILTER_Q_DB = qDbFromLinearQ(FILTER_Q)

function clamp01(value: number): number {
  if (!(value > 0)) return 0
  return value > 1 ? 1 : value
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress
}

/**
 * 进场低通的截止频率（Hz），`elapsedMs` 从进场起算（`PlayerLoader.cs:638`）。
 * 先在赫兹上线性插值，再把 OutQuint 套在时间进度上（见文件头）。`elapsedMs <= 0` 返回直通值 22049。
 */
export function lowPassCutoffAt(elapsedMs: number): number {
  if (!(elapsedMs > 0)) return MAX_LOWPASS_CUTOFF
  const progress = clamp01(elapsedMs / LOWPASS_ENTRY_MS)
  return lerp(MAX_LOWPASS_CUTOFF, LOWPASS_ENTRY_HZ, applyEasing(Easing.OutQuint, progress))
}

/**
 * 进场高通的截止频率（Hz）（`PlayerLoader.cs:639`）。`elapsedMs < 0` 是构造时的 1 Hz；
 * `elapsedMs >= 0` 起是瞬时 300，再 1250 ms 线性降到 0。
 */
export function highPassCutoffAt(elapsedMs: number): number {
  if (!(elapsedMs >= 0)) return MIN_HIGHPASS_CUTOFF
  return lerp(HIGHPASS_ENTRY_HZ, 0, clamp01(elapsedMs / HIGHPASS_ENTRY_MS))
}

/** 退场低通（`PlayerLoader.cs:668`）：从退场那一刻的 `fromHz` 线性回到 22049，300 ms。 */
export function lowPassExitCutoffAt(elapsedMs: number, fromHz: number): number {
  return lerp(fromHz, MAX_LOWPASS_CUTOFF, clamp01(elapsedMs / FILTER_EXIT_MS))
}

/** 退场高通（`PlayerLoader.cs:669`）：从退场那一刻的 `fromHz` 线性降到 0，300 ms。 */
export function highPassExitCutoffAt(elapsedMs: number, fromHz: number): number {
  return lerp(fromHz, 0, clamp01(elapsedMs / FILTER_EXIT_MS))
}

/** 把一段「经过毫秒 → 频率」的函数采样成 `setValueCurveAtTime` 要的数组。首点是 `elapsed=0` 的值，末点是 `durationMs` 的值。 */
export function sampleCurve(valueAtMs: (elapsedMs: number) => number, durationMs: number): Float32Array {
  const samples = new Float32Array(CURVE_SAMPLES)
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    samples[i] = valueAtMs((durationMs * i) / (CURVE_SAMPLES - 1))
  }
  return samples
}

/** 一段已经排进 AudioParam 的曲线：从 `startSec`（ctx 时间，秒）开始，`valueAtMs` 给出它在经过毫秒数上的值。 */
interface CurveSegment {
  startSec: number
  valueAtMs: (elapsedMs: number) => number
}

/** 一个滤镜节点与它的排程记录。 */
interface FilterSlot {
  readonly node: BiquadFilterNode
  /** 还没有任何排程开始时的值（低通 22049，高通 1）。这是模型的值，也是挂接时写进参数的初值。 */
  readonly idleHz: number
  /** 这个值是否已经直通到可以摘掉（阈值见 `LOWPASS_PASS_THROUGH_HZ` 的注释，对应 `AudioFilter.cs:87-103`）。 */
  readonly isPassThrough: (hz: number) => boolean
  /** 不再生效时截止停的恒等值（低通 sampleRate / 2，高通 0）。 */
  readonly identityHz: number
  /** 写进参数的扫频值的上限（低通 0.45 × sampleRate，高通不夹）。 */
  readonly capHz: number
  /** 当前是否在生效（还没停到恒等值）。 */
  active: boolean
  entry: CurveSegment | null
  exit: CurveSegment | null
}

/** 此刻起作用的那一段：退场已经开始就是退场，否则是进场已经开始就是进场，两者都还没开始就是 null。 */
function activeSegment(slot: FilterSlot, sec: number): CurveSegment | null {
  if (slot.exit !== null && sec >= slot.exit.startSec) return slot.exit
  if (slot.entry !== null && sec >= slot.entry.startSec) return slot.entry
  return null
}

/** `sec` 这一刻滤镜的截止频率（Hz）。 */
function hzAt(slot: FilterSlot, sec: number): number {
  const segment = activeSegment(slot, sec)
  if (segment === null) return slot.idleHz
  return segment.valueAtMs((sec - segment.startSec) * 1000)
}

/**
 * 能否摘掉：必须有排程已经开始（挂接后、进场前的直通值不算），并且这一刻的值已经直通。
 * 「必须有排程已经开始」这一条防的是：挂接后、进场前调用 `detachSettled()` 把还没开始淡入的滤镜摘掉。
 *
 * 16b2 浏览器实测补的一条：**曲线的起点那一刻（`sec` 等于这一段的 `startSec`）不算走完**。低通进场曲线从直通值 22049 出发，
 * `ctx.currentTime` 在刚创建的 AudioContext 上常常几十毫秒不前进，加载页第一帧的 `detachSettled()` 读到的就是 `sec === startSec`、
 * 值 = 22049 = 直通，旧的判据把它当成「已经直通」摘掉——低通在扫频开始之前就离开了链路，650 ms 的下扫一次也没有响过
 * （实测：低通 `frequency.value` 全程 22049，高通同期正常 300 → 0；修复后低通 22049 → 1000）。
 */
function isSettled(slot: FilterSlot, sec: number): boolean {
  const segment = activeSegment(slot, sec)
  if (segment === null) return false
  if (!(sec > segment.startSec)) return false
  return slot.isPassThrough(hzAt(slot, sec))
}

/** 挂接、排程、摘除的生命周期：`unattached` → `live` → `released`，不回头。 */
type ChainState = 'unattached' | 'live' | 'released'

interface Route {
  readonly ctx: BaseAudioContext
  readonly source: AudioNode
  readonly destination: AudioNode
}

export interface FilterChain {
  /** 至少还有一个滤镜在生效（链路上有滤镜）时为真。挂接前、两个都停到恒等值之后、放行后为假。 */
  readonly isAttached: boolean
  /**
   * 挂接：断开 `source → destination`，改接成 `source → 低通 → 高通 → destination`。
   * 两个滤镜先放在官方构造时的值上（低通 22049、高通 1，`AudioFilter.cs:68-81`）。只能调一次。
   */
  attach(ctx: BaseAudioContext, source: AudioNode, destination: AudioNode): void
  /** 进场：从 `atSeconds`（ctx 时间，秒）起按官方曲线排程。低通写进参数的值夹到 0.45 × sampleRate。 */
  scheduleEntry(atSeconds: number): void
  /**
   * 退场（Esc，`PlayerLoader.cs:429-448`）：从 `atSeconds` 那一刻的当前值起，300 ms 回到不生效。
   * 进场排程里跨过 `atSeconds` 的那一条整条删掉（不截短），`atSeconds` 之前已经走过的部分不受影响。
   */
  scheduleExit(atSeconds: number): void
  /**
   * 已经排程开始、并且已经直通的滤镜不再生效：截止停到恒等值（低通 sampleRate / 2、高通 0），留在链上，不断开重接。
   * 两个都不再生效时，整条链离开链路（这时两个都是恒等滤波，离开前后声音逐样本相同）。
   * 由调用方定期调用（按 `ctx.currentTime` 判断，不靠计时器）；漏调只会让滤镜多生效一会儿，声音不变。
   */
  detachSettled(): void
  /** 放行（`OnSuspending`，`:425-426`）：立即摘掉两个滤镜，恢复 `source → destination` 直连。之后这条链不再可用。 */
  detachNow(): void
}

class TrackFilterChain implements FilterChain {
  #state: ChainState = 'unattached'
  #route: Route | null = null
  #low: FilterSlot | null = null
  #high: FilterSlot | null = null
  /** 当前接在链路上的每一条边。重接时先全部断开，再按新顺序连上；拓扑不变就不碰。 */
  #edges: Array<readonly [AudioNode, AudioNode]> = []

  get isAttached(): boolean {
    return this.#state === 'live' && (this.#low?.active === true || this.#high?.active === true)
  }

  attach(ctx: BaseAudioContext, source: AudioNode, destination: AudioNode): void {
    if (this.#state !== 'unattached') throw new Error('The filter chain can only be attached once')

    const low = ctx.createBiquadFilter()
    low.type = 'lowpass'
    low.frequency.value = MAX_LOWPASS_CUTOFF
    low.Q.value = WEB_AUDIO_FILTER_Q_DB

    const high = ctx.createBiquadFilter()
    high.type = 'highpass'
    high.frequency.value = MIN_HIGHPASS_CUTOFF
    high.Q.value = WEB_AUDIO_FILTER_Q_DB

    this.#route = { ctx, source, destination }
    this.#low = {
      node: low,
      idleHz: MAX_LOWPASS_CUTOFF,
      isPassThrough: (hz) => hz >= LOWPASS_PASS_THROUGH_HZ,
      identityHz: lowpassIdentityHz(ctx.sampleRate),
      capHz: lowpassSweepCapHz(ctx.sampleRate),
      active: true,
      entry: null,
      exit: null,
    }
    this.#high = {
      node: high,
      idleHz: MIN_HIGHPASS_CUTOFF,
      isPassThrough: (hz) => hz < HIGHPASS_PASS_THROUGH_HZ,
      identityHz: HIGHPASS_IDENTITY_HZ,
      capHz: Number.POSITIVE_INFINITY,
      active: true,
      entry: null,
      exit: null,
    }
    this.#state = 'live'
    this.#edges = [[source, destination]]
    this.#rewire()
  }

  scheduleEntry(atSeconds: number): void {
    const live = this.#liveParts()
    if (live === null) return
    const { low, high } = live

    low.entry = { startSec: atSeconds, valueAtMs: lowPassCutoffAt }
    low.node.frequency.setValueCurveAtTime(capCurve(sampleCurve(lowPassCutoffAt, LOWPASS_ENTRY_MS), low.capHz), atSeconds, LOWPASS_ENTRY_MS / 1000)

    high.entry = { startSec: atSeconds, valueAtMs: highPassCutoffAt }
    high.node.frequency.setValueCurveAtTime(sampleCurve(highPassCutoffAt, HIGHPASS_ENTRY_MS), atSeconds, HIGHPASS_ENTRY_MS / 1000)
  }

  scheduleExit(atSeconds: number): void {
    const live = this.#liveParts()
    if (live === null) return

    for (const slot of [live.low, live.high]) {
      // 已经停到恒等值的滤镜不再排（见文件头：高通在进场走完后已经是 0，不再生效）。
      if (!slot.active) continue

      const fromHz = hzAt(slot, atSeconds)
      const valueAtMs = slot === live.low
        ? (elapsedMs: number) => lowPassExitCutoffAt(elapsedMs, fromHz)
        : (elapsedMs: number) => highPassExitCutoffAt(elapsedMs, fromHz)

      // 从 atSeconds 起删掉已经排好的进场曲线（见 paramCurve.ts），再接退场曲线。
      replaceParamCurve(slot.node.frequency, atSeconds, FILTER_EXIT_MS / 1000, capCurve(sampleCurve(valueAtMs, FILTER_EXIT_MS), slot.capHz))
      slot.exit = { startSec: atSeconds, valueAtMs }
    }
  }

  detachSettled(): void {
    const live = this.#liveParts()
    if (live === null) return
    const now = live.route.ctx.currentTime

    for (const slot of [live.low, live.high]) {
      if (slot.active && isSettled(slot, now)) {
        // 不再生效：截止停到恒等值，留在链上（不断开重接，就没有重接的瞬态）。读数立即是恒等值（`holdParamValue`）。
        holdParamValue(slot.node.frequency, now, slot.identityHz)
        slot.active = false
      }
    }
    // 两个都是恒等滤波了：整条链离开链路，离开前后声音逐样本相同。还有一个在生效时拓扑不变，`#rewire` 什么都不碰。
    this.#rewire()
  }

  detachNow(): void {
    if (this.#state === 'unattached') return
    const live = this.#liveParts()
    if (live === null) return

    live.low.active = false
    live.high.active = false
    this.#state = 'released'
    this.#rewire()
  }

  /** 挂接后的三种状态里，只有 `live` 有可用的节点。`unattached` 是调用顺序错误，直接抛。 */
  #liveParts(): { route: Route; low: FilterSlot; high: FilterSlot } | null {
    if (this.#state === 'unattached') throw new Error('The filter chain is not attached yet (call attach first)')
    if (this.#state === 'released') return null
    if (this.#route === null || this.#low === null || this.#high === null) return null
    return { route: this.#route, low: this.#low, high: this.#high }
  }

  /**
   * 按链此刻该不该在链路上，重接 `source → […] → destination`：至少一个滤镜在生效时两个都在（不生效的那个停在恒等值上），
   * 否则直连。先断开旧边，所以摘掉后的直连与挂接前逐边相同。拓扑与现在相同就什么都不碰：每一次断开重接，
   * 主线程在两次调用之间被抢占时都可能漏掉一个渲染量子。
   */
  #rewire(): void {
    const route = this.#route
    if (route === null) return

    const nodes: AudioNode[] = [route.source]
    if (this.isAttached && this.#low !== null && this.#high !== null) nodes.push(this.#low.node, this.#high.node)
    nodes.push(route.destination)
    const unchanged = nodes.length === this.#edges.length + 1 && this.#edges.every(([from, to], i) => from === nodes[i] && to === nodes[i + 1])
    if (unchanged) return

    for (const [from, to] of this.#edges) from.disconnect(to)
    this.#edges = []
    for (let i = 0; i + 1 < nodes.length; i++) {
      nodes[i].connect(nodes[i + 1])
      this.#edges.push([nodes[i], nodes[i + 1]])
    }
  }
}

/** 新建一条未挂接的滤镜链。 */
export function createFilterChain(): FilterChain {
  return new TrackFilterChain()
}
