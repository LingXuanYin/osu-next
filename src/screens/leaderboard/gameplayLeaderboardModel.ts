export const TRACKED_ROW_ID = 'tracked'

/** 官方 `SoloGameplayLeaderboardProvider.cs`：`Scheduler.AddDelayed(sort, 1000, true)`。 */
export const RESORT_INTERVAL_MS = 1000

export interface LeaderboardHistoryScore {
  id: string
  totalScore: number
  accuracy: number
  highestCombo: number
  playedAt: number
}

export interface TrackedScore {
  totalScore: number
  accuracy: number
  highestCombo: number
}

export interface LeaderboardRow {
  id: string
  tracked: boolean
  totalScore: number
  accuracy: number
  combo: number
  /** 历史成绩的游玩时刻；本局没有。 */
  playedAt: number | null
  /** 名次（1 起）。只在重排时更新。 */
  position: number
}

/**
 * 单人游玩排行榜的数据：历史成绩 + 本局一条，照官方 `SoloGameplayLeaderboardProvider`。
 *
 * 排序键：总分降序；平分时本局（`TotalScoreTiebreaker = long.MaxValue`）排在所有已有成绩之后；已有成绩之间按
 * 官方 `TotalScoreTiebreaker`（本地成绩没有 OnlineID，取游玩时刻的秒数）升序，即早打的在前。
 * 名次 = 排序下标 + 1（本项目只有本机成绩，恒不是 partial）。
 *
 * 读数（`rows()` 里的分数、准确率、连击）是活的，名次与顺序只在重排时更新：本局总分一变就把「排序已失效」标上，
 * 失效时每 1000 ms 重排一次（`sorting.Invalidate()` + 每秒一次的 `sort()`）。时间由调用方传入，模型里没有定时器。
 */
export function createGameplayLeaderboard(createdAtMs: number) {
  let history: LeaderboardRow[] = []
  const tracked: LeaderboardRow = { id: TRACKED_ROW_ID, tracked: true, totalScore: 0, accuracy: 1, combo: 0, playedAt: null, position: 1 }
  let sorted: LeaderboardRow[] = [tracked]
  let sortingValid = true
  let nextTickMs = createdAtMs + RESORT_INTERVAL_MS

  function sort(): void {
    sorted = [...history, tracked].sort((a, b) => b.totalScore - a.totalScore || Number(a.tracked) - Number(b.tracked) || (a.playedAt ?? 0) - (b.playedAt ?? 0))
    sorted.forEach((row, i) => {
      row.position = i + 1
    })
    sortingValid = true
  }

  return {
    setHistory(scores: readonly LeaderboardHistoryScore[], _nowMs: number): void {
      history = scores.map((s) => ({ id: s.id, tracked: false, totalScore: s.totalScore, accuracy: s.accuracy, combo: s.highestCombo, playedAt: s.playedAt, position: 0 }))
      sort()
    },
    update(score: TrackedScore, nowMs: number): void {
      // 到点的重排先按这一帧之前的分数做，再收这一帧的新分数。
      if (nowMs >= nextTickMs) {
        if (!sortingValid) sort()
        nextTickMs += Math.ceil((nowMs - nextTickMs + 1) / RESORT_INTERVAL_MS) * RESORT_INTERVAL_MS
      }
      if (score.totalScore !== tracked.totalScore) sortingValid = false
      tracked.totalScore = score.totalScore
      tracked.accuracy = score.accuracy
      tracked.combo = score.highestCombo
    },
    rows(): readonly LeaderboardRow[] {
      return sorted
    },
  }
}
