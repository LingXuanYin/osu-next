// 38f：音量控制的逻辑层（纯函数 + 不依赖 DOM 的小状态机；界面在 `VolumeOverlay.svelte`）。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`；框架 `pinned-framework-2026.629.0`）：
//   · 条本身 `osu.Game/Overlays/Volume/VolumeMeter.cs`：范围与精度 `:41`；`adjust_step` `:311`；
//     加速 `:319-326`、`:359-368`（150 ms 复位、乘子 1.8、上限 5）；非精确步 `:384`；精确步累加 `:372-381`；
//     显示取整与 "MAX" `:262-269`；拖动 `:339-355`（除数 200，累计到 0.01 才动）；条上滚轮 `:388-392`；悬停选中 `:394-404`。
//   · 写入取整：框架 `osu.Framework/Bindables/BindableNumber.cs:75-90`（先夹到 [0,1]，再十进制 ToEven 取整到精度）。
//     精度判断：框架 `osu.Framework/Utils/Precision.cs:59`（AlmostBigger，DOUBLE_EPSILON = 1e-7）。
//   · 浮层 `osu.Game/Overlays/VolumeOverlay.cs`：条顺序 `:70-83`；动作分发 `:96-136`（隐藏时的音量键只出浮层、
//     不改音量 `:100-112`；条切换在非可见时不做事 `:114-125`；静音动作先 Show `:130-133`）；
//     Show / PopIn / PopOut `:144-167`；自动收起 1000 ms `:188-198`；鼠标移动与悬停进出都会重排 `:169-186`。
//   · 静音 `osu.Game/Overlays/Volume/MasterVolumeMeter.cs:32-38`：官方是输出端乘 0，存储值不变，不持久化
//     （`VolumeOverlay.cs:29` 的 `IsMuted` 没有配置键）。本仓同一形状（审查裁定 3）：控制器只通知输出端
//     （`MuteOutputPort`，生产是音频桥的 `setOutputMuted`），不写 `volumeMaster`。
//   · 浏览器滚轮 → 官方 `ScrollDelta.Y` / `IsPrecise`：见 `wheelScrollDelta`。
//
// 读写音量只经 `VolumeBusPort`（生产上是 `settingsVolumeBus()`，即本仓的四个音量设置项），不另存一份音量。

import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { shouldAllowGameplayScroll } from '../mods/gameplayScrollWheelHandling.ts'
import { setOutputMuted } from '../audio/audioSettingsBridge.ts'

// ---------------------------------------------------------------------------------------------
// 常数（官方值，见文件头）
// ---------------------------------------------------------------------------------------------

export const VOLUME_MIN = 0
export const VOLUME_MAX = 1
/** VolumeMeter.cs:41 `Precision = 0.01`。 */
export const VOLUME_PRECISION = 0.01
/** VolumeMeter.cs:311 `adjust_step`。 */
export const ADJUST_STEP = 0.01
/** VolumeMeter.cs:321 `max_acceleration`。 */
export const MAX_ACCELERATION = 5
/** VolumeMeter.cs:322 `acceleration_multiplier`。 */
export const ACCELERATION_MULTIPLIER = 1.8
/** VolumeMeter.cs:355 `AddDelayed(resetAcceleration, 150)`。 */
export const ACCELERATION_RESET_MS = 150
/** VolumeOverlay.cs:193 `Delay(1000)`。 */
export const OVERLAY_HIDE_DELAY_MS = 1000
/** VolumeMeter.cs:267 `displayVolume >= 0.995f` 显示 "MAX"。 */
export const MAX_DISPLAY_THRESHOLD = 0.995

/** Precision.AlmostBigger 的默认容差（框架 Precision.cs:59 使用 DOUBLE_EPSILON）。 */
const DOUBLE_EPSILON = 1e-7

// ---------------------------------------------------------------------------------------------
// 条与取整
// ---------------------------------------------------------------------------------------------

export type VolumeMeterId = 'master' | 'music' | 'effect' | 'hitsound'

/** 官方浮层里条的顺序（垂直，循环切换）。latest-20261126 `VolumeOverlay.cs:77-80`：Master / Music / Effect / Hitsound（pinned `:70-83` 是 Effect / Master / Music）。 */
export const VOLUME_METER_ORDER: readonly VolumeMeterId[] = ['master', 'music', 'effect', 'hitsound']

