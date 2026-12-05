// #50 D2：选歌页官方排行榜（范围「全球」）的状态机。照官方 `pinned-b11b274d`：
//   · 状态与先后：`Online/Leaderboards/LeaderboardManager.cs:84-130`——先看登录（`NotLoggedIn`），再看谱面有没有在线 id（`BeatmapUnavailable`），
//     再看要不要 supporter（`NotSupporter`：全球榜按 mods 过滤要 supporter，`BeatmapLeaderboardScope.RequiresSupporter`），然后才请求；
//     请求失败是 `NetworkFailure`（这里叫 `unavailable`），空榜 `NoScores`（`BeatmapLeaderboardWedge.cs:293-296`）。
//     官方在谱面的在线状态 ≤ Pending 时也给 `BeatmapUnavailable`；本地导入的谱面没有在线状态，只看 `beatmapId > 0`，服务器回 404 时同样落到这一态。
//   · 防抖：官方在线范围换谱面后 300 ms 才请求（`BeatmapLeaderboardWedge.cs:241-264`）；本站按 #50 的要求是停留 ≥ 500 ms（`BOARD_DWELL_MS`）才发，快速翻歌不发。
//     缓存里已经有的（3 分钟内存缓存，`osuApi.ts`）立即落地。
//   · 迟到的结果：官方 `updateScores` 对不上当前谱面就丢掉（`:269-280`）；这里每次输入变化换一代，旧一代的结果不落地。
//   · 不自动重试（官方 `NetworkFailure` 的占位是可点的「重新获取」，`:509-513`；本站的「暂时不可用」不自动重试）。

import type { RulesetId } from '../beatmap/types.ts'
import type { AccountPhase } from './osuAccount.ts'
import type { BoardQuery, BoardScores, OnlineResult } from './osuApi.ts'
import { apiRulesetOf, type OnlineScore } from './osuScores.ts'
import type { StoredScoreRecord } from '../scores/types.ts'

/** 选中谱面后停留这么久才请求。 */
export const BOARD_DWELL_MS = 500

export interface BoardInput {
  phase: AccountPhase
  /** 当前用户是不是 supporter（`me` 的 `is_supporter`）。 */
  supporter: boolean
  /** 选中难度的在线 id（`.osu` 的 `BeatmapID`；本地导入、未上架的是 0 或负数）。 */
  beatmapId: number
  mode: RulesetId
  /** `boardModsOf` 的结果。 */
  mods: readonly string[] | null
}

export type BoardState =
  /** 中转没启用（或还没探测完）：范围切换不出现，这一态不渲染。 */
  | { kind: 'hidden' }
  | { kind: 'notLoggedIn' }
  | { kind: 'beatmapUnavailable' }
  | { kind: 'notSupporter' }
  | { kind: 'retrieving' }
  | { kind: 'unavailable' }
  | ({ kind: 'list' } & BoardScores)

export type BoardGate = Exclude<BoardState, { kind: 'list' } | { kind: 'unavailable' }> | { kind: 'fetch'; query: BoardQuery }

/** 「Selected Mods」开关关着不按 mods 过滤；开着按当前 mods 精确过滤（官方 `BeatmapLeaderboardWedge.cs:252` 的 `FilterBySelectedMods ? mods : null`）。 */
export function boardModsOf(filterBySelectedMods: boolean, activeMods: readonly string[]): readonly string[] | null {
  return filterBySelectedMods ? [...activeMods] : null
}

/** 不请求就能定的状态；要请求时给出请求。 */
export function boardGate(input: BoardInput): BoardGate {
  if (input.phase === 'disabled' || input.phase === 'unknown') return { kind: 'hidden' }
  if (input.phase === 'signedOut') return { kind: 'notLoggedIn' }
  if (input.phase === 'connecting') return { kind: 'retrieving' }
  if (!Number.isSafeInteger(input.beatmapId) || input.beatmapId <= 0) return { kind: 'beatmapUnavailable' }
  if (input.mods !== null && !input.supporter) return { kind: 'notSupporter' }
  return { kind: 'fetch', query: { beatmapId: input.beatmapId, mode: apiRulesetOf(input.mode), mods: input.mods } }
}

export interface BoardControllerDeps {
  fetch: (query: BoardQuery) => Promise<OnlineResult<BoardScores>>
  /** 缓存里新鲜的结果（不请求）。 */
  peek: (query: BoardQuery) => BoardScores | null
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
  onState: (state: BoardState) => void
}

export interface BoardController {
  update(input: BoardInput): void
  dispose(): void
}

