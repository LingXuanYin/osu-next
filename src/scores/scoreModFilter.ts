// 43i（DEBTS D73）：本地排行榜的「Selected Mods」过滤——纯函数 + 一份持久化的开关状态。
//
// 官方出处（`pinned-b11b274d`）：
//   - 开关：`osu.Game/Screens/Select/BeatmapDetailsArea.Header.cs:75-84`（`ShearedToggleButton`，
//     `Text = UserInterfaceStrings.SelectedMods`），`:109` 绑到配置项 `OsuSetting.BeatmapDetailModsFilter`；
//     默认关：`osu.Game/Configuration/OsuConfigManager.cs:46` `SetDefault(…, false)`。
//   - 过滤语义：`osu.Game/Online/Leaderboards/LeaderboardManager.cs:178-193`——`ExactMods` 为
//     **空集合**时只留无 mod 成绩（`!s.Mods.Any()`）；非空时按**缩写集合完全相等**
//     （`selectedMods.SetEquals(s.Mods.Select(m => m.Acronym))`）——子集、超集都不算匹配。
//   - 刷新时机：`osu.Game/Screens/Select/BeatmapLeaderboardWedge.cs:195-197`（`Scope`/`Sorting`/
//     `FilterBySelectedMods`/`beatmap`/`ruleset` 变化都重取）、`:200-222`（mods 变化只在开关打开时
//     重取）；`BeatmapDetailsArea.Header.cs:121-122` 是开关所在那一组随标签切换的淡入淡出。

import type { StoredScoreRecord } from './types.ts'
import type { KvStore } from '../storage/kvStore.ts'
import { createIdbStore } from '../storage/kvStore.ts'

/** 官方 `LeaderboardManager.cs:178-193` 的过滤。`selectedMods` 是当前面板上选中的缩写集合。 */
export function filterScoresBySelectedMods(
  scores: readonly StoredScoreRecord[],
  selectedMods: readonly string[],
): StoredScoreRecord[] {
  if (selectedMods.length === 0) {
    // 没选 mod：只留无 mod 成绩。
    return scores.filter((score) => score.mods.length === 0)
  }
  const selected = new Set(selectedMods)
  return scores.filter((score) => {
    if (score.mods.length !== selected.size) return false
    for (const acronym of score.mods) {
      if (!selected.has(acronym)) return false
    }
    return true
  })
}

/** 开关默认值：关（`OsuConfigManager.cs:46`）。 */
export const DEFAULT_SELECTED_MODS_FILTER = false

const SELECTED_MODS_FILTER_KEY = 'selectedModsFilter'

/** 与 `src/mods/panelSettings.ts` 同一套存储约定：注入 `KvStore<boolean>`，生产用独立 IndexedDB
 *  数据库，`node --test` 注入内存假实现。 */
export type SelectedModsFilterStore = KvStore<boolean>

export const selectedModsFilterStore: SelectedModsFilterStore = createIdbStore<boolean>(
  'osu-web-leaderboard-settings',
  'settings',
)

export async function loadSelectedModsFilter(store: SelectedModsFilterStore): Promise<boolean> {
  const stored = await store.get(SELECTED_MODS_FILTER_KEY)
  return typeof stored === 'boolean' ? stored : DEFAULT_SELECTED_MODS_FILTER
}

export async function setSelectedModsFilter(store: SelectedModsFilterStore, value: boolean): Promise<void> {
  await store.set(SELECTED_MODS_FILTER_KEY, value)
}
