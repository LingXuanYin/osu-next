// 48o（所有者 2026-11-14 裁定 C）：成绩记录里的判定计数。
//
// 官方把 `ScoreInfo.Statistics`（每种判定结果的计数）与 `MaximumStatistics`（满分模拟计数）存进数据库（realm 里是 JSON，键是 `HitResult` 的名字），
// 任何成绩的结算页都能显示判定计数（`ExpandedPanelMiddleContent.cs:29` 的 `score.GetStatisticsForDisplay()`）。本仓照它存：`StoredScoreRecord.statistics` /
// `maximumStatistics`，键是 `HitResult` 的名字（`Great`、`Ok`……，与官方存库的 JSON 键同一套，不依赖本仓枚举的数值），值是计数。
//
// 只存计数，不存命中事件：分布、UR、平均偏差、热力图靠命中事件，仍由回放当场算出（spec 故事 251、253）。
// 字段可选：改动之前存下的记录没有它，读的一侧当作「没有」（`storedStatisticsOf` 返回 `null`），不迁移、不回写。
// 存档是外部数据：读回来时不认识的键、非整数、负数、非数值一律忽略，不抛。

import { HitResult } from '../scoring/hitResult.ts'
import type { StoredScoreRecord } from './types.ts'

const NAME_BY_RESULT = new Map<HitResult, string>(Object.entries(HitResult).map(([name, value]) => [value, name]))
const RESULT_BY_NAME = new Map<string, HitResult>(Object.entries(HitResult).map(([name, value]) => [name, value]))

/** 判定计数表 → 存档形状（名字作键）。`None`（尚未判定）不是一种判定结果，不存。 */
export function toStoredStatistics(counts: ReadonlyMap<HitResult, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [result, count] of counts) {
    if (result === HitResult.None) continue
    const name = NAME_BY_RESULT.get(result)
    if (name !== undefined) out[name] = count
  }
  return out
}

function fromStoredStatistics(stored: Readonly<Record<string, number>>): Map<HitResult, number> {
  const out = new Map<HitResult, number>()
  for (const [name, count] of Object.entries(stored)) {
    const result = RESULT_BY_NAME.get(name)
    if (result === undefined || result === HitResult.None) continue
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) continue
    out.set(result, count)
  }
  return out
}

function isPlainCountTable(value: unknown): value is Readonly<Record<string, number>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface StoredJudgementCounts {
  readonly scoreResultCounts: Map<HitResult, number>
  readonly maximumResultCounts: Map<HitResult, number>
}

/** 记录里存的判定计数与满数；旧记录（没有 `statistics`）返回 `null`。只有满数没有实际计数也算没有。 */
export function storedStatisticsOf(record: Pick<StoredScoreRecord, 'statistics' | 'maximumStatistics'>): StoredJudgementCounts | null {
  if (!isPlainCountTable(record.statistics)) return null
  return {
    scoreResultCounts: fromStoredStatistics(record.statistics),
    maximumResultCounts: isPlainCountTable(record.maximumStatistics) ? fromStoredStatistics(record.maximumStatistics) : new Map(),
  }
}
