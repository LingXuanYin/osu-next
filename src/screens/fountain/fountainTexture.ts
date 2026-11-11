// 05c：喷泉粒子贴图的来源（游玩内与主菜单两处喷泉共用）。
//
// 粒子贴图是皮肤查找项：官方 `StarFountain` 先取皮肤里的那张，取不到才用资源库里的同名贴图（`StarFountain.cs:31-35`、`:63-67`）；旧版皮肤的 `GetTexture`
// 把这个名字映射到 `star2`（`LegacySkin.cs:549-551`）。本仓直接用旧版皮肤的元素名 `star2` 去查——它是皮肤格式本身约定的文件名，可以用；官方资源库里的名字
// 属于 `ppy.osu.Game.Resources`，永不可抄。
//
// 没有 `star2` 时用自绘粒子（下面的 SVG 星形）。这是已知偏离：官方此时会落到后面的层——旧版皮肤后面追加的 classic 层，或资源库里的同名贴图
// （`SkinManager.AllSources`），两者的贴图都不是 MIT、不可抄。

import { svgDataUri } from '../../skin/svg/primitives.ts'

/** 旧版皮肤里喷泉星星的元素名。 */
export const FOUNTAIN_STAR_ELEMENT = 'star2'
/** 自绘粒子的显示边长（与主菜单喷泉原有的 14 px 一致）。 */
export const FOUNTAIN_STAR_DISPLAY_SIZE = 14

/** 星形五角星十个顶点，占 14 × 14 盒子的百分比（与主菜单喷泉的 `clip-path` 同一条轮廓）。 */
const STAR_POINTS_PERCENT: ReadonlyArray<readonly [number, number]> = [
  [50, 0],
  [61, 35],
  [98, 35],
  [68, 57],
  [79, 91],
  [50, 70],
  [21, 91],
  [32, 57],
  [2, 35],
  [39, 35],
]

let cachedSelfDrawnUri: string | null = null

/**
 * 自绘粒子：品牌强调色（`--accent-h` 默认 268°、饱和 85%、明度 72%，与主菜单喷泉粒子同色）的实心五角星。粒子是加法混合（官方 `Blending.Additive`），
 * 星星本身就是强调色，不会被任何 ruleset 的 `.tint` 批处理，所以直接画成有色。SVG 纯 ASCII（`svgDataUri` 用 `btoa`）。
 */
export function selfDrawnFountainStarUri(): string {
  if (cachedSelfDrawnUri !== null) return cachedSelfDrawnUri
  const size = FOUNTAIN_STAR_DISPLAY_SIZE
  const points = STAR_POINTS_PERCENT.map(([x, y]) => `${((x * size) / 100).toFixed(2)},${((y * size) / 100).toFixed(2)}`).join(' ')
  cachedSelfDrawnUri = svgDataUri(size, size, `<polygon points="${points}" fill="hsl(268,85%,72%)"/>`)
  return cachedSelfDrawnUri
}

/** 喷泉粒子贴图的来源：皮肤里的 `star2`，或自绘粒子。 */
export interface FountainStarSource {
  readonly fromSkin: boolean
  readonly url: string
  /** 官方 `Texture.ScaleAdjust`（`@2x` 命中时为 2）：皮肤贴图的显示尺寸 = 原生像素 / 它。自绘粒子恒为 1（尺寸固定为 `FOUNTAIN_STAR_DISPLAY_SIZE`）。 */
  readonly scaleAdjust: number
}

/** 皮肤查询口：游玩区是整条皮肤链（谱面层 → 玩家 `.osk`），主菜单是只看玩家 `.osk` 的那一层，调用方各自传。 */
export interface FountainTextureLookup {
  getTextureUrl(elementName: string): string | null
  getTextureScale?(elementName: string): number | undefined
}

export function pickFountainStarSource(lookup: FountainTextureLookup): FountainStarSource {
  const url = lookup.getTextureUrl(FOUNTAIN_STAR_ELEMENT)
  if (url === null) return { fromSkin: false, url: selfDrawnFountainStarUri(), scaleAdjust: 1 }
  return { fromSkin: true, url, scaleAdjust: lookup.getTextureScale?.(FOUNTAIN_STAR_ELEMENT) ?? 1 }
}
