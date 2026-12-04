// 一层 legacy 风格的素材来源——`.osk` 导入的玩家皮肤与谱面自带素材（`LegacyBeatmapSkin` 语义）
// 共用同一个类：两者本质上都是"一份文件表 + 可选的解析出的 skin.ini + 一组连击色"，差别只在
// 文件表从哪来、连击色允不允许在没声明时回退到内置四色默认——这两点都通过构造参数区分
// （见 `loadOsk.ts` 与 `beatmapSkinLayer.ts` 两个工厂函数），不是两个平行实现。
//
// 39 号票范围：本类只做"给定逻辑名/候选名，去这份文件表 + ini 配置里找答案"，不做多层优先级合成
// （那是 `ComposedSkin.ts` 的职责）、不做谱面 hitsound 的归档序号/文件名解析（那条路径完全独立，
// 见 `SamplePlayer.ts` 的 `#resolveFromArchive`，不经过 `SkinSource`）。

import { SAMPLE_EXTENSIONS } from '../../audio/sampleResolution.ts'
import { audioMimeForExtension, bytesToDataUri, imageMimeForExtension } from './dataUri.ts'
import { shouldConvertToGreyscale } from '../legacyGreyscale.ts'
import { IMAGE_EXTENSIONS, LEGACY_TEXTURE_CANDIDATES } from './legacyNames.ts'
import { parseFloatStrict, type LegacyColour } from '../ini/legacyIniShared.ts'
import type { LegacySkinConfig, LegacySkinFontsConfig, LegacySkinGeneralConfig } from '../ini/legacySkinDecoder.ts'
import { resolveComboColours } from '../ini/legacySkinDecoder.ts'
import { createDefaultManiaConfig, parseManiaSkinIni, type LegacyManiaSkinConfig } from '../ini/legacyManiaSkinDecoder.ts'
import { KNOWN_RULESET_SHORT_NAMES, layoutFileName, parseSkinLayoutInfo, type SkinLayoutInfo, type SkinnableContainer } from '../layout/skinLayoutInfo.ts'
import type { RgbColour } from '../types.ts'

/** 官方 `SkinConfiguration.LegacySetting` 里可布尔化的行为开关——键名（`getConfig` 收到的字符串）
 *  → `LegacySkinGeneralConfig` 对应的已解析字段。覆盖 `DEFAULT_SKIN_CONFIG`（14 号票）实际会查询
 *  的那一批键；`legacySkinDecoder.ts` 已经把两种拼写变体（`HitCircleOverlayAboveNumer`）合并进
 *  `hitCircleOverlayAboveNumber` 一个字段，这里不需要重复处理。 */
const BOOLEAN_CONFIG_KEYS: Readonly<Record<string, keyof LegacySkinGeneralConfig>> = Object.freeze({
  CursorExpand: 'cursorExpand',
  CursorRotate: 'cursorRotate',
  CursorCentre: 'cursorCentre',
  CursorTrailRotate: 'cursorTrailRotate',
  SpinnerFrequencyModulate: 'spinnerFrequencyModulate',
  SpinnerNoBlink: 'spinnerNoBlink',
  SpinnerFadePlayfield: 'spinnerFadePlayfield',
  LayeredHitSounds: 'layeredHitSounds',
  AllowSliderBallTint: 'allowSliderBallTint',
  SliderBallFlip: 'sliderBallFlip',
  HitCircleOverlayAboveNumber: 'hitCircleOverlayAboveNumber',
})

/** 官方 `CatchSkinColour` 枚举（`CatchSkinColour.cs:6-21`：`HyperDash`/`HyperDashFruit`/
 *  `HyperDashAfterImage`，$OW_REF_ROOT/osu `pinned-b11b274d`）——键名（`getConfig` 收到的字符串）
 *  → `LegacySkinConfig.catchColours` 对应字段。官方查找路径是 `LegacySkin.GetConfig` 里
 *  `switch(colour)` 的 `default` 分支（`LegacySkin.cs:97-99`）：`getCustomColour(Configuration,
 *  colour.ToString())` 直接查 `CustomColours` 字典，`colour.ToString()` 对枚举成员就是它的字面量名
 *  （"HyperDash" 等）——与需要 `AllowManiaConfigLookups` 门控的 `LegacyManiaSkinConfigurationLookup`
 *  是完全不同的 `case` 分支，catch 这三个键没有任何类似的门控。谱面自带皮肤层
 *  （`LegacyBeatmapSkin.GetConfig`，`LegacyBeatmapSkin.cs:71-87`）只特判 `LegacySetting.Version`
 *  一个键（本文件 `getConfig` 里 `#allowVersionLookups` 的门控，见 `LegacySkinLayerOptions`，
 *  `buildBeatmapSkinLayer` 传 `false`），其余（含这三个）原样落到 `base.GetConfig`，与玩家导入皮肤层走同一条路径——两层完全对称，
 *  不需要像 `Mania:` 分支那样额外判断 `#allowManiaConfigLookups`。 */
