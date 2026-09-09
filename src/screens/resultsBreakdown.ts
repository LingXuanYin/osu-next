// 结算页判定分档明细（票 31，draft 07-scoring-hp-results.md §2.8 表格第一行："判定分布明细
// （各档次数/占比）"——四模式恒有，数据源 `ScoreState.hitCounts` 等价物，本仓库里就是
// `ScoreProcessor.scoreResultCounts`）。
//
// 只展示"基础判定"（`isBasic()`，即可计分、非 tick、非奖励分——四模式共用同一条判据，见
// `src/scoring/hitResult.ts`），tick/bonus/ComboBreak 不在这张明细里（它们要么已经被基础判定
// 隐含、要么是纯奖励分，混进"判定次数"会让百分比失去意义）。排序按 `HitResult` 枚举数值从大到小
// （Perfect=6 … Miss=1）——四模式的基础判定枚举值本身就是"越大越好"这条隐含顺序，不需要再对每个
// 模式单独维护一张优先级表。

import { HitResult, isBasic, ALL_HIT_RESULTS } from '../scoring/hitResult.ts'

export interface BreakdownRow {
  readonly result: HitResult
  readonly count: number
  /** 占"本明细内全部基础判定次数之和"的比例，0..1；分母为 0 时记 0（不产生 NaN）。 */
  readonly percentage: number
}

/** 基础判定，按数值从大到小（最好到最差）排好的固定顺序，四模式共用同一份。 */
const BASIC_RESULTS_BEST_TO_WORST: readonly HitResult[] = ALL_HIT_RESULTS.filter(isBasic).sort((a, b) => b - a)

/**
 * @param scoreResultCounts 当前实际计数（`ScoreProcessor.scoreResultCounts`）。
 * @param maximumResultCounts 满分模拟计数（`ScoreProcessor.maximumResultCounts`，
 *   `applyBeatmap` 跑完后的快照）——只用来决定"这张谱面理论上可能出现哪些基础判定档"，
 *   即便实际打的时候某档一次都没触发也要显示"0 次"这一行，而不是整行消失。缺省时退化为只显示
 *   `scoreResultCounts` 里已经出现过的档次（早期接线阶段、调用方还没来得及把
 *   maximumResultCounts 也传进来时的兼容路径）。
 */
export function computeBreakdown(
  scoreResultCounts: ReadonlyMap<HitResult, number>,
  maximumResultCounts?: ReadonlyMap<HitResult, number>,
): BreakdownRow[] {
  const universe = maximumResultCounts ?? scoreResultCounts
  const present = BASIC_RESULTS_BEST_TO_WORST.filter((r) => universe.has(r) || scoreResultCounts.has(r))

  const total = present.reduce((sum: number, r) => sum + (scoreResultCounts.get(r) ?? 0), 0)

  return present.map((result) => {
    const count = scoreResultCounts.get(result) ?? 0
    return { result, count, percentage: total > 0 ? count / total : 0 }
  })
}

/** 判定档 → 结算页展示用的短标签（英文大写，跟 HUD 判定飘字的习惯一致，见
 *  `design/tokens-judgement.html`）。 */
export function judgementLabel(result: HitResult): string {
  switch (result) {
    case HitResult.Perfect:
      return 'PERFECT'
    case HitResult.Great:
      return 'GREAT'
    case HitResult.Good:
      return 'GOOD'
    case HitResult.Ok:
      return 'OK'
    case HitResult.Meh:
      return 'MEH'
    case HitResult.Miss:
      return 'MISS'
    default:
      return '?'
  }
}

/** 判定档 → 结算页展示用的 dom/测试 id 片段（小写、无空格），例如 `results-breakdown-great`。 */
export function judgementSlug(result: HitResult): string {
  return judgementLabel(result).toLowerCase()
}

/**
 * 判定档 → 语义色桶。设计令牌只开了 4 档语义色（great/ok/meh/miss，见
 * `design/tokens-judgement.html` 头注释——本项目自定 5 档但结算页只用其中 4 档，ComboBreak
 * 不出现在基础判定明细里），Perfect 与 Great 共用 great 桶、Good 与 Ok 共用 ok 桶，跟官方
 * `OsuColour.ForHitResult` 把满分/次满分归并同色的思路一致（那边是两两同色，这里桶名沿用
 * 已有 4 个 token，不新增）。 */
export function judgementColourVar(result: HitResult): string {
  switch (result) {
    case HitResult.Perfect:
    case HitResult.Great:
      return '--judgement-great'
    case HitResult.Good:
    case HitResult.Ok:
      return '--judgement-ok'
    case HitResult.Meh:
      return '--judgement-meh'
    case HitResult.Miss:
      return '--judgement-miss'
    default:
      return '--judgement-miss'
  }
}
