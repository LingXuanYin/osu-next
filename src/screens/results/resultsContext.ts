// #17 PR-3：结算页的上下文（纯函数，组件只读结果）。
//   - 同谱面的本地成绩（官方 V1 `SoloResultsScreen.FetchScores`，`SoloResultsScreen.cs:50-55`，参照树 `pinned-b11b274d`：按谱面与模式取排行榜上的成绩，
//     排除正在看的这一条自己，排成 `ScorePanelList` 里收起的小面板）。本站没有账号与线上榜，范围就是本机这张难度、同一模式的本地成绩（`scoresOfDifficulty`，
//     官方本地榜同口径，`LeaderboardManager.cs:74-81`）；
//   - 个人最佳角标（官方 V2 `ArgonTotalScorePanel.isScorePersonalBest`，`:187-203`，`latest-20261126`）：这条成绩是这张谱面上本机成绩里
//     总分最高的（`OrderByDescending(TotalScore).ThenBy(Date)`，同分取最早）。官方只有一条成绩时也亮，这里照做；
//   - 评级阶梯（本仓补的，官方没有；方案 2.6）：D → SS 六级，够到的亮、更高的暗，标出离下一级还差多少。截断用 `accuracyCutoffsForMode` 的那一份，不另立数字。

import type { RulesetId } from '../../beatmap/types.ts'
import { ScoreRank, adjustRankForSilverMods, hasSilverRankMod } from '../../scoring/rank.ts'
import type { AccuracyCutoffs } from '../../scoring/scoreProcessor.ts'
import { scoresOfDifficulty } from '../../scores/scoresOfDifficulty.ts'
import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import { arcadeScoresOfDifficulty } from '../../arcade/scores/arcadeScoreStore.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
import { computeRankDisplay, rankLetter } from '../resultsRank.ts'

// ---- 评级阶梯 ----

export interface LadderStep {
  readonly rank: ScoreRank
  /** 显示的字母（`D`、`C`、`B`、`A`、`S`、`SS`）。 */
  readonly letter: string
  /** 评级色令牌名（`--rank-*`）。 */
  readonly cssVar: string
  /** 这一局够到了这一级（含当前这一级）。 */
  readonly reached: boolean
  /** 当前这一级。 */
  readonly current: boolean
}

export interface LadderNext {
  readonly letter: string
  /**
   * `accuracy`：还差 `needPercent` 个百分点准确率。`misses`：准确率已经够了，是失误拦住了它（官方 `isFailedSDueToMisses`：准确率够 S 评级却是 A），
   * 没有百分比可说。
   */
  readonly reason: 'accuracy' | 'misses'
  readonly needPercent?: number
}

export interface RankLadder {
  readonly steps: readonly LadderStep[]
  /** 没有下一级（已是 SS，或这一局失败了）时为 `null`。 */
  readonly next: LadderNext | null
}

const LADDER: readonly ScoreRank[] = [ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.S, ScoreRank.X]

/** 一级的截断准确率（D 是下限 0，SS 是满准确率）。 */
function thresholdOf(rank: ScoreRank, cutoffs: AccuracyCutoffs): number {
  switch (rank) {
    case ScoreRank.X:
      return cutoffs.x
    case ScoreRank.S:
      return cutoffs.s
    case ScoreRank.A:
      return cutoffs.a
    case ScoreRank.B:
      return cutoffs.b
    case ScoreRank.C:
      return cutoffs.c
    default:
      return cutoffs.d
  }
}

/** 银色评级落在它的基础字母上。 */
function baseRank(rank: ScoreRank): ScoreRank {
  if (rank === ScoreRank.SH) return ScoreRank.S
  if (rank === ScoreRank.XH) return ScoreRank.X
  return rank
}

/**
 * 评级阶梯。`rank` 是这一局显示的评级（失败为 F）；`accuracy` 是 0..1。
 * 还差的百分点向上取整到 0.01（`1e-9` 吃掉浮点误差），永远不会写成「还差 0.00%」。
 */
