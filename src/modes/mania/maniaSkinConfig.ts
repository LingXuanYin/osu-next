// 39b 号票 U14：按当前生效皮肤（含谱面自带层）查询 [Mania] 段配置——官方按键数精确匹配查询在
// `osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:211-215`
// （`GetConfig<TLookup,TValue>` 用 `new LegacyManiaSkinConfigurationLookup(beatmap.TotalColumns, ...)`
// 精确按 `beatmap.TotalColumns` 查询，查不到就是这个键位数皮肤没有自定义配置）；查不到时回落默认
// 的判据在 `osu.Game/Skinning/LegacySkin.cs:138-139`——本文件的 `resolveManiaSkinConfig` 逐字对应
// 这两处，不做最接近列数之类的模糊匹配（修复轮 1：此前写的 `:30-35` 是 `hit_result_mapping` 字典，
// 与本文件功能无关，属于官方出处抄错，已回参照树重新核对更正）。

import { currentSkin } from '../../skin/currentSkin.ts'
import type { LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'

/**
 * 按精确键位数查询当前生效皮肤（谱面层优先于玩家层优先于内置默认， 已经
 * 实现这个优先级）的 [Mania] 段配置。查不到（皮肤没有为这个键位数声明过 [Mania] 段，或者压根没有
 * 导入任何皮肤）返回 null，调用方必须自己回落到默认列宽/判定线位置（
 * 导出的 DEFAULT_COLUMN_SIZE/DEFAULT_HIT_POSITION）。
 */
export function resolveManiaSkinConfig(keys: number): LegacyManiaSkinConfig | null {
  const config = currentSkin.getConfig<LegacyManiaSkinConfig>(`Mania:${keys}`)
  return config ?? null
}
