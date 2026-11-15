// 音乐总线的 duck（压低）：官方 `MusicController.Duck` / `DuckMomentarily` 与 `DuckParameters`
// （`pinned-b11b274d`：`osu.Game/Overlays/MusicController.cs:290-344`、`:594-631`）。
//
// 两层，互不依赖：
//   - 纯状态（`MusicDuckState`）：维护当前生效的操作列表。每增、减一个操作，按官方算出目标，经 `DuckOutput`
//     发出「过渡到 X、时长 T、缓动 E」的指令。不碰 Web Audio，单测直接断言指令序列。
//   - Web Audio 薄适配层（`createMusicDuck`）：入口 GainNode → 低通 BiquadFilterNode → 音量 GainNode（出口），三者一直连着。
//     把指令排进 AudioParam。低通「接上 / 摘掉」只改截止，不改连接（63 号票，见 `createMusicDuck`）。
//
// 接线：`AudioManager` 持有并挂上这个 duck（`duckMusic` / `duckMusicMomentarily`，并轮询 `detachSettled`）；
// 调用方（确认框、选歌页）只用文件末尾的两组预设与 `AudioManager` 的方法，不直接碰节点。
//
// 官方出处与本文件的对应：
//   - `Duck`（:296-312）：样本音量为 0 时整段不做，返回空操作（:298-300）。加入之后，音量目标取最小者的
//     DuckVolumeTo、截止目标取最小者的 DuckCutoffTo（:304-307）；每一轴的过渡时长与缓动取的是**那一轴最小者**的
//     DuckDuration / DuckEasing（:309-310）。注意：这与任务书里「这次增或减的那个操作的参数」字面不同。只有新加入的操作
//     恰好是那一轴的最小者时两者才一致，这里照官方代码写。
//   - 释放（`restoreDucking`，:314-325）：不在列表里就什么都不做（:316-317）。剩下的操作按最小值重算（:319-320），
//     没有剩下的回到音量 1、截止 MAX_LOWPASS_CUTOFF（:323-324）。过渡时长与缓动一律取被释放的那个操作的
//     RestoreDuration / RestoreEasing（:323-324）。
//   - `DuckMomentarily`（:333-344）：样本音量为 0 时整段跳过（:336-337）；到点调用释放（:343）。
//   - 并列的最小值取先加入的（LINQ `MinBy`，与官方一致）。
//   - 官方的释放经 `Schedule` 排到更新线程，JS 单线程，这里同步执行。句柄释放做成幂等：官方 `InvokeOnDisposal` 本身
//     每次都执行，但 `restoreDucking` 对已经不在列表里的操作直接返回，效果上同样只生效一次。
//   - 截止频率是 int：官方 `TransformTo` 对 int 做线性插值后四舍五入（`osu.Framework/Utils/Interpolation.cs:316-317`）。
//     这里保留连续值（与 `trackFilters.ts` 相同），「直通」的判定阈值用同一个整数口径。

import { Easing, applyEasing } from '../storyboard/easing.ts'
import { MAX_LOWPASS_CUTOFF, WEB_AUDIO_FILTER_Q_DB, capCurve, lowpassIdentityHz, lowpassSweepCapHz, sampleCurve } from './trackFilters.ts'
import { holdParamValue, replaceParamCurve } from './paramCurve.ts'

/** 官方 `DuckParameters`（`MusicController.cs:594-631`）。时长单位毫秒，截止频率单位 Hz，音量 0..1。 */
export interface DuckParameters {
  /** `DuckDuration`：压低过渡的时长（`:600`，缺省 100）。 */
  duckDuration: number
  /** `DuckVolumeTo`：压低到的音量，0 静音、1 原音量（`:606`，缺省 0.25）。 */
  duckVolumeTo: number
  /** `DuckCutoffTo`：压低到的低通截止频率（`:612`，缺省 300）。 */
  duckCutoffTo: number
  /** `DuckEasing`（`:618`，缺省 Out）。 */
  duckEasing: Easing
  /** `RestoreDuration`：恢复过渡的时长（`:624`，缺省 500）。 */
  restoreDuration: number
  /** `RestoreEasing`（`:630`，缺省 In）。 */
  restoreEasing: Easing
}

