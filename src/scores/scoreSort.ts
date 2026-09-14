// 29 号票：排行榜排序——票面范围只要求"先做日期与分数"两档，对齐
// `design/screen-song-select.html` 的 `.ss-sort-row`（"排序只 Date/Score 两档"）。

import type { StoredScoreRecord } from './types.ts'

export type ScoreSortMode = 'date' | 'score'

/** 纯函数，不原地修改入参——调用方（`LeaderboardPanel.svelte`）每次排序模式变化时重新算一遍，
 *  不维护一份"已排序"的可变状态。两档都用次级键兜底稳定顺序：按分数排序时分数相同的按更晚的
 *  日期排前面（更近的"打平"更值得看见）；按日期排序时同一时刻不可能有两条记录（`playedAt`
 *  来自 `Date.now()`，同一毫秒内不会有第二局打完），不需要次级键。 */
export function sortScores(scores: readonly StoredScoreRecord[], mode: ScoreSortMode): StoredScoreRecord[] {
  const copy = [...scores]
  if (mode === 'score') {
    copy.sort((a, b) => b.totalScore - a.totalScore || b.playedAt - a.playedAt)
  } else {
    copy.sort((a, b) => b.playedAt - a.playedAt)
  }
  return copy
}
