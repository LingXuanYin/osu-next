// #87 打分与只加不换：把合格难度排成推荐顺序。纯函数，随机源由调用方注入（同一个种子排序可复现，列表才不会因为随机数抖动被洗牌）。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · `rankCandidates` ← `Services/RecommendationEngine.cs:46-198`（`Rank`）。公式在 `:155`：
//       familiarity*(starFit*0.73 + lengthFit*0.12 + mapperFit*0.15) + exploration*0.55*discovery + tagFit*0.12，familiarity = 1 - exploration*0.55。
//     各分项：starFit `:105`（中心 / 半径 `:64-65`，半径下限 0.2）、lengthFit `:106` 与 `proximity` `:216`（容差 180 s）、mapperFit `:107`（`:66` 取最大频次）、
//     discovery `:108`、tagFit `:110`、理由 `:164-168`（tag > 谱师分 > 0.3 > 探索）；每集只取最高分的难度 `:188-190`；严格大于，并列取先出现的。
//   · `appendOnly`     ← `MainWindow.xaml.cs:1973-2012`（`fillPool`）与 `Services/PoolReconciler.cs:12-70`（`Build`：已有的卡复用，只补新的）：已上屏的卡只在「玩过 / 跳过 / Next」时离开，候选池的顺序才可以随时变。
//   · 两档候选（fresh / spent）← `MainWindow.xaml.cs:1843-1880`：给过的垫底，有新的就挤掉。
// 偏离：
//   · 不搬 `simpleFilterBonus`（状态 / 流派 / 语言偏好加分与 `DefaultStatusPriority` 的 +0.08）、键型 / 长条权重（`patternFit`）和「不善长条 -10」：MVP 只有 `category` 与 LN 比例区间。
//   · 上游先按 `StrictSimpleFilterMatchCount`、`DefaultStatusPriority` 再按分数排序，这里改成先 fresh 再分数，并列保持输入顺序。
//   · 星级上限「不限」时，贴合度的区间用画像的建议区间，没有画像取 [下限, 下限+2]（上游用 999 当不限，中心约 500，贴合度恒为 0）。
//   · 画像里没有偏好时长（冷启动）时 lengthFit 记 0；理由多一档 `stars`（星级贴合度 ≥ 0.5）。

import { eligible, hasTag } from './filter.ts'
import type { RoamProfile } from './profile.ts'
import type { RoamCard, RoamDifficulty, RoamFilters, RoamReason, RoamSet } from './types.ts'

export interface RankContext {
  readonly filters: RoamFilters
  readonly profile: RoamProfile
  /** 已上屏、本会话玩过或跳过（`session.ts` 的 consumed）的集合：不再出现。有意偏离上游，见 #87：上游把给过的作为最后一档再给（`MainWindow.xaml.cs:1843-1880`），这里一个会话内永不重复。 */
  readonly excludeSetIds: ReadonlySet<number>
  /** 谱面库里已有的集合：算 spent，垫底。 */
  readonly spentSetIds: ReadonlySet<number>
  readonly random: () => number
  /** 放宽「包含 tag」（候选不够时的补位）。 */
  readonly relaxTags?: boolean
}

const LENGTH_TOLERANCE_SEC = 180
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))

/** mulberry32：给漫游会话一个可复现的随机序列（`random` 注入的是种子来源，排序用它派生的序列）。 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 贴合度用的星级区间（见文件头的偏离说明）。 */
function fitRange(f: RoamFilters, profile: RoamProfile): readonly [number, number] {
  const [lo, hi] = f.stars
  if (hi !== null) return [lo, hi]
  return profile.suggestedStars ?? [lo, lo + 2]
}

export function rankCandidates(sets: readonly RoamSet[], ctx: RankContext): RoamCard[] {
  const { filters: f, profile } = ctx
  const [fitLo, fitHi] = fitRange(f, profile)
  const starCenter = (fitLo + fitHi) / 2
  const starRadius = Math.max(0.2, (fitHi - fitLo) / 2)
  let maxMapper = 1
  for (const n of profile.mapperFrequency.values()) maxMapper = Math.max(maxMapper, n)
  const familiarity = 1 - f.exploration * 0.55

  const best: { card: RoamCard; order: number }[] = []
  for (const set of sets) {
    if (ctx.excludeSetIds.has(set.setId)) continue
    const tagHits = f.includeTags.filter((tag) => hasTag(set.tags, tag)).length
    const tagFit = f.includeTags.length === 0 ? 0 : tagHits / f.includeTags.length
    const relaxed = ctx.relaxTags === true && f.includeTags.length > 0 && tagHits === 0
    const mapperFit = (profile.mapperFrequency.get(set.creator.toLowerCase()) ?? 0) / maxMapper

    let pick: RoamCard | null = null
    for (const d of set.difficulties) {
      if (!eligible(set, d, f, { relaxIncludeTags: ctx.relaxTags === true })) continue
      const starFit = clamp01(1 - Math.abs(d.stars - starCenter) / starRadius)
      const lengthFit = profile.preferredLengthSec === null ? 0 : clamp01(1 - Math.abs(d.lengthSec - profile.preferredLengthSec) / LENGTH_TOLERANCE_SEC)
      const discovery = ctx.random()
      const score = familiarity * (starFit * 0.73 + lengthFit * 0.12 + mapperFit * 0.15) + f.exploration * 0.55 * discovery + tagFit * 0.12
      const reason: RoamReason = tagFit > 0 ? 'tags' : mapperFit > 0.3 ? 'mapper' : starFit >= 0.5 ? 'stars' : 'explore'
      const card: RoamCard = { set, diff: d, score, starFit, reason, tier: tierOf(set, d, ctx), relaxed }
      // 同一集合里：fresh 的难度优先，再比分数；严格大于，并列取先出现的。
      if (pick === null || (card.tier === 'fresh' && pick.tier === 'spent') || (card.tier === pick.tier && card.score > pick.score)) pick = card
    }
    if (pick !== null) best.push({ card: pick, order: best.length })
  }
  return best
    .sort((a, b) => (a.card.tier === b.card.tier ? 0 : a.card.tier === 'fresh' ? -1 : 1) || b.card.score - a.card.score || a.order - b.order)
    .map((x) => x.card)
}

function tierOf(set: RoamSet, d: RoamDifficulty, ctx: RankContext): 'fresh' | 'spent' {
  return ctx.spentSetIds.has(set.setId) || (d.md5 !== '' && ctx.profile.playedMd5.has(d.md5)) ? 'spent' : 'fresh'
}

/** 只加不换：已有的卡顺序与身份都不变，只从尾部补到 `limit`；`ranked` 里集合已在列表的跳过。列表已满或超过 `limit` 时原样返回（不撤已上屏的卡）。 */
export function appendOnly(current: readonly RoamCard[], ranked: readonly RoamCard[], limit: number): RoamCard[] {
  const out = [...current]
  const seen = new Set(out.map((c) => c.set.setId))
  for (const card of ranked) {
    if (out.length >= limit) break
    if (seen.has(card.set.setId)) continue
    seen.add(card.set.setId)
    out.push(card)
  }
  return out
}
