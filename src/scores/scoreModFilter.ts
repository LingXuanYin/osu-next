// 43i（DEBTS D73）：本地排行榜的「Selected Mods」过滤——纯函数。开关状态是设置键 `selectedModsFilter`（`SETTINGS_SCHEMA`，51 R2 起不再有独立存储）。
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
