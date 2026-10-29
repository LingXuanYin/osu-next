// 38f 第一阶段：音量控制的逻辑层（纯函数 + 不依赖 DOM 的小状态机，界面第二阶段接）。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`；框架 `pinned-framework-2026.629.0`）：
//   · 条本身 `osu.Game/Overlays/Volume/VolumeMeter.cs`：范围与精度 `:41`；`adjust_step` `:311`；
//     加速 `:319-326`、`:359-368`（150 ms 复位、乘子 1.8、上限 5）；非精确步 `:384`；精确步累加 `:372-381`；
//     显示取整与 "MAX" `:262-269`。
//   · 写入取整：框架 `osu.Framework/Bindables/BindableNumber.cs:75-90`（先夹到 [0,1]，再十进制 ToEven 取整到精度）。
//     精度判断：框架 `osu.Framework/Utils/Precision.cs:59`（AlmostBigger，DOUBLE_EPSILON = 1e-7）。
//   · 浮层 `osu.Game/Overlays/VolumeOverlay.cs`：条顺序 `:70-83`；动作分发 `:96-136`（隐藏时的音量键只出浮层、
//     不改音量 `:100-112`；条切换在非可见时不做事 `:114-125`；静音动作先 Show `:130-133`）；
//     Show / PopIn / PopOut `:144-167`；自动收起 1000 ms `:188-198`；鼠标移动与悬停进出都会重排 `:169-186`。
//   · 静音 `osu.Game/Overlays/Volume/MasterVolumeMeter.cs:32-38`：官方是输出端乘 0，存储值不变，不持久化。
//     本仓没有静音，按裁定：把 `volumeMaster` 写 0，前值记在本模块；`src/audio/audioSettingsBridge.ts` 只读
//     `volumeMaster`，写 0 即输出为 0，桥不改。与官方的差异（报告里列出）：静音期间存储值是 0；
//     `volumeMaster` 持久化，静音中刷新页面前值丢失。
//
// 读写音量只经 `VolumeBusPort`（生产上是 `settingsVolumeBus()`，即本仓现有的三个设置项），不另存一份音量。

