// osu 物件的强调色（官方 `DrawableHitObject.AccentColour`）：渲染器给命中圈、滑条着色，判定层给判定光着色，同取这一个。

import { currentSkin } from '../../skin/currentSkin.ts'
import type { RgbColour } from '../../skin/types.ts'

/** 48g：osu 物件问连击色带的两种序号（官方 `IHasComboInformation`）。玩家层与内置层按 `comboIndex`（`IHasComboInformation.cs:70`），
 *  谱面层按 `comboIndexWithOffsets`（`LegacyBeatmapSkin.cs:89-90`）。圈、滑条、转盘的状态都带这两个字段。 */
export interface OsuComboIndices {
  readonly comboIndex: number
  readonly comboIndexWithOffsets: number
}

/**
 * 22l：一个物件的强调色：开 Synesthesia 时是 ruleset 载入谱面时按节拍分数算好的时值色（`OsuModSynesthesia.cs:41-53`，
 * 官方每帧把它覆盖在组合色上），否则是皮肤的连击色。同一种时值色是同一个对象，这里只按引用读，不分配（连击色那一支 `getComboColour` 每次新建对象，逐帧路径别反复问它）。
 */
export function accentOf(accent: RgbColour | null, combo: OsuComboIndices): RgbColour {
  return accent ?? currentSkin.getComboColour(combo.comboIndex, combo.comboIndexWithOffsets)
}
