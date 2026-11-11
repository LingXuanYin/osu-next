// 39i：HUD 每个可换肤部件用哪一族的外观，由皮肤链此刻能提供什么决定（规则表：`.scratch/rebuild/lane-reports-2026-10-01/39i-evidence/rules-table.md`）。
//
// 官方：HUD 由两个 `SkinnableContainer` 组成——全局的 `MainHUDComponents`（血条、分数、准确率、歌曲进度、误差条）与按玩法的（连击、按键计数器）。
// 容器先问整条皮肤链有没有用户布局（`Reload`，`SkinnableContainer.cs:51-54`），没有才用旧版皮肤的默认容器（`LegacySkin.cs:375-471`，各玩法的变换器
// 在它之上给玩法那份，`IsProvidingLegacyResources` 把关）。缺的贴图沿链落到 classic 默认皮肤的位图（`SkinManager.cs:329-345`）。
//
// 本仓没有 classic 的位图（不是 MIT，不可带），所以「链的下一层」是内置外观，而且回落是**逐件**的：每件各自问「皮肤给全了我要的素材吗」，
// 给全了才换，否则这一件留着内置外观——故事 284、524。这是已知偏离（官方是整容器换、缺的素材用 classic 补）。
//
// 本模块只做决定，不碰 DOM、不碰皮肤文件：皮肤用最小接口注入（`ComposedSkin` 结构上满足）。

import { anchorFractions, hudComponentOfType, layoutDrawables, type HudFamily, type HudRole, type SerialisedDrawable, type SkinLayoutInfo, type SkinnableContainer } from '../../skin/layout/skinLayoutInfo.ts'
import type { LegacyFontKind } from '../../skin/legacyFont.ts'
import type { HudMode, Placement } from './hudLayout.ts'

export interface HudSkinPlanLayer {
  getTextureUrl(name: string): string | null
  getAnimationFrameUrls(name: string): readonly string[]
  getLayout(container: SkinnableContainer): SkinLayoutInfo | null
}

export interface HudSkinPlanSource<L extends HudSkinPlanLayer = HudSkinPlanLayer> {
  /** 参与查找的旧版皮肤层，按优先级（谱面层在前、玩家层在后），不含内置兜底。 */
  legacyLayers(): readonly L[]
  /** 玩家是否选了一份导入皮肤。 */
  hasUserSkin(): boolean
  /** 官方 `HasFont`：任一层有 `{前缀}-0`。 */
  providesLegacyFont(kind: LegacyFontKind): boolean
}

export interface HudComponentPlan {
  /** `legacy`：用皮肤的位图件；`builtin`：本仓内置（Argon）件。 */
  readonly family: HudFamily
  /** false = HUD 里不画这一件（旧版 catch 的连击在接盘区，不在 HUD）。 */
  readonly visible: boolean
  /** 布局 JSON 给了位置时的位置；null = 用这一件自己的默认位置。 */
  readonly placement: Placement | null
}

export interface HudSkinPlan<L extends HudSkinPlanLayer = HudSkinPlanLayer> {
  readonly health: HudComponentPlan
  readonly score: HudComponentPlan
  readonly accuracy: HudComponentPlan
  readonly combo: HudComponentPlan
  readonly keyCounter: HudComponentPlan
  /** 血条的素材取自哪一层（官方 `FindProvider(有 scorebar-bg)`，`LegacyHealthDisplay.cs:39`）；血条不是旧版件时为 null。 */
  readonly healthLayer: L | null
  /** Argon 的两块底板与血条线是血条 / 分数 / 准确率这一组的衬底：三件都还是内置外观才留着。 */
  readonly argonDecor: boolean
}

/** 玩法短名（`RulesetInfo.ShortName`，布局 JSON 的键）。 */
export const RULESET_SHORT_NAMES: Readonly<Record<HudMode, string>> = { osu: 'osu', taiko: 'taiko', catch: 'fruits', mania: 'mania' }

const HUD_CONTAINER: SkinnableContainer = 'MainHUDComponents'

function hasTexture(layer: HudSkinPlanLayer, name: string): boolean {
  return layer.getTextureUrl(name) !== null
}

function toPlacement(d: SerialisedDrawable): Placement {
  return { anchor: anchorFractions(d.anchor), origin: anchorFractions(d.origin), position: { x: d.position.x, y: d.position.y }, scale: { x: d.scale.x, y: d.scale.y } }
}

