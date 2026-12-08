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

import { anchorFractions, hitErrorMeterKind, hudComponentOfType, layoutDrawables, type HitErrorMeterKind, type HudFamily, type HudRole, type SerialisedDrawable, type SkinLayoutInfo, type SkinnableContainer } from '../../skin/layout/skinLayoutInfo.ts'
import type { LegacyFontKind } from '../../skin/legacyFont.ts'
import { CATCH_COLOUR_METER, colourMeterSettings, type ColourMeterSettings } from './colourHitErrorMeterModel.ts'
import { flowKeyCounterSettings, type FlowKeyCounterSettings } from './flowKeyCounterModel.ts'
import { PLACEMENTS, type HudMode, type Placement } from './hudLayout.ts'
import type { KeyCounterStyle } from '../../settings/schema.ts'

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

/** 一份判定误差条：种类、位置；彩色方块条另有它的三项设置。 */
export interface HitErrorPlan {
  readonly kind: HitErrorMeterKind
  readonly placement: Placement
  /** 只有 `colour` 有。 */
  readonly colour?: ColourMeterSettings
}

/** #158：一份 Flow 按键计数器（布局 JSON 的 `FlowKeyCounterDisplay` 条目）。 */
export interface FlowKeyCounterPlan {
  readonly placement: Placement
  readonly settings: FlowKeyCounterSettings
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
  /**
   * 歌曲进度：旧版是圆形（`LegacySongProgress`，不用任何位图），其余是本仓的 Argon 条。没有布局 JSON 时跟着 `legacyLayout`。
   * 位置只在布局 JSON 给了时有值，其余由 `ArgonHud` 按官方公式（旧版取准确率的绘制盒）算。
   */
  readonly songProgress: HudComponentPlan
  /**
   * 判定误差条的清单（#10 A7、A15）。布局 JSON 里有误差条条目时，每个条目一份（种类照类型名、位置照条目、彩色方块条的设置照 `Settings`）；
   * 没有时是这一套布局的默认（`defaultHitErrors`）：官方 12df2e4 起误差条住在各玩法的 HUD 容器里，按玩法与整套布局各不相同。
   */
  readonly hitErrors: readonly HitErrorPlan[]
  /**
   * #158：Flow 按键计数器（官方 `FlowKeyCounterDisplay`，b1419e36）。官方没有放进任何默认布局，玩家在皮肤编辑器里加进 HUD、存在皮肤的布局 JSON 里；
   * 本仓没有皮肤编辑器，布局 JSON 里每个条目一份（与原有按键计数器并存，不占用它的条目）；没有条目为空。
   * 登记的偏离（#158，官方入口是皮肤编辑器的组件列表、`FlowKeyCounterDisplay.cs:14-58`）：本仓用设置「按键计数器样式」代替（`defaultKeyCounterKind`，见 `PRODUCT.md`）。
   */
  readonly flowKeyCounters: readonly FlowKeyCounterPlan[]
  /**
   * 主 HUD 用旧版皮肤的默认容器（`LegacySkin.cs:426-470`，整套替换，不与 Argon 件混摆）：五件里至少有一件取皮肤位图。
   * 此时歌曲进度是旧版圆圈、误差条是旧版那一份（`defaultHitErrors`）、排行榜换到旧版的位置；Argon 的进度条与左右两份误差条不出现。
   */
  readonly legacyLayout: boolean
  /** 玩法自己的旧版容器是否被提供（官方各玩法变换器的 `IsProvidingLegacyResources`）：连击字体，或该玩法的标志贴图。 */
  readonly rulesetProvided: boolean
}

/** 玩法短名（`RulesetInfo.ShortName`，布局 JSON 的键）。 */
export const RULESET_SHORT_NAMES: Readonly<Record<HudMode, string>> = { osu: 'osu', taiko: 'taiko', catch: 'fruits', mania: 'mania' }

const HUD_CONTAINER: SkinnableContainer = 'MainHUDComponents'

function hasTexture(layer: HudSkinPlanLayer, name: string): boolean {
  return layer.getTextureUrl(name) !== null
}

