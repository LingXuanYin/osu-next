// 07b：Argon 进度条的时间文字与难度图的计算。出处与期望值的手算见 `songProgressModel.test.mts` 头注释；画面在 `ArgonSongProgress.svelte`。

import type { Beatmap } from '../../beatmap/types.ts'
import { sliderDurationMs } from '../../beatmap/parser.ts'

/** `SongProgressInfo.formatTime`（`:166`）：`[-]⌊总分钟⌋:秒(两位)`，秒与分按绝对值取。 */
export function formatInfoTime(ms: number): string {
  const abs = Math.abs(ms)
  const totalSeconds = Math.trunc(abs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${ms < 0 ? '-' : ''}${minutes}:${String(seconds).padStart(2, '0')}`
}

/**
 * 当前 / 剩余时间文字（`SongProgressInfo.Update`，`:141-163`）：当前 = `⌊(时间 − 开始) / 1000⌋` 秒；剩余 = `结束 − 时间`。
 * 官方只在「整秒变了 且 当前 < 长度」时才更新文字（打完之后停在最后一次的文字上）；这里无状态地按当前时间算，打完之后读数照算，是已知的细小差异。
 */
export function infoTexts(timeMs: number, startMs: number, endMs: number): { current: string; left: string } {
  const songCurrentMs = timeMs - startMs
  return { current: formatInfoTime(Math.floor(songCurrentMs / 1000) * 1000), left: formatInfoTime(endMs - timeMs) }
}

const TIER_COUNT = 5
const DISPLAY_GRANULARITY = 200

export interface GraphSegment {
  readonly tier: number
  /** 0–1，占整条的比例。 */
  readonly start: number
  readonly end: number
}

/** 难度图的每层颜色：灰 0.2、透明度 0.1，叠加混合（`ArgonSongProgressGraph.cs:64`）。层数见 `GRAPH_TIER_COUNT`。 */
export const GRAPH_TIER_COUNT = TIER_COUNT

/**
 * 难度图的连续段（`ArgonSongProgressGraph.Objects` + `SegmentedGraph.recalculateSegments`）。
 * `objects` 是物件的 [开始, 结束]（毫秒），`firstHitMs` / `lastHitMs` 是播放范围（`CalculatePlayableBounds`）。
 */
export function graphSegments(objects: readonly { startMs: number; endMs: number }[], firstHitMs: number, lastHitMs: number): GraphSegment[] {
  if (objects.length === 0) return []
  const values = new Array<number>(DISPLAY_GRANULARITY).fill(0)
  const interval = (lastHitMs - firstHitMs + 1) / DISPLAY_GRANULARITY
  for (const o of objects) {
    const startRange = Math.trunc((o.startMs - firstHitMs) / interval)
    const endRange = Math.trunc((o.endMs - firstHitMs) / interval)
    for (let i = Math.max(startRange, 0); i <= Math.min(endRange, DISPLAY_GRANULARITY - 1); i++) values[i]!++
  }
  const max = Math.max(...values)
  const tiers = values.map((v) => (max > 0 ? Math.floor((v / max) * TIER_COUNT) : 0))
  const segments: GraphSegment[] = []
  const pending: (number | null)[] = new Array<number | null>(TIER_COUNT).fill(null)
  for (let i = 0; i < tiers.length; i++) {
    for (let tier = 0; tier < TIER_COUNT; tier++) {
      if (tiers[i]! >= tier) {
        if (pending[tier] === null) pending[tier] = i / tiers.length
      } else if (pending[tier] !== null) {
        segments.push({ tier, start: pending[tier]!, end: i / tiers.length })
        pending[tier] = null
      }
    }
  }
  for (let tier = 0; tier < TIER_COUNT; tier++) if (pending[tier] !== null) segments.push({ tier, start: pending[tier]!, end: 1 })
  return segments.sort((a, b) => a.tier - b.tier || a.start - b.start)
}

/**
 * 难度图的物件区间（官方 `h.StartTime` 与 `h.GetEndTime()`，`ArgonSongProgressGraph.cs:41-42`）：单点取起点、转盘与长条取结束时刻、滑条取完整行程。
 * 结束时刻的取法与 `getLastObjectTime`（`parser.ts`）逐物件一致。
 */
export function graphObjectsOf(beatmap: Beatmap): { startMs: number; endMs: number }[] {
  return beatmap.hitObjects.map((o) => ({
    startMs: o.time,
    endMs:
      o.kind === 'spinner' || o.kind === 'maniaHold'
        ? o.endTime
        : o.kind === 'slider'
          ? o.time + sliderDurationMs(beatmap, o, { optimiseCatmull: beatmap.general.mode === 'osu' })
          : o.time,
  }))
}
