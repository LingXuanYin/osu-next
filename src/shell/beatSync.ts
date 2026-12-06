// 38 号票：beatSync——五个壳层屏（MainMenu / SongSelect / Settings / Results / GameplayTransition）
// 共用的「静息呼吸 / 跟拍脉动」计算核心。CLAUDE.md「界面不允许彻底静止」+
// `.scratch/rebuild/drafts/12-shell-navigation.md` §2.8：
//   - 有相关谱面正在播放（无论是点唱机预览还是刚玩过的谱面）时，脉动跟随该谱面 timingPoints
//     推算出的真实节拍（不做 FFT/onset 分析，节拍是谱面自身权威数据）。
//   - 没有相关谱面/没有播放时，退回一个固定的静息心跳，频率取官方
//     `TimingControlPoint.DEFAULT` 的 60 BPM（`beatLength = 60000/60 = 1000ms`，
//     `git show pinned-b11b274d:osu.Game/Beatmaps/ControlPoints/TimingControlPoint.cs`
//     的 `default_beat_length` 字面量），与 `src/beatmap/controlPoints.ts` 的
//     `TIMING_DEFAULT`/`DEFAULT_BEAT_LENGTH` 复用同一个常量，不重新定义一份。
//
// 本文件只放**纯函数**（`resolveBeatSyncFrame` 接受一个瞬时时间戳，返回该瞬间的节拍相位/kiai/
// 是否处于「活跃」态，完全不碰 DOM/计时器），可独立单测。`attachBeatSync()` 是唯一的命令式外壳
// （rAF 循环 + 写 CSS 自定义属性/data 属性），本身不可离线单测，只能靠 Playwright 断言其挂载后的
// DOM 效果（机制存在性，不断言动效流畅度——CLAUDE.md「无 GPU 开发机」条款）。

import { DEFAULT_BEAT_LENGTH, type ControlPointInfo } from '../beatmap/controlPoints.ts'

export { DEFAULT_BEAT_LENGTH }

/** `attachBeatSync` 的节拍来源：某份谱面的权威控制点 + 当前播放到的时间（毫秒，可以是点唱机预览
 *  播放位置，也可以是结算/过渡屏「刚玩过的那一局」的固定回放时间点）。为 `null` 时代表「当前没有
 *  相关谱面在播放」，退回静息心跳。 */
export interface BeatSyncSource {
  readonly controlPoints: ControlPointInfo
  readonly trackTimeMs: number
}

export interface BeatSyncFrame {
  /** 当前生效的一拍时长（毫秒）。活跃态取谱面 timingPoint 的 `beatLength`；静息态恒为
   *  `DEFAULT_BEAT_LENGTH`（1000ms = 60 BPM）。 */
  readonly beatLength: number
  /** 当前处在这一拍内的相位，`[0, 1)`，0 = 拍点。 */
  readonly phase: number
  /** 当前是否处于 kiai 区间——静息态恒为 `false`（没有谱面就没有 kiai 可言）。 */
  readonly kiai: boolean
  /** `true` = 由真实谱面节拍驱动（对应 CSS `beat-live` 类）；`false` = 静息心跳（对应 `idle` 类）。 */
  readonly active: boolean
}

/**
 * 官方 `BeatSyncedContainer.MinimumBeatLength` 的缺省值 50 ms（ppy/osu PR 38997，`BeatSyncedContainer.cs:72`；
 * 旧钉点为 0）：拍长低于它就一路翻倍直到不低于它（`:130-131`），等于把节拍动画的上限压在 1200 BPM。
 */
export const MINIMUM_BEAT_LENGTH_MS = 50

/**
 * 官方 `while (beatLength < MinimumBeatLength) beatLength *= 2`（`BeatSyncedContainer.cs:130-131`）。
 * 非正的拍长（病态数据）原样返回：官方在这里会死循环，本仓不照抄。
 */
export function effectiveBeatLength(beatLengthMs: number, minimumMs: number = MINIMUM_BEAT_LENGTH_MS): number {
  if (!(beatLengthMs > 0)) return beatLengthMs
  let length = beatLengthMs
  while (length < minimumMs) length *= 2
  return length
}

