// 21b-2 号票：保存失败的一局时，写进成绩库的那份输入（`saveScore` 的 `SaveScoreInput`）。
//
// 等级恒为 F（Q5）：官方失败的一局在保存前经 `ScoreProcessor.FailScore` 把等级定成 F（`osu.Game/Rulesets/Scoring/ScoreProcessor.cs:510`，pinned-b11b274d），
// 通过的一局到不了 F，所以 rank 一项就能分出是否失败，不另加字段。`state.rank` 是按准确率算的（失败局也有一个 D / C / B……），这里不取它。
// 其余字段与 `App.svelte` 的 `handleFinish` 里通过一局的入库口径相同。

import type { RulesetId } from '../beatmap/types.ts'
import type { Replay } from '../replay/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { HitResult } from '../scoring/hitResult.ts'
import type { SaveScoreInput } from './scoreStore.ts'

export interface FailedScoreSource {
  readonly beatmapMd5: string
  readonly beatmap: {
    readonly general: { readonly mode: RulesetId }
    readonly metadata: { readonly title: string; readonly titleUnicode?: string; readonly artist: string; readonly artistUnicode?: string; readonly version: string }
  }
  readonly mods: readonly string[]
  /** 失败那一刻的成绩快照（`ModeRulesetScoreState` 的这几项，HP 闩锁之后不再变）。48o：判定计数与满数一并存（与通过局的入库口径相同）。 */
  readonly state: {
    readonly totalScore: number
    readonly accuracy: number
    readonly highestCombo: number
    readonly rank: ScoreRank
    readonly scoreResultCounts?: ReadonlyMap<HitResult, number>
    readonly maximumResultCounts?: ReadonlyMap<HitResult, number>
  }
  readonly replay: Replay
  readonly playedAt: number
}

export function failedScoreInput(source: FailedScoreSource): SaveScoreInput {
  return {
    beatmapMd5: source.beatmapMd5,
    mode: source.beatmap.general.mode,
    title: source.beatmap.metadata.title,
    titleUnicode: source.beatmap.metadata.titleUnicode,
    artist: source.beatmap.metadata.artist,
    artistUnicode: source.beatmap.metadata.artistUnicode,
    version: source.beatmap.metadata.version,
    totalScore: source.state.totalScore,
    accuracy: source.state.accuracy,
    highestCombo: source.state.highestCombo,
    rank: ScoreRank.F,
    // 原生数组副本：`screen` 是 `$state`，里面的 `mods` 是 Proxy，IndexedDB 的结构化克隆认不出它（见 `App.svelte` `handleFinish` 的同一处注释）。
    mods: [...source.mods],
    replay: source.replay,
    scoreResultCounts: source.state.scoreResultCounts,
    maximumResultCounts: source.state.maximumResultCounts,
    now: () => source.playedAt,
  }
}