const CATCH_COLOUR_CONFIG_KEYS: Readonly<Record<string, 'hyperDash' | 'hyperDashFruit' | 'hyperDashAfterImage'>> = Object.freeze({
  HyperDash: 'hyperDash',
  HyperDashFruit: 'hyperDashFruit',
  HyperDashAfterImage: 'hyperDashAfterImage',
})

/** 官方 `OsuSkinColour`（`OsuSkinColour.cs:8-11`）里本仓消费的几个：`getConfig` 收到这些键时查 `[Colours]` 的同名自定义色（`SkinCustomColourLookup`，`OsuLegacySkinTransformer.cs:296-297`）。 */
const OSU_SKIN_COLOUR_KEYS: ReadonlySet<string> = new Set(['SliderTrackOverride', 'SliderBorder', 'SliderBall', 'SpinnerBackground', 'InputOverlayText', 'StarBreakAdditive']) // 39i：`InputOverlayText`（`LegacyKeyCounterDisplay.cs:58`）同样走 `SkinCustomColourLookup`；48r：`StarBreakAdditive`（`OsuSkinColour.cs:12`，`LegacyCursorParticles.cs:46`）

export interface LegacySkinLayerOptions {
  /** 归档/皮肤包里的全部文件，相对路径 → 原始字节（`.osk` 解压结果或 `BeatmapArchive.files`
   *  可以直接传，两者形状相同）。 */
  files: ReadonlyMap<string, Uint8Array>
  /** 解析出的皮肤配置：`.osk` 导入层是它的 `skin.ini`；谱面自带层是本局所玩难度的 `.osu` 本身按皮肤配置解码的结果（58，官方 `LegacyBeatmapSkin.cs:36-37`），找不到 `.osu` 字节时传 `null`。 */
  ini: LegacySkinConfig | null
  /** 这一层最终要用的连击色——已经按官方 `AllowDefaultComboColoursFallback` 语义解析完毕
   *  （`null` = 这一层没有连击色可给，调用方应该问下一层；非 `null` 数组 = 这一层的确定答案，
   *  即使是内置四色默认，也不再向下一层要）。由两个工厂函数各自算好再传进来，本类不重新判断
   *  "允不允许回退"这件事——那是 `resolveComboColours` 的职责，工厂函数已经调用过一次。 */
  comboColours: readonly LegacyColour[] | null
  /** 对齐官方 `LegacyBeatmapSkin.AllowHighResolutionSprites => false`（"matches stable"）——
   *  谱面自带素材层**不**尝试 `@2x` 高清变体，玩家 `.osk` 导入层才会。默认 `true`（`.osk` 导入层
   *  不传这个选项时保持原行为），`buildBeatmapSkinLayer` 显式传 `false`。 */
  allowHighResolutionSprites?: boolean
  /** 对齐官方 `LegacySkin.AllowManiaConfigLookups`（`LegacySkin.cs:33` 默认 `true`；`:111` 为 `false`
   *  时 mania 配置查找直接 `break`、不作答，交给皮肤链的下一层）。`LegacyBeatmapSkin.cs:21` 把它覆写成
   *  `false`——谱面自带素材层永远不提供 mania 配置。默认 `true`（`.osk` 导入层不传），
   *  `buildBeatmapSkinLayer` 显式传 `false`。 */
  allowManiaConfigLookups?: boolean
  /** 对齐官方 `LegacyBeatmapSkin.GetConfig` 对 `LegacySetting.Version` 的特判（`LegacyBeatmapSkin.cs:71-87`）：
   *  `false` 时 `getConfig('Version')` 一律返回 `undefined`，不论 skin.ini 写没写、写的是什么。官方注释
   *  （`:76-80`）的理由是这一层的查找没有"是哪一套皮肤"的上下文；谱面层若答了版本，`ComposedSkin.getConfig`
   *  会先问它，盖掉玩家皮肤的版本（D339）。其余键照常读。默认 `true`（`.osk` 导入层不传，行为不变），
   *  `buildBeatmapSkinLayer` 显式传 `false`。 */
  allowVersionLookups?: boolean
  /** 文件表怎么建索引（48t）。`'skinArchive'`（缺省，`.osk` 玩家皮肤层）：照官方导入，见 `indexSkinArchiveFiles`——去掉系统文件与目录条目、剥掉全部文件共有的包装文件夹，
   *  之后同样按完整相对路径（小写、`/` 分隔）查，子目录里的图只按带目录的名字命中（mania `NoteImage0: mania/note1` 这类）。
   *  `'path'`（谱面自带素材层）：按完整相对路径，大小写不敏感，分隔符统一为 `/`，撞名后到的覆盖先到的——官方 `LegacyBeatmapSkin` 的文件查找走
   *  `RealmBackedResourceStore`（`RealmBackedResourceStore.cs:48-72`，键 = 完整相对路径小写，`initialiseFileCache` 逐个 `dictionary[key] = …` 后写的赢）。
   *  元素名 `hitcircle` 因此只命中根目录的 `hitcircle.png`，不命中 `sb/hitcircle.png`；以路径 `sb/x` 去问才命中 `sb/x.png`。 */
  fileIndex?: 'skinArchive' | 'path'
  /** 解析自 skin.ini 的全部 [Mania] 段，按 Keys 精确分流，未提供时等价于空数组
   *  （allowManiaConfigLookups 为真时，查不到对应 Keys 的段会现造官方旧版默认配置，见 getConfig；为假时恒返回 undefined）。 */
  maniaConfigs?: readonly LegacyManiaSkinConfig[]
}

