// #17 PR-3：catch 的接盘位置分布（本仓补的，官方没有：官方 catch 的统计面板只有 pp 构成图，`CatchRuleset.CreateStatisticsForScore`，`CatchRuleset.cs:268-277`，
// `pinned-b11b274d`；本仓没有 pp，方案 2.7）。
//
// 数据本来就在成绩里：catch 每个果实 / 水滴 / 小水滴的判定事件带着它的 playfield 横坐标（`CatchRuleset.judge()` 的 `position: { x: o.x, y: 0 }`，0..512）
// 与判定结果（接住或漏接），实况与回放重新模拟走同一条路，所以不用改 ruleset。按横坐标等宽分格，每格数接住与漏接各多少，
// 画出来就是「物件落在哪、哪一段漏得多」。香蕉（`LargeBonus` / `SmallBonus`）是奖励、位置随机，不算；没有位置的事件不算。

import { HitResult } from '../../scoring/hitResult.ts'
import type { HitEvent } from '../../scoring/hitEvent.ts'

/** catch 的 playfield 宽（`CatchPlayfield.WIDTH`，osu!pixel）。 */
export const CATCH_PLAYFIELD_WIDTH = 512

const CAUGHT: ReadonlySet<HitResult> = new Set<HitResult>([HitResult.Great, HitResult.LargeTickHit, HitResult.SmallTickHit])
const MISSED: ReadonlySet<HitResult> = new Set<HitResult>([HitResult.Miss, HitResult.LargeTickMiss, HitResult.SmallTickMiss])

export interface CatchBin {
  readonly caught: number
  readonly missed: number
}

export interface CatchPositionBins {
  readonly bins: readonly CatchBin[]
  readonly caught: number
  readonly missed: number
  /** 单格最高的（接住 + 漏接）数，柱高的分母。 */
  readonly peak: number
}

export function catchPositionBins(events: readonly HitEvent[], binCount: number): CatchPositionBins {
  const caught = new Array<number>(binCount).fill(0)
  const missed = new Array<number>(binCount).fill(0)
  let caughtTotal = 0
  let missedTotal = 0
  for (const event of events) {
    if (event.position === null) continue
    const isCaught = CAUGHT.has(event.result)
    if (!isCaught && !MISSED.has(event.result)) continue
    const bin = Math.min(binCount - 1, Math.max(0, Math.floor((event.position.x / CATCH_PLAYFIELD_WIDTH) * binCount)))
    if (isCaught) {
      caught[bin]!++
      caughtTotal++
    } else {
      missed[bin]!++
      missedTotal++
    }
  }
  const bins = caught.map((c, i): CatchBin => ({ caught: c, missed: missed[i]! }))
  return { bins, caught: caughtTotal, missed: missedTotal, peak: bins.reduce((m, b) => Math.max(m, b.caught + b.missed), 0) }
}

export type CatchThird = 'left' | 'centre' | 'right'

export interface CatchPositionSummary {
  readonly caught: number
  readonly total: number
  /** 漏接最多的三分之一（并列时靠左的优先）；一个都没漏时为 `null`。 */
  readonly worstThird: CatchThird | null
}

export function catchPositionSummary(bins: readonly CatchBin[]): CatchPositionSummary {
  const thirds = [0, 0, 0]
  let caught = 0
  let total = 0
  bins.forEach((bin, i) => {
    caught += bin.caught
    total += bin.caught + bin.missed
    thirds[Math.min(2, Math.floor((i / bins.length) * 3))]! += bin.missed
  })
  const worst = Math.max(...thirds)
  const names: readonly CatchThird[] = ['left', 'centre', 'right']
  return { caught, total, worstThird: worst > 0 ? names[thirds.indexOf(worst)]! : null }
}
