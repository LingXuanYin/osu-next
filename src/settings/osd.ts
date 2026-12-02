// 设置变更提示（OSD）——官方 `osu.Game/Overlays/OnScreenDisplay.cs`（提示条的容器与时序）+
// `osu.Game/Overlays/OSD/TrackedSettingToast.cs`、`Toast.cs`（提示条本身）（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）：
// 任意一个在 `OsuConfigManager.CreateTrackedSettings()` 白名单里的设置改变时，弹一条提示。本仓白名单
// 的本地等价物是 `TRACKED_SETTING_KEYS`（`schema.ts` 头注释"已核对源码"），本文件订阅这份列表里
// 每一个键的变更。
//
// 32b：补上这个缺口（`.scratch/rebuild/issues/32b-settings-reach-the-game.md` 现状表第 4 行）。
// 38f（DEBTS D147、D303 的提示条部分，审查裁定 6）：
//   · 通道是单槽：同一时刻只有一条，新的替换旧的，不论是哪一个设置（OnScreenDisplay.cs:92-96 `box.Child = toast`）。
//     官方 `displayTrackedSettingChange` 是 `Scheduler.AddOnce(Display, toast)`（:98）：同一帧里多次变更只留最后一条；
//     单槽的 `show` 同步覆盖，同一个事件循环里连改几次，界面渲染的就是最后那一条，等价。
//   · 独立的 OSD 通道，不进通知托盘（官方的 OSD 与通知面板是两个东西；通知是 `NotificationOverlay`）。界面是
//     `src/shell/OnScreenDisplay.svelte`，读本文件的 `osdChannel`。
//   · 时序：最后一次 show 之后保持 500 ms，再 1500 ms 淡出（:103-123）。
//   · 按值去重：官方 `TrackedSetting` 只在 ValueChanged 时触发、启动时不触发（framework TrackedSetting.cs:37-42）；
//     本仓 store 的写入对同值也会通知，所以这里自己比对。
//   · 快捷键提示：官方 ExtraText（OsuConfigManager.cs:258-285 的 shortcut），按 keybinds 的当前绑定现算；
//     帧率上限的 "Ctrl+F7" 是框架固定文字（FrameworkConfigManager.cs:62）。
//   · 灯：bool 一个灯、亮 = 真；enum 每个值一个灯、只亮当前值（TrackedSettingToast.cs:66-77）。
//   · 音乐热键的提示（`MusicActionToast`，MusicKeyBindingHandler.cs:83-97）走同一个通道：`describeMusicToast`。
//
// 声音（TrackedSettingToast.cs:93-131）：44 段 E 在 `osdSounds.ts`，由 `OnScreenDisplay.svelte` 在提示出现时播；音乐热键的提示（`silent`）没有声音。

import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS, type SettingKey, type SettingDefinition } from './schema.ts'
import { getSetting, subscribeSetting } from './store.ts'
import { resolveGlobalBindings, type GlobalCategory, type GlobalShortcutOverrides, type Slot } from './keybinds.ts'
import { formatSlot } from './keybindEditorLogic.ts'
import { actionDescription } from './actionDescriptions.ts'
import { MUSIC_TOAST_TEXT, MUSIC_TOAST_TITLE, type MusicAction, type MusicToast } from '../shell/musicHotkeys.ts'
import { scrollSpeedLabel } from '../modes/mania/scrollSpeed.ts'
import { t } from '../i18n/index.ts'
import type { Message } from '../i18n/core.ts'
import { SettingsScreenStrings as S } from '../i18n/strings/settingsScreen.ts'

/** 人类可读的展示名——只用于 toast 文案，不参与任何存储/逻辑判定，因此不违反
 *  「设置键一律经常量访问」（那条约束管的是访问设置*值*的字符串键，不是展示文案）。
 *  33 段 C：值是 `Message`，取词在 `describeTrackedSetting` 里（随界面语言走）。 */
const DISPLAY_NAMES: Partial<Record<SettingKey, Message>> = {
  volumeMaster: S.osdMasterVolume,
  volumeMusic: S.osdMusicVolume,
  volumeEffect: S.osdEffectVolume,
  volumeHitsound: S.osdHitsoundVolume,
  volumeInactive: S.osdInactiveVolume,
  fpsMeterEnabled: S.osdFps,
  mouseButtonsEnabledInGameplay: S.osdMouseButtons,
  hudVisibilityMode: S.osdHudVisibility,
  gameplayLeaderboardEnabled: S.osdGameplayLeaderboard,
  maniaScrollSpeed: S.osdManiaScrollSpeed,
  frameSync: S.osdFrameSync,
  currentSkinId: S.osdSkin, // 官方 SkinSettingsStrings.SkinSectionHeader（OsuConfigManager.cs:298 的 name）
}

