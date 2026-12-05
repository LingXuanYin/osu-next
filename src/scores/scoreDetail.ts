// 30 号票：成绩详情页的数据入口。打开一条历史成绩，把它的统计由回放重新模拟出来（spec 故事 250、253、256）。
//
// **重放驱动、不固化统计字段**：存档（`StoredScoreRecord`）只有标量（总分、准确率、连击、评级、mods、日期），判定计数、命中偏差、UR、命中位置
// 一律由 `resimulateReplay` 现算——口径永远是当前的计分规则，与刚打完一局时的结算页是同一套核心（`replay/resimulate.ts`）。
// 官方存档成绩不带命中事件，统计页对它们只显示占位（`StatisticsPanel.cs:117-139`），自己留了 TODO 说将来在后台任务里重模拟
// （`:114`）；本仓按所有者的裁定直接做那一步。
//
// **48o（所有者 2026-11-14 裁定 C）改了其中一条**：判定计数（每种判定结果的计数与满数，官方 `ScoreInfo.Statistics` / `MaximumStatistics`）现在新成绩落库时照官方存下，
// 详情页的判定计数一律读存档值（`storedStatistics.ts`）；命中事件相关的统计（分布、UR、热力图）仍由回放现算，口径不变。旧记录没有这个字段：能重新模拟时用重算值，
// 不能时照旧没有判定计数。`ScoreDetail.judgementCounts` 标明这一页的判定计数从哪来。
//
// **无法重新模拟时**（谱面读不到、回放缺失、回放损坏）：不崩、不给错的数。存档里本来就有的字段照常交出（`state`），
// 需要命中事件的统计由调用方换成 `statsUnavailableMessage` 那一句说明。说明是本项目自己写的：官方那句「看回放后可用」
// 在这几种情况下不成立（回放缺失或放不下去时，再怎么看也算不出来）。

import type { Beatmap } from '../beatmap/types.ts'
import { t } from '../i18n/index.ts'
import { ScoresStrings } from '../i18n/strings/scores.ts'
import type { ModeRulesetScoreState } from '../modes/types.ts'
import { resimulateReplay } from '../replay/resimulate.ts'
import type { Replay } from '../replay/types.ts'
import { storedStatisticsOf, type StoredJudgementCounts } from './storedStatistics.ts'
import type { StoredScoreRecord } from './types.ts'

export type StatsUnavailableReason =
  /** 谱面库里这份难度本该在、却读不到（归档或难度文件缺失）。 */
  | 'beatmapMissing'
  | 'replayMissing'
  /** 回放放不下去（存档里的帧与谱面对不上、或已损坏）。 */
  | 'resimFailed'
  /** #50 D2：从官方榜点开的 osu! 成绩：本机没有它的回放（官方点开在线成绩是进结算页 `SoloResultsScreen`，`SongSelect.cs:1158-1167`，扩展统计要先下回放）。 */
  | 'onlineScore'

/**
 * 48o：详情页的判定计数从哪来。
 *   - `stored`：记录里存了判定计数（新成绩），一律读存档值（官方 `ScoreInfo.Statistics`，所有者 2026-11-14 裁定 C）；
 *   - `resimulated`：旧记录、但能重新模拟，用回放重算出的计数（与改动之前相同）；
 *   - `none`：旧记录、又不能重新模拟：没有判定计数，详情页不显示它们并给说明（与改动之前相同）。
 */
export type JudgementCountsSource = 'stored' | 'resimulated' | 'none'

export type ScoreDetail =
  | { kind: 'resimulated'; state: ModeRulesetScoreState; beatmap: Beatmap; replay: Replay; judgementCounts: JudgementCountsSource }
  | { kind: 'unavailable'; reason: StatsUnavailableReason; state: ModeRulesetScoreState; beatmap: Beatmap | null; judgementCounts: JudgementCountsSource }