export function rankLadder(rank: ScoreRank, accuracy: number, cutoffs: AccuracyCutoffs): RankLadder {
  const base = baseRank(rank)
  const index = LADDER.indexOf(base)
  const steps = LADDER.map((step, i): LadderStep => ({
    rank: step,
    letter: rankLetter(step),
    cssVar: computeRankDisplay(step, false, false).cssVar,
    reached: index >= 0 && i <= index,
    current: i === index,
  }))
  const nextRank = index >= 0 ? LADDER[index + 1] : undefined
  if (nextRank === undefined) return { steps, next: null }
  const letter = rankLetter(nextRank)
  const gap = thresholdOf(nextRank, cutoffs) - accuracy
  if (gap <= 0) return { steps, next: { letter, reason: 'misses' } }
  return { steps, next: { letter, reason: 'accuracy', needPercent: Math.ceil(gap * 10000 - 1e-9) / 100 } }
}

// ---- 同谱面的本地成绩 ----

export interface HistoryRow {
  readonly id: string
  readonly totalScore: number
  readonly accuracy: number
  /** 显示的评级（按这条成绩自己的 mods 做过银色升级）、字母与颜色令牌。 */
  readonly rank: ScoreRank
  readonly letter: string
  readonly cssVar: string
  readonly playedAt: number
  /** 这条成绩的总分减去正在看的这一局：正数 = 它比本局高。 */
  readonly delta: number
  /** #17 PR-B：右上角本地成绩卡还要写最大连击与 mods。 */
  readonly highestCombo: number
  readonly mods: readonly string[]
}

export interface ScoreContext {
  /** 其余成绩里总分最高的 `limit` 条（总分从高到低，同分老的在前）。 */
  readonly rows: readonly HistoryRow[]
  /** 其余成绩的总数（不含本局）。 */
  readonly total: number
  readonly personalBest: boolean
  /**
   * #17 PR-B：本局在这张谱面全部本地成绩（其余 + 本局）里的名次（1 起，排序同 `byBest`）。
   * 没有落库的局（autoplay）与失败的局不排名，为 `null`（失败的局官方也不进排行榜）。
   */
  readonly standing: number | null
}

export interface CurrentScore {
  readonly totalScore: number
  /** 这一局的游玩时间（epoch 毫秒）；没有落库的局（autoplay）没有。 */
  readonly playedAt?: number
  readonly hasFailed: boolean
}

/** 官方排序：总分高的在前，同分取最早（`isScorePersonalBest` 的 `OrderByDescending(TotalScore).ThenBy(Date)`）。 */
function byBest(a: { totalScore: number; playedAt: number }, b: { totalScore: number; playedAt: number }): number {
  return b.totalScore - a.totalScore || a.playedAt - b.playedAt
}

/**
 * 本局所在谱面的本地成绩上下文。落库与结算页同时进行，读到的记录里可能已有、也可能还没有本局：
 * 本局用 `playedAt` 认出来（毫秒级时间戳，同一张谱面上不会有两局同一毫秒；详情页重新模拟出的总分可能与存档的差一点，所以不比总分）、从其余成绩里剔掉，两种情形结果相同。
 */
export function buildScoreContext(
  all: readonly StoredScoreRecord[],
  /** #160: `mode` is the play mode; an arcade run is matched by its arcade id (`all` then comes from the arcade store). */
  target: { readonly beatmapMd5: string; readonly mode: PlayModeId },
  current: CurrentScore,
  limit = 3,
): ScoreContext {
  const listed = isArcadeMode(target.mode) ? arcadeScoresOfDifficulty(all, { beatmapMd5: target.beatmapMd5, arcade: target.mode }) : scoresOfDifficulty(all, { beatmapMd5: target.beatmapMd5, mode: target.mode })
  const others = listed.filter((r) => current.playedAt === undefined || r.playedAt !== current.playedAt)
  const sorted = [...others].sort(byBest)
  const rows = sorted.slice(0, limit).map((r): HistoryRow => {
    const silver = hasSilverRankMod(r.mods)
    const rank = adjustRankForSilverMods(r.rank, silver)
    return {
      id: r.id,
      totalScore: r.totalScore,
      accuracy: r.accuracy,
      rank,
      letter: rankLetter(rank),
      cssVar: computeRankDisplay(r.rank, false, silver).cssVar,
      playedAt: r.playedAt,
      delta: r.totalScore - current.totalScore,
      highestCombo: r.highestCombo,
      mods: r.mods,
    }
  })
  const personalBest =
    current.playedAt !== undefined &&
    !current.hasFailed &&
    others.every((o) => byBest({ totalScore: current.totalScore, playedAt: current.playedAt! }, o) <= 0)
  const standing =
    current.playedAt === undefined || current.hasFailed
      ? null
      : 1 + others.filter((o) => byBest(o, { totalScore: current.totalScore, playedAt: current.playedAt! }) < 0).length
  return { rows, total: others.length, personalBest, standing }
}