/** 用官方缺省值补全一份部分参数（C# 的对象初始化器加字段缺省）。显式传入的 `undefined` 也按缺省处理。 */
export function resolveDuckParameters(partial: Partial<DuckParameters> = {}): DuckParameters {
  return {
    duckDuration: partial.duckDuration ?? 100,
    duckVolumeTo: partial.duckVolumeTo ?? 0.25,
    duckCutoffTo: partial.duckCutoffTo ?? 300,
    duckEasing: partial.duckEasing ?? Easing.Out,
    restoreDuration: partial.restoreDuration ?? 500,
    restoreEasing: partial.restoreEasing ?? Easing.In,
  }
}

/** 纯状态发出的指令：把对应的目标参数从「当前值」过渡到 `to`。`durationMs <= 0` 时瞬时到位。 */
export interface DuckOutput {
  volumeTo(to: number, durationMs: number, easing: Easing): void
  cutoffTo(to: number, durationMs: number, easing: Easing): void
}

/** `duck()` 返回的句柄：`dispose()` 释放这一次增加的操作（对应官方 `Duck` 返回的 `IDisposable`）。幂等。 */
export interface DuckHandle {
  dispose(): void
}

export interface MusicDuckOptions {
  /** 样本（效果）音量的当前值，0..1（官方 `sampleVolume.Value`，`MusicController.cs:88`）。为 0 时 duck 整段不做。 */
  sampleVolume: () => number
  /** 延迟调度，供 `duckMomentarily` 到点释放（官方 `Scheduler.AddDelayed`）。缺省用 `setTimeout`，单测注入假计时器。 */
  after?: (delayMs: number, fn: () => void) => void
}

/** 一次 `duck()` 增加的操作。用对象身份区分，同一份参数对象被加两次也互不影响。 */
interface DuckEntry {
  readonly params: DuckParameters
}

const NO_OP_HANDLE: DuckHandle = { dispose: () => {} }

/** LINQ `MinBy` 语义：键最小的第一个元素（并列取先加入的）。空列表返回 undefined。 */
function minBy(entries: readonly DuckEntry[], key: (params: DuckParameters) => number): DuckEntry | undefined {
  let best: DuckEntry | undefined
  for (const entry of entries) {
    if (best === undefined || key(entry.params) < key(best.params)) best = entry
  }
  return best
}

/** 纯状态部分：生效中的操作列表与增、减逻辑。不依赖 Web Audio。 */
export class MusicDuckState {
  readonly #output: DuckOutput
  readonly #sampleVolume: () => number
  readonly #after: (delayMs: number, fn: () => void) => void
  /** 生效中的操作，按加入顺序。 */
  #entries: DuckEntry[] = []

  constructor(output: DuckOutput, options: MusicDuckOptions) {
    this.#output = output
    this.#sampleVolume = options.sampleVolume
    this.#after = options.after ?? ((delayMs, fn) => { setTimeout(fn, delayMs) })
  }

  /** 当前生效的操作数（调试与单测用）。 */
  get activeCount(): number {
    return this.#entries.length
  }