/** 逻辑名（已小写）→ 要探测的候选文件名：映射表里有就用表里的，没有就原样探测。
 *  48s：名字来自用户文件（故事板精灵路径、mania skin.ini 图名），表是带 `Object.prototype` 的普通对象字面量，
 *  不判自有键的话 `constructor` 会取到函数、`__proto__` 会取到原型对象，随后遍历抛 TypeError。官方按名查文件（`LegacySkin.cs:545-582`），没有名字是特殊的。 */
function candidateNamesOf(key: string): readonly string[] {
  return Object.hasOwn(LEGACY_TEXTURE_CANDIDATES, key) ? LEGACY_TEXTURE_CANDIDATES[key] : [key]
}

/** 官方 `ToStandardisedPath`（framework `ExtensionMethods.cs:297-298`）：分隔符统一为 `/`。 */
function standardisePath(path: string): string {
  return path.replace(/\\/g, '/')
}

/** 查找名 → 索引键：去首尾空白、小写、`\` 换成 `/`（`RealmBackedResourceStore.cs:52`），再去掉开头的 `/`（索引键是相对路径，不以 `/` 开头）。 */
function lookupKeyOf(name: string): string {
  return standardisePath(name.trim().toLowerCase()).replace(/^\/+/, '')
}

/** 官方系统文件忽略名单（framework `IResourceStore.cs:52-59`），按子串、不分大小写比较（`:84-85`）。 */
const SYSTEM_FILE_NAMES = ['__macosx', '.ds_store', 'thumbs.db'] as const

/** 官方 `GetCommonPrefix`（framework `EnumerableExtensions.cs:67-90`）：逐字符、区分大小写的最长公共前缀。 */
function commonPrefixOf(names: readonly string[]): string {
  let prefix: string | null = null
  for (const name of names) {
    if (prefix === null) {
      prefix = name
      continue
    }
    while (prefix.length > 0 && !name.startsWith(prefix)) prefix = prefix.slice(0, -1)
    if (prefix.length === 0) return ''
  }
  return prefix ?? ''
}