/**
 * 纯函数：给定「谱面时间轴上的某一毫秒」与该时刻生效的一拍时长，算出这一刻在当前拍内的相位。
 * 逐字对应 `src/modes/shared/beatDivisorColour.ts` 已有的 `(time - timingPoint.time) / beatLength`
 * 取模写法，去掉了那边的「吸附到最近拍」这一步，只要连续相位。
 *
 * `beatLength <= 0`（病态数据）时退回相位 0，不产出 NaN/Infinity。
 */
export function beatPhase(timeMs: number, timingPointTime: number, beatLength: number): number {
  if (!(beatLength > 0)) return 0
  const elapsed = timeMs - timingPointTime
  // JS 的 `%` 对负数保留符号，两次取模把结果规整到 [0, beatLength)。
  const wrapped = ((elapsed % beatLength) + beatLength) % beatLength
  return wrapped / beatLength
}

/**
 * 纯函数：把 `[0,1)` 的拍内相位换算成一个「拍点最亮、拍间最暗」的钟形强度值，同样落在 `[0,1]`。
 *
 * **这是修掉 38 号票核实方证伪 #3 的核心**：早期版本只把 `phase` 写进 `--beat-phase` 自定义属性，
 * 消费方（`Toolbar.svelte`/`Results.svelte`/`SettingsScreen.svelte`）却全部改用一条独立的 CSS
 * `animation: ... var(--beat-length) infinite`——那是一条**墙钟计时**的动画：只要外层 class 一
 * 切换（例如 Svelte 重渲染、`beat-live`/`idle` 互相切换）动画就从第 0% 重新播放，与 `--beat-phase`
 * 描述的「此刻在这一拍里的哪个位置」完全脱钩，`grep -rn 'var(--beat-phase'` 在那些文件里零命中
 * 就是这条脱钩的证据。
 *
 * 修法：不再让 CSS 自己起一条独立时钟，而是每帧由 `attachBeatSync` 把这个函数的结果写进
 * `--beat-pulse`，CSS 只用 `calc()` 读它（见上面三个消费文件），强度完全由 JS 侧每帧算出的真实
 * 相位决定，不可能与相位脱钩——这同时也是 `resolveBeatSyncFrame` 输出没有变化就不会呈现「卡住」
 * 观感的原因：静息心跳（`source === null`）同样有连续变化的 `phase`，同一个函数据此产出连续变化
 * 的 `pulse`。
 *
 * 用余弦而不是三角波：`(1 + cos(phase·2π)) / 2`——`phase=0`（拍点）→ 1（最亮），
 * `phase=0.5`（拍子正中间）→ 0（最暗），且首尾导数为 0，视觉上不会在拍点/半拍处出现尖角。
 */
export function beatPulse(phase: number): number {
  return (1 + Math.cos(phase * 2 * Math.PI)) / 2
}

/**
 * 计算 `nowMs` 这一瞬间的节拍帧。`source` 为 `null`（或其 `controlPoints` 没有任何计时点——
 * 理论上不会发生，`ControlPointInfo.timingPointAt` 总有 `TIMING_DEFAULT` 兜底，这里仍然按同一路径
 * 处理，不额外判空）时走静息心跳，心跳的相位锚点是 `nowMs` 本身（挂载时刻是任意的，静息态不需要
 * 「拍点从谱面 0 时刻算起」这条语义，只需要「匀速、循环、不静止」）。
 */
export function resolveBeatSyncFrame(source: BeatSyncSource | null, nowMs: number): BeatSyncFrame {
  if (source === null) {
    return {
      beatLength: DEFAULT_BEAT_LENGTH,
      phase: beatPhase(nowMs, 0, DEFAULT_BEAT_LENGTH),
      kiai: false,
      active: false,
    }
  }

  const timingPoint = source.controlPoints.timingPointAt(source.trackTimeMs)
  const effectPoint = source.controlPoints.effectPointAt(source.trackTimeMs)

  // 相位与拍长一并按 MinimumBeatLength 翻倍后的值算（BeatSyncedContainer.cs:130-131），两者保持同一口径。
  const beatLength = effectiveBeatLength(timingPoint.beatLength)
  return {
    beatLength,
    phase: beatPhase(source.trackTimeMs, timingPoint.time, beatLength),
    kiai: effectPoint.kiaiMode,
    active: true,
  }
}