/** 枚举型设置值的展示文案——与设置页下拉框（`SettingsScreen.svelte` 的
 *  `settings-hud-visibility-mode`）的 `<option>` 文案保持一致（同一批 `Message`，`strings/settingsScreen.ts`），避免原始英文枚举值泄漏给玩家。
 *  键的书写顺序就是枚举的声明顺序（灯的顺序用它）。 */
const ENUM_VALUE_LABELS: Partial<Record<SettingKey, Record<string, Message>>> = {
  hudVisibilityMode: {
    always: S.hudAlways,
    hideDuringGameplay: S.hudHideDuringGameplay,
    never: S.hudNever,
  },
  // 帧率上限五档（官方 `FrameSync.cs:11-26`），与设置页 `settings-frame-limit-select` 的 option 文案一致。
  frameSync: {
    vsync: S.frameSyncVsync,
    limit2x: S.frameSync2x,
    limit4x: S.frameSync4x,
    limit8x: S.frameSync8x,
    unlimited: S.frameSyncUnlimited,
  },
}

/** 追踪集里有单个快捷键动作的设置（官方 shortcut = LookupKeyBindings(同名动作)，OsuConfigManager.cs:258-275）。 */
const SHORTCUT_ACTIONS: Partial<Record<SettingKey, { readonly category: GlobalCategory; readonly action: string }>> = {
  fpsMeterEnabled: { category: 'general', action: 'toggleFpsDisplay' },
  mouseButtonsEnabledInGameplay: { category: 'general', action: 'toggleGameplayMouseButtons' },
  gameplayLeaderboardEnabled: { category: 'inGame', action: 'toggleInGameLeaderboard' },
}

/** 框架固定热键的提示文字（不进改键表）：`FrameworkConfigManager.cs:62` 的 shortcut。 */
const FIXED_SHORTCUTS: Partial<Record<SettingKey, string>> = {
  frameSync: 'Ctrl+F7',
}

function formatValue(key: SettingKey, value: unknown): string {
  // 20b：mania 滚动速度的提示条文字照官方 tracked 设置（`ManiaRulesetConfigManager.cs:44-53`）：「{ms}ms（速度 x.x）」。
  if (key === SETTINGS_SCHEMA.maniaScrollSpeed.key && typeof value === 'number') return scrollSpeedLabel(value)
  if (typeof value === 'boolean') return t(value ? S.osdOn : S.osdOff)
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : (value * 100).toFixed(0) + '%'
  const enumLabels = ENUM_VALUE_LABELS[key]
  if (enumLabels && typeof value === 'string' && value in enumLabels) return t(enumLabels[value]!)
  return String(value)
}

/** 灯：bool 一个；枚举每个值一个；其它没有灯（官方 TrackedSettingToast.cs:66-77，optionCount 为 0）。 */
function lightsFor(key: SettingKey, value: unknown): readonly boolean[] {
  if (typeof value === 'boolean') return [value]
  const enumLabels = ENUM_VALUE_LABELS[key]
  if (enumLabels && typeof value === 'string') return Object.keys(enumLabels).map((v) => v === value)
  return []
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
  const fixed = FIXED_SHORTCUTS[key]
  if (fixed !== undefined) return fixed
  if (key === SETTINGS_SCHEMA.hudVisibilityMode.key) {
    const toggle = bindingText(overrides, 'inGame', 'toggleInGameInterface')
    const hold = bindingText(overrides, 'inGame', 'holdForHud')
    const parts: string[] = []
    if (toggle !== '') parts.push(t(S.osdToggleInterface, { keys: toggle }))
    if (hold !== '') parts.push(t(S.osdHoldToShow, { keys: hold }))
    return parts.join(' · ')
  }
  // 39l：皮肤的额外行固定写随机皮肤的键位，无论改的是哪个动作（官方 OsuConfigManager.cs:300-305 的 `{0}: {1}`）。
  if (key === SETTINGS_SCHEMA.currentSkinId.key) {
    const random = bindingText(overrides, 'general', 'randomSkin')
    return random === '' ? '' : t(S.osdActionWithKeys, { action: actionDescription('randomSkin'), keys: random })
  }
  const ref = SHORTCUT_ACTIONS[key]
  return ref ? bindingText(overrides, ref.category, ref.action) : ''
}

/** 设置值的展示名由调用方查（值本身不是人话，例如当前皮肤存的是皮肤 id）。返回 undefined 表示这个设置不归它管，走默认格式。 */
export type SettingValueLabel = (def: SettingDefinition<unknown>, value: unknown) => string | undefined

