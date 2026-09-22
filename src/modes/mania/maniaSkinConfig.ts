// 39b 号票 U14：按当前生效皮肤查询 [Mania] 段配置——**谱面自带层永不作答**（`deb3fc6` 起：
// 官方 `LegacyBeatmapSkin.cs:21` 的 `AllowManiaConfigLookups => false`，`LegacySkin.cs:111`
// 据此对 mania 配置查找直接 `break`，本仓 `buildBeatmapSkinLayer` 已对齐传 `false`，见
// `beatmapSkinLayer.ts` 头注释「第三处区别」），实际参与的只有玩家已导入的 `.osk` 层与内置默认。
// 官方按键数精确匹配查询在
// `osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:211-215`
// （`GetConfig<TLookup,TValue>` 用 `new LegacyManiaSkinConfigurationLookup(beatmap.TotalColumns, ...)`
// 精确按 `beatmap.TotalColumns` 查询，查不到就是这个键位数皮肤没有自定义配置）；查不到时回落默认
// 的判据在 `osu.Game/Skinning/LegacySkin.cs:138-139`——本文件的 `resolveManiaSkinConfig` 逐字对应
// 这两处，不做最接近列数之类的模糊匹配（修复轮 1：此前写的 `:30-35` 是 `hit_result_mapping` 字典，
// 与本文件功能无关，属于官方出处抄错，已回参照树重新核对更正）。

import { currentSkin } from '../../skin/currentSkin.ts'
import type { LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'

/**
 * 按精确键位数查询当前生效皮肤（谱面自带层永不作答 mania 配置，见文件头注释；实际只问玩家已导入
 * 的 `.osk` 层，再落到内置默认）的 [Mania] 段配置。
 *
 * 返回 `null` 的唯一情形是**压根没有导入任何 `.osk` 皮肤**——`ComposedSkin` 落到 `DefaultSkin`，
 * 那里没有任何 `Mania:` 键。**已导入皮肤但这个键位数没有声明 `[Mania]` 段时不再返回 null**
 * （39c-mania L1，leader 2026-09-23 裁定）：官方 `LegacySkin.cs:136-139` 的 `lookupForMania`
 * 现造并缓存一份 `new LegacyManiaSkinConfiguration(keys)`（`LegacyManiaSkinConfiguration.cs:67-80`，
 * ColumnWidth 全填 `DEFAULT_COLUMN_SIZE`=48、HitPosition=`DEFAULT_HIT_POSITION`=124.8），
 * `LegacySkinLayer.getConfig` 已对齐这个行为。调用方仍然要处理 `null`（完全没导入皮肤时）、
 * 回落到自己的无皮肤版式（本模块 `columns.ts`/`ManiaPlayfieldRenderer.ts` 的默认列宽/判定线）。
 */
export function resolveManiaSkinConfig(keys: number): LegacyManiaSkinConfig | null {
  const config = currentSkin.getConfig<LegacyManiaSkinConfig>(`Mania:${keys}`)
  return config ?? null
}