/**
 * 「最近一次触发的拍」（17b 裁定 5）：`BeatSyncedContainer` 在 `Update` 里每一拍只触发一次
 * `OnNewBeat`，这里给出的是**在 `nowMs` 这一刻，已经触发过的最后一拍**的状态。纯函数、无状态：
 * 拍号、拍点时刻都由 `nowMs` 现算，所以 seek 回退不需要任何额外处理（官方靠「拍号变了就再触发一次」，
 * `:142-143`，结果与这里现算一致）。
 *
 * 官方对照（`osu.Game/Graphics/Containers/BeatSyncedContainer.cs`，`git show pinned-b11b274d:<path>`）：
 *   - `:110` 提前量：`currentTrackTime = BeatSyncSource.Clock.CurrentTime + early`，即拍点在时钟到达
 *     `拍点 - early` 时就被「触发」；`early` 在本函数里就是参数 `earlyActivationMs`（`KiaiFlash` 用 80，
 *     `KiaiFlash.cs:22`）。`:107-108` 的倍速修正（`Clock.Rate` 之比）这里不做，等于比值为 1，调用方
 *     的时钟与谱面同速时成立；变速时要由调用方自己换算。游玩时两边是同一个带倍速的游玩时钟，比值为 1，
 *     与官方一致（裁定 5，见票面 17b S1 审查）。
 *   - `:112-113` 计时点与 effect 点都在 `currentTrackTime`（= 时钟 + early）上查：`TimingPointAt` /
 *     `EffectPointAt`，与 `controlPoints.ts` 的同名函数一致（时间早于第一个计时点时取第一个）。
 *   - `:125-128` 拍长 = `TimingPoint.BeatLength / Divisor`，再按 `MinimumBeatLength` 翻倍。两个属性在
 *     `KiaiFlash` 里都没设：`Divisor = 1`；`MinimumBeatLength` 缺省自 ppy/osu PR 38997 起是 50 ms
 *     （`latest-20261126:BeatSyncedContainer.cs:72`，旧钉点为 0），所以拍长低于 50 ms 时翻倍，用来算拍号与拍点。
 *     返回的 `beatLengthMs` 仍是计时点的原始 BeatLength（官方 `OnNewBeat` 把 `timingPoint` 原样交给调用方，
 *     调用方的淡出时长读的是它，不是翻倍后的值）。
 *   - `:130` 拍号 `beatIndex = (int)((t - TimingPoint.Time) / beatLength) - (OmitFirstBarLine ? 1 : 0)`；
 *     `:133-134` 时间早于计时点起点时再减 1。C# 的 `(int)` 向零截断，这里用 `Math.trunc` 逐字对应。
 *     注意官方在恰好整除的负时刻（`t - Time` 恰为 `-k * beatLength`）上会多减一，这里照搬，不修。
 *   - `:136-140` `TimeUntilNextBeat = (TimingPoint.Time - t) % beatLength`（C# 取模，符号随被除数），
 *     `<= 0` 时加一拍；`TimeSinceLastBeat = beatLength - TimeUntilNextBeat`。两者等价于「最近一拍不晚于
 *     `t` 的那一拍」，本函数用 `beatPhase()`（JS 取模，结果落在 `[0,1)`）算相位，拍点 = `t - phase * beatLength`。
 *   - `:150` 传给 `OnNewBeat` 的 `effectPoint`，是在触发那一帧查到的（`:113` 每帧查，`:150` 用触发帧的值）。
 *     拍号变了触发时，那一帧的 `currentTrackTime`（= 时钟 + early，`:110`）刚越过拍点，落在 `[拍点, 拍点 + 一帧)` 里，
 *     所以取拍点时刻查 effect 点，是一帧趋于 0 的极限。`:142` 在计时点变了时也会触发，那一帧不一定在拍点上；
 *     本函数只算拍号触发的那一拍，不模拟这种情形。纯函数没有触发帧，这里取 `effectPointAt(beatTimeMs)`。
 *   - `:95` 与 `:119-122`：时钟没在跑（暂停）时官方改用 `TimingControlPoint.DEFAULT` 与 `EffectControlPoint.DEFAULT`
 *     （非 kiai）。纯函数不知道时钟状态，调用方暂停时应当不用这个返回值（或视为 kiai 为假）。
 *
 * `beatLength <= 0`（病态数据）时不产出 NaN：拍号取 0、拍点取 `trackTimeMs`，拍长原样返回。
 */