/**
 * 皮肤包文件表 → 查找索引，照官方导入：
 *  1. 目录条目（以分隔符结尾）与系统文件不算文件（`ZipArchiveReader.cs:87`）；
 *  2. 全部文件的公共前缀以分隔符结尾时剥掉它，否则不剥（`RealmArchiveModelImporter.cs:517-525`）——「压缩包里包一层文件夹」由此剥掉，
 *     多层共有目录一并剥掉；前缀逐字符取，`skin/sa.png` 与 `skin/sb.png` 的 `skin/s` 不剥，只有一个文件时也不剥；
 *  3. 键是剥完前缀、`\` 换成 `/` 的相对路径小写（`RealmBackedResourceStore.cs:66-72`），大小写撞名时后到的赢。
 * `loadOsk` 找 `skin.ini` 也用它（官方 `Skin.cs:100` 从同一个 store 取）。
 */
export function indexSkinArchiveFiles(files: ReadonlyMap<string, Uint8Array>): Map<string, Uint8Array> {
  const entries = [...files].filter(([path]) => !isDirectoryEntry(path) && !SYSTEM_FILE_NAMES.some((ignored) => path.toLowerCase().includes(ignored)))
  let prefix = commonPrefixOf(entries.map(([path]) => path))
  if (!isDirectoryEntry(prefix)) prefix = ''
  const index = new Map<string, Uint8Array>()
  for (const [path, bytes] of entries) index.set(standardisePath(path.slice(prefix.length)).toLowerCase(), bytes)
  return index
}

function isDirectoryEntry(path: string): boolean {
  return path.endsWith('/') || path.endsWith('\\')
}

/** 名字最后一段的扩展名在 `known` 里时把它拆出来（`fonts.v2/default` 的 `.v2` 不在最后一段，不算）；否则 `extension` 为 `null`。 */
function splitExtension(name: string, known: readonly string[]): { stem: string; extension: string | null } {
  const dot = name.lastIndexOf('.')
  if (dot <= name.lastIndexOf('/')) return { stem: name, extension: null }
  const extension = name.slice(dot + 1)
  return known.includes(extension) ? { stem: name.slice(0, dot), extension } : { stem: name, extension: null }
}

/** 名字自带扩展名就只查这一个文件（framework `ResourceStore.cs:148-155` 先原样查名字本身）；没有就按 `known` 的顺序逐个追加扩展名。 */
function probeExtensions(files: ReadonlyMap<string, Uint8Array>, stem: string, extension: string | null, known: readonly string[]): { bytes: Uint8Array; extension: string } | null {
  for (const ext of extension === null ? known : [extension]) {
    const bytes = files.get(`${stem}.${ext}`)
    if (bytes) return { bytes, extension: ext }
  }
  return null
}

/** 一次文件名探测的结果——找到了具体是哪个候选文件，用于把它编码成 `data:` URI。`scale` 是
 *  官方 `Texture.ScaleAdjust`（`@2x` 命中时为 2，否则 1），见 `getTextureScale` 头注释。 */
interface FileHit {
  bytes: Uint8Array
  extension: string
  scale: number
  /** 命中的那个文件的名字（不含扩展名，含 `@2x` 后缀，小写）：官方 `LegacyTextureLoaderStore` 按它判断要不要转灰阶（39j）。 */
  loadName: string
}

export class LegacySkinLayer {
  /** 文件索引：键是小写、`/` 分隔的相对路径（`'skinArchive'` 已剥掉包装文件夹），值是原始字节。 */
  #files: Map<string, Uint8Array>
  #ini: LegacySkinConfig | null
  #comboColours: readonly LegacyColour[] | null
  #allowHighResolutionSprites: boolean
  #allowManiaConfigLookups: boolean
  #allowVersionLookups: boolean
  #maniaConfigs: readonly LegacyManiaSkinConfig[]

  #textureCache = new Map<string, string | null>()
  /** 与 `#textureCache` 同一次 `getTextureUrl` 调用写入——键相同，只在命中时写入（未命中的元素
   *  没有"scale"这个概念，`getTextureScale` 对这类键恒返回 `undefined`）。 */
  #textureScaleCache = new Map<string, number>()
  /** 39j：与 `#textureCache` 同一次 `getTextureUrl` 写入——命中的文件在官方灰阶名单里（`legacyGreyscale.ts`）才记 `true`。 */
  #textureGreyscaleCache = new Map<string, boolean>()
  #sampleCache = new Map<string, string | null>()
  /** 官方 `LegacySkin.ManiaConfigurations`（`LegacySkin.cs:136-139` 的 `lookupForMania`）——
   *  按 `TotalColumns` 缓存"现造的默认配置"，同一个 `keys` 两次查询必须拿到同一个对象，
   *  见 `getConfig` 里的用法与 `#maniaDefaultCache` 注释。 */
  #maniaDefaultCache = new Map<number, LegacyManiaSkinConfig>()
  /** 39i：每个容器的布局 JSON 只解析一次；读不出来的缓存成 null。 */
  #layoutCache = new Map<SkinnableContainer, SkinLayoutInfo | null>()