// ---- #17 PR-B：右上角的本地成绩卡 ----

/** 一张卡：其余成绩里的一条，或本局。`position` 是名次（1 起）；本局不排名（失败）时为 `null`。 */
export type CarouselCard =
  | { readonly kind: 'other'; readonly position: number; readonly row: HistoryRow }
  | { readonly kind: 'current'; readonly position: number | null }

/**
 * 右上角的本地成绩卡（最多 `limit` 张）：按名次排的前几名，本局总在里面。
 * 本局进了前 `limit` 名就插在它的名次上；没进（或失败不排名）就放前 `limit − 1` 名，本局垫在最后一张。
 * `context.rows` 至少要有 `limit` 条其余成绩（`buildScoreContext` 的 `limit` 不小于这里的）。
 */
export function carouselCards(context: ScoreContext, limit = 3): CarouselCard[] {
  const standing = context.standing
  const cards: CarouselCard[] = []
  if (standing !== null && standing <= limit) {
    let position = 1
    let rowIndex = 0
    while (cards.length < limit) {
      if (position === standing) cards.push({ kind: 'current', position })
      else {
        const row = context.rows[rowIndex++]
        if (row === undefined) break
        cards.push({ kind: 'other', position, row })
      }
      position++
    }
    return cards
  }
  context.rows.slice(0, limit - 1).forEach((row, i) => cards.push({ kind: 'other', position: i + 1, row }))
  cards.push({ kind: 'current', position: standing })
  return cards
}

// ---- 放得下几条 ----

/** 上下文这一块各部分的高（单位数，`ScoreContext.svelte` 的样式取同一组数）。 */
export const LADDER_HEIGHT = 32
/** 阶梯与成绩列表之间的间距，加上列表标题（13 号字、行高 1.2）与它下面的间距。 */
export const HISTORY_HEAD_HEIGHT = 12 + Math.ceil(13 * 1.2) + 6
/** 一条成绩的高（30）加条距（4）。 */
export const HISTORY_ROW_PITCH = 34
/** 「另有 N 条」那一行（13 号字 + 上边距 4）。 */
export const HISTORY_MORE_HEIGHT = 4 + Math.ceil(13 * 1.2)

/**
 * 滚动区里成绩卡下面还剩 `roomUnits`（单位数）时，最多放几条历史成绩（0..`limit`）。
 * 放不下一条就整个列表（连标题）不画，阶梯照常；总数比放得下的多时，还要给「另有 N 条」留一行，留不出就少放一条。
 * 结算页的滚动区不该因为这一块出滚动条：统计格行数多的模式（mania 有两行基础判定）本来就占去大半。
 */
export function historyRowsFit(roomUnits: number, total: number, limit = 3): number {
  const room = roomUnits - LADDER_HEIGHT - HISTORY_HEAD_HEIGHT
  let rows = Math.min(limit, total, Math.max(0, Math.floor((room + 4) / HISTORY_ROW_PITCH)))
  if (rows > 0 && total > rows && room - (rows * HISTORY_ROW_PITCH - 4) < HISTORY_MORE_HEIGHT) rows = Math.max(0, rows - 1)
  return rows
}
