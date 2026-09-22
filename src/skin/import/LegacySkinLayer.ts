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
import { IMAGE_EXTENSIONS, LEGACY_TEXTURE_CANDIDATES } from './legacyNames.ts'
import type { LegacyColour } from '../ini/legacyIniShared.ts'
import type { LegacySkinConfig, LegacySkinGeneralConfig } from '../ini/legacySkinDecoder.ts'
import { resolveComboColours } from '../ini/legacySkinDecoder.ts'
import { createDefaultManiaConfig, parseManiaSkinIni, type LegacyManiaSkinConfig } from '../ini/legacyManiaSkinDecoder.ts'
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

export interface LegacySkinLayerOptions {
  /** 归档/皮肤包里的全部文件，相对路径 → 原始字节（`.osk` 解压结果或 `BeatmapArchive.files`
   *  可以直接传，两者形状相同）。 */
  files: ReadonlyMap<string, Uint8Array>
  /** 解析出的 `skin.ini`（`.osk` 导入必有；谱面自带层通常没有单独的 skin.ini，传 `null`）。 */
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
  /** 解析自 skin.ini 的全部 [Mania] 段，按 Keys 精确分流，未提供时等价于空数组
   *  （allowManiaConfigLookups 为真时，查不到对应 Keys 的段会现造官方旧版默认配置，见 getConfig；为假时恒返回 undefined）。 */
  maniaConfigs?: readonly LegacyManiaSkinConfig[]
}

/** 一次文件名探测的结果——找到了具体是哪个候选文件，用于把它编码成 `data:` URI。 */
interface FileHit {
  bytes: Uint8Array
  extension: string
}

export class LegacySkinLayer {
  #byBasename: Map<string, Uint8Array>
  #ini: LegacySkinConfig | null
  #comboColours: readonly LegacyColour[] | null
  #allowHighResolutionSprites: boolean
  #allowManiaConfigLookups: boolean
  #maniaConfigs: readonly LegacyManiaSkinConfig[]

  #textureCache = new Map<string, string | null>()
  #sampleCache = new Map<string, string | null>()
  /** 官方 `LegacySkin.ManiaConfigurations`（`LegacySkin.cs:136-139` 的 `lookupForMania`）——
   *  按 `TotalColumns` 缓存"现造的默认配置"，同一个 `keys` 两次查询必须拿到同一个对象，
   *  见 `getConfig` 里的用法与 `#maniaDefaultCache` 注释。 */
  #maniaDefaultCache = new Map<number, LegacyManiaSkinConfig>()

  constructor(options: LegacySkinLayerOptions) {
    // 按小写 basename 索引（忽略路径）——社区 `.osk` 常见的"压缩包里包一层文件夹"场景下，
    // 素材仍然应该被找到；谱面自带素材本来就都在归档根目录，basename 索引对它同样成立。
    // 撞名时先到先得（Map 迭代顺序 = 插入顺序），这是一个已知的简化,不逐一去重排序。
    this.#byBasename = new Map()
    for (const [path, bytes] of options.files) {
      const basename = path.replace(/\\/g, '/').split('/').pop() ?? path
      const key = basename.toLowerCase()
      if (!this.#byBasename.has(key)) this.#byBasename.set(key, bytes)
    }
    this.#ini = options.ini
    this.#comboColours = options.comboColours
    this.#allowHighResolutionSprites = options.allowHighResolutionSprites ?? true
    this.#allowManiaConfigLookups = options.allowManiaConfigLookups ?? true
    this.#maniaConfigs = options.maniaConfigs ?? []
  }

  // -------------------------------------------------------------------
  // 纹理：逻辑名 → 候选官方文件名 → `@2x` 优先 → 扩展名探测 → data URI
  // -------------------------------------------------------------------

  getTextureUrl(elementName: string): string | null {
    const key = elementName.trim().toLowerCase()
    const cached = this.#textureCache.get(key)
    if (cached !== undefined) return cached

    const candidates = LEGACY_TEXTURE_CANDIDATES[key] ?? [key]
    let url: string | null = null
    for (const base of candidates) {
      const hit = this.#findImage(base)
      if (hit) {
        url = bytesToDataUri(hit.bytes, imageMimeForExtension(hit.extension))
        break
      }
    }
    this.#textureCache.set(key, url)
    return url
  }

  #findImage(base: string): FileHit | null {
    // 官方 hi-res 探测语义：`@2x` 变体优先于普通分辨率，逐扩展名尝试——但只在
    // `#allowHighResolutionSprites` 为真时才尝试 `@2x`（`LegacyBeatmapSkin.AllowHighResolutionSprites
    // => false`，谱面自带素材层永远只探测普通分辨率，见构造选项注释）。
    const suffixes = this.#allowHighResolutionSprites ? ['@2x', ''] : ['']
    for (const suffix of suffixes) {
      for (const ext of IMAGE_EXTENSIONS) {
        const bytes = this.#byBasename.get(`${base}${suffix}.${ext}`.toLowerCase())
        if (bytes) return { bytes, extension: ext }
      }
    }
    return null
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
      const base = candidate.trim().toLowerCase()
      for (const ext of SAMPLE_EXTENSIONS) {
        const bytes = this.#byBasename.get(`${base}.${ext}`)
        if (bytes) {
          url = bytesToDataUri(bytes, audioMimeForExtension(ext))
          break
        }
      }
      if (url) break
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
