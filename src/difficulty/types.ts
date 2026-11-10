// 难度计算的模式无关接口，简化自归档 `difficulty/types.ts`（14 号票草稿 §2.1）：去掉了
// classic/current 的版本选择——本项目只做 current（16 号票 Note 6），`registry` 因此从
// `Record<RulesetId, Record<Version, Calculator>>` 简化为 `Record<RulesetId, DifficultyCalculator>`。
// `PerformanceCalculator`/`ScoreInput` 整体不建（19 号票 Q5=ii），难度计算器不产出任何被 pp 消费的
// 中间结构。

import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

export type { RulesetId }

/** 四个模式共有的最小形状；各模式在此之上扩展自己的分项难度字段（osu! 见 `osu/calculator.ts`）。 */
export interface DifficultyAttributes {
  readonly starRating: number
  readonly maxCombo: number
}

export interface DifficultyCalculator<TAttributes extends DifficultyAttributes = DifficultyAttributes> {
  readonly mode: RulesetId
  /** 供持久化星级缓存做失效判断的内部版本戳，对齐官方 `DifficultyCalculator.Version`（yyyyMMdd）。 */
  readonly version: number
  /** 22i：`settings` 是 mod 的设置值（`src/mods/modSettings.ts`），缺的取默认；速率与 osu HD 的 only_fade_approach_circles 读它。 */
  calculate(beatmap: Beatmap, mods?: readonly string[], settings?: SelectedModSettings): Promise<TAttributes>
}