  /** 官方 `Duck`（`:296-312`）。 */
  duck(partial?: Partial<DuckParameters>): DuckHandle {
    // 官方 `:298-300`：样本音量为 0 时整段不做。
    if (this.#sampleVolume() === 0) return NO_OP_HANDLE

    const entry: DuckEntry = { params: resolveDuckParameters(partial) }
    this.#entries.push(entry)

    // 官方 `:306-310`：音量与截止各自取最小者；每一轴的过渡时长与缓动取那一轴最小者的参数。
    const volumeOp = minBy(this.#entries, (p) => p.duckVolumeTo)!
    const cutoffOp = minBy(this.#entries, (p) => p.duckCutoffTo)!
    this.#output.cutoffTo(cutoffOp.params.duckCutoffTo, cutoffOp.params.duckDuration, cutoffOp.params.duckEasing)
    this.#output.volumeTo(volumeOp.params.duckVolumeTo, volumeOp.params.duckDuration, volumeOp.params.duckEasing)

    return { dispose: () => this.#restore(entry) }
  }

  /** 官方 `DuckMomentarily`（`:333-344`）。 */
  duckMomentarily(delayMs: number, partial?: Partial<DuckParameters>): void {
    // 官方 `:336-337`。
    if (this.#sampleVolume() === 0) return
    const handle = this.duck(partial)
    // 官方 `:343`。
    this.#after(delayMs, () => handle.dispose())
  }

  /** 官方 `restoreDucking`（`:314-325`）。 */
  #restore(entry: DuckEntry): void {
    // 官方 `:316-317`：不在列表里（已经释放过）就什么都不做。
    const index = this.#entries.indexOf(entry)
    if (index < 0) return
    this.#entries.splice(index, 1)

    // 官方 `:319-320`：剩下的操作按最小值重算；没有剩下的回到缺省（音量 1、截止上限）。
    const volumeOp = minBy(this.#entries, (p) => p.duckVolumeTo)
    const cutoffOp = minBy(this.#entries, (p) => p.duckCutoffTo)
    // 官方 `:323-324`：过渡时长与缓动一律取被释放的那个操作的 Restore* 字段。
    const { restoreDuration, restoreEasing } = entry.params
    this.#output.cutoffTo(cutoffOp?.params.duckCutoffTo ?? MAX_LOWPASS_CUTOFF, restoreDuration, restoreEasing)
    this.#output.volumeTo(volumeOp?.params.duckVolumeTo ?? 1, restoreDuration, restoreEasing)
  }
}

/** 「直通」的判定阈值，与 `trackFilters.ts` 同一整数口径：官方 `AudioFilter.cs:89` 的 `Cutoff >= 22049`，
 *  `Cutoff` 是 int，连续值 >= 22048.5 即四舍五入到 22049。 */
const LOWPASS_PASS_THROUGH_HZ = MAX_LOWPASS_CUTOFF - 0.5

/** 一段已经排进 AudioParam 的过渡：从 `startSec`（ctx 时间，秒）起，由 `from` 按 `easing` 走到 `to`，时长 `durationSec`。 */
interface Transition {
  readonly startSec: number
  readonly durationSec: number
  readonly from: number
  readonly to: number
  readonly easing: Easing
}

function clamp01(value: number): number {
  if (!(value > 0)) return 0
  return value > 1 ? 1 : value
}

/** 过渡在 `sec` 这一刻的值。没有过渡过（`null`）时是 `idle`，即音量 1 或截止上限。 */
function valueAt(transition: Transition | null, idle: number, sec: number): number {
  if (transition === null) return idle
  if (transition.durationSec <= 0 || sec >= transition.startSec + transition.durationSec) return transition.to
  if (sec <= transition.startSec) return transition.from
  const progress = clamp01((sec - transition.startSec) / transition.durationSec)
  return transition.from + (transition.to - transition.from) * applyEasing(transition.easing, progress)
}

/** 过渡走完了：时长为 0 的过渡在起点之后算走完，其余要过了终点。起点那一刻不算（与 `trackFilters.ts` 的 `isSettled` 同一约定）。 */
function hasEnded(transition: Transition, sec: number): boolean {
  return sec > transition.startSec && sec >= transition.startSec + transition.durationSec
}

/** `cap` 给定时，写进参数的每个值夹到它以下（低通截止用，见 `trackFilters.ts` 的 `lowpassSweepCapHz`）；模型 `transition` 本身不变。 */
function scheduleTransition(param: AudioParam, transition: Transition, cap = Number.POSITIVE_INFINITY): void {
  // 与 `trackFilters.ts` 的 `scheduleExit` 同一做法（见 `paramCurve.ts`）：从这一刻起用新过渡替换参数上已经排好的一切。
  // 曲线采样用 `trackFilters.ts` 导出的 `sampleCurve`（首点是 `from`，末点是 `to`，中间按缓动取样）。
  // 时长为 0 时 `replaceParamCurve` 只取末点做瞬时赋值，所以这里只给一个元素，末点是 `to`。
  const durationMs = transition.durationSec * 1000
  const curve =
    transition.durationSec > 0
      ? sampleCurve(
          (elapsedMs) => transition.from + (transition.to - transition.from) * applyEasing(transition.easing, elapsedMs / durationMs),
          durationMs,
        )
      : Float32Array.of(transition.to)
  replaceParamCurve(param, transition.startSec, transition.durationSec, capCurve(curve, cap))
}

export interface MusicDuck {
  /** 入口：接在音乐总线的上游。它是一个单位增益的 GainNode，连接建好之后不再改。 */
  readonly input: GainNode
  /** 出口：音量 GainNode（官方 `audio.Tracks` 上的 `audioDuckVolume`，`MusicController.cs:74`、`:87`），接回音乐总线的下游。 */
  readonly output: GainNode
  /** 低通节点（官方 `audioDuckFilter`，`MusicController.cs:86`）。只读暴露，给测试钩子读实际截止频率；是否生效看 `isLowpassAttached`。 */
  readonly lowpass: BiquadFilterNode
  /** 纯状态：`duck` / `duckMomentarily` 从这里进。 */
  readonly state: MusicDuckState
  /**
   * 低通当前是否生效（官方 `AudioFilter.IsAttached`，`AudioFilter.cs:21`）。低通一直接在链上；不生效时截止停在恒等值 sampleRate / 2，
   * 输出逐样本等于输入（见 `createMusicDuck`）。
   */
  readonly isLowpassAttached: boolean
  /**
   * 直通时让低通不再生效（官方 `AudioFilter.updateFilter`：`Cutoff >= 22049` 时 `ensureDetached`，`AudioFilter.cs:87-93`）：截止停到恒等值。
   * 与 `trackFilters.ts` 的 `detachSettled` 同一约定：由调用方按 `ctx.currentTime` 定期调用，不靠计时器；
   * 漏调只会让低通在扫频上限（0.45 × sampleRate）多停一会儿，听不出来。
   */
  detachSettled(): void
}

/**
 * Web Audio 适配层。入口 → 低通 → 出口建好就一直连着（63 号票）；低通「接上 / 摘掉」只改截止：
 *  - 不生效时截止停在恒等值 sampleRate / 2（`lowpassIdentityHz`）：输出逐样本等于输入，与官方 `AudioFilter` 构造时 `ensureDetached`
 *    （`AudioFilter.cs:63-65`）听感相同。
 *  - 截止离开上限时生效（`AudioFilter.cs:108-111`）：从这一刻起排过渡曲线，写进参数的值夹到 0.45 × sampleRate（`lowpassSweepCapHz`），
 *    不停在、也不扫过贴近奈奎斯特的值。模型（`cutoffTransition`、直通判据）仍是官方的 22049。
 *  - 过渡走完、终值直通之后，由 `detachSettled` 把截止停回恒等值。
 *
 * 已知偏离（63 号票 brief）：官方截止到 22049 那一帧就把效果从混音器上摘掉（`AudioFilter.cs:87-93`，注释说的正是 nyquist − 1 Hz 的怪行为）；
 * 这里改为常驻 + 恒等截止，因为 Web Audio 里断开、重接本身会产生瞬态（主线程在两次调用之间被抢占时，中间那个渲染量子是空档）。
 * 可闻结果与官方相同（恒等滤波）。另一处细节：官方在模型到 22049 那一帧就摘，这里等曲线走完才停（缓动先到直通的，如 OutQuint，
 * 晚几十毫秒）：取消一条正在走的曲线时，若恰好插进一个渲染量子，参数会退回上一个事件的值（`paramCurve.ts` 头注释），这里是压低时的 300 Hz；
 * 曲线走完之后取消不到任何东西。这段时间里截止停在夹值 0.45 × sampleRate，听不出来。
 */
export function createMusicDuck(ctx: BaseAudioContext, options: MusicDuckOptions): MusicDuck {
  const identityHz = lowpassIdentityHz(ctx.sampleRate)
  const sweepCapHz = lowpassSweepCapHz(ctx.sampleRate)
  const input = ctx.createGain()
  input.gain.value = 1
  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = identityHz
  lowpass.Q.value = WEB_AUDIO_FILTER_Q_DB
  const output = ctx.createGain()
  output.gain.value = 1
  input.connect(lowpass)
  lowpass.connect(output)

  let lowpassActive = false
  let volumeTransition: Transition | null = null
  let cutoffTransition: Transition | null = null

  const out: DuckOutput = {
    volumeTo(to, durationMs, easing) {
      const now = ctx.currentTime
      const from = valueAt(volumeTransition, 1, now)
      volumeTransition = { startSec: now, durationSec: durationMs / 1000, from, to, easing }
      scheduleTransition(output.gain, volumeTransition)
    },
    cutoffTo(to, durationMs, easing) {
      const now = ctx.currentTime
      const from = valueAt(cutoffTransition, MAX_LOWPASS_CUTOFF, now)
      cutoffTransition = { startSec: now, durationSec: durationMs / 1000, from, to, easing }
      // 官方 `AudioFilter.updateFilter`（:87-93、:108）：截止一离开上限就生效。低通不生效、这一段又整段在上限上（如压低参数的截止就是 22049）时
      // 什么都不排，截止留在恒等值；生效中则照常排（参数上的曲线始终对应 `cutoffTransition`，`detachSettled` 看它走完没有）。
      if (from < LOWPASS_PASS_THROUGH_HZ || to < LOWPASS_PASS_THROUGH_HZ) lowpassActive = true
      if (lowpassActive) scheduleTransition(lowpass.frequency, cutoffTransition, sweepCapHz)
    },
  }

  function detachSettled(): void {
    if (!lowpassActive || cutoffTransition === null) return
    const now = ctx.currentTime
    // 过渡走完、终值直通才停（为什么等走完见上面的说明）。起点那一刻不算走完，与 `trackFilters.ts` 的 `isSettled` 同一约定。
    if (!hasEnded(cutoffTransition, now) || cutoffTransition.to < LOWPASS_PASS_THROUGH_HZ) return
    // 取消截止上排着的一切（曲线已经走完，取消不到正在走的东西），停在恒等值；读数立即是它（见 `holdParamValue`）。
    holdParamValue(lowpass.frequency, now, identityHz)
    lowpassActive = false
  }

  return {
    input,
    output,
    lowpass,
    state: new MusicDuckState(out, options),
    get isLowpassAttached() {
      return lowpassActive
    },
    detachSettled,
  }
}

/**
 * 确认框的 duck（官方 `DialogOverlay.PopIn` 调 `Duck`、`PopOut` 释放，`DialogOverlay.cs:116-134`）。
 * 只压低音色，不降音量：音量到 1；截止、压低缓动、恢复缓动取缺省（300 Hz、Out、In，`MusicController.cs:612-630`）。
 */
export const DIALOG_OVERLAY_DUCK: Readonly<Partial<DuckParameters>> = Object.freeze({
  duckVolumeTo: 1,
  duckDuration: 100,
  restoreDuration: 100,
})

/**
 * 进选歌页的渐回（官方 `SongSelect.onArrivingAtScreen`，`SongSelect.cs:721-732`；`OnEntering` `:663-668`、`OnResuming` `:671-676`
 * 都走。只在 `!music.IsPlaying` 时调用，注释「Avoid abruptly starting playback at preview point」）。
 * 音量瞬时到 0（`DuckDuration = 0`），截止未设、取缺省 300 Hz，800 ms OutQuint 渐回到 1 与 22049 Hz。
 * 调用方在开播之前调用（见 `jukebox.ts` 的 `duckForArrival`）。
 */
export const SONG_SELECT_ARRIVAL_DUCK: Readonly<Partial<DuckParameters>> = Object.freeze({
  duckDuration: 0,
  duckVolumeTo: 0,
  restoreDuration: 800,
  restoreEasing: Easing.OutQuint,
})

/**
 * 选歌页筛选从有结果变成没结果（占位从隐藏变成显示）时压低音色（官方 `SongSelect.updateNoResultsPlaceholder`，`SongSelect.cs:920-926`：
 * `music.DuckMomentarily(400, new DuckParameters { DuckVolumeTo = 1, DuckCutoffTo = 500, DuckDuration = 250, RestoreDuration = 2000 })`）。
 * 400 ms 是调用方传的延迟（`SongSelect.svelte` 里的 `audioManager.duckMusicMomentarily(400, …)`），这里只放参数；
 * 没写的 `DuckEasing`（Out）与 `RestoreEasing`（In）取官方缺省（`MusicController.cs:618`、`:630`）。
 */
export const SONG_SELECT_NO_RESULTS_DUCK: Readonly<Partial<DuckParameters>> = Object.freeze({
  duckVolumeTo: 1,
  duckCutoffTo: 500,
  duckDuration: 250,
  restoreDuration: 2000,
})

