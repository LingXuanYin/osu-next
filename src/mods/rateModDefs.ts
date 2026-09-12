
import type { CoreModDef } from './catalogue.ts'

export interface RateRange {
  readonly min: number
  readonly default: number
  readonly max: number
}

export interface TimeRampModDef extends CoreModDef {
  readonly initialRate: RateRange
  readonly finalRate: RateRange
}

export interface AdaptiveSpeedModDef extends CoreModDef {
  readonly initialRate: RateRange
}

export const WIND_UP_DEF: TimeRampModDef = {
  acronym: 'WU',
  name: 'Wind Up',
  type: 'Fun',
  classicHotkey: null,
  initialRate: { min: 0.5, default: 1, max: 1.99 },
  finalRate: { min: 0.51, default: 1.5, max: 2 },
}

export const WIND_DOWN_DEF: TimeRampModDef = {
  acronym: 'WD',
  name: 'Wind Down',
  type: 'Fun',
  classicHotkey: null,
  initialRate: { min: 0.51, default: 1, max: 2 },
  finalRate: { min: 0.5, default: 0.75, max: 1.99 },
}

/** catch 官方没有注册 `ModAdaptiveSpeed`——调用方（面板的 `coreModsForRuleset` 等价物）不应该
 *  对 catch 暴露这个 acronym。 */
export const ADAPTIVE_SPEED_DEF: AdaptiveSpeedModDef = {
  acronym: 'AS',
  name: 'Adaptive Speed',
  type: 'Fun',
  classicHotkey: null,
  initialRate: { min: 0.5, default: 1, max: 2 },
}

export const ADAPTIVE_SPEED_APPLIES_TO = ['osu', 'taiko', 'mania'] as const

/** 扩展后的速率整簇互斥组——`catalogue.ts` 现有的 `['DT','HT','NC','DC']` 需要扩成这一整簇，
 *  不是新增一个独立的组（见文件头 `IncompatibleMods` 出处）。 */
export const EXPANDED_RATE_EXCLUSION_GROUP: readonly string[] = ['DT', 'HT', 'NC', 'DC', 'WU', 'WD', 'AS']