/** 十进制 ToEven 取整（C# `Math.Round` 的默认语义）：恰好在中点时取偶数。 */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x)
  const frac = x - floor
  if (frac < 0.5) return floor
  if (frac > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/**
 * 官方 BindableNumber 的写入规则（框架 BindableNumber.cs:75-90）：先夹到 [0,1]，再取到 0.01 的整数倍。
 * 非有限值（NaN、无穷）按 0 处理，不写进设置。
 */
export function quantizeVolume(value: number): number {
  if (!Number.isFinite(value)) return VOLUME_MIN
  const clamped = Math.min(VOLUME_MAX, Math.max(VOLUME_MIN, value))
  // 先乘 100 并截掉二进制噪声再取整：0.615 × 100 应是 61.5（ToEven 得 62），不是 61.4999…（得 61）。
  const steps = roundHalfEven(Number((clamped * 100).toPrecision(12)))
  return steps / 100
}

/** VolumeMeter.cs:262 `(int)Math.Round(displayVolume * 100)`。 */
export function displayPercent(volume: number): number {
  return roundHalfEven(volume * 100)
}

/** VolumeMeter.cs:267-269：到 0.995 显示 "MAX"，否则显示整数百分比。 */
export function displayText(volume: number): string {
  return volume >= MAX_DISPLAY_THRESHOLD ? 'MAX' : String(displayPercent(volume))
}

// ---------------------------------------------------------------------------------------------
// 加速与步长（VolumeMeter.adjust）
// ---------------------------------------------------------------------------------------------

export interface AccelerationState {
  /** 当前乘子（下一次调节前用的值）。 */
  readonly modifier: number
  /** 上一次有效调节的时刻；`null` 表示还没调过。 */
  readonly lastAdjustAtMs: number | null
  /** 精确步（触摸板）的累加器，官方 `scrollAccumulation`；不随加速复位清零（官方同样不清）。 */
  readonly scrollAccumulation: number
}

export const INITIAL_ACCELERATION: AccelerationState = { modifier: 1, lastAdjustAtMs: null, scrollAccumulation: 0 }

export interface AdjustResult {
  readonly volume: number
  readonly acceleration: AccelerationState
}

function almostBigger(value1: number, value2: number): boolean {
  return value1 > value2 - DOUBLE_EPSILON
}

/**
 * 官方 `VolumeMeter.adjust(delta, isPrecise)`（VolumeMeter.cs:357-385）的一步。
 *
 * - `delta` 带符号：Increase 为正，Decrease 为负（官方 `Decrease` 是 `adjust(-amount)`）；`delta === 0` 直接返回，
 *   且不重排复位计时（官方 :359-360 在重排之前返回）。
 * - 复位：距上一次有效调节 ≥ 150 ms，本次乘子从 1 开始（官方的复位计时器在 150 ms 后触发；
 *   源码没有定义"恰好 150 ms"的先后，这里取 ≥ 为复位，边界写进单测）。
 * - 非精确（键盘、鼠标滚轮）：`Volume += sign(d) × max(0.01, |d × 0.01|)`，`d = delta × 乘子`（:384）。
 * - 精确（触摸板）：`acc += d × 0.01`；只要 |acc| 超过一个精度单位就走一步，并把 acc 向 0 收一步（:372-381）。
 * - 乘子随每次调节变为 `min(5, 乘子 × 1.8)`（:367-368）。
 */
export function adjustVolume(volume: number, acc: AccelerationState, delta: number, isPrecise: boolean, nowMs: number): AdjustResult {
  if (delta === 0 || !Number.isFinite(delta)) return { volume, acceleration: acc }

  const resetDue = acc.lastAdjustAtMs !== null && nowMs - acc.lastAdjustAtMs >= ACCELERATION_RESET_MS
  const modifier = resetDue ? 1 : acc.modifier
  const d = delta * modifier

  let nextVolume = quantizeVolume(volume)
  let scrollAccumulation = acc.scrollAccumulation
  if (isPrecise) {
    scrollAccumulation += d * ADJUST_STEP
    while (almostBigger(Math.abs(scrollAccumulation), VOLUME_PRECISION)) {
      nextVolume = quantizeVolume(nextVolume + Math.sign(scrollAccumulation) * VOLUME_PRECISION)
      scrollAccumulation =
        scrollAccumulation < 0
          ? Math.min(0, scrollAccumulation + VOLUME_PRECISION)
          : Math.max(0, scrollAccumulation - VOLUME_PRECISION)
    }
  } else {
    nextVolume = quantizeVolume(nextVolume + Math.sign(d) * Math.max(VOLUME_PRECISION, Math.abs(d * ADJUST_STEP)))
  }

  return {
    volume: nextVolume,
    acceleration: {
      modifier: Math.min(MAX_ACCELERATION, modifier * ACCELERATION_MULTIPLIER),
      lastAdjustAtMs: nowMs,
      scrollAccumulation,
    },
  }
}

// ---------------------------------------------------------------------------------------------
// 滚轮判断（GlobalScrollAdjustsVolume + 各屏的挂载与过滤）
// ---------------------------------------------------------------------------------------------

/** 本仓的屏幕种类（对应 App.svelte 的 `Screen`，`play` 按相位拆成 loader / playing）。 */
export type WheelScreen = 'intro' | 'menu' | 'select' | 'loader' | 'playing' | 'results'

export interface WheelInput {
  readonly screen: WheelScreen
  readonly altKey: boolean
  /** 游玩中的暂停态（官方 `gameplayClock.IsPaused`）；只对 `playing` 有意义。 */
  readonly isPaused: boolean
  /** `gameplayScrollLocksVolume`（真 = 锁定，镜像官方 `MouseDisableWheel`）；只对 `playing` 有意义。 */
  readonly locksVolume: boolean
  /** 官方 `ScrollDelta.Y`：一格滚轮约为 ±1；调用方负责把浏览器的 deltaY 换算成同一量纲。 */
  readonly scrollDeltaY: number
  /** 官方 `IsPrecise`（触摸板）。 */
  readonly isPrecise: boolean
}

export type WheelDecision =
  | { readonly adjust: false }
  | { readonly adjust: true; readonly delta: number; readonly isPrecise: boolean }

/**
 * 这次滚轮事件是否调音量，调多少（官方 `GlobalScrollAdjustsVolume.OnScroll`，GlobalScrollAdjustsVolume.cs:28-36）。
 *
 * - `scrollDeltaY === 0` 不调。
 * - 挂载了 `GlobalScrollAdjustsVolume` 的屏（官方：MainMenu.cs:144、IntroScreen.cs:187、PlayerLoader.cs:212）：调。
 * - 选歌页（SongSelect.cs:181）：只收 Alt+滚轮，纯滚轮归列表（OsuScrollContainer.cs:60-67）。
 * - 结算页：同选歌页，只收 Alt+滚轮。照 `latest-20261126`：屏上不再挂 `GlobalScrollAdjustsVolume`，Alt+滚轮由 `OsuGame.cs:1165` 的全局节点收，
 *   纯滚轮由 `VerticalScrollContainer.OnScroll`（`ResultsScreen.cs:528`）整块收下，音量不动。
 *   pinned-b11b274d 里：屏幕自己的 `OnScroll`（`:524-531`）非 Alt 一律收下，统计面板自带的滚动容器（`StatisticsPanel.cs:145`）有内容就收滚轮；
 *   但如果没有统计面板那一支（本仓照 latest 做，面板没有自己的滚动容器，见 `Results.svelte` 的 10a2 注释），排在它之下的 `GlobalScrollAdjustsVolume`（`:125`）
 *   仍可能接到纯滚轮去调音量。pinned 在这里留有缺口，latest 没有；我们取 latest（`ResultsScreen.cs:528`）。
 *   所以结算页上无论指针在统计图、成绩面板还是别处，纯滚轮都不调音量，Alt+滚轮调。
 */
export function decideWheelVolume(input: WheelInput): WheelDecision {
  const no: WheelDecision = { adjust: false }
  if (input.scrollDeltaY === 0) return no
  const yes: WheelDecision = { adjust: true, delta: input.scrollDeltaY, isPrecise: input.isPrecise }
  switch (input.screen) {
    case 'intro':
    case 'menu':
    case 'loader':
      return yes
    case 'select':
    case 'results':
      return input.altKey ? yes : no
    case 'playing':
      return shouldAllowGameplayScroll(input.locksVolume, input.isPaused, input.altKey) ? yes : no
  }
  return no
}

/**
 * 全局 Alt+滚轮（官方 `ScrollAdjustsVolume(requireAltPressed: true)`，`OsuGame.cs` 里挂在整个游戏之上，ppy/osu PR 38956）：
 * 要按着 Alt，且没有 Ctrl / Shift / Super（Meta）。满足时在**任何屏幕、含浮层**上都调音量，不看各屏自己的规则；
 * 指针下有 `IBlockGlobalAltScrollVolume` 的实现者时不调（本仓以元素属性 `data-block-alt-scroll-volume` 标记，官方实现者：
 * `KeyBindingRow` 与编辑器的 `ZoomableScrollContainer`，本仓没有编辑器）。
 */
export function isGlobalAltScroll(e: { readonly altKey: boolean; readonly ctrlKey: boolean; readonly shiftKey: boolean; readonly metaKey: boolean }): boolean {
  return e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey
}

/** 标记「悬停在它上面时不要全局 Alt+滚轮调音量」的元素属性（官方 `IBlockGlobalAltScrollVolume`，`osu.Game/Input/IBlockGlobalAltScrollVolume.cs`）。 */
export const BLOCK_ALT_SCROLL_VOLUME_ATTRIBUTE = 'data-block-alt-scroll-volume'

/** 一格滚轮在浏览器里的像素量：Chromium 在 Windows 上给 100（缩放系数下偏离，如 80、125），Playwright 的 `page.mouse.wheel` 照给的值；见 `wheelScrollDelta`。 */
export const WHEEL_NOTCH_PIXELS = 100
/** 像素模式下小于这个量的事件当触摸板（精确滚动）；一格的量不会比它小（缩放 125% 的 80 也在它之上）。 */
const PRECISE_PIXEL_LIMIT = 50
/** Firefox 的行模式一格是 3 行。 */
const WHEEL_NOTCH_LINES = 3

/**
 * 浏览器 `WheelEvent` 的 `deltaY`、`deltaMode` → 官方 `ScrollDelta.Y`（向上滚为正，一格 ±1）与 `IsPrecise`。
 *
 * 官方的输入是 SDL 的滚轮：鼠标一格 = ±1、非精确；触摸板给小数、`IsPrecise` 为真（`VolumeMeter.OnScroll :388-392` 原样传给 `adjust`）。
 * 浏览器侧：
 *   · `deltaMode` 0（像素，Chromium）：`|deltaY| < 50` 当触摸板，精确，`-deltaY / 100`；否则当鼠标，非精确，
 *     折成整数格 `max(1, round(|deltaY| / 100))`（一个事件里可能并着几格；一格 120 的 Playwright 与 Windows 原生也折成 1）。
 *   · `deltaMode` 1（行，Firefox）：一格 3 行，同样折整数格。
 *   · `deltaMode` 2（页）：按一格。
 * 本机实测见 `.tmp/38f/` 下的探针记录（Playwright 给什么就是什么）；真实鼠标的每格像素数是推断，不是本机量到的。
 */
export function wheelScrollDelta(deltaY: number, deltaMode: number): { scrollDeltaY: number; isPrecise: boolean } {
  if (!Number.isFinite(deltaY) || deltaY === 0) return { scrollDeltaY: 0, isPrecise: false }
  const sign = deltaY < 0 ? 1 : -1
  const magnitude = Math.abs(deltaY)
  if (deltaMode === 1) return { scrollDeltaY: sign * Math.max(1, Math.round(magnitude / WHEEL_NOTCH_LINES)), isPrecise: false }
  if (deltaMode === 2) return { scrollDeltaY: sign * Math.max(1, Math.round(magnitude)), isPrecise: false }
  if (magnitude < PRECISE_PIXEL_LIMIT) return { scrollDeltaY: sign * (magnitude / WHEEL_NOTCH_PIXELS), isPrecise: true }
  return { scrollDeltaY: sign * Math.max(1, Math.round(magnitude / WHEEL_NOTCH_PIXELS)), isPrecise: false }
}

// ---------------------------------------------------------------------------------------------
// 音量总线端口与生产适配器
// ---------------------------------------------------------------------------------------------

/** 读写四条音量的端口。生产用 `settingsVolumeBus()`；单测注入假实现。 */
export interface VolumeBusPort {
  read(meter: VolumeMeterId): number
  write(meter: VolumeMeterId, value: number): void
}

const BUS_DEFINITION = {
  master: SETTINGS_SCHEMA.volumeMaster,
  music: SETTINGS_SCHEMA.volumeMusic,
  effect: SETTINGS_SCHEMA.volumeEffect,
  hitsound: SETTINGS_SCHEMA.volumeHitsound,
} as const

/** 生产端口：直接读写本仓的 `volumeMaster` / `volumeMusic` / `volumeEffect` / `volumeHitsound` 设置项（不另存一份）。 */
export function settingsVolumeBus(): VolumeBusPort {
  return {
    read(meter) {
      return getSetting(BUS_DEFINITION[meter])
    },
    write(meter, value) {
      setSetting(BUS_DEFINITION[meter], value)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// 静音输出端：音频桥的乘 0（`audioSettingsBridge.ts` 的 `setOutputMuted`）
// ---------------------------------------------------------------------------------------------

/** 静音的输出端（官方 `audio.AddAdjustment(Volume, muteAdjustment)`，MasterVolumeMeter.cs:32-38）。生产用 `audioMuteOutput`。 */
export interface MuteOutputPort {
  setMuted(muted: boolean): void
}

/** 生产输出端：音频桥的模块级静音标记。 */
export const audioMuteOutput: MuteOutputPort = { setMuted: setOutputMuted }

// ---------------------------------------------------------------------------------------------
// 控制器：浮层状态 + 条切换 + 静音（VolumeOverlay / MasterVolumeMeter 的等价物）
// ---------------------------------------------------------------------------------------------

/** 与 VolumeOverlay.Adjust / ToggleMute 对应的动作（OsuGame.OnPressed 调它们，OsuGame.cs:1592-1609）。 */
export type VolumeAction = 'increaseVolume' | 'decreaseVolume' | 'previousVolumeMeter' | 'nextVolumeMeter' | 'toggleMute'

export interface VolumeOverlayState {
  /** 官方 `State == Visible`。淡入淡出的过渡是界面的事。 */
  readonly visible: boolean
  readonly selected: VolumeMeterId
  /** 计划收起的时刻（毫秒，与 `nowMs` 同一时钟）；`null` 表示没有计划。 */
  readonly hideAtMs: number | null
  readonly hovered: boolean
}

export interface VolumeController {
  overlay(): VolumeOverlayState
  muted(): boolean
  /** 某条当前的音量（直接读端口；静音不改它）。 */
  volumeOf(meter: VolumeMeterId): number
  /** 键盘动作（官方 VolumeOverlay.Adjust 的分支）。返回是否被处理（官方的 true / false）。 */
  handleAction(action: VolumeAction, isPrecise: boolean, nowMs: number): boolean
  /** 滚轮（官方 GlobalScrollAdjustsVolume.OnScroll → VolumeOverlay.Adjust(IncreaseVolume, deltaY, precise)）。 */
  adjustFromWheel(scrollDeltaY: number, isPrecise: boolean, nowMs: number): boolean
  /** 鼠标悬停到某条（官方 VolumeMeter.OnHover / OnMouseMove：自己 Selected，同组其余 NotSelected）。 */
  selectMeter(meter: VolumeMeterId): void
  /** 条上的滚轮（官方 VolumeMeter.OnScroll :388-392：调这一条，不看浮层选中哪条）。 */
  adjustMeterFromWheel(meter: VolumeMeterId, scrollDeltaY: number, isPrecise: boolean, nowMs: number): boolean
  /** 拖动开始（官方 OnDragStart :339-343：累加清零）；随后的 `dragBy` 含这一次拖动的首个位移。 */
  dragStart(meter: VolumeMeterId): void
  /**
   * 拖动位移（官方 adjustFromDrag :345-355）：`deltaY` 为指针向下的位移，单位是**外层单位**（官方的拖动位移在浮层的本地坐标里，
   * 浮层随外层 `ScalingContainer(Everything)` 缩放；1024×768 下 1 单位 = 1 CSS 像素）。屏幕上的 CSS 像素位移由调用方除以 `--s1` 换算后再交进来。
   */
  dragBy(meter: VolumeMeterId, deltaY: number, nowMs: number): void
  mouseMoved(nowMs: number): void
  hoverEnter(nowMs: number): void
  hoverLeave(nowMs: number): void
  /** 到点就收起（官方 Delay(1000) 的回调：未悬停则 Hide）。界面定时调用。 */
  tick(nowMs: number): void
  /** 端口里某条音量被外部改动（设置滑条、其它代码）时调用：官方 VolumeOverlay.cs:86-92 的 ValueChanged 订阅。 */
  observeBus(meter: VolumeMeterId, rawValue: number, nowMs: number): void
  /** 订阅状态变化（界面在回调里重读 `overlay()`、`volumeOf()`、`muted()`）。返回取消订阅。 */
  subscribe(listener: () => void): () => void
}

/** 官方 `mouse_drag_divisor`（VolumeMeter.cs:347）：拖动 200 个外层单位 = 满量程（单位见 `dragBy`）。 */
export const MOUSE_DRAG_DIVISOR = 200

export function createVolumeController(port: VolumeBusPort, muteOutput: MuteOutputPort = audioMuteOutput): VolumeController {
  let visible = false
  let selected: VolumeMeterId = 'master'
  let hideAtMs: number | null = null
  let hovered = false
  let muted = false
  /** 上一次看到（或写入）的端口原始值，用来挡掉 setSetting 对同值也会通知的情况。 */
  const lastSeen: Record<VolumeMeterId, number> = {
    master: port.read('master'),
    music: port.read('music'),
    effect: port.read('effect'),
    hitsound: port.read('hitsound'),
  }
  let acc: Record<VolumeMeterId, AccelerationState> = {
    master: INITIAL_ACCELERATION,
    music: INITIAL_ACCELERATION,
    effect: INITIAL_ACCELERATION,
    hitsound: INITIAL_ACCELERATION,
  }
  const dragAccumulation: Record<VolumeMeterId, number> = { master: 0, music: 0, effect: 0, hitsound: 0 }
  const listeners = new Set<() => void>()

  function notify(): void {
    for (const listener of listeners) listener()
  }

  function schedulePopOut(nowMs: number): void {
    hideAtMs = nowMs + OVERLAY_HIDE_DELAY_MS
  }

  /** 官方 Show()：隐藏时先选中 Master（FocusMasterVolume）；无论如何都重排收起（Show 的可见分支 / PopIn）。 */
  function show(nowMs: number): void {
    if (!visible) {
      selected = 'master'
      visible = true
    }
    schedulePopOut(nowMs)
  }

  function writeVolume(meter: VolumeMeterId, value: number, nowMs: number): void {
    const next = quantizeVolume(value)
    if (next === port.read(meter)) return
    lastSeen[meter] = next
    port.write(meter, next)
    // 官方 Volume 的 ValueChanged → Show()（VolumeOverlay.cs:86-92）。
    show(nowMs)
  }

  function adjustMeter(meter: VolumeMeterId, delta: number, isPrecise: boolean, nowMs: number): void {
    const result = adjustVolume(port.read(meter), acc[meter], delta, isPrecise, nowMs)
    acc = { ...acc, [meter]: result.acceleration }
    writeVolume(meter, result.volume, nowMs)
  }

  function cycle(from: VolumeMeterId, direction: 1 | -1): VolumeMeterId {
    const index = VOLUME_METER_ORDER.indexOf(from)
    const count = VOLUME_METER_ORDER.length
    return VOLUME_METER_ORDER[(index + direction + count) % count]!
  }

  function toggleMute(nowMs: number): void {
    muted = !muted
    muteOutput.setMuted(muted)
    // 官方 IsMuted 的 ValueChanged → Show()（MasterVolumeMeter.cs:50）。
    show(nowMs)
  }

  function handleAction(action: VolumeAction, isPrecise: boolean, nowMs: number): boolean {
    switch (action) {
      case 'increaseVolume':
      case 'decreaseVolume':
        // 官方 VolumeOverlay.cs:100-112：隐藏时只出浮层、不改音量，返回 true。
        if (!visible) {
          show(nowMs)
          return true
        }
        adjustMeter(selected, action === 'increaseVolume' ? 1 : -1, isPrecise, nowMs)
        return true
      case 'nextVolumeMeter':
      case 'previousVolumeMeter':
        // 官方 :114-125：非可见时不做事、返回 false。
        if (!visible) return false
        selected = cycle(selected, action === 'nextVolumeMeter' ? 1 : -1)
        show(nowMs)
        return true
      case 'toggleMute':
        // 官方 :130-133：先 Show，再切静音，返回 true。
        show(nowMs)
        toggleMute(nowMs)
        return true
    }
    return false
  }

  return {
    overlay(): VolumeOverlayState {
      return { visible, selected, hideAtMs, hovered }
    },

    muted(): boolean {
      return muted
    },

    volumeOf(meter) {
      return port.read(meter)
    },

    handleAction(action, isPrecise, nowMs) {
      const handled = handleAction(action, isPrecise, nowMs)
      notify()
      return handled
    },

    adjustFromWheel(scrollDeltaY, isPrecise, nowMs) {
      // 官方 GlobalScrollAdjustsVolume.cs:30-34：ScrollDelta.Y == 0 不处理；否则 Adjust(IncreaseVolume, deltaY, precise)。
      if (scrollDeltaY === 0) return false
      if (!visible) show(nowMs)
      else adjustMeter(selected, scrollDeltaY, isPrecise, nowMs)
      notify()
      return true
    },

    selectMeter(meter) {
      if (selected === meter) return
      selected = meter
      notify()
    },

    adjustMeterFromWheel(meter, scrollDeltaY, isPrecise, nowMs) {
      if (scrollDeltaY === 0) return false
      selected = meter
      adjustMeter(meter, scrollDeltaY, isPrecise, nowMs)
      notify()
      return true
    },

    dragStart(meter) {
      dragAccumulation[meter] = 0
    },

    dragBy(meter, deltaY, nowMs) {
      dragAccumulation[meter] += deltaY / MOUSE_DRAG_DIVISOR
      if (Math.abs(dragAccumulation[meter]) < VOLUME_PRECISION) return
      const amount = dragAccumulation[meter]
      dragAccumulation[meter] = 0
      writeVolume(meter, port.read(meter) - amount, nowMs)
      notify()
    },

    mouseMoved(nowMs) {
      // 官方 OnMouseMove（:169-173）无条件重排。
      schedulePopOut(nowMs)
      notify()
    },

    hoverEnter(nowMs) {
      hovered = true
      schedulePopOut(nowMs)
      notify()
    },

    hoverLeave(nowMs) {
      hovered = false
      schedulePopOut(nowMs)
      notify()
    },

    tick(nowMs) {
      if (hideAtMs === null || nowMs < hideAtMs) return
      hideAtMs = null
      // 官方 :193-197：到点时若未悬停才 Hide；悬停中不再重排，直到下一次重排事件。
      if (!hovered) visible = false
      notify()
    },

    observeBus(meter, rawValue, nowMs) {
      if (rawValue === lastSeen[meter]) return
      lastSeen[meter] = rawValue
      show(nowMs)
      notify()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * 把四条音量设置的变化转给控制器（官方 `VolumeOverlay.cs:86-92`：任一条的 `ValueChanged` 都 `Show()`，所以设置页的滑块也会让浮层出现）。
 * 控制器自己写设置时的回声由它的 `lastSeen` 挡掉。返回取消订阅。只应由壳层（`App.svelte`）调用一次。
 */
export function observeVolumeSettings(controller: VolumeController, now: () => number = () => performance.now()): () => void {
  const stops = VOLUME_METER_ORDER.map((meter) => subscribeSetting(BUS_DEFINITION[meter], (value) => controller.observeBus(meter, value, now())))
  return () => {
    for (const stop of stops) stop()
  }
}
