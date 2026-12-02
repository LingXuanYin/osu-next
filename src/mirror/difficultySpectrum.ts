// 73c：谱面列表卡片的难度谱与难度列表的数据整理（纯逻辑，可在 node 里测）。
// 照官方 `DifficultySpectrumDisplay`（`osu.Game/Beatmaps/Drawables/DifficultySpectrumDisplay.cs`，`pinned-b11b274d`）与 `BeatmapCardDifficultyList`（`.../Cards/BeatmapCardDifficultyList.cs`）。
// 数据只用镜像真有的字段：每个难度的模式、难度名、星级（`ListingDifficulty`）。

import { RULESET_IDS } from '../modes/globalRuleset.ts'
import type { RulesetId } from '../beatmap/types.ts'
import type { ListingDifficulty } from './types.ts'

/** 官方 `DifficultySpectrumDisplay.cs:36`：整套超过 12 个难度，每个模式只写图标与个数（与官方网页的卡片一致，`:69`）。 */
export const MAX_DIFFICULTIES_BEFORE_COLLAPSING = 12

export interface SpectrumGroup {
  readonly mode: RulesetId
  readonly count: number
  /** 收起：不画点，只显示个数（`DifficultySpectrumDisplay.cs:168-172`）。 */
  readonly collapsed: boolean
  /** 星级，从低到高，每个难度一个点（`:101`）；收起时为空。 */
  readonly dots: readonly number[]
}

/** 官方按 ruleset 分组、`OrderBy(group => group.Key)`（`:72`），组内按星级升序（`:101`）；`Array.prototype.sort` 稳定，同星级保持镜像给的顺序。 */
function groupByMode(difficulties: readonly ListingDifficulty[]): { mode: RulesetId; items: ListingDifficulty[] }[] {
  const groups: { mode: RulesetId; items: ListingDifficulty[] }[] = []
  for (const mode of RULESET_IDS) {
    const items = difficulties.filter((x) => x.mode === mode).sort((a, b) => a.stars - b.stars)
    if (items.length > 0) groups.push({ mode, items })
  }
  return groups
}

export function spectrumGroups(difficulties: readonly ListingDifficulty[]): SpectrumGroup[] {
  const collapsed = difficulties.length > MAX_DIFFICULTIES_BEFORE_COLLAPSING
  return groupByMode(difficulties).map(({ mode, items }) => ({ mode, count: items.length, collapsed, dots: collapsed ? [] : items.map((x) => x.stars) }))
}

export interface DifficultyRow {
  readonly mode: RulesetId
  readonly version: string
  readonly stars: number
  /** 这一行是某个模式组的第一行：非第一组的组首前面空 4（`BeatmapCardDifficultyList.cs:38-45`）。 */
  readonly groupStart: boolean
}

export function difficultyRows(difficulties: readonly ListingDifficulty[]): DifficultyRow[] {
  return groupByMode(difficulties).flatMap(({ mode, items }) => items.map((x, i) => ({ mode, version: x.version, stars: x.stars, groupStart: i === 0 })))
}
