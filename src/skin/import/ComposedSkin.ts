// 皮肤来源优先级合成器——`.scratch/rebuild/drafts/09-skinning.md` §2.3/2.4。全站要接进游玩流程的
// `SkinSource` 应该是这个类的一个实例（构造时把 `defaultSkin` 当兜底层注入），而不是直接用
// `defaultSkin`——后者仍然保留给"完全没有任何自定义皮肤"的场景单独使用（`src/skin/index.ts` 的
// 单例本身不变，本类只是包了一层，见最终报告「需要 leader 代为接线」一节）。
//
// 三层来源、逐类别（不是整体二选一）：
//   - 纹理 / 配置：谱面自带层（若 `beatmapSkins` 开）→ 玩家已选皮肤 → 内置默认。
//   - 连击色：同样是谱面 → 玩家 → 默认这个优先级，但**每一层要么给出完整答案要么彻底不给**
//     （`LegacySkinLayer.getComboColour` 返回 `null` 代表"这一层没有"，调用方一旦从某一层拿到
//     非 `null` 答案就不再问更低优先级的层）——`.osk` 导入皮肤这一档（`AllowDefaultComboColoursFallback`
//     默认 `true`）几乎总能给出答案（哪怕是它自己的内置四色默认），一旦选中了玩家皮肤，
//     连击色就不再回落到内置默认——这正是 issue 39"连击颜色只读导入皮肤、不回落"那句话的字面实现。
//   - 采样：**不含谱面自带打击音这一层**——那条路径完全独立于 `SkinSource`（谱面自带采样按自定义
//     采样编号/显式文件名查找，见 `SamplePlayer.ts` 的 `#resolveFromArchive`，直接查
//     `BeatmapArchive`，不经过这里）。本类的 `beatmapHitsounds` 开关因此不参与 `getSampleUrl` 的
//     决策，只作为一个状态暴露给调用方去驱动 `SamplePlayer.setUseBeatmapSamples()`
//     （见 `isBeatmapHitsoundsEnabled()` 与最终报告的接线说明）。
//
// 连击色额外经过 `normaliseComboColour`（`ComboColourNormalisationAmount`，默认 0.2）——官方在
// `DrawableHitObject` 渲染层无条件对"最终解析出的连击色"做这一步，不区分它来自谱面/玩家皮肤/
// 默认皮肤，所以这里对三层的结果统一应用，而不是只对某一层生效。

import type { SkinSource, RgbColour } from '../types.ts'
import { defaultSkin } from '../index.ts'
import type { LegacySkinLayer } from './LegacySkinLayer.ts'
import { normaliseComboColour } from './hspaColour.ts'
import type { LegacySkinFontsConfig } from '../ini/legacySkinDecoder.ts'
import { legacyFontPrefix, type LegacyFontKind } from '../legacyFont.ts'

export interface ComposedSkinSwitches {
  /** 谱面自带贴图与配置是否可以覆盖玩家皮肤/内置默认。 */
  beatmapSkins: boolean
  /** 谱面 `.osu` 自带连击色是否可以覆盖玩家皮肤/内置默认的连击色。 */
  beatmapColours: boolean
  /** 谱面自带打击音是否生效——本类只持有这个开关的状态，真正的采样查找在 `SamplePlayer` 里，
   *  见文件头注释。 */
  beatmapHitsounds: boolean
}

/** 三个开关默认全开，对齐 issue 39 正文："三个开关默认全开"。 */
export const DEFAULT_COMPOSED_SKIN_SWITCHES: Readonly<ComposedSkinSwitches> = Object.freeze({
  beatmapSkins: true,
  beatmapColours: true,
  beatmapHitsounds: true,
})

/** 官方 `OsuConfigManager.cs:218` 的默认值：`SetDefault(OsuSetting.ComboColourNormalisationAmount, 0.2f, ...)`。 */
export const DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT = 0.2

export interface ComposedSkinDeps {
  /** 兜底层——生产代码留空即用全站单例 `defaultSkin`；测试可以注入一个假的 `SkinSource`
   *  以隔离对 `DefaultSkin` 具体纹理/采样内容的依赖。 */
  base?: SkinSource
}

/**
 * `SkinSource` 的一个实现：把"谱面自带层 → 玩家已选皮肤层 → 内置默认"合成成单一同步查询接口。
 * 所有四个方法与 `DefaultSkin` 一样同步返回——不引入任何异步 I/O，保持「皮肤缺席或加载失败时
 * 玩法完全不受影响」这条硬约束（`#userLayer`/`#beatmapLayer` 缺省就是 `null`，任何查询自然落到
 * `#base`，构造期/运行期都不需要等待）。
 */
