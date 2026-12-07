// #198 档 2：旧版皮肤结算页与评级徽章要问皮肤的东西——贴图的候选顺序、取第一帧、分数字体、skin.ini 的 Version。
//
// 只问玩家导入的那一层（`activeStableLegacyLayer()`，`src/skin/legacyFidelity.ts`），不落内置兜底：官方这里走 `ISkinSource`，
// 缺图时会落到 lazer 自带的经典皮肤（`osu-resources`，不可抄）；本仓缺图时回退本仓原生的组件（工单「回退」一条），由调用方决定画什么。

import type { LegacySkinLayer } from '../../../skin/import/LegacySkinLayer.ts'
import { legacyFontOverlap, legacyFontPrefix } from '../../../skin/legacyFont.ts'
import type { ScoreRank } from '../../../scoring/rank.ts'
import { scoreRankName } from '../../resultsRank.ts'

export type LegacyRankingSkin = Pick<LegacySkinLayer, 'getTextureUrl' | 'getTextureScale' | 'getAnimationFrameUrls' | 'getConfig' | 'getFontsConfig'>

export interface SkinTexture {
  /** 命中的贴图名（帧名带 `-0`）。 */
  readonly name: string
  /** `data:` URI。 */
  readonly url: string
  /** ScaleAdjust：`@2x` 命中时为 2（`LegacySkin.cs:683-690`），显示尺寸 = 原生像素 / scale。 */
  readonly scale: number
}

/** 重试钮、回放钮的候选（`LegacyRankingButton.cs:93-106`），第一个有的算数（`:46-47` 的 `??=`）。 */
export const RETRY_BUTTON_NAMES: readonly string[] = ['ranking-retry', 'pause-retry']
export const REPLAY_BUTTON_NAMES: readonly string[] = ['ranking-replay', 'pause-replay']

export function skinTexture(skin: LegacyRankingSkin, name: string): SkinTexture | null {
  const url = skin.getTextureUrl(name)
  return url === null ? null : { name, url, scale: skin.getTextureScale(name) ?? 1 }
}

export function firstSkinTexture(skin: LegacyRankingSkin, names: readonly string[]): SkinTexture | null {
  for (const name of names) {
    const hit = skinTexture(skin, name)
    if (hit !== null) return hit
  }
  return null
}

/** 判定图：`GetTextures(name, animatable: true, "-")` 的第一帧（`LegacyRankingPanel.cs:495`）；没有 `name-0` 才取单张 `name`（`LegacySkinExtensions.GetTextures`）。 */
export function skinElementTexture(skin: LegacyRankingSkin, name: string): SkinTexture | null {
  const frames = skin.getAnimationFrameUrls(name)
  if (frames.length > 0) {
    const frame = `${name}-0`
    return { name: frame, url: frames[0]!, scale: skin.getTextureScale(frame) ?? 1 }
  }
  return skinTexture(skin, name)
}

/** 大评级 `ranking-{rank}`（`LegacyRankingGrade.cs:71`，枚举名：XH、SH、X、S、A、B、C、D）。 */
export function rankingGradeTextureName(rank: ScoreRank): string {
  return `ranking-${scoreRankName(rank)}`
}

/** 选歌页与榜单的小徽章 `ranking-{rank}-small`（官方 lazer 的 `LegacyRankDisplay.cs:92` 在游玩里用同名图；选歌与榜单是档 3，stable 的行为）。 */
export function rankingSmallBadgeTextureName(rank: ScoreRank): string {
  return `${rankingGradeTextureName(rank)}-small`
}

/** 旧皮肤结算页的总开关：皮肤带 `ranking-panel` 才换。缺它时整页留在本仓的结算页（缺了面板，其余散件摆出来是破的）。 */
export function legacyResultsAvailable(skin: LegacyRankingSkin): boolean {
  return skin.getTextureUrl('ranking-panel') !== null
}

/** skin.ini 的 `[General] Version`；没有 skin.ini 时 `undefined`（调用方按最新版算，`legacyRanking.ts` 的 `usesNewRankingLayout`）。 */
export function legacySkinVersion(skin: LegacyRankingSkin): number | undefined {
  const value = skin.getConfig<number>('Version')
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 分数字体（`LegacyFont.Score`）：前缀与字距照 `[Fonts]`；皮肤没有 `{前缀}-0` 时 `null`（官方 `HasFont`，同 `ComposedSkin.providesLegacyFont`），调用方用本仓的字。 */
export function legacyScoreFont(skin: LegacyRankingSkin): { readonly prefix: string; readonly overlap: number } | null {
  const fonts = skin.getFontsConfig()
  const prefix = legacyFontPrefix('score', fonts)
  if (skin.getTextureUrl(`${prefix}-0`) === null) return null
  return { prefix, overlap: legacyFontOverlap('score', fonts) }
}