/** 一条提示的内容（展示名、值、快捷键提示、灯）。 */
export interface OsdToast {
  readonly description: string
  readonly value: string
  readonly shortcut: string
  /** 每个灯亮不亮；空数组 = 没有灯（官方 optionCount 为 0，值的文字居中）。 */
  readonly lights: readonly boolean[]
  /** 不出声：音乐热键的提示（官方 `MusicActionToast : Toast`）没有声音，只有 `TrackedSettingToast` 有（`osdSounds.ts`）。 */
  readonly silent?: boolean
}

/** 追踪集某个设置改成 `value` 时的提示内容（纯函数）。入参是 schema 里的定义对象。 */
export function describeTrackedSetting(def: SettingDefinition<unknown>, value: unknown, overrides: GlobalShortcutOverrides, valueLabel?: SettingValueLabel): OsdToast {
  const key = def.key as SettingKey
  const displayName = DISPLAY_NAMES[key]
  return {
    description: displayName === undefined ? key : t(displayName),
    value: valueLabel?.(def, value) ?? formatValue(key, value),
    shortcut: shortcutFor(def, overrides),
    lights: lightsFor(key, value),
  }
}

/** 音乐热键成功时的提示（官方 `MusicActionToast`：标题 ToastStrings.MusicPlayback，快捷键提示 = 该动作的全部绑定，MusicKeyBindingHandler.cs:83-97）。 */
export function describeMusicToast(action: MusicAction, result: MusicToast, overrides: GlobalShortcutOverrides): OsdToast {
  return {
    description: t(MUSIC_TOAST_TITLE),
    value: t(MUSIC_TOAST_TEXT[result]),
    shortcut: bindingText(overrides, 'audioControl', action),
    lights: [],
    silent: true,
  }
}

/** 官方 OnScreenDisplay.DisplayTemporarily 的时序（OnScreenDisplay.cs:103-123）。 */
export const OSD_HOLD_MS = 500
export const OSD_FADE_MS = 1500

export type OsdPhase = 'hidden' | 'shown' | 'fading'

/** 最近一次 show：序号是第几次（界面据此在「同一条内容再显示」时也重启动画）。 */
export interface OsdShown {
  readonly toast: OsdToast
  readonly shownAtMs: number
  readonly seq: number
}

export interface OsdChannel {
  /** 替换当前的提示（单槽），并重新计时。 */
  show(toast: OsdToast, nowMs: number): void
  phase(nowMs: number): OsdPhase
  /** 当前应显示的提示；已经淡出完毕返回 null。 */
  current(nowMs: number): OsdToast | null
  /** 最近一次 show（不管淡出完没完）；从没 show 过是 null。 */
  latest(): OsdShown | null
  /** 每次 show 之后通知。返回取消订阅。 */
  subscribe(listener: () => void): () => void
}

export function createOsdChannel(): OsdChannel {
  let last: OsdShown | null = null
  let seq = 0
  const listeners = new Set<() => void>()
  function phaseAt(nowMs: number): OsdPhase {
    if (last === null) return 'hidden'
    const elapsed = nowMs - last.shownAtMs
    if (elapsed < OSD_HOLD_MS) return 'shown'
    if (elapsed < OSD_HOLD_MS + OSD_FADE_MS) return 'fading'
    return 'hidden'
  }
  return {
    show(toast, nowMs) {
      seq += 1
      last = { toast, shownAtMs: nowMs, seq }
      for (const listener of listeners) listener()
    },
    phase: phaseAt,
    current(nowMs) {
      return phaseAt(nowMs) === 'hidden' ? null : (last?.toast ?? null)
    },
    latest() {
      return last
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** 应用级的单槽通道（`OnScreenDisplay.svelte` 读它；音乐热键等其它提示也往里 show）。 */
export const osdChannel: OsdChannel = createOsdChannel()

export interface TrackedSettingToastsHandle {
  detach(): void
}

export interface TrackedSettingToastsOptions {
  /** 往哪个通道 show；默认应用级的 `osdChannel`（单测注入自己的）。 */
  readonly channel?: OsdChannel
  /** 取当前时刻（毫秒）；默认 `performance.now()`。 */
  readonly now?: () => number
  /** 值的展示名（当前皮肤：id → 名字，39l）；不传则一律走默认格式。 */
  readonly valueLabel?: SettingValueLabel
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/** 只应该被应用启动壳层（`App.svelte`）调用一次——与 `audioSettingsBridge.ts` 同一惯例，
 *  不做单例守卫，理由同该文件头注释（测试需要能反复 `start`/`detach`）。 */
export function startTrackedSettingToasts(options: TrackedSettingToastsOptions = {}): TrackedSettingToastsHandle {
  const channel = options.channel ?? osdChannel
  const now = options.now ?? defaultNow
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
      channel.show(describeTrackedSetting(def, value, getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), options.valueLabel), now())
    })
  })
  return {
    detach(): void {
      for (const unsub of unsubscribers) unsub()
    },
  }
}
