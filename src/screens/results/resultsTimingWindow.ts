// #17 PR-B：结算页偏差刻度条用的 300（Great）判定窗半宽（谱面时间，毫秒）。与游玩时各模式 ruleset 装载谱面时算判定窗的路径相同：
//   - osu：`odToHitWindows(od).great`（`OsuRuleset.loadBeatmap`，官方 `OsuHitWindows`）；
//   - taiko：`odToTaikoHitWindows(od).great`（`TaikoRuleset.loadBeatmap`，官方 `TaikoHitWindows`）；
//   - mania：`odToManiaHitWindows(od, HR/EZ 乘数, 变速乘数).great`（`ManiaRuleset.loadBeatmap`，官方 `ManiaHitWindows`；300 是 Great，320 的 Perfect 更窄）；
//   - catch：没有时间判定窗（官方 `CatchHitWindows` 只有 Great 一档且不计 UR），返回 `null`。
// `overallDifficulty` 是烤过 mods 之后的值（`applyModsToBeatmap` 的结果，HR / EZ 改 osu 与 taiko 的 OD；mania 不烤 OD，改乘数）。

import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import { mapTimelineOf, type MapTimeline } from './comboTimeline.ts'
import { odToHitWindows } from '../../difficulty/difficultyRanges.ts'
import { odToManiaHitWindows } from '../../modes/mania/hitWindows.ts'
import { odToTaikoHitWindows } from '../../modes/taiko/hitWindows.ts'
import { maniaHitWindowDifficultyMultiplierForMods, maniaHitWindowSpeedMultiplierForMods } from '../../mods/applyModsToBeatmap.ts'
import type { SelectedModSettings } from '../../mods/modSettings.ts'

export function greatWindowMs(mode: RulesetId, overallDifficulty: number, mods: readonly string[], settings?: SelectedModSettings): number | null {
  if (!Number.isFinite(overallDifficulty)) return null
  switch (mode) {
    case 'osu':
      return odToHitWindows(overallDifficulty).great
    case 'taiko':
      return odToTaikoHitWindows(overallDifficulty).great
    case 'mania':
      return odToManiaHitWindows(overallDifficulty, maniaHitWindowDifficultyMultiplierForMods(mods), maniaHitWindowSpeedMultiplierForMods(mods, settings)).great
    default:
      return null
  }
}

/**
 * 结算页数据带要的两样（`App.svelte` 进结算页时算，详情页读得到谱面时也算）：全曲连击条的时间轴与 300 判定窗。
 * `moddedBeatmap` 是烤过 mods 的谱面（`applyModsToBeatmap`，与游玩同一份）。
 */
export function resultsTimingOf(
  mode: RulesetId,
  moddedBeatmap: Pick<Beatmap, 'hitObjects' | 'breaks' | 'difficulty'>,
  mods: readonly string[],
  settings?: SelectedModSettings,
): { mapTimeline: MapTimeline | null; greatWindowMs: number | null } {
  return {
    mapTimeline: mapTimelineOf(moddedBeatmap.hitObjects, moddedBeatmap.breaks),
    greatWindowMs: greatWindowMs(mode, moddedBeatmap.difficulty.overallDifficulty, mods, settings),
  }
}