export interface TriggeredBeat {
  /** 拍号，官方 `beatIndex`（`BeatSyncedContainer.cs:130-134`）。 */
  readonly beatIndex: number
  /** 拍点时刻（谱面时间，毫秒）：不晚于 `nowMs + earlyActivationMs` 的最后一拍。 */
  readonly beatTimeMs: number
  /** 这一拍的拍长（毫秒）。 */
  readonly beatLengthMs: number
  /** 触发这一拍的计时点的拍号分子（官方 `TimingPoint.TimeSignature.Numerator`）。 */
  readonly timeSignature: number
  /** 这一拍的 kiai：拍点时刻查到的 effect 点（官方在触发那一帧查，取拍点时刻是一帧趋于 0 的极限，见上面 `:150` 那条）。 */
  readonly kiai: boolean
}

export function latestTriggeredBeat(controlPoints: ControlPointInfo, nowMs: number, earlyActivationMs: number): TriggeredBeat {
  // :110 currentTrackTime = clock + early
  const trackTimeMs = nowMs + earlyActivationMs
  // :112-113 计时点、effect 点都在 currentTrackTime 上查
  const timingPoint = controlPoints.timingPointAt(trackTimeMs)
  // :125-131 拍长（Divisor=1，MinimumBeatLength=50 翻倍，见上面注释）
  const beatLengthMs = timingPoint.beatLength
  if (!(beatLengthMs > 0)) {
    return { beatIndex: 0, beatTimeMs: trackTimeMs, beatLengthMs, timeSignature: timingPoint.timeSignature, kiai: controlPoints.effectPointAt(trackTimeMs).kiaiMode }
  }
  const stepMs = effectiveBeatLength(beatLengthMs)
  // 相位与最近拍点复用 beatPhase()（同文件），不另写一份
  const phase = beatPhase(trackTimeMs, timingPoint.time, stepMs)
  const beatTimeMs = trackTimeMs - phase * stepMs
  // :130 拍号；:133-134 计时点之前再减一
  let beatIndex = Math.trunc((trackTimeMs - timingPoint.time) / stepMs) - (timingPoint.omitFirstBarLine ? 1 : 0)
  if (trackTimeMs < timingPoint.time) beatIndex--
  return { beatIndex, beatTimeMs, beatLengthMs, timeSignature: timingPoint.timeSignature, kiai: controlPoints.effectPointAt(beatTimeMs).kiaiMode }
}

// -------------------------------------------------------------------------------------------
// 命令式外壳：把 `resolveBeatSyncFrame` 接到一个真实 DOM 元素上，逐帧刷新 CSS 自定义属性/类名。
// -------------------------------------------------------------------------------------------

export interface BeatSyncScheduler {
  /** 等价 `requestAnimationFrame`：接受一个「下一帧调用」回调，返回一个句柄。 */
  request(callback: (nowMs: number) => void): number
  /** 等价 `cancelAnimationFrame`。 */
  cancel(handle: number): void
  /** 等价 `performance.now()`——测试可以注入可控时钟。 */
  now(): number
}

function defaultScheduler(): BeatSyncScheduler {
  return {
    request: (cb) => requestAnimationFrame(cb),
    cancel: (handle) => cancelAnimationFrame(handle),
    now: () => performance.now(),
  }
}

export interface BeatSyncHandle {
  /** 停止 rAF 循环，恢复元素上被本模块写过的类名/自定义属性无所谓（调用方即将卸载该元素）。 */
  detach(): void
}

/** `CSS.registerProperty` 的那一小块（单测注入假的）。 */
export interface BeatPropertyRegistry {
  registerProperty(definition: { name: string; syntax: string; inherits: boolean; initialValue: string }): void
}

export interface BeatSyncOptions {
  /**
   * 逐帧属性（`--beat-phase`、`--beat-pulse`）写到哪个节点；缺省是挂载节点本身。
   * 读 `--beat-pulse` 的元素在挂载节点深处时（结算页的评级光晕、设置抽屉的背景光晕层）传它：逐帧属性不继承（见 `registerBeatFrameProperties`），
   * 只有写着它的节点读得到。每帧调一次，返回 `null` 时这一帧不写。
   */
  readonly frameTarget?: () => HTMLElement | null
  /** 登记逐帧属性用的接口，缺省取全局 `CSS`（浏览器外没有就不登记）；`null` = 不登记（单测）。 */
  readonly registry?: BeatPropertyRegistry | null
}

