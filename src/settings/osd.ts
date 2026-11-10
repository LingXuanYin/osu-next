// 32b 号票：设置变更提示（OSD）——官方 `osu.Game/Overlays/OSD/OnScreenDisplay.cs` +
// `TrackedSettingToast.cs`（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）：任意一个在
// `OsuConfigManager.CreateTrackedSettings()` 白名单里的设置改变时，弹一条 toast 提示。本仓白名单
// 的本地等价物是 `TRACKED_SETTING_KEYS`（`schema.ts` 头注释"已核对源码"），本文件订阅这份列表里
// 每一个键的变更。
//
// 38f 第一阶段（DEBTS D147、D303 的提示条部分）：
//   · 通道是单槽：同一时刻只有一条，新的替换旧的，不论是哪一个设置（OnScreenDisplay.cs:92-96 `box.Child = toast`）。
//   · 时序：最后一次 show 之后保持 500 ms，再 1500 ms 淡出（:103-123）。状态机给出 shown / fading / hidden，界面第二阶段接。
//   · 按值去重：官方 `TrackedSetting` 只在 ValueChanged 时触发、启动时不触发（framework TrackedSetting.cs:37-42）；
//     本仓 store 的写入对同值也会通知，所以这里自己比对。
//   · 快捷键提示：官方 ExtraText（OsuConfigManager.cs:258-285 的 shortcut），按 keybinds 的当前绑定现算。
//   · 输出端：仍进通知托盘，用固定 id 让托盘里只有一条（`pushInfo` 的 id 选项，notifications.ts:336-347 原地替换）。
//     32b 的 spec 依赖托盘里的 "FPS 表" 文字（tests/32b-settings-reach-game.spec.ts:303-305），所以输出端不换。
//
// 38f 不改 App.svelte：`startTrackedSettingToasts()` 的签名与调用方式不变。

import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS, type SettingKey, type SettingDefinition } from './schema.ts'
import { getSetting, subscribeSetting } from './store.ts'
import { pushInfo } from '../shell/notifications.ts'
import { resolveGlobalBindings, type GlobalCategory, type GlobalShortcutOverrides, type Slot } from './keybinds.ts'
import { formatSlot } from './keybindEditorLogic.ts'

/** 人类可读的展示名——只用于 toast 文案，不参与任何存储/逻辑判定，因此不违反
 *  「设置键一律经常量访问」（那条约束管的是访问设置*值*的字符串键，不是展示文案）。 */
const DISPLAY_NAMES: Partial<Record<SettingKey, string>> = {
  volumeMaster: '主音量',
  volumeMusic: '音乐音量',
  volumeEffect: '音效音量',
  volumeInactive: '失焦音量',
  fpsMeterEnabled: 'FPS 表',
  mouseButtonsEnabledInGameplay: '游玩中鼠标按键',
  hudVisibilityMode: 'HUD 可见性',
  gameplayLeaderboardEnabled: '游玩排行榜',
  frameSync: '帧率上限',
}

/** 枚举型设置值的展示文案——与设置页下拉框（`SettingsScreen.svelte` 的
 *  `settings-hud-visibility-mode`）的 `<option>` 文案保持一致，避免原始英文枚举值泄漏给玩家。 */
const ENUM_VALUE_LABELS: Partial<Record<SettingKey, Record<string, string>>> = {
  hudVisibilityMode: {
    always: '总是显示',
    hideDuringGameplay: '游玩中隐藏',
    never: '从不显示',
  },
  // 帧率上限五档（官方 `FrameSync.cs:11-26`），与设置页 `settings-frame-limit-select` 的 option 文案一致。
  frameSync: {
    vsync: '垂直同步',
    limit2x: '2 倍刷新率',
    limit4x: '4 倍刷新率',
    limit8x: '8 倍刷新率',
    unlimited: '基本不限制',
  },
}

/** 追踪集里有单个快捷键动作的设置（官方 shortcut = LookupKeyBindings(同名动作)，OsuConfigManager.cs:258-275）。 */
const SHORTCUT_ACTIONS: Partial<Record<SettingKey, { readonly category: GlobalCategory; readonly action: string }>> = {
  fpsMeterEnabled: { category: 'general', action: 'toggleFpsDisplay' },
  mouseButtonsEnabledInGameplay: { category: 'general', action: 'toggleGameplayMouseButtons' },
  gameplayLeaderboardEnabled: { category: 'inGame', action: 'toggleInGameLeaderboard' },
}

function formatValue(key: SettingKey, value: unknown): string {
  if (typeof value === 'boolean') return value ? '开' : '关'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : (value * 100).toFixed(0) + '%'
  const enumLabels = ENUM_VALUE_LABELS[key]
  if (enumLabels && typeof value === 'string' && value in enumLabels) return enumLabels[value]!
  return String(value)
}

/** 一个动作当前的绑定文字（多个槽位用 " / " 连接，空槽跳过）；没有绑定返回空串。 */
function bindingText(overrides: GlobalShortcutOverrides, category: GlobalCategory, action: string): string {
  const slots: readonly Slot[] = resolveGlobalBindings(category, overrides).get(action) ?? []
  return slots
    .filter((slot): slot is NonNullable<Slot> => slot !== null)
    .map((slot) => formatSlot(slot))
    .join(' / ')
}

