// 局内速率的三档驱动规则（23b 号票），游玩屏（`Gameplay.svelte`）与成绩详情页的重新模拟（`replay/resimulate.ts`，30 号票）共用这一份。
//
// 三簇速率 mod 互斥（`EXPANDED_RATE_EXCLUSION_GROUP`，见 `rateModDefs.ts`），一局到底按哪条规则驱动速率，由 mods 决定：
//   - `constant`：DT / HT / NC / DC 或没有变速 mod，整局一个速率（`clockRateForMods`）。
//   - `windRamp`：Wind Up / Wind Down，按谱面时间从初速爬到终速（`timeRamp.ts`）。
//   - `adaptive`：Adaptive Speed，速率由 ruleset 自己按判定反馈演进（`enableAdaptiveSpeed`），不经过 `sampleRateMode`。
// 命中事件里记的 `gameplayRate` 来自 ruleset 当时的速率，UR 逐事件按它换算（`unstableRate.ts`），所以重新模拟必须按原局同样的规则驱动速率，
// 否则带变速 mod 的成绩 UR 会不同。
//
// 22i：Wind Up/Down 的 InitialRate/FinalRate 与 DT/HT/NC/DC 的 SpeedChange 读这一局的设置值（`modSettingsConsumers.ts` 的 `timeRampRatesOf`、
// `difficulty/rateMods.ts` 的 `clockRateForMods`）。游玩屏传选中集合或回放携带的那份，重新模拟传回放携带的那份；不传即全取默认。

import { getLastObjectTime } from '../beatmap/parser.ts'
import type { Beatmap } from '../beatmap/types.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import type { SelectedModSettings } from './modSettings.ts'
import { timeRampRatesOf } from './modSettingsConsumers.ts'
import { computeTimeRampBounds, applyTimeRampRate, type TimeRampBounds } from './timeRamp.ts'

export type RateMode =
  | { kind: 'constant'; rate: number }
  | { kind: 'windRamp'; initialRate: number; finalRate: number; bounds: TimeRampBounds }
  | { kind: 'adaptive' }

/**
 * 对应官方 `ModTimeRamp.ApplyToBeatmap` 用到的两个锚点：`beatmap.HitObjects.First().StartTime` /
 * `beatmap.GetLastObjectTime()`（`GetLastObjectTime => HitObjects.Max(h => h.GetEndTime())`）。末物件结束时刻用 `parser.ts` 的
 * `getLastObjectTime`：滑条取完整行程，与游戏内菜单的歌曲进度（`menuPlayableBounds`）共用同一份，不再有私有副本。
 */
function computeBeatmapTimeRampBounds(bm: Beatmap): TimeRampBounds {
  if (bm.hitObjects.length === 0) return computeTimeRampBounds(0, 0)
  return computeTimeRampBounds(bm.hitObjects[0]!.time, getLastObjectTime(bm))
}

/** 按 mods 判定这一局该走哪一档。`bm` 是烤过 HR/EZ 的谱面（`playedBeatmap`）；`settings` 是这一局 mod 的设置值（缺的取默认）。 */
export function determineRateMode(mods: readonly string[], bm: Beatmap, settings: SelectedModSettings = {}): RateMode {
  const mode = bm.general.mode
  if (mods.includes('WU')) return { kind: 'windRamp', ...timeRampRatesOf(mode, settings, 'WU'), bounds: computeBeatmapTimeRampBounds(bm) }
  if (mods.includes('WD')) return { kind: 'windRamp', ...timeRampRatesOf(mode, settings, 'WD'), bounds: computeBeatmapTimeRampBounds(bm) }
  if (mods.includes('AS')) return { kind: 'adaptive' }
  return { kind: 'constant', rate: clockRateForMods(mods, settings) }
}

/** `adaptive` 档不经过这个函数——它的瞬时速率由 `ruleset` 自己按判定反馈演进
 *  （`enableAdaptiveSpeed`），调用方改读 `ruleset.getGameplayRate()`。 */
export function sampleRateMode(mode: RateMode, nowMs: number): number {
  if (mode.kind === 'constant') return mode.rate
  if (mode.kind === 'windRamp') return applyTimeRampRate(nowMs, mode.initialRate, mode.finalRate, mode.bounds)
  return 1 // 不应该被调用到——调用点都先判过 `mode.kind !== 'adaptive'`。
}