export function toPlacement(d: SerialisedDrawable): Placement {
  const base = { anchor: anchorFractions(d.anchor), origin: anchorFractions(d.origin), position: { x: d.position.x, y: d.position.y }, scale: { x: d.scale.x, y: d.scale.y } }
  return d.rotation === 0 ? base : { ...base, rotation: d.rotation }
}

/**
 * 玩法标志贴图：有它说明这是给该玩法做的皮肤（`OsuLegacySkinTransformer.cs:19`、`CatchLegacySkinTransformer.cs:16-18`、`TaikoLegacySkinTransformer.cs:20-25`、
 * `ManiaLegacySkinTransformer.cs:26`、`:76-80`）。mania 官方看的是第 0 列的键图（皮肤 `KeyImage` 配置，缺省 `mania-key1`）；这里只认缺省名（登记 D17）。
 */
const RULESET_MARKER_TEXTURES: Readonly<Record<HudMode, readonly string[]>> = { osu: ['hitcircle'], catch: ['fruit-pear'], taiko: ['taikohitcircle', 'taiko-bar-left'], mania: ['mania-key1'] }

/** 整条链里最先有 HUD 布局的那一层（`SkinnableContainer.Reload` 对整条链问 `UserSkinComponentLookup`）。 */
function firstHudLayout(layers: readonly HudSkinPlanLayer[]): SkinLayoutInfo | null {
  for (const layer of layers) {
    const layout = layer.getLayout(HUD_CONTAINER)
    if (layout !== null) return layout
  }
  return null
}

/** 布局里某一件的全部条目（玩法条目先于全局条目：连击迁移之后住在玩法条目里，`Skin.cs:319-324`）。 */
function layoutEntries(layout: SkinLayoutInfo | null, mode: HudMode, role: HudRole): { family: HudFamily; placement: Placement; entry: SerialisedDrawable }[] {
  const found: { family: HudFamily; placement: Placement; entry: SerialisedDrawable }[] = []
  if (layout === null) return found
  for (const key of [RULESET_SHORT_NAMES[mode], null]) {
    for (const d of layoutDrawables(layout, key) ?? []) {
      const component = hudComponentOfType(d.type)
      if (component?.role === role) found.push({ family: component.family, placement: toPlacement(d), entry: d })
    }
  }
  return found
}

/** 布局 JSON 的一个误差条条目 → 一份误差条。 */
export function hitErrorPlanOf(entry: SerialisedDrawable): HitErrorPlan | null {
  const kind = hitErrorMeterKind(entry.type)
  if (kind === null) return null
  const placement = toPlacement(entry)
  return kind === 'colour' ? { kind, placement, colour: colourMeterSettings(entry.settings) } : { kind, placement }
}

/**
 * 没有布局 JSON 时的默认误差条（官方 12df2e4 之后，各玩法的 HUD 容器，`2026.1204.0-tachyon`）：
 *   - 内置外观（Argon；官方 Triangles 同位置）：左中线一份、右中线一份并镜像（`ArgonSkin.cs:139-151`、`TaikoArgonSkinTransformer.cs:57-69`、`ManiaArgonSkinTransformer.cs:62-74`）。
 *     osu / taiko / mania 是竖条 `BarHitErrorMeter`；catch 是彩色方块条（28 块、间距 1.25、方形，`CatchArgonSkinTransformer.cs:51-69`、`CatchTrianglesSkinTransformer.cs`）——
 *     catch 的物件没有判定窗，竖条在 catch 上窗恒为 0、什么也不显示；
 *   - 旧版整套布局：osu / taiko / mania 一份旧版横条，底部居中（`LegacySkin.cs:425-429`、`OsuLegacySkinTransformer.cs:109-113`、`TaikoLegacySkinTransformer.cs:85-89`、
 *     `ManiaLegacySkinTransformer.cs:128-132`）；catch 一份彩色方块条，BottomCentre / CentreLeft、旋转 −90°、缩放 1.7（`CatchLegacySkinTransformer.cs:78-87`）。
 */
