// 43v：难度面板上的本地成绩等级（官方 `PanelLocalRankDisplay`）的取数规则。显示（评级小牌 `DrawableRank`）在 `SongSelect.svelte`，这里只回答「这个难度该显示哪个评级、没有就不显示」。
//
// 官方规则表（`pinned-b11b274d`，`osu.Game/Screens/Select/`）与本站做法：
//   `PanelLocalRankDisplay.cs`
//     :90         订阅 `BeatmapHash == beatmap.Hash && !DeletePending` 的成绩      ⇒ `beatmapMd5` 相同；删除 = 记录被删，所以「成绩变化时实时更新」靠调用方每次读到新的记录列表重算。
//     :102        `UserID == localUser.Id || UserID <= 1`（本机用户的成绩）      ⇒ 本站没有账号，全部成绩都是本机的，不过滤。
//     :103        `ruleset.Value.Equals(s.Ruleset)`      ⇒ 301 起有全局模式（选歌页只列它的谱面，不做转谱，spec Q39），成绩的模式与这个难度的模式相等即可（难度总是在全局模式里）。
//     :104        `MaxBy((TotalScore, -Date.Ticks))`      ⇒ 总分最高者，同分取最早（不是评级最高者）。
//     :111-112    显示它的 `Rank`；没有成绩时 `Alpha = 0`（整个小牌不显示）。
//     :59-62      `UpdateableRank(animate: false)`，尺寸 40 × 20，初始隐藏。
//   `PanelBeatmap.cs:122-127` / `PanelBeatmapStandalone.cs:111-116`：`Scale = 0.8`（所以屏幕上是 32 × 16 单位），放在面板文字的左边（`:118` / `:107` 的流容器，左边距 6.5）。
//   `PanelBeatmap.cs:265` / `PanelBeatmapStandalone.cs:289`：没有评级时文字块左移 3 个单位（官方自己注释「dirty hack」：为了不让不显示的小牌在流容器里占 5 的间距）；
//                  ⇒ 本站没有这个问题：没有成绩时小牌元素根本不渲染，不占位置。
//
// 评级本身：成绩里存的是 `ScoreProcessor` 的原始评级，银色升级（HD / FL / CO / FI 把 S、X 升成 SH、XH）是展示层的事（`screens/resultsRank.ts` 的 `computeRankDisplay`），
// 与排行榜、结算页同一口径，所以这里先升级再交给小牌。失败的一局存的是 F（`failedScoreInput.ts`），只要它的总分最高就显示 F。

import type { RulesetId } from '../beatmap/types.ts'
import { computeRankDisplay } from '../screens/resultsRank.ts'
import { adjustRankForSilverMods, hasSilverRankMod, type ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from './types.ts'

export interface LocalRankTarget {
  readonly beatmapMd5: string
  readonly mode: RulesetId
}

/** 小牌要画的东西：评级枚举（银色升级之后）与底色令牌名（`--rank-*`，喂给 `DrawableRank` 的 `colourVar`）。 */
export interface LocalRankShown {
  readonly rank: ScoreRank
  readonly colourVar: string
}

/** `localRankIndex` 的键：难度（md5）+ 模式。 */
export function localRankKey(target: LocalRankTarget): string {
  return `${target.beatmapMd5}|${target.mode}`
}

/**
 * 全部本地成绩 → 每个难度（md5 + 模式）该显示的评级：总分最高者，同分取最早；没有成绩的难度不在表里（= 不显示小牌）。
 * 一次扫完全部成绩建表，轮播里每个可见面板只做一次查表（面板多、成绩多时不会每面板扫一遍全部成绩）。
 */
export function localRankIndex(records: readonly StoredScoreRecord[]): Map<string, LocalRankShown> {
  const tops = new Map<string, StoredScoreRecord>()
  for (const record of records) {
    const key = localRankKey(record)
    const top = tops.get(key)
    if (top === undefined || record.totalScore > top.totalScore || (record.totalScore === top.totalScore && record.playedAt < top.playedAt)) tops.set(key, record)
  }
  const shown = new Map<string, LocalRankShown>()
  for (const [key, top] of tops) {
    const silver = hasSilverRankMod(top.mods)
    shown.set(key, { rank: adjustRankForSilverMods(top.rank, silver), colourVar: computeRankDisplay(top.rank, false, silver).cssVar })
  }
  return shown
}
