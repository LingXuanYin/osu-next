// 皮肤导入模块的公开入口——39 号票范围。`src/screens/*`/`src/modes/*` 接线时应该只从这里 import，
// 不直接 import 具体实现文件（与 `src/skin/index.ts` 同一条边界纪律）。

export { loadOsk } from './loadOsk.ts'
export type { LoadOskResult, LoadOskSuccess, LoadOskFailure } from './loadOsk.ts'

export { buildBeatmapSkinLayer } from './beatmapSkinLayer.ts'

export { LegacySkinLayer } from './LegacySkinLayer.ts'
export type { LegacySkinLayerOptions } from './LegacySkinLayer.ts'

export {
  ComposedSkin,
  DEFAULT_COMPOSED_SKIN_SWITCHES,
  DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT,
} from './ComposedSkin.ts'
export type { ComposedSkinSwitches, ComposedSkinDeps } from './ComposedSkin.ts'

export { normaliseComboColour } from './hspaColour.ts'
export { LEGACY_TEXTURE_CANDIDATES, IMAGE_EXTENSIONS } from './legacyNames.ts'