const queryKey = (q: BoardQuery): string => `${q.beatmapId}|${q.mode}|${q.mods === null ? '*' : [...q.mods].sort().join(',')}`

export function createBoardController(deps: BoardControllerDeps): BoardController {
  let timer: unknown = null
  let generation = 0
  let lastKey: string | null = null

  const cancel = (): void => {
    if (timer !== null) deps.clearTimeout(timer)
    timer = null
  }

  return {
    update(input) {
      const gate = boardGate(input)
      if (gate.kind !== 'fetch') {
        cancel()
        generation++
        lastKey = null
        deps.onState(gate)
        return
      }
      const key = queryKey(gate.query)
      if (key === lastKey) return
      lastKey = key
      cancel()
      const gen = ++generation
      const cached = deps.peek(gate.query)
      if (cached !== null) {
        deps.onState({ kind: 'list', ...cached })
        return
      }
      deps.onState({ kind: 'retrieving' })
      timer = deps.setTimeout(() => {
        timer = null
        void deps.fetch(gate.query).then((res) => {
          if (gen !== generation) return
          if (res.ok) deps.onState({ kind: 'list', ...res.value })
          else deps.onState(res.reason === 'notFound' ? { kind: 'beatmapUnavailable' } : res.reason === 'signedOut' ? { kind: 'notLoggedIn' } : { kind: 'unavailable' })
        })
      }, BOARD_DWELL_MS)
    },
    dispose() {
      cancel()
      generation++
      lastKey = null
    },
  }
}

// ---- 卡片用的记录 ----------------------------------------------------------------------------------------------------------

/** 官方成绩在卡片上多出来的几样（官方 `BeatmapLeaderboardScore` 的头像、用户名、名次，`:203-260`；`own` = 自己的成绩，官方高亮，`BeatmapLeaderboardWedge.cs:303-304`）。 */
export interface OnlineEntryInfo {
  readonly scoreId: number
  readonly username: string
  readonly avatarUrl: string | null
  /** 名次（榜内是列表位置，个人最好是服务器给的 `position`）；没有为 null。 */
  readonly position: number | null
  readonly own: boolean
}

/** 排行榜卡片的记录：本地成绩，或带 `online` 的官方成绩（形状与本地记录相同，卡片、详情页照同一套读）。 */
export type LeaderboardRecord = StoredScoreRecord & { readonly online?: OnlineEntryInfo }

export function isOnlineRecord(record: LeaderboardRecord): record is LeaderboardRecord & { readonly online: OnlineEntryInfo } {
  return record.online !== undefined
}

/** 选中难度的身份：官方成绩的谱面身份一律取它（官方 `ToScoreInfo(rulesets, newCriteria.Beatmap)` 也是把成绩挂到当前谱面上，`LeaderboardManager.cs:131-136`）。 */
export type BoardDifficulty = Pick<StoredScoreRecord, 'beatmapMd5' | 'mode' | 'title' | 'titleUnicode' | 'artist' | 'artistUnicode' | 'version'>

/**
 * 官方成绩 → 卡片记录。分数用 `total_score`（标准化）：本地榜显示的也是标准化总分，本站没有「分数显示模式」（经典）设置，跟着本地榜走。
 * 判定计数照搬（详情页的判定计数读它，`storedStatistics.ts`）；没有回放，详情页走「统计不可用」那条路（`scoreDetail.ts` 的 `onlineScore`）。
 */
export function onlineRecordOf(score: OnlineScore, diff: BoardDifficulty, info: { position: number | null; own: boolean }): LeaderboardRecord {
  return {
    id: `online:${score.id}`,
    beatmapMd5: diff.beatmapMd5,
    mode: diff.mode,
    title: diff.title,
    titleUnicode: diff.titleUnicode,
    artist: diff.artist,
    artistUnicode: diff.artistUnicode,
    version: diff.version,
    totalScore: score.totalScore,
    accuracy: score.accuracy,
    highestCombo: score.maxCombo,
    rank: score.rank,
    mods: score.mods,
    playedAt: score.endedAt,
    statistics: score.statistics,
    maximumStatistics: score.maximumStatistics,
    online: { scoreId: score.id, username: score.username, avatarUrl: score.avatarUrl, position: info.position, own: info.own },
  }
}

/** 排行榜面板（`LeaderboardPanel.svelte`）的官方榜输入。 */
export interface OnlineBoardView {
  state: BoardState
  /** 个人最好（`user_score`）；没有为 null。 */
  personalBest: { record: LeaderboardRecord; position: number | null; total: number | null } | null
}