export function defaultHitErrors(mode: HudMode, legacyLayout: boolean): HitErrorPlan[] {
  if (legacyLayout) {
    return mode === 'catch' ? [{ kind: 'colour', placement: PLACEMENTS.colourHitErrorLegacy, colour: CATCH_COLOUR_METER }] : [{ kind: 'legacyBar', placement: PLACEMENTS.legacyBarHitError }]
  }
  if (mode === 'catch') {
    return [
      { kind: 'colour', placement: PLACEMENTS.hitErrorLeft, colour: CATCH_COLOUR_METER },
      { kind: 'colour', placement: PLACEMENTS.hitErrorRight, colour: CATCH_COLOUR_METER },
    ]
  }
  return [
    { kind: 'bar', placement: PLACEMENTS.hitErrorLeft },
    { kind: 'bar', placement: PLACEMENTS.hitErrorRight },
  ]
}

function layoutEntry(layout: SkinLayoutInfo | null, mode: HudMode, role: HudRole): { family: HudFamily; placement: Placement } | null {
  return layoutEntries(layout, mode, role)[0] ?? null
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
  // `IsProvidingLegacyResources` 基类看 combo 字体（`LegacySkinTransformer.cs:19`），各玩法另看自己的标志贴图（`RULESET_MARKER_TEXTURES`）。
  const rulesetProvided = comboFont || RULESET_MARKER_TEXTURES[mode].some((name) => layers.some((l) => hasTexture(l, name)))
  const keyCounter = component('keyCounter', (mode === 'osu' || mode === 'catch') && rulesetProvided && hasKeyTextures)

  const legacyLayout = [health, score, accuracy, combo, keyCounter].some((c) => c.family === 'legacy')
  // 歌曲进度与误差条不用位图：族只看布局写了什么（写了 Legacy 类型就画圆圈），没写就跟整套布局走
  const progressEntry = layoutEntry(layout, mode, 'songProgress')
  const songProgress: HudComponentPlan = progressEntry === null ? { family: legacyLayout ? 'legacy' : 'builtin', visible: true, placement: null } : { family: progressEntry.family, visible: true, placement: progressEntry.placement }
  const hitEntries = layoutEntries(layout, mode, 'hitError')
    .map((e) => hitErrorPlanOf(e.entry))
    .filter((p): p is HitErrorPlan => p !== null)
  const flowKeyCounters = layoutEntries(layout, mode, 'flowKeyCounter').map((e) => ({ placement: e.placement, settings: flowKeyCounterSettings(e.entry.settings) }))

  return {
    health,
    score,
    accuracy,
    combo,
    keyCounter,
    healthLayer: health.family === 'legacy' ? healthLayer : null,
    argonDecor: health.family === 'builtin' && score.family === 'builtin' && accuracy.family === 'builtin',
    songProgress,
    hitErrors: hitEntries.length > 0 ? hitEntries : defaultHitErrors(mode, legacyLayout),
    flowKeyCounters,
    legacyLayout,
    rulesetProvided,
  }
}

/**
 * #158：默认位置（`plan.keyCounter`）上的那一份按键计数器画哪种。官方默认 HUD 只有经典那一种，Flow 由玩家在皮肤编辑器里加（`FlowKeyCounterDisplay.cs:14-58`）；
 * 本仓没有皮肤编辑器，用设置「按键计数器样式」代替（登记的偏离，`PRODUCT.md`）：选 Flow 时默认位置换成 Flow 版，位置照官方默认按键计数器（`PLACEMENTS.keyCounter`，`ArgonSkin.cs:239-241`）。
 * 导入皮肤的布局 JSON 写明了计数器（经典计数器的条目，或 Flow 计数器的条目）时以皮肤为准：默认位置照旧画经典那一份（或它的条目），Flow 由条目画（`flowKeyCounters`）。
 * 没有布局 JSON 的旧版皮肤只是给了经典计数器的贴图，不算写明了类型，照设置。
 */
export function defaultKeyCounterKind(plan: Pick<HudSkinPlan, 'keyCounter' | 'flowKeyCounters'>, style: KeyCounterStyle): KeyCounterStyle {
  if (plan.keyCounter.placement !== null || plan.flowKeyCounters.length > 0) return 'classic'
  return style
}