/** 每帧都变的两个属性。`--beat-length` 只在拍长变化时写，不在其列。 */
const BEAT_FRAME_PROPERTIES = ['--beat-phase', '--beat-pulse'] as const

const registeredWith = new WeakSet<BeatPropertyRegistry>()

function globalRegistry(): BeatPropertyRegistry | null {
  const css = (globalThis as { CSS?: Partial<BeatPropertyRegistry> }).CSS
  return css && typeof css.registerProperty === 'function' ? (css as BeatPropertyRegistry) : null
}

/**
 * 46b：把两个逐帧属性登记成**不继承**的 `<number>`（初值 0，与各处 `var(--beat-pulse, 0)` 的兜底同值）。
 * 未登记的自定义属性是继承的：每帧在挂载节点上写一次，挂载节点的整棵子树（设置抽屉的全部表单、过渡屏）都要跟着重算样式，
 * 而真正读它的只有一个元素（工具栏点唱机按钮、logo 脉动层，或调用方用 `frameTarget` 指定的结算页评级光晕、设置抽屉背景光晕层）。
 * 登记之后写入只让挂载节点自己重算。全站只登记一次；已经登记过（同名 `@property`、热重载）时 `registerProperty` 抛错，照原样用。
 */
export function registerBeatFrameProperties(registry: BeatPropertyRegistry | null = globalRegistry()): void {
  if (registry === null || registeredWith.has(registry)) return
  registeredWith.add(registry)
  for (const name of BEAT_FRAME_PROPERTIES) {
    try {
      registry.registerProperty({ name, syntax: '<number>', inherits: false, initialValue: '0' })
    } catch {
      // 已登记：照原样用
    }
  }
}

/**
 * 挂载到一个 DOM 元素：每帧读 `getSource()` 的最新节拍来源，写 `--beat-phase`、`--beat-pulse`（逐帧；写到 `options.frameTarget`，
 * 缺省就是挂载节点）、`--beat-length`（拍长变了才写）与 `beat-live`/`idle`/`kiai` 三个类名（`classList.toggle` 在状态没变时不改 DOM）。
 * 两种类名写法（正极性 `beat-live` / 反极性 `idle`）都写，供调用方任选其一做样式（draft §2.8
 * 明确不裁定哪种是唯一标准）。
 */
export function attachBeatSync(
  el: HTMLElement,
  getSource: () => BeatSyncSource | null,
  scheduler: BeatSyncScheduler = defaultScheduler(),
  options: BeatSyncOptions = {},
): BeatSyncHandle {
  registerBeatFrameProperties(options.registry === undefined ? globalRegistry() : options.registry)
  const frameTarget = options.frameTarget ?? (() => el)
  let handle: number | null = null

  function tick(nowMs: number): void {
    const frame = resolveBeatSyncFrame(getSource(), nowMs)
    const target = frameTarget()
    if (target) {
      target.style.setProperty('--beat-phase', frame.phase.toFixed(4))
      // 见 `beatPulse` 头注释：消费方的 CSS 必须读这个值而不是自起一条 `animation`，否则会与真实
      // 相位脱钩（核实方证伪 #3）。
      target.style.setProperty('--beat-pulse', beatPulse(frame.phase).toFixed(4))
    }
    // 拍长变了才写。比的是节点上现有的行内值（读行内声明不触发样式计算），不是上次写的值：
    // 设置抽屉根节点有动态 `style={…}`，Svelte 改它时会整串重写 style 属性，把这里写过的值冲掉，下一帧要能补回来。
    const length = `${frame.beatLength}ms`
    if (el.style.getPropertyValue('--beat-length') !== length) el.style.setProperty('--beat-length', length)
    el.classList.toggle('beat-live', frame.active)
    el.classList.toggle('idle', !frame.active)
    el.classList.toggle('kiai', frame.kiai)
    handle = scheduler.request(tick)
  }

  handle = scheduler.request(tick)

  return {
    detach(): void {
      if (handle !== null) scheduler.cancel(handle)
      handle = null
    },
  }
}