import { getSetting, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { shouldAllowGameplayScroll } from '../mods/gameplayScrollWheelHandling.ts'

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

export type VolumeMeterId = 'effect' | 'master' | 'music'

/** 官方浮层里条的顺序（垂直，循环切换）。VolumeOverlay.cs:70-83。 */
export const VOLUME_METER_ORDER: readonly VolumeMeterId[] = ['effect', 'master', 'music']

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
 * - 挂载了 `GlobalScrollAdjustsVolume` 的屏（官方：MainMenu.cs:144、IntroScreen.cs:187、PlayerLoader.cs:212、
 *   ResultsScreen.cs:125）：调。
 * - 选歌页（SongSelect.cs:181）：只收 Alt+滚轮，纯滚轮归列表（OsuScrollContainer.cs:60-67）。
 * - 游玩中：`shouldAllowGameplayScroll`（mods/gameplayScrollWheelHandling.ts，官方 GameplayScrollWheelHandling.cs:31-42）。
 *   游玩屏的步长本仓保留 Gameplay.svelte 的 0.05，不走这里的 delta（票面：游玩屏行为不变）。
 */
export function decideWheelVolume(input: WheelInput): WheelDecision {
  const no: WheelDecision = { adjust: false }
  if (input.scrollDeltaY === 0) return no
  const yes: WheelDecision = { adjust: true, delta: input.scrollDeltaY, isPrecise: input.isPrecise }
  switch (input.screen) {
    case 'intro':
    case 'menu':
    case 'loader':
    case 'results':
      return yes
    case 'select':
      return input.altKey ? yes : no
    case 'playing':
      return shouldAllowGameplayScroll(input.locksVolume, input.isPaused, input.altKey) ? yes : no
  }
  return no
}

// ---------------------------------------------------------------------------------------------
// 音量总线端口与生产适配器
// ---------------------------------------------------------------------------------------------

/** 读写三条音量的端口。生产用 `settingsVolumeBus()`；单测注入假实现。 */
export interface VolumeBusPort {
  read(meter: VolumeMeterId): number
  write(meter: VolumeMeterId, value: number): void
}

const BUS_DEFINITION = {
  effect: SETTINGS_SCHEMA.volumeEffect,
  master: SETTINGS_SCHEMA.volumeMaster,
  music: SETTINGS_SCHEMA.volumeMusic,
} as const

/** 生产端口：直接读写本仓的 `volumeEffect` / `volumeMaster` / `volumeMusic` 设置项（不另存一份）。 */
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
// 控制器：浮层状态 + 条切换 + 静音（VolumeOverlay / MasterVolumeMeter 的等价物）
// ---------------------------------------------------------------------------------------------

/** 与 VolumeOverlay.Adjust / ToggleMute 对应的动作（OsuGame.OnPressed 调它们，OsuGame.cs:1592-1609）。 */
export type VolumeAction = 'increaseVolume' | 'decreaseVolume' | 'previousVolumeMeter' | 'nextVolumeMeter' | 'toggleMute'

export interface VolumeOverlayState {
  /** 官方 `State == Visible`。淡入淡出的过渡是界面的事（第二阶段）。 */
  readonly visible: boolean
  readonly selected: VolumeMeterId
  /** 计划收起的时刻（毫秒，与 `nowMs` 同一时钟）；`null` 表示没有计划。 */
  readonly hideAtMs: number | null
  readonly hovered: boolean
}

export interface VolumeController {
  overlay(): VolumeOverlayState
  muted(): boolean
  /** 当前生效的音量：静音期间的 master 返回记住的前值，其余直接读端口。 */
  volumeOf(meter: VolumeMeterId): number
  /** 键盘动作（官方 VolumeOverlay.Adjust 的分支）。返回是否被处理（官方的 true / false）。 */
  handleAction(action: VolumeAction, isPrecise: boolean, nowMs: number): boolean
  /** 滚轮（官方 GlobalScrollAdjustsVolume.OnScroll → VolumeOverlay.Adjust(IncreaseVolume, deltaY, precise)）。 */
  adjustFromWheel(scrollDeltaY: number, isPrecise: boolean, nowMs: number): boolean
  mouseMoved(nowMs: number): void
  hoverEnter(nowMs: number): void
  hoverLeave(nowMs: number): void
  /** 到点就收起（官方 Delay(1000) 的回调：未悬停则 Hide）。界面每帧或定时调用。 */
  tick(nowMs: number): void
  /** 端口里某条音量被外部改动（设置滑条、其它代码）时调用：官方 VolumeOverlay.cs:86-92 的 ValueChanged 订阅。 */
  observeBus(meter: VolumeMeterId, rawValue: number, nowMs: number): void
}

export function createVolumeController(port: VolumeBusPort): VolumeController {
  let visible = false
  let selected: VolumeMeterId = 'master'
  let hideAtMs: number | null = null
  let hovered = false
  let muted = false
  let savedMaster: number | null = null
  /** 上一次看到（或写入）的端口原始值，用来挡掉 setSetting 对同值也会通知的情况。 */
  const lastSeen: Record<VolumeMeterId, number> = {
    effect: port.read('effect'),
    master: port.read('master'),
    music: port.read('music'),
  }
  let acc: Record<VolumeMeterId, AccelerationState> = {
    effect: INITIAL_ACCELERATION,
    master: INITIAL_ACCELERATION,
    music: INITIAL_ACCELERATION,
  }

  function volumeOf(meter: VolumeMeterId): number {
    if (meter === 'master' && muted && savedMaster !== null) return savedMaster
    return port.read(meter)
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
    if (next === volumeOf(meter)) return
    if (meter === 'master' && muted) {
      // 静音期间：官方的 Volume 照常变（输出仍被静音乘 0），这里是记住的前值。
      savedMaster = next
    } else {
      lastSeen[meter] = next
      port.write(meter, next)
    }
    // 官方 Volume 的 ValueChanged → Show()（VolumeOverlay.cs:86-92）。
    show(nowMs)
  }

  function adjustSelected(delta: number, isPrecise: boolean, nowMs: number): void {
    const meter = selected
    const result = adjustVolume(volumeOf(meter), acc[meter], delta, isPrecise, nowMs)
    acc = { ...acc, [meter]: result.acceleration }
    writeVolume(meter, result.volume, nowMs)
  }

  function cycle(from: VolumeMeterId, direction: 1 | -1): VolumeMeterId {
    const index = VOLUME_METER_ORDER.indexOf(from)
    const count = VOLUME_METER_ORDER.length
    return VOLUME_METER_ORDER[(index + direction + count) % count]!
  }

  function toggleMute(nowMs: number): void {
    if (!muted) {
      savedMaster = port.read('master')
      muted = true
      lastSeen.master = 0
      port.write('master', 0)
    } else {
      const restore = savedMaster ?? port.read('master')
      muted = false
      savedMaster = null
      lastSeen.master = restore
      port.write('master', restore)
    }
    // 官方 IsMuted 的 ValueChanged → Show()（MasterVolumeMeter.cs:50）。
    show(nowMs)
  }

  return {
    overlay(): VolumeOverlayState {
      return { visible, selected, hideAtMs, hovered }
    },

    muted(): boolean {
      return muted
    },

    volumeOf,

    handleAction(action, isPrecise, nowMs) {
      switch (action) {
        case 'increaseVolume':
        case 'decreaseVolume':
          // 官方 VolumeOverlay.cs:100-112：隐藏时只出浮层、不改音量，返回 true。
          if (!visible) {
            show(nowMs)
            return true
          }
          adjustSelected(action === 'increaseVolume' ? 1 : -1, isPrecise, nowMs)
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
    },

    adjustFromWheel(scrollDeltaY, isPrecise, nowMs) {
      // 官方 GlobalScrollAdjustsVolume.cs:30-34：ScrollDelta.Y == 0 不处理；否则 Adjust(IncreaseVolume, deltaY, precise)。
      if (scrollDeltaY === 0) return false
      if (!visible) {
        show(nowMs)
        return true
      }
      adjustSelected(scrollDeltaY, isPrecise, nowMs)
      return true
    },

    mouseMoved(nowMs) {
      // 官方 OnMouseMove（:169-173）无条件重排。
      schedulePopOut(nowMs)
    },

    hoverEnter(nowMs) {
      hovered = true
      schedulePopOut(nowMs)
    },

    hoverLeave(nowMs) {
      hovered = false
      schedulePopOut(nowMs)
    },

    tick(nowMs) {
      if (hideAtMs === null || nowMs < hideAtMs) return
      hideAtMs = null
      // 官方 :193-197：到点时若未悬停才 Hide；悬停中不再重排，直到下一次重排事件。
      if (!hovered) visible = false
    },

    observeBus(meter, rawValue, nowMs) {
      if (meter === 'master' && muted) {
        // 静音期间端口里的 master 应当是 0。非零的外部写入（设置滑条等）结束静音，以这个值为准。
        if (rawValue === 0) return
        muted = false
        savedMaster = null
        lastSeen.master = rawValue
        show(nowMs)
        return
      }
      if (rawValue === lastSeen[meter]) return
      lastSeen[meter] = rawValue
      show(nowMs)
    },
  }
}