/** 追踪集某个设置的快捷键提示（按当前绑定现算，改键后随之变）。入参是 schema 里的定义对象，不是字符串键。 */
export function shortcutFor(def: SettingDefinition<unknown>, overrides: GlobalShortcutOverrides): string {
  const key = def.key as SettingKey
  if (key === SETTINGS_SCHEMA.hudVisibilityMode.key) {
    const toggle = bindingText(overrides, 'inGame', 'toggleInGameInterface')
    const hold = bindingText(overrides, 'inGame', 'holdForHud')
    const parts: string[] = []
    if (toggle !== '') parts.push(`切换界面：${toggle}`)
    if (hold !== '') parts.push(`按住显示：${hold}`)
    return parts.join(' · ')
  }
  const ref = SHORTCUT_ACTIONS[key]
  return ref ? bindingText(overrides, ref.category, ref.action) : ''
}

/** 一条提示的内容（展示名、值、快捷键提示）。 */
export interface OsdToast {
  readonly description: string
  readonly value: string
  readonly shortcut: string
}

/** 追踪集某个设置改成 `value` 时的提示内容（纯函数）。入参是 schema 里的定义对象。 */
export function describeTrackedSetting(def: SettingDefinition<unknown>, value: unknown, overrides: GlobalShortcutOverrides): OsdToast {
  const key = def.key as SettingKey
  return {
    description: DISPLAY_NAMES[key] ?? key,
    value: formatValue(key, value),
    shortcut: shortcutFor(def, overrides),
  }
}

/** 官方 OnScreenDisplay.DisplayTemporarily 的时序（OnScreenDisplay.cs:103-123）。 */
export const OSD_HOLD_MS = 500
export const OSD_FADE_MS = 1500

export type OsdPhase = 'hidden' | 'shown' | 'fading'

export interface OsdChannel {
  /** 替换当前的提示（单槽），并重新计时。 */
  show(toast: OsdToast, nowMs: number): void
  phase(nowMs: number): OsdPhase
  /** 当前应显示的提示；已经淡出完毕返回 null。 */
  current(nowMs: number): OsdToast | null
}

export function createOsdChannel(): OsdChannel {
  let toast: OsdToast | null = null
  let shownAtMs = 0
  function phaseAt(nowMs: number): OsdPhase {
    if (toast === null) return 'hidden'
    const elapsed = nowMs - shownAtMs
    if (elapsed < OSD_HOLD_MS) return 'shown'
    if (elapsed < OSD_HOLD_MS + OSD_FADE_MS) return 'fading'
    return 'hidden'
  }
  return {
    show(next, nowMs) {
      toast = next
      shownAtMs = nowMs
    },
    phase: phaseAt,
    current(nowMs) {
      return phaseAt(nowMs) === 'hidden' ? null : toast
    },
  }
}

/** 应用级的单槽通道（界面第二阶段读它）。 */
export const osdChannel: OsdChannel = createOsdChannel()

/** 托盘里这条提示的固定 id：同一个通道只占托盘里的一条。 */
const OSD_NOTIFICATION_ID = 'settings-osd'
/** 托盘里的收起时长（现状，保持 3000 ms）。 */
const TRAY_AUTO_DISMISS_MS = 3000

export interface TrackedSettingToastsHandle {
  detach(): void
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/** 只应该被应用启动壳层（`App.svelte`）调用一次——与 `audioSettingsBridge.ts` 同一惯例，
 *  不做单例守卫，理由同该文件头注释（测试需要能反复 `start`/`detach`）。 */
export function startTrackedSettingToasts(): TrackedSettingToastsHandle {
  const unsubscribers = TRACKED_SETTING_KEYS.map((key) => {
    // 遍历 `TRACKED_SETTING_KEYS`（`SettingKey` 的一个子集数组）时，`SETTINGS_SCHEMA[key]` 的类型
    // 是"每个具体键各自的 `SettingDefinition<T>`"组成的联合，TS 没法把它收窄回某个单一的 `T`——
    // 这里的消费者本就不关心具体类型（`formatValue` 接受 `unknown`），显式转成
    // `SettingDefinition<unknown>` 是唯一正确的写法，不是绕过类型检查。
    const def = SETTINGS_SCHEMA[key] as SettingDefinition<unknown>
    // 官方 TrackedSetting 不在启动时触发：先记下当前值，之后只对真正的变化出提示。
    let last: unknown = getSetting(def)
    return subscribeSetting(def, (value) => {
      if (value === last) return
      last = value
      const toast = describeTrackedSetting(def, value, getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
      osdChannel.show(toast, nowMs())
      pushInfo(`${toast.description}：${toast.value}`, { id: OSD_NOTIFICATION_ID, autoDismissMs: TRAY_AUTO_DISMISS_MS })
    })
  })
  return {
    detach(): void {
      for (const unsub of unsubscribers) unsub()
    },
  }
}