export interface ScoreDetailSource {
  readonly record: StoredScoreRecord
  /** 现存谱面里这条成绩对应的那份难度。返回 `null` = 谱面库里找不到。 */
  readonly loadBeatmap: () => Promise<Beatmap | null>
  readonly getReplay: () => Promise<Replay | undefined>
  /** #50 D2：这条成绩本来就没有本地回放（官方成绩）：不读回放，直接按这个原因给「统计不可用」。 */
  readonly noReplay?: StatsUnavailableReason
}

/** 只由存档字段拼出的终局状态：能显示的只有存档里本来就有的那几样，其余（判定计数、命中事件）是空的，调用方不显示它们。 */
function storedState(record: StoredScoreRecord): ModeRulesetScoreState {
  return {
    totalScore: record.totalScore,
    accuracy: record.accuracy,
    maximumAccuracy: record.accuracy,
    combo: 0,
    highestCombo: record.highestCombo,
    health: 0,
    hasFailed: false,
    failTimeMs: null,
    rank: record.rank,
    judgedCount: 0,
    totalCount: 0,
    scoreResultCounts: new Map(),
    maximumResultCounts: new Map(),
    hitEvents: [],
  }
}

/** 48o：存档里存了判定计数时，判定计数与满数换成存档值（其余字段——命中事件、总分、准确率、连击——不动）。 */
function withStoredCounts(state: ModeRulesetScoreState, stored: StoredJudgementCounts | null): ModeRulesetScoreState {
  return stored === null ? state : { ...state, scoreResultCounts: stored.scoreResultCounts, maximumResultCounts: stored.maximumResultCounts }
}

export async function loadScoreDetail(source: ScoreDetailSource): Promise<ScoreDetail> {
  const { record } = source
  const stored = storedStatisticsOf(record)
  const unavailable = (reason: StatsUnavailableReason, beatmap: Beatmap | null): ScoreDetail => ({
    kind: 'unavailable',
    reason,
    state: withStoredCounts(storedState(record), stored),
    beatmap,
    judgementCounts: stored === null ? 'none' : 'stored',
  })

  const beatmap = await source.loadBeatmap()
  if (beatmap === null) return unavailable('beatmapMissing', null)
  if (source.noReplay !== undefined) return unavailable(source.noReplay, beatmap)
  const replay = await source.getReplay()
  if (replay === undefined) return unavailable('replayMissing', beatmap)
  try {
    return { kind: 'resimulated', state: withStoredCounts(resimulateReplay(beatmap, replay), stored), beatmap, replay, judgementCounts: stored === null ? 'resimulated' : 'stored' }
  } catch (err) {
    // 存档是外部数据（旧版本写的、被截断的），回放放不下去时只在这里兜住，让详情页退回「只有存档字段」的呈现。
    console.warn(`Re-simulating score ${record.id} failed; the detail page shows only the stored fields`, err)
    return unavailable('resimFailed', beatmap)
  }
}

const UNAVAILABLE_REASON = {
  beatmapMissing: ScoresStrings.reasonBeatmapMissing,
  replayMissing: ScoresStrings.reasonReplayMissing,
  resimFailed: ScoresStrings.reasonResimFailed,
  onlineScore: ScoresStrings.reasonOnlineScore,
} as const satisfies Record<StatsUnavailableReason, unknown>

/** 详情页在判定计数、命中分布、UR、命中位置的位置上写的说明（本项目自写，随界面语言）。 */
export function statsUnavailableMessage(reason: StatsUnavailableReason): string {
  if (reason === 'onlineScore') return t(ScoresStrings.statsUnavailableOnline, { reason: t(UNAVAILABLE_REASON[reason]) })
  return t(ScoresStrings.statsUnavailable, { reason: t(UNAVAILABLE_REASON[reason]) })
}

/** 48o：记录里存了判定计数时的说明——判定计数是显示出来的，这句只说命中分布、UR 与命中位置算不出来。 */
export function statsUnavailableMessageCountsStored(reason: StatsUnavailableReason): string {
  if (reason === 'onlineScore') return t(ScoresStrings.statsUnavailableOnline, { reason: t(UNAVAILABLE_REASON[reason]) })
  return t(ScoresStrings.statsUnavailableCountsStored, { reason: t(UNAVAILABLE_REASON[reason]) })
}