export class ComposedSkin implements SkinSource {
  #base: SkinSource
  #userLayer: LegacySkinLayer | null = null
  #beatmapLayer: LegacySkinLayer | null = null
  #switches: ComposedSkinSwitches = { ...DEFAULT_COMPOSED_SKIN_SWITCHES }
  #normalisationAmount = DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT

  constructor(deps: ComposedSkinDeps = {}) {
    this.#base = deps.base ?? defaultSkin
  }

  /** 设置/清空玩家已选的导入皮肤（`loadOsk` 成功结果里的 `skin`）。传 `null` 代表"未选择任何
   *  导入皮肤"，此时所有查询直接落到内置默认（谱面层若存在仍然优先，语义不变）。 */
  setUserSkin(layer: LegacySkinLayer | null): void {
    this.#userLayer = layer
  }

  /** 39b 号票：`SkinSource.hasUserSkin?()` 的实现——玩家是否选中了一份 `.osk` 导入皮肤（与谱面层
   *  无关，只看玩家层）。 */
  hasUserSkin(): boolean {
    return this.#userLayer !== null
  }

  /** 设置/清空当前谱面自带的素材层（`buildBeatmapSkinLayer` 的结果）。进入游玩时设置，
   *  离开/切歌时传 `null`——不清空会让下一张没有自带素材的谱面继续"继承"上一张的贴图。 */
  setBeatmapLayer(layer: LegacySkinLayer | null): void {
    this.#beatmapLayer = layer
  }

  setSwitches(switches: Partial<ComposedSkinSwitches>): void {
    this.#switches = { ...this.#switches, ...switches }
  }

