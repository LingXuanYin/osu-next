// #50 D2：登录后，官方 Best（`users/{me}/scores/best?mode=…&limit=100`，`src/online/osuApi.ts`）映射成漫游画像的口味样本（`profile.ts` 的 `buildProfile(…, official)`）。
//
// 上游 lEttEr93/OsuRoam 的画像本来就只读官方成绩（`Services/OsuApiClient.cs:27-59`，「各谱面的最好成绩 + 近期通过的」）；本仓 #87 换成本地成绩，
// 这里把 Best 接回来，与本地成绩、漫游历史一起算。字段从成绩的 `beatmap` / `beatmapset` 取（`osuScores.ts`）：
//   · 星级 = `beatmap.difficulty_rating`（无 mod），长度 = `beatmap.total_length`（秒），谱师 = `beatmapset.creator`，md5 = `beatmap.checksum`，mania 键数 = round(`beatmap.cs`)
//     （上游 `(int)Math.Round(CircleSize)`，`OsuApiClient.cs:338-345`）。
//   · 模式：谱面模式（`mode_int`）与成绩模式（`ruleset_id`）都要等于漫游模式。转谱不要：`difficulty_rating` 是原模式的星级，换不成转谱的星级。
//   · 失败的成绩（`passed: false` 或评级 F）不要（Best 里本来不该有，防一手）。同一张谱面只取一次。
//
// Recent 不拉（`users/{me}/scores/recent` 只在中转白名单里放开）：官方 Recent 只有最近 24 小时的成绩，Best 每 24 小时才拉一次，两次之间 Recent 多半是空的或与 Best 重叠；
// 「最近在打什么」这件事，本站自己的漫游历史（亲手打完的局）与本地成绩已经覆盖。多拉一路请求换不来画像上看得出的差别。
//
// 权重写在 `profile.ts` 的 `officialBudget`（#216）：本地成绩少时官方 Best 全用上（本地 0 条时 100 条全要），本地成绩多了以后官方最多占总数的 1/3，
// 62 分位落不进官方那一段，本地真打的样本不会被 100 条 Best 淹没。

import type { RulesetId } from '../beatmap/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { OnlineBestScore, OnlineScoreBeatmap } from '../online/osuScores.ts'

/** 官方 Best 的一条口味样本。 */
export interface OfficialSample {
  /** 谱面 md5（`beatmap.checksum`），缺失为空串。 */
  readonly md5: string
  readonly beatmapId: number
  /** 无 mod 星级，缺失为 0（不进星级样本，仍进谱师 / 时长）。 */
  readonly stars: number
  readonly lengthMs: number
  readonly creator: string
}

/** 画像读的成绩字段（#216：Best 的 `OnlineBestScore`；谱面榜的 `OnlineScore` 也是它的超集）。 */
export type OfficialScoreInput = Pick<OnlineBestScore, 'passed' | 'rank' | 'rulesetId'> & { readonly beatmap: OnlineScoreBeatmap | null }

/** 官方 API 的 `mode_int` / `ruleset_id`。 */
const MODE_INT: Record<RulesetId, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

export function officialSamplesOf(scores: readonly OfficialScoreInput[], mode: RulesetId, maniaKeys: number | null): OfficialSample[] {
  const out: OfficialSample[] = []
  const seen = new Set<number>()
  for (const score of scores) {
    const map = score.beatmap
    if (map === null || !score.passed || score.rank === ScoreRank.F) continue
    if (map.modeInt !== MODE_INT[mode]) continue
    if (score.rulesetId !== null && score.rulesetId !== MODE_INT[mode]) continue
    if (mode === 'mania' && maniaKeys !== null && (map.cs === null || Math.round(map.cs) !== maniaKeys)) continue
    if (seen.has(map.id)) continue
    seen.add(map.id)
    out.push({
      md5: map.checksum ?? '',
      beatmapId: map.id,
      stars: map.stars !== null && map.stars > 0 ? map.stars : 0,
      lengthMs: map.totalLengthSec !== null && map.totalLengthSec > 0 ? map.totalLengthSec * 1000 : 0,
      creator: map.creator ?? '',
    })
  }
  return out
}
