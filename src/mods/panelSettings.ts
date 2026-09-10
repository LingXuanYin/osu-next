// mod 面板的两项设置（票面原话："热键风格与搜索框默认都做成设置（官方两项都是真设置）"）。
// 存储模式与 `screens/songSelectFavorites.ts` 同一套约定：依赖注入 `KvStore<T>`，生产环境用独立
// IndexedDB 数据库，`node --test` 环境注入内存假实现。
//
// 32 号票（设置页）阻塞于本票，本批次还没有一个集中的设置页面可以挂这两项——面板自己内嵌两个
// 控件是当前唯一能让它们"可用"的地方，32 号票落地后应当把这两项挪过去、复用同一份存储 key，
// 不应该另起一套。
//
// 出处：
//   - `osu.Game/Configuration/OsuConfigManager.cs`：`SetDefault(OsuSetting.ModSelectHotkeyStyle,
//     ModSelectHotkeyStyle.Sequential)`、`ModSelectTextSearchStartsActive` 默认 `true`
//     （`osu.Game/Overlays/Settings/Sections/UserInterface/SongSelectSettings.cs`）
//   - `osu.Game/Overlays/Mods/Input/ModSelectHotkeyStyle.cs`：`Sequential` / `Classic` 两值枚举

import type { KvStore } from '../storage/kvStore.ts'
import { createIdbStore } from '../storage/kvStore.ts'

export type HotkeyStyle = 'sequential' | 'classic'

export interface ModPanelSettings {
  readonly hotkeyStyle: HotkeyStyle
  readonly textSearchStartsActive: boolean
}

export const DEFAULT_MOD_PANEL_SETTINGS: ModPanelSettings = {
  hotkeyStyle: 'sequential',
  textSearchStartsActive: true,
}

const HOTKEY_STYLE_KEY = 'hotkeyStyle'
const TEXT_SEARCH_KEY = 'textSearchStartsActive'

export type ModPanelSettingsStore = KvStore<HotkeyStyle | boolean>

export const modPanelSettingsStore: ModPanelSettingsStore = createIdbStore<HotkeyStyle | boolean>(
  'osu-web-mod-panel-settings',
  'settings',
)

export async function loadModPanelSettings(store: ModPanelSettingsStore): Promise<ModPanelSettings> {
  const [hotkeyStyle, textSearchStartsActive] = await Promise.all([store.get(HOTKEY_STYLE_KEY), store.get(TEXT_SEARCH_KEY)])
  return {
    hotkeyStyle: hotkeyStyle === 'classic' ? 'classic' : DEFAULT_MOD_PANEL_SETTINGS.hotkeyStyle,
    textSearchStartsActive: typeof textSearchStartsActive === 'boolean' ? textSearchStartsActive : DEFAULT_MOD_PANEL_SETTINGS.textSearchStartsActive,
  }
}

export async function setHotkeyStyle(store: ModPanelSettingsStore, style: HotkeyStyle): Promise<void> {
  await store.set(HOTKEY_STYLE_KEY, style)
}

export async function setTextSearchStartsActive(store: ModPanelSettingsStore, value: boolean): Promise<void> {
  await store.set(TEXT_SEARCH_KEY, value)
}