/** 整条链里最先有 HUD 布局的那一层（`SkinnableContainer.Reload` 对整条链问 `UserSkinComponentLookup`）。 */
function firstHudLayout(layers: readonly HudSkinPlanLayer[]): SkinLayoutInfo | null {
  for (const layer of layers) {
    const layout = layer.getLayout(HUD_CONTAINER)
    if (layout !== null) return layout
  }
  return null
}

function layoutEntry(layout: SkinLayoutInfo | null, mode: HudMode, role: HudRole): { family: HudFamily; placement: Placement } | null {
  if (layout === null) return null
  // 玩法条目先于全局条目：连击迁移之后住在玩法条目里（`Skin.cs:319-324`）
  for (const key of [RULESET_SHORT_NAMES[mode], null]) {
    for (const d of layoutDrawables(layout, key) ?? []) {
      const component = hudComponentOfType(d.type)
      if (component?.role === role) return { family: component.family, placement: toPlacement(d) }
    }
  }
  return null
}

export function planHudSkin<L extends HudSkinPlanLayer>(skin: HudSkinPlanSource<L>, mode: HudMode): HudSkinPlan<L> {
  const layers = skin.legacyLayers()
  const layout = firstHudLayout(layers)

  // 全局 HUD 容器由谁给：玩家皮肤总是给（`LegacySkin.cs:426-470`）；只有谱面层时它得有 score 字体才给（`LegacyBeatmapSkin.cs:61-62`）。
  const globalLegacy = skin.hasUserSkin() || skin.providesLegacyFont('score')

  // 血条：素材取自最先有 `scorebar-bg` 的那一层（`LegacyHealthDisplay.cs:39`），整件的贴图都从这一层取；这一层还得有填充条，否则回落内置。
  const bgLayer = globalLegacy ? (layers.find((l) => hasTexture(l, 'scorebar-bg')) ?? null) : null
  const healthLayer = bgLayer !== null && (hasTexture(bgLayer, 'scorebar-colour') || bgLayer.getAnimationFrameUrls('scorebar-colour').length > 0) ? bgLayer : null

  const scoreFont = globalLegacy && skin.providesLegacyFont('score')
  const comboFont = skin.providesLegacyFont('combo')
  const hasKeyTextures = layers.some((l) => hasTexture(l, 'inputoverlay-key') || hasTexture(l, 'inputoverlay-background'))

  function component(role: HudRole, defaultLegacy: boolean, defaultVisible = true): HudComponentPlan {
    const entry = layoutEntry(layout, mode, role)
    if (entry === null) return { family: defaultLegacy ? 'legacy' : 'builtin', visible: defaultVisible, placement: null }
    // 布局里写的族：旧版那一族还得有素材才画，没有就回落内置（位置照布局）
    return { family: entry.family === 'legacy' && defaultLegacy ? 'legacy' : 'builtin', visible: true, placement: entry.placement }
  }

  // catch 的旧版连击在接盘区（`CatchLegacySkinTransformer.cs:47`、`:126-130`），HUD 里没有
  const comboHidden = mode === 'catch' && comboFont
  const health = component('health', healthLayer !== null)
  const score = component('score', scoreFont)
  const accuracy = component('accuracy', scoreFont)
  const combo = component('combo', comboFont, !comboHidden)
  // 旧版按键计数器只在 osu、catch 的旧版容器里（`OsuLegacySkinTransformer.cs:114`、`CatchLegacySkinTransformer.cs:82`），而这个玩法容器要先被提供：
  // `IsProvidingLegacyResources` 基类看 combo 字体（`LegacySkinTransformer.cs:19`），osu 另看 `hitcircle`（`OsuLegacySkinTransformer.cs:19`）、catch 另看 `fruit-pear`（`CatchLegacySkinTransformer.cs:16`、`:18`）。
  const rulesetMarker = mode === 'osu' ? 'hitcircle' : mode === 'catch' ? 'fruit-pear' : null
  const rulesetProvided = comboFont || (rulesetMarker !== null && layers.some((l) => hasTexture(l, rulesetMarker)))
  const keyCounter = component('keyCounter', (mode === 'osu' || mode === 'catch') && rulesetProvided && hasKeyTextures)

  return {
    health,
    score,
    accuracy,
    combo,
    keyCounter,
    healthLayer: health.family === 'legacy' ? healthLayer : null,
    argonDecor: health.family === 'builtin' && score.family === 'builtin' && accuracy.family === 'builtin',
  }
}
