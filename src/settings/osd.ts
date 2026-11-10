// 32b 号票：设置变更提示（OSD）——官方 `osu.Game/Overlays/OSD/OnScreenDisplay.cs` +
// `TrackedSettingToast.cs`（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）：任意一个在
// `OsuConfigManager.CreateTrackedSettings()` 白名单里的设置改变时，弹一条 toast 提示。本仓白名单
// 的本地等价物是 `TRACKED_SETTING_KEYS`（`schema.ts` 头注释"已核对源码"），本文件订阅这份列表里
// 每一个键的变更，经 38 号票已经造好的统一通知通道（`shell/notifications.ts`）弹出。
//
// `schema.ts:17` 提到的"`osd.ts` 不存在"——本文件补上这个缺口（`.scratch/rebuild/issues/
// 32b-settings-reach-the-game.md` 现状表第 4 行）。

import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS, type SettingKey, type SettingDefinition } from './schema.ts'
import { subscribeSetting } from './store.ts'
import { pushInfo } from '../shell/notifications.ts'
import { scrollSpeedLabel } from '../modes/mania/scrollSpeed.ts'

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
  maniaScrollSpeed: '滚动速度',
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

function formatValue(key: SettingKey, value: unknown): string {
  // 20b：mania 滚动速度的提示条文字照官方 tracked 设置（`ManiaRulesetConfigManager.cs:44-53`）：「{ms}ms（速度 x.x）」。
  if (key === SETTINGS_SCHEMA.maniaScrollSpeed.key && typeof value === 'number') return scrollSpeedLabel(value)
  if (typeof value === 'boolean') return value ? '开' : '关'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : (value * 100).toFixed(0) + '%'
  const enumLabels = ENUM_VALUE_LABELS[key]
  if (enumLabels && typeof value === 'string' && value in enumLabels) return enumLabels[value]
  return String(value)
}

export interface TrackedSettingToastsHandle {
  detach(): void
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
    const displayName = DISPLAY_NAMES[key] ?? key
    return subscribeSetting(def, (value) => {
      pushInfo(`${displayName}：${formatValue(key, value)}`, { autoDismissMs: 3000 })
    })
  })
  return {
    detach(): void {
      for (const unsub of unsubscribers) unsub()
    },
  }
}
