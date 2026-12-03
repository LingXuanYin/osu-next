// #17 PR-B：全曲连击条上方右侧的断连 / 失败摘要。纯逻辑（文案走 i18n，不碰 DOM）。
// 没有命中事件（存档成绩没有回放）时没有「断没断连」的依据：返回 `null`，调用方既不画摘要也不把它写进 aria-label；
// 否则会对一局可能断过连的成绩说「全程无断连」。

import { t } from '../../i18n/index.ts'
import { ResultsStrings } from '../../i18n/strings/results.ts'
import { formatSongTime } from './comboTimeline.ts'

export interface ComboSummaryInput {
  /** 有命中事件可读（连击条画得出来）。 */
  readonly hasEvents: boolean
  /** 物件 miss 的个数（判定明细里的 Miss）。 */
  readonly missCount: number
  /** 连击条上的断连标记个数（含 tick miss 等其余断连）。 */
  readonly breakCount: number
  /** 物件 miss 的谱面时刻（ms）；只有一两处时把时刻写进摘要。 */
  readonly missTimes: readonly number[]
  /** 失败时刻（谱面时间，ms）；没失败为 `null`。 */
  readonly failTimeMs: number | null
}

export interface ComboSummary {
  readonly text: string
  readonly kind: 'clean' | 'breaks'
}

export function comboSummary(input: ComboSummaryInput): ComboSummary | null {
  if (!input.hasEvents) return null
  const parts: string[] = []
  if (input.missCount > 0) {
    const times = input.missTimes.length > 0 && input.missTimes.length <= 2 ? ` @ ${input.missTimes.map(formatSongTime).join(', ')}` : ''
    parts.push(t(ResultsStrings.statusMisses, { count: input.missCount }) + times)
  } else if (input.breakCount > 0) {
    parts.push(t(ResultsStrings.comboBreaks, { count: input.breakCount }))
  }
  if (input.failTimeMs !== null) parts.push(t(ResultsStrings.comboFailedAt, { time: formatSongTime(input.failTimeMs) }))
  if (parts.length === 0) return { text: t(ResultsStrings.comboNoBreaks), kind: 'clean' }
  return { text: parts.join(' · '), kind: 'breaks' }
}