  constructor(options: LegacySkinLayerOptions) {
    // 玩家 `.osk` 层（`fileIndex` 缺省 `'skinArchive'`）：照官方导入建索引（`indexSkinArchiveFiles`）。
    // 谱面自带素材层（`'path'`，48t）：按完整相对路径索引，不剥前缀，见 `LegacySkinLayerOptions.fileIndex`。
    if (options.fileIndex === 'path') {
      this.#files = new Map()
      for (const [path, bytes] of options.files) this.#files.set(standardisePath(path).toLowerCase(), bytes)
    } else {
      this.#files = indexSkinArchiveFiles(options.files)
    }
    this.#ini = options.ini
    this.#comboColours = options.comboColours
    this.#allowHighResolutionSprites = options.allowHighResolutionSprites ?? true
    this.#allowManiaConfigLookups = options.allowManiaConfigLookups ?? true
    this.#allowVersionLookups = options.allowVersionLookups ?? true
    this.#maniaConfigs = options.maniaConfigs ?? []
  }

  // -------------------------------------------------------------------
  // 纹理：逻辑名 → 候选官方文件名 → `@2x` 优先 → 扩展名探测 → data URI
  // -------------------------------------------------------------------

  getTextureUrl(elementName: string): string | null {
    const key = lookupKeyOf(elementName)
    const cached = this.#textureCache.get(key)
    if (cached !== undefined) return cached

    const candidates = candidateNamesOf(key)
    let url: string | null = null
    for (const base of candidates) {
      const hit = this.#findImage(base)
      if (hit) {
        url = bytesToDataUri(hit.bytes, imageMimeForExtension(hit.extension))
        this.#textureScaleCache.set(key, hit.scale)
        this.#textureGreyscaleCache.set(key, shouldConvertToGreyscale(hit.loadName))
        break
      }
    }
    this.#textureCache.set(key, url)
    return url
  }

