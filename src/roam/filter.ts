// #87 候选资格：一张难度「有没有资格被推荐」的唯一判定。预取、补给、排名必须用同一份条件，否则预算会花在永远进不了列表的难度上
// （搜索命中的是谱面集，不保证其中每个难度都满足键数 / 星级 / 时长；镜像的服务端过滤只是集合级的，正确性只看这里）。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · `eligible`   ← `Services/CandidateFilter.cs:29-59`（`EligibleIgnoringInstalled`，不含「排除已安装」：本仓用 spent 档代替）
//   · `diagnose`   ← `Services/CandidateFilter.cs:65-98`
//   · `hasTag`     ← `Models/AppSettings.cs:422-443`（`ParseTags`）的匹配用法；上游用复合 tag 表合并多词 tag，这里不搬表，改按连续词匹配
// 偏离：状态由 `category`（`categoryStatuses`，官方 `SearchCategory`）决定，不照搬上游的 IncludedStatuses / Genres / Languages 简单过滤；
// 新增 mania 长条占比区间（上游在键型分析里做，本仓从镜像元数据直接算，见 `lnRatio`）。

import { categoryStatuses } from '../mirror/adapters.ts'
import type { ListingCategory, ListingStatus } from '../mirror/types.ts'
import type { RoamDifficulty, RoamFilters, RoamSet } from './types.ts'

const STATUS_NUMBER: Readonly<Record<ListingStatus, number>> = { graveyard: -2, wip: -1, pending: 0, ranked: 1, approved: 2, qualified: 3, loved: 4 }

/** 谱面集的状态在这个类别里算不算。`any` 全收。 */
export function statusAllowed(category: ListingCategory, status: ListingStatus): boolean {
  const allowed = categoryStatuses(category)
  return allowed.length === 0 || allowed.includes(STATUS_NUMBER[status])
}

/** mania 长条占比 0..1：长条数 / max(1, 总物件数)。镜像的 `count_sliders` 在 mania 里是长条、`count_circles` 是普通音符；
 *  本地同一个量是 `longNotePercent`（`src/beatmap/osz.ts`，官方 `ManiaFilterCriteria.cs:122-128`），但它是 0..100：`lnRatio × 100 = longNotePercent`。
 *  #87 PR-B 实测（2026-12-04，一张 4K ranked 谱）：镜像 `count_sliders` = `.osu` 里 type & 128 的长条数（8），`count_circles` = 其余（107），两边算出同一个 6.957%。 */
export function lnRatio(d: RoamDifficulty): number {
  return d.sliders / Math.max(1, d.circles + d.sliders)
}

const words = (tag: string): string[] => tag.toLowerCase().replace(/_/g, ' ').split(/\s+/).filter((w) => w !== '')

/** 集合的 tag 里有没有 `tag`：不分大小写、下划线当空格；多词 tag 要求连续出现；不做子串匹配。 */
export function hasTag(tags: readonly string[], tag: string): boolean {
  const wanted = words(tag)
  if (wanted.length === 0) return false
  const have = tags.flatMap(words)
  for (let start = 0; start + wanted.length <= have.length; start += 1) {
    if (wanted.every((w, i) => have[start + i] === w)) return true
  }
  return false
}

const excluded = (set: RoamSet, f: RoamFilters): boolean => f.excludeTags.some((tag) => hasTag(set.tags, tag))
const includeMissed = (set: RoamSet, f: RoamFilters): boolean => f.includeTags.length > 0 && !f.includeTags.some((tag) => hasTag(set.tags, tag))

export interface EligibleOptions {
  /** 放宽「包含 tag」（候选不够时的补位，上游 `ignoreTagWhitelist` / `relaxTagFilter`）；「排除 tag」永远是硬条件。 */
  readonly relaxIncludeTags?: boolean
}

export function eligible(set: RoamSet, d: RoamDifficulty, f: RoamFilters, options: EligibleOptions = {}): boolean {
  if (d.beatmapId <= 0 || set.setId <= 0) return false
  if (d.mode !== f.mode) return false
  if (f.mode === 'mania' && f.maniaKeys !== null && d.keys !== f.maniaKeys) return false
  if (d.stars < f.stars[0] || (f.stars[1] !== null && d.stars > f.stars[1])) return false
  if (d.lengthSec < f.lengthSec[0] || (f.lengthSec[1] !== null && d.lengthSec > f.lengthSec[1])) return false
  // #199：本地谱面库的集合没有在线的年份与状态（`.osu` 里不带）：这两项不筛，星级、时长、标签照常。
  if (set.local !== true) {
    const year = set.year ?? 0
    if (year < f.years[0] || year > f.years[1]) return false
    if (!statusAllowed(f.category, set.status)) return false
  }
  if (excluded(set, f)) return false
  if (options.relaxIncludeTags !== true && includeMissed(set, f)) return false
  if (f.mode === 'mania' && f.lnRatio !== null) {
    const ratio = lnRatio(d)
    if (ratio < f.lnRatio[0] || ratio > f.lnRatio[1]) return false
  }
  return true
}

/** 一次候选漏斗统计（上游 `CandidateDiagnosis`，没有「已安装」一项）。 */
export interface RoamDiagnosis {
  readonly sets: number
  readonly eligibleDiffs: number
  readonly statusMissed: number
  readonly tagMissed: number
}

/** 候选被筛空时用来说清原因：多少集合、多少难度还合格、多少集合连状态 / tag 都没过。没有这份统计，「没有候选」就是死胡同。 */
export function diagnose(sets: readonly RoamSet[], f: RoamFilters): RoamDiagnosis {
  let eligibleDiffs = 0
  let statusMissed = 0
  let tagMissed = 0
  for (const set of sets) {
    if (!statusAllowed(f.category, set.status)) {
      statusMissed += 1
      continue
    }
    if (excluded(set, f) || includeMissed(set, f)) {
      tagMissed += 1
      continue
    }
    for (const d of set.difficulties) if (eligible(set, d, f)) eligibleDiffs += 1
  }
  return { sets: sets.length, eligibleDiffs, statusMissed, tagMissed }
}