  getSwitches(): ComposedSkinSwitches {
    return { ...this.#switches }
  }

  /** 48u：同样的三层、同样的归一化量，开关换成 `switches` 的一份独立快照（之后改这一份或原来那一份互不影响）。
   *  游玩屏挂着时改开关，纹理桥与渲染器按它预载「目标开关下」的部件，`currentSkin` 本身在预载完之前继续答旧开关（`currentSkin.ts` 的两段式换层）。 */
  snapshot(switches: Partial<ComposedSkinSwitches> = {}): ComposedSkin {
    const copy = new ComposedSkin({ base: this.#base })
    copy.#userLayer = this.#userLayer
    copy.#beatmapLayer = this.#beatmapLayer
    copy.#switches = { ...this.#switches, ...switches }
    copy.#normalisationAmount = this.#normalisationAmount
    return copy
  }

  setComboColourNormalisationAmount(amount: number): void {
    this.#normalisationAmount = Number.isFinite(amount) ? amount : DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT
  }

  /** `SamplePlayer.setUseBeatmapSamples()` 该传什么值，由这个开关驱动——见文件头注释与最终报告。 */
  isBeatmapHitsoundsEnabled(): boolean {
    return this.#switches.beatmapHitsounds
  }

  getTextureUrl(elementName: string): string | null {
    if (this.#switches.beatmapSkins && this.#beatmapLayer) {
      const fromBeatmap = this.#beatmapLayer.getTextureUrl(elementName)
      if (fromBeatmap !== null) return fromBeatmap
    }
    if (this.#userLayer) {
      const fromUser = this.#userLayer.getTextureUrl(elementName)
      if (fromUser !== null) return fromUser
    }
    return this.#base.getTextureUrl(elementName)
  }

  /** 05c：只问玩家导入的那一层（不看谱面层、不落兜底层），带命中文件的缩放（`@2x` 为 2，否则 1）。主菜单的星幕喷泉用它：官方主菜单没有谱面皮肤层，
   *  谱面皮肤层只在 `Player`、`ReplayPlayer` 与编辑器里提供（`SkinManager.cs` 的 `AllSources`；`Player.cs` 的 `rulesetSkinProvider`）。没有玩家层或没命中返回 `null`。 */
  getUserLayerTexture(elementName: string): { url: string; scale: number } | null {
    const url = this.#userLayer?.getTextureUrl(elementName) ?? null
    if (url === null) return null
    return { url, scale: this.#userLayer?.getTextureScale(elementName) ?? 1 }
  }

  getSampleUrl(sampleName: string | readonly string[]): string | null {
    // 刻意不查 `#beatmapLayer`——谱面自带打击音走另一条独立路径，见文件头注释。
    if (this.#userLayer) {
      const fromUser = this.#userLayer.getSampleUrl(sampleName)
      if (fromUser !== null) return fromUser
    }
    return this.#base.getSampleUrl(sampleName)
  }

  /** 48g：谱面层用 `comboIndexWithOffsets`（`LegacyBeatmapSkin.cs:89-90`），玩家层与内置层用 `colourIndex`（`IHasComboInformation.cs:70`、
   *  `PalpableCatchHitObject.cs:51`）。问询顺序照旧：谱面层（「谱面颜色」开着且谱面带色）→ 玩家层 → 内置。 */
  getComboColour(colourIndex: number, comboIndexWithOffsets: number = colourIndex): RgbColour {
    let raw: RgbColour | null = null
    if (this.#switches.beatmapColours && this.#beatmapLayer) {
      raw = this.#beatmapLayer.getComboColour(comboIndexWithOffsets)
    }
    if (raw === null && this.#userLayer) {
      raw = this.#userLayer.getComboColour(colourIndex)
    }
    if (raw === null) raw = this.#base.getComboColour(colourIndex)
    return normaliseComboColour(raw, this.#normalisationAmount)
  }

  getConfig<T>(key: string): T | undefined {
    if (this.#switches.beatmapSkins && this.#beatmapLayer) {
      const fromBeatmap = this.#beatmapLayer.getConfig<T>(key)
      if (fromBeatmap !== undefined) return fromBeatmap
    }
    if (this.#userLayer) {
      const fromUser = this.#userLayer.getConfig<T>(key)
      if (fromUser !== undefined) return fromUser
    }
    return this.#base.getConfig<T>(key)
  }

  /**
   * 39e：皮肤字体（命中圈数字 / 分数 / 连击）的前缀与字距，按整条皮肤链取：官方 `LegacySpriteText` 取的是 `ISkinSource` 的配置（`LegacySpriteText.cs:56-58`，
   * `GetFontPrefix` / `GetFontOverlap` 都是 `GetConfig(...)?.Value ?? 缺省`），从最先被问的一层起逐层问，第一个答出的算数，都没有就用缺省值。
   * 返回只含**显式声明**了的键，缺省值由 `legacyFontPrefix` / `legacyFontOverlap` 补。
   *
   * 谱面层不参与：官方 `LegacyBeatmapSkin` 把 `.osu` 当作配置文件名交给基类（`LegacyBeatmapSkin.cs:36-37`），不读谱面归档里的 skin.ini；
   * `.osu` 里没有 `[Fonts]` 的这些键，所以这一层从不提供前缀与字距，实际取自玩家层，再是缺省值。58 之后本仓的谱面层与官方一致，配置取本局 `.osu` 本身
   * （不再读归档里的 skin.ini）；字体配置仍只问玩家层，谱面层不参与。
   */
  getFontsConfig(): Partial<LegacySkinFontsConfig> {
    return this.#userLayer?.getFontsConfig() ?? {}
  }

  /**
   * 39e：官方 `HasFont`（`LegacySkinExtensions.cs:135-138`，`{前缀}-0` 存在）的皮肤链版本。官方的判据是**逐层**的：旧版皮肤组件由每一层的
   * 皮肤变换器各自问（`CatchLegacySkinTransformer.providesComboCounter`、`OsuLegacySkinTransformer` 的 HitCircleText 同样是 `this.HasFont`），
   * 谱面层与玩家层都套同一个变换器，所以两层任一层提供即可，且各层用**自己的**前缀：谱面层没有 `ComboPrefix`（见 `getFontsConfig`），用缺省值；
   * 玩家层用它自己声明的。「谱面皮肤」开关关掉时谱面层的配置、贴图、组件查找都不参与（`BeatmapSkinProvidingContainer.cs` 的三个 Allow*）。
   *
   * 已知偏离（不是官方行为）：官方在这两层后面还有 classic 默认皮肤层，它有 `default-0..9`、`score-0..9`，各层都没有时由它答；classic 的贴图不是 MIT、不可抄，
   * 本仓用内置外观当它的替身，所以各层都没有时返回 false，调用方画内置外观。
   */
  providesLegacyFont(kind: LegacyFontKind): boolean {
    if (this.#switches.beatmapSkins && this.#beatmapLayer) {
      if (this.#beatmapLayer.getTextureUrl(`${legacyFontPrefix(kind, {})}-0`) !== null) return true
    }
    if (this.#userLayer) {
      if (this.#userLayer.getTextureUrl(`${legacyFontPrefix(kind, this.#userLayer.getFontsConfig())}-0`) !== null) return true
    }
    return false
  }

  /**
   * 39k 段 C：某一层自己答不答得出这张图（逐帧 `{名}-0` 或单张 `{名}` 都算有）。官方 `hasKeyTexture`
   * （`ManiaLegacySkinTransformer.cs:76-80`）是 `this.GetAnimation(名, true, true) != null`，每层的转换器各问各的，不看别的层：
   * 所以不能用合并查询（那会把内置兜底层的同名图算进来）。谱面层只在「谱面皮肤」开着时参与（`BeatmapSkinProvidingContainer` 的 `AllowTextureFromBeatmap`）。
   */
  layerHasAnimation(layer: 'user' | 'beatmap', name: string): boolean {
    const source = layer === 'user' ? this.#userLayer : this.#switches.beatmapSkins ? this.#beatmapLayer : null
    if (source === null) return false
    return source.getAnimationFrameUrls(name).length > 0 || source.getTextureUrl(name) !== null
  }

  /**
   * 39f 段 C：某一层自己答不答得出这张单张图（不含逐帧 `-0`）。官方旧版转盘的新式 / 旧式选择（`OsuLegacySkinTransformer.cs:267-275`）是逐层的：
   * 每层的变换器各自 `GetTexture("spinner-background")`，裸 `GetTexture`，不查帧序列、不看别的层；所以不能用合并查询（那会把内置兜底层的同名图算进来）。
   * 谱面层只在「谱面皮肤」开着时参与。
   */
  layerHasTexture(layer: 'user' | 'beatmap', name: string): boolean {
    const source = layer === 'user' ? this.#userLayer : this.#switches.beatmapSkins ? this.#beatmapLayer : null
    return source !== null && source.getTextureUrl(name) !== null
  }

  /**
   * 39m：参与查找的 legacy 各层，按优先级（谱面层在前、玩家层在后，谱面层只在「谱面皮肤」开着时参与）。不含内置兜底层。
   * 官方 osu 的判定、跟随点、跟随圈组件是逐层问的（每层一个 `OsuLegacySkinTransformer`，先答的赢），渲染侧拿到各层自己才能照样逐层问
   * （图、帧、`Version`、`AnimationFramerate` 都取答出这件组件的那一层自己的）。
   */
  legacyLayers(): readonly LegacySkinLayer[] {
    const layers: LegacySkinLayer[] = []
    if (this.#switches.beatmapSkins && this.#beatmapLayer) layers.push(this.#beatmapLayer)
    if (this.#userLayer) layers.push(this.#userLayer)
    return layers
  }

  /** 39c 修复轮 3：`SkinSource.getTextureScale?` 的合成实现——与 `getTextureUrl` 同一条优先级链
   *  （谱面层 → 玩家层 → 内置默认），且必须真的问到"这一层刚好给出了 `getTextureUrl` 的那个
   *  元素"，不能独立于 `getTextureUrl` 的决策各问各的——`LegacySkinLayer.getTextureScale` 内部已经
   *  保证了这一点（复用同一份 `#textureCache`），这里只需要按同一优先级链选第一个"有答案"的层。
   *  `#base`（`DefaultSkin`）没有实现这个可选方法，`?.` 之后落空即可，不需要特判。 */
  getTextureScale(elementName: string): number | undefined {
    if (this.#switches.beatmapSkins && this.#beatmapLayer) {
      const fromBeatmap = this.#beatmapLayer.getTextureScale(elementName)
      if (fromBeatmap !== undefined) return fromBeatmap
    }
    if (this.#userLayer) {
      const fromUser = this.#userLayer.getTextureScale(elementName)
      if (fromUser !== undefined) return fromUser
    }
    return this.#base.getTextureScale?.(elementName)
  }

  /** 39j：`SkinSource.getTextureGreyscale?` 的合成实现——与 `getTextureUrl` 同一条优先级链：谁给出了这张贴图，就看谁命中的那个文件。 */
  getTextureGreyscale(elementName: string): boolean {
    if (this.#switches.beatmapSkins && this.#beatmapLayer && this.#beatmapLayer.getTextureUrl(elementName) !== null) {
      return this.#beatmapLayer.getTextureGreyscale(elementName)
    }
    if (this.#userLayer && this.#userLayer.getTextureUrl(elementName) !== null) {
      return this.#userLayer.getTextureGreyscale(elementName)
    }
    return false
  }

  /** 39c 修复轮 3：`SkinSource.getAnimationFrameUrls?` 的合成实现——同一条优先级链，但语义是
   *  "第一个给出非空答案的层赢"（空数组 = 这一层没有帧序列，不是"这一层的确定答案是没有"，
   *  要继续问下一层——与 `getTextureUrl`/`getComboColour` 的"`null`/`undefined` 才问下一层"是
   *  同一条精神，只是这里用空数组表达"没有"）。 */
  getAnimationFrameUrls(elementName: string): readonly string[] {
    if (this.#switches.beatmapSkins && this.#beatmapLayer) {
      const fromBeatmap = this.#beatmapLayer.getAnimationFrameUrls(elementName)
      if (fromBeatmap.length > 0) return fromBeatmap
    }
    if (this.#userLayer) {
      const fromUser = this.#userLayer.getAnimationFrameUrls(elementName)
      if (fromUser.length > 0) return fromUser
    }
    return this.#base.getAnimationFrameUrls?.(elementName) ?? []
  }
}
