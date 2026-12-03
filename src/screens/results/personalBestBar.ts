// #17 PR-B：结算页总分下面那一条「个人最佳增量条」：底色一段是原来的最佳，评级色一段是这一局多出来的，白色竖针标在原最佳处。
// 尺子按满分 1,000,000 量（标准化计分的上限，官方 `ScoreProcessor.MAX_SCORE`）；超出（经典计分换算后、或带加分 mod）时尺子跟着放大到两者里大的那个，不溢出轨道。
// 纯函数，组件只画。

/** 标准化计分的满分（官方 `osu.Game/Rulesets/Scoring/ScoreProcessor.cs` 的 `MAX_SCORE`）。 */
export const PB_SCALE_MIN = 1_000_000

export type PbState =
  /** 这张谱面的第一条本地成绩：整条是本局，没有针。 */
  | 'first'
  /** 刷新了最佳：底段到原最佳，增量段从原最佳到本局。 */
  | 'new-best'
  /** 与原最佳同分（同分取最早，本局不算新的最佳）。 */
  | 'equal'
  /** 没超过：底段到本局，针在原最佳处（在本局右边）。 */
  | 'below'
  /** 失败的局：不比较，只画本局。 */
  | 'failed'
  /** 不知道（本地成绩还没读完、读失败、autoplay 不存档）：只画本局。 */
  | 'unknown'

export interface PbBar {
  readonly state: PbState
  /** 本局与原最佳在轨上的位置（0..1）；没有原最佳时 `bestAt` 为 `null`。 */
  readonly currentAt: number
  readonly bestAt: number | null
  /** 本局 − 原最佳；没有原最佳时为 `null`。 */
  readonly delta: number | null
  readonly previousBest: number | null
}

/**
 * `previousBest`：这张谱面其余本地成绩里最高的总分（`ScoreContext.rows[0]`）；其余成绩为空时传 `null` 且 `known = true`（第一条）。
 * `personalBest`：`buildScoreContext` 的判定（同分取最早），新的最佳以它为准，不自己比总分。
 */
export function personalBestBar(input: {
  readonly totalScore: number
  readonly previousBest: number | null
  readonly personalBest: boolean
  readonly hasFailed: boolean
  /** 本地成绩是否已读到、且本局会存档（不是 autoplay）。 */
  readonly known: boolean
}): PbBar {
  const score = Number.isFinite(input.totalScore) ? Math.max(0, input.totalScore) : 0
  const best = input.previousBest !== null && Number.isFinite(input.previousBest) ? Math.max(0, input.previousBest) : null
  const scale = Math.max(PB_SCALE_MIN, score, best ?? 0)
  const currentAt = score / scale
  if (input.hasFailed) return { state: 'failed', currentAt, bestAt: best === null ? null : best / scale, delta: null, previousBest: best }
  if (!input.known) return { state: 'unknown', currentAt, bestAt: null, delta: null, previousBest: null }
  if (best === null) return { state: 'first', currentAt, bestAt: null, delta: null, previousBest: null }
  const delta = score - best
  const state: PbState = input.personalBest ? 'new-best' : delta === 0 ? 'equal' : 'below'
  return { state, currentAt, bestAt: best / scale, delta, previousBest: best }
}