  /** 39j：`getTextureUrl` 命中的那个文件，载入时要不要转灰阶——官方 `LegacyTextureLoaderStore`（`LegacyTextureLoaderStore.cs:64-76`）按文件名比较，
   *  名单四个名字（含 `@2x`），带帧序号的不转。解码与转换由取这张贴图的渲染桥做（`getTextureUrl` 的 URL 是原文件，这里只回答「要不要转」）。
   *  没命中、没调用过 `getTextureUrl` 时返回 `false`。 */
  getTextureGreyscale(elementName: string): boolean {
    const key = lookupKeyOf(elementName)
    if (!this.#textureCache.has(key)) this.getTextureUrl(elementName)
    return this.#textureGreyscaleCache.get(key) ?? false
  }

  /** 39c 修复轮 3：`getTextureUrl` 命中的那张贴图是不是 `@2x`——`LegacySkin.cs:568-578` 的
   *  `ScaleAdjust`。必须在 `getTextureUrl` 已经决定了具体命中哪个候选/哪个分辨率**之后**才有意义，
   *  所以直接读 `#textureScaleCache`（`getTextureUrl` 写入的同一份缓存），而不是重新探测一遍——
   *  两次独立探测在候选名有多个、且不同候选命中不同分辨率的边界情形下可能对不上。调用方应该先
   *  `getTextureUrl()` 再问这个方法（`SkinSource.getTextureScale` 头注释同一条约定）；没调用过
   *  `getTextureUrl` 或那次查询未命中，返回 `undefined`。 */
  getTextureScale(elementName: string): number | undefined {
    const key = lookupKeyOf(elementName)
    if (!this.#textureCache.has(key)) this.getTextureUrl(elementName)
    return this.#textureScaleCache.get(key)
  }

  #findImage(name: string): FileHit | null {
    // 官方 hi-res 探测语义（`LegacySkin.cs:561-576`）：`@2x` 变体优先于普通分辨率——但只在
    // `#allowHighResolutionSprites` 为真时才尝试 `@2x`（`LegacyBeatmapSkin.AllowHighResolutionSprites
    // => false`，谱面自带素材层永远只探测普通分辨率，见构造选项注释）。尝试 `@2x` 时先把名字里写的 `@2x` 剥掉（mania `Hit300: mania/hit300@2x` 这类），
    // `@2x` 插在名字自带的扩展名之前（`Path.ChangeExtension` + `Path.GetExtension`）。
    const lower = name.toLowerCase() // 索引键是小写；候选名表里的名字原样进来，这里统一
    const base = this.#allowHighResolutionSprites ? lower.replaceAll('@2x', '') : lower
    const { stem, extension } = splitExtension(base, IMAGE_EXTENSIONS)
    const suffixes = this.#allowHighResolutionSprites ? [{ suffix: '@2x', scale: 2 }, { suffix: '', scale: 1 }] : [{ suffix: '', scale: 1 }]
    for (const { suffix, scale } of suffixes) {
      const hit = probeExtensions(this.#files, `${stem}${suffix}`, extension, IMAGE_EXTENSIONS)
      if (hit) return { bytes: hit.bytes, extension: hit.extension, scale, loadName: `${stem}${suffix}` }
    }
    return null
  }

  /** 39c 修复轮 3：官方 `LegacySkinExtensions.GetTextures` 的帧序列探测（`LegacySkinExtensions.
   *  cs:92-108`）——`{elementName}-0`、`-1`、`-2`... 连续探测，第一次探测不到就停（不找空洞）。
   *  帧序列同样吃 `@2x`（每一帧各自独立探测高清变体，`#findImage` 已经处理），但 `SkinSource.
   *  getAnimationFrameUrls` 的契约只回传 URL 数组，不回传每帧的 scale——本仓帧序列目前只用在
   *  接盘（`CatchPlayfieldRenderer.ts`），接盘的尺寸换算固定用第 0 帧的 `getTextureScale`，与官方
   *  同一套素材同一放大倍率的假设一致（没有皮肤会给同一个动画的不同帧配不同分辨率）。 */
  getAnimationFrameUrls(elementName: string, separator = '-'): readonly string[] {
    const base = lookupKeyOf(elementName)
    const urls: string[] = []
    for (let i = 0; ; i++) {
      // 39g：分隔符是官方 `GetTextures` 的 `animationSeparator`（缺省 `-`；滑条球传空串，帧名 `sliderb0`）。
      const frameKey = `${base}${separator}${i}`
      const cached = this.#textureCache.get(frameKey)
      if (cached !== undefined) {
        if (cached === null) break
        urls.push(cached)
        continue
      }
      const candidates = candidateNamesOf(frameKey)
      let url: string | null = null
      for (const candidateBase of candidates) {
        const hit = this.#findImage(candidateBase)
        if (hit) {
          url = bytesToDataUri(hit.bytes, imageMimeForExtension(hit.extension))
          this.#textureScaleCache.set(frameKey, hit.scale)
          break
        }
      }
      this.#textureCache.set(frameKey, url)
      if (url === null) break
      urls.push(url)
    }
    return urls
  }

  // -------------------------------------------------------------------
  // 布局（39i）：每个可换肤容器一个同名 JSON（官方 `Skin.cs:120-143`）。这一层只读出来，谁消费由上层决定。
  // -------------------------------------------------------------------

  /** 这一层皮肤包里某个容器的布局；没有这个文件、或读不出来是 null（官方捕获异常后跳过，`Skin.cs:139-142`）。 */
  getLayout(container: SkinnableContainer): SkinLayoutInfo | null {
    const cached = this.#layoutCache.get(container)
    if (cached !== undefined) return cached
    const bytes = this.#files.get(layoutFileName(container).toLowerCase())
    const layout = bytes === undefined ? null : parseSkinLayoutInfo(new TextDecoder('utf-8').decode(bytes), container, KNOWN_RULESET_SHORT_NAMES)
    this.#layoutCache.set(container, layout)
    return layout
  }

  // -------------------------------------------------------------------
  // 采样：候选名列表（调用方已经按模式/优先级组装好） → 扩展名探测 → data URI
  // -------------------------------------------------------------------

  getSampleUrl(sampleName: string | readonly string[]): string | null {
    const candidates = typeof sampleName === 'string' ? [sampleName] : sampleName
    const cacheKey = candidates.join(' ')
    const cached = this.#sampleCache.get(cacheKey)
    if (cached !== undefined) return cached

    let url: string | null = null
    for (const candidate of candidates) {
      const { stem, extension } = splitExtension(lookupKeyOf(candidate), SAMPLE_EXTENSIONS)
      const hit = probeExtensions(this.#files, stem, extension, SAMPLE_EXTENSIONS)
      if (hit) {
        url = bytesToDataUri(hit.bytes, audioMimeForExtension(hit.extension))
        break
      }
    }
    this.#sampleCache.set(cacheKey, url)
    return url
  }

  // -------------------------------------------------------------------
  // 连击色：`null` = 这一层没有确定答案，调用方（`ComposedSkin`）应该问下一层。
  // -------------------------------------------------------------------

  getComboColour(index: number): RgbColour | null {
    if (!this.#comboColours || this.#comboColours.length === 0) return null
    const n = this.#comboColours.length
    const i = ((index % n) + n) % n
    const c = this.#comboColours[i]
    return { r: c.r, g: c.g, b: c.b }
  }

  /** 39e：这一层的 skin.ini 里**显式声明了**的 `[Fonts]` 键（前缀与字距）；没写的键不出现，由调用方按官方缺省值（`legacyFont.ts`）补。
   *  不能用解码器的 `ini.fonts`：它已经把缺省值填进去了，分不出「声明了」与「没声明」，而皮肤链上要的是「第一个答出的算数」
   *  （官方 `LegacySkinExtensions.GetFontPrefix`：`GetConfig(...)?.Value ?? 缺省`）。字距写成不是数字的值按没声明处理（官方 `GetConfig<float>` 转换失败也是 null）。 */
  getFontsConfig(): Partial<LegacySkinFontsConfig> {
    const out: { -readonly [K in keyof LegacySkinFontsConfig]?: LegacySkinFontsConfig[K] } = {}
    const raw = this.#ini?.general.config
    if (!raw) return out
    const prefix = (key: string): string | undefined => raw[key]
    const overlap = (key: string): number | undefined => {
      const value = raw[key]
      if (value === undefined) return undefined
      try {
        return parseFloatStrict(value)
      } catch {
        return undefined
      }
    }
    const set = <K extends keyof LegacySkinFontsConfig>(field: K, value: LegacySkinFontsConfig[K] | undefined): void => {
      if (value !== undefined) out[field] = value
    }
    set('scorePrefix', prefix('ScorePrefix'))
    set('scoreOverlap', overlap('ScoreOverlap'))
    set('comboPrefix', prefix('ComboPrefix'))
    set('comboOverlap', overlap('ComboOverlap'))
    set('hitCirclePrefix', prefix('HitCirclePrefix'))
    set('hitCircleOverlap', overlap('HitCircleOverlap'))
    return out
  }

  // -------------------------------------------------------------------
  // 配置：目前只覆盖 `DEFAULT_SKIN_CONFIG`（14 号票）会查询的那批布尔行为开关；
  // 其余键退回 `general.config` 原始字符串表（调用方自行转型/解释）。
  // -------------------------------------------------------------------

  getConfig<T>(key: string): T | undefined {
    if (key.startsWith('Mania:')) {
      if (!this.#allowManiaConfigLookups) return undefined
      const keys = Number.parseInt(key.slice('Mania:'.length), 10)
      const config = this.#maniaConfigs.find((c) => c.keys === keys)
      if (config !== undefined) return config as unknown as T
      // 官方 `lookupForMania`（`LegacySkin.cs:136-139`）：这一层允许 mania 配置查找但这个键位数
      // 没有显式 `[Mania] Keys:N` 段时，**不会**回落"没有皮肤"的版式——而是现造一份
      // `new LegacyManiaSkinConfiguration(TotalColumns)`（`LegacyManiaSkinConfiguration.cs:67-80`，
      // ColumnWidth 全填 DEFAULT_COLUMN_SIZE=48、HitPosition=DEFAULT_HIT_POSITION=124.8）并写回
      // `ManiaConfigurations` 缓存，同一个 `TotalColumns` 之后的查询都拿到同一份对象。
      let fallback = this.#maniaDefaultCache.get(keys)
      if (fallback === undefined) {
        fallback = createDefaultManiaConfig(keys)
        this.#maniaDefaultCache.set(keys, fallback)
      }
      return fallback as unknown as T
    }
    if (!this.#ini) return undefined
    // 39c 修复轮 3：`[General] Version`——官方 `CatchLegacySkinTransformer.cs:113`
    // `GetConfig<LegacySetting,decimal>(Version)?.Value ?? 1` 用它在 Version<2.3 时优先旧式接盘。
    // `legacySkinDecoder.ts` 已经把这一行解析成 `general.legacyVersion`（默认 1.0，对齐官方
    // `LegacySkinDecoder.cs:69` 没写这行时的默认值），这里只是把已经解析好的字段接进 `getConfig`
    // 通道——不是新解析逻辑。
    if (key === 'Version') {
      // 39j 2a 修复轮（D339）：谱面自带层不答 Version（`allowVersionLookups` 为假）。官方
      // `LegacyBeatmapSkin.GetConfig`（`LegacyBeatmapSkin.cs:75-83`）对 Version 直接返回 null，
      // 不回落到 general 的解析结果——所以这里返回 undefined，而不是落到下面的通用字符串表。
      if (!this.#allowVersionLookups) return undefined
      return this.#ini.general.legacyVersion as unknown as T
    }
    const catchColourField = CATCH_COLOUR_CONFIG_KEYS[key]
    if (catchColourField) {
      const legacy = this.#ini.catchColours[catchColourField]
      // `RgbColour`（渲染层消费的形状，`src/skin/types.ts`）刻意无 alpha——`LegacyColour` 保留的
      // `a` 分量是 `[CatchTheBeat]`/`[Colours]` 解析时按官方允许 alpha 的通用规则留下来的，
      // catch 这三个颜色官方消费侧（`Catcher.cs`/`LegacyCatchHitObjectPiece.cs`）都当不透明
      // `Color4` 用，这里丢弃 alpha 与 `RgbColour` 的契约一致，不是精度损失。
      return legacy === undefined ? undefined : ({ r: legacy.r, g: legacy.g, b: legacy.b } as unknown as T)
    }
    // 39f 段 C：旧式转盘背景色（`OsuSkinColour.SpinnerBackground`，经 `SkinCustomColourLookup` 查 `[Colours]` 的同名键，`LegacyOldStyleSpinner.cs:44`）。
    // 39g：`OsuSkinColour` 的其余三个同样（`OsuSkinColour.cs:8-10`；`SliderBall` `LegacySliderBall.cs:47`、`SliderBorder` `LegacySliderBody.cs:19`、`SliderTrackOverride` `LegacySliderBody.cs:23`）。
    // 同 catch 的三个颜色键：消费侧当不透明色用，丢弃 `LegacyColour` 的 alpha。
    if (OSU_SKIN_COLOUR_KEYS.has(key)) {
      const colour = this.#ini.customColours[key]
      return colour === undefined ? undefined : ({ r: colour.r, g: colour.g, b: colour.b } as unknown as T)
    }
    const boolField = BOOLEAN_CONFIG_KEYS[key]
    if (boolField) {
      const value = this.#ini.general[boolField]
      return value === undefined ? undefined : (value as unknown as T)
    }
    const raw = this.#ini.general.config[key]
    return raw === undefined ? undefined : (raw as unknown as T)
  }
}

/** 官方 `AllowDefaultComboColoursFallback` 键——皮肤很少显式声明，未声明时按官方默认 `true`
 *  处理（`.osk` 导入皮肤这一档，与 `LegacyBeatmapSkin` 显式写 `false` 是两条不同的路径，
 *  见 `beatmapSkinLayer.ts`）。 */
export function resolveUserSkinComboColours(ini: LegacySkinConfig): LegacyColour[] | null {
  const raw = ini.general.config.AllowDefaultComboColoursFallback
  const allowFallback = raw === undefined ? true : raw.trim().toLowerCase() !== 'false'
  return resolveComboColours(ini.customComboColours, allowFallback)
}
