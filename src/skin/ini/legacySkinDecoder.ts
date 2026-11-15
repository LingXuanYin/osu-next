// `skin.ini` 的 `[General]`/`[Colours]`/`[CatchTheBeat]`/其余段落解析。移植自 ppy/osu 的
// osu.Game/Skinning/{LegacySkinDecoder,SkinConfiguration}.cs（继承自 `LegacyDecoder<T>`，见
// `legacyIniShared.ts`）。参照点 b11b274d。15 号票范围：只做**解析与配置读取**，不做 `.osk` 导入
// 深度（逐元素回退、谱面素材覆盖）——那是 39 号票；也不做 `SkinSource` 合成接线——那是未列号的
// 来源优先级合成器票（`.scratch/rebuild/drafts/09-skinning.md` §2.3/2.4）。
//
// **必须是总函数**：与 `src/beatmap/parser.ts` 同一条纪律——任何一行解析失败只跳过那一行、
// console.warn 一声，永不让整份 `skin.ini` 的解析因为一行坏配置而失败；空字符串/纯垃圾输入也只
// 返回一份带默认值的配置，不抛异常。这正是验收条件"坏配置不抛错，退回默认值"的实现载体。
//
// **[Fonts]/[Editor]/... 等段落没有专门的分支**：官方 `LegacySkinDecoder.ParseLine` 里，除了
// `[General]`（部分键）、`[Colours]`、`[CatchTheBeat]` 三个有专门代码路径，其余任何段落的任何
// `key: value` 行都统一落进同一张平铺的 `ConfigDictionary`——`[Fonts]` 的三套数字前缀/间距正是
// 靠这条路径拿到的，`[Mania]` 的键值对也会重复落进这张表一份（与专属的 mania 解码器互不影响，
// 官方就是这样两套解码器各自独立扫一遍同一份文本，见 `legacyManiaSkinDecoder.ts` 顶部说明）。
// 这里没有为"未知段落"单独建一个桶，直接照官方语义把它们并入 General 同一张 `config` 字典。

import { applyColourLine, type LegacyColour, parseFloatStrict, parseLegacyBool, shouldSkipLine, splitKeyVal, splitLines, stripComments } from './legacyIniShared.ts'

/** 对齐官方 `SkinConfiguration.LATEST_VERSION = 2.7m`。`Version: latest` 探测到的具体版本号。 */
export const LATEST_SKIN_VERSION = 2.7

/** 对齐官方 `SkinConfiguration.DefaultComboColours`——`[Colours]` 没声明任何 `ComboN` 时的回退调色板。 */
export const DEFAULT_COMBO_COLOURS: readonly LegacyColour[] = Object.freeze([
  Object.freeze({ r: 255, g: 192, b: 0, a: 255 }),
  Object.freeze({ r: 0, g: 202, b: 0, a: 255 }),
  Object.freeze({ r: 18, g: 124, b: 255, a: 255 }),
  Object.freeze({ r: 242, g: 24, b: 57, a: 255 }),
])

export interface LegacySkinGeneralConfig {
  name: string
  creator: string
  legacyVersion: number
  isLatestVersion: boolean

  // 行为开关——对齐 `SkinConfiguration.LegacySetting` 里可布尔化的那几个 + `OsuSkinConfiguration`
  // 的 `HitCircleOverlayAboveNumber`。`undefined` = 皮肤未声明该键（对齐 `SkinSource.getConfig`
  // 契约"键→值或 undefined"），不是"声明为 false"；缺省值由消费方（`DEFAULT_SKIN_CONFIG` 等）决定，
  // 本模块不在这里替它们杜撰缺省语义。
  cursorExpand?: boolean
  cursorRotate?: boolean
  cursorCentre?: boolean
  cursorTrailRotate?: boolean
  spinnerFrequencyModulate?: boolean
  spinnerNoBlink?: boolean
  spinnerFadePlayfield?: boolean
  layeredHitSounds?: boolean
  allowSliderBallTint?: boolean
  sliderBallFlip?: boolean
  /** 官方两个键名任一命中都算——`HitCircleOverlayAboveNumer`（缺一个 b）是老皮肤常见的拼写，
   *  官方明确保留兼容（`OsuLegacySkinTransformer` 注释："should still be supported for now"）。 */
  hitCircleOverlayAboveNumber?: boolean

  /** 除以上已知字段外的原始键值对——与官方 `ConfigDictionary` 一一对应，含 `[Fonts]` 等段落的
   *  任意键、以及本表没有单独列出类型化字段的其它 `[General]` 键。 */
  config: Record<string, string>
}

export interface LegacySkinFontsConfig {
  scorePrefix: string
  scoreOverlap: number
  /** 官方默认值字面就是 `"score"`（不是更符合直觉的 `"combo"`）——照抄源码
   *  `LegacySkinExtensions.GetFontPrefix` 的 `case LegacyFont.Combo: ... ?? "score"`，不是笔误。 */
  comboPrefix: string
  comboOverlap: number
  hitCirclePrefix: string
  hitCircleOverlap: number
}

export interface LegacySkinConfig {
  general: LegacySkinGeneralConfig
  /** `[Colours]` 里按 `ComboN` 解析出的连击色，**原始声明顺序**（不是按数字下标排序——数字下标只用来
   *  判定"算不算连击色"，官方 `CustomComboColours` 是一个 `List`，`Add` 按遇到的行顺序追加）。 */
  customComboColours: LegacyColour[]
  /** `[Colours]` 里非 `ComboN` 的具名颜色 + `[CatchTheBeat]` 的全部键——官方两处共用同一张
   *  `CustomColours` 字典，这里保持同一张表，不额外拆分（拆分视图见 `catchColours`）。 */
  customColours: Record<string, LegacyColour>
  /** `customColours` 里已知的三个 catch 专属键的便捷视图，供 2.7 号（HyperDash 配色接线）消费；
   *  底层仍是同一份数据，不是另存一份。 */
  catchColours: {
    hyperDash?: LegacyColour
    hyperDashFruit?: LegacyColour
    hyperDashAfterImage?: LegacyColour
  }
  fonts: LegacySkinFontsConfig
}

export interface ParseSkinIniOptions {
  /** 解析失败的行会 console.warn；测试期可以传 `() => {}` 消音。 */
  onWarning?: (message: string) => void
  /** 整段跳过的段名（不含方括号，如 `'HitObjects'`）。把 `.osu` 当皮肤配置解码时（58）用来跳过 `[Events]`、`[TimingPoints]`、`[HitObjects]`：
   *  这些段的行本来就只会落进平铺配置表、没有任何查找会用到，而一份大谱面可能有几十万行，跳过免得开局多一次整文件的逐行处理。
   *  被跳过的段里的行不取注释、不存键；段头照常识别，下一个段头起恢复解析。 */
  skipSections?: ReadonlySet<string>
}

type Section = 'General' | 'Colours' | 'CatchTheBeat' | 'GenericOnly'

/** 官方共享 `LegacyDecoder<T>.Section` 枚举的全部成员——`.osu`/`skin.ini` 共用同一张表，
 *  皮肤配置里实际会出现的只是其中一部分，但"是否被识别"这件事本身要按完整表判断，见下方注释。 */
const KNOWN_SECTION_NAMES = new Set([
  'General',
  'Editor',
  'Metadata',
  'Difficulty',
  'Events',
  'TimingPoints',
  'Colours',
  'HitObjects',
  'Variables',
  'Fonts',
  'CatchTheBeat',
  'Mania',
])

/**
 * `[Fonts]`/`[Mania]`/`[Editor]`/... 这些**被识别**但没有专门代码路径的段落，与`[General]`的
 * 关键区别：它们的键值对**无条件**落进平铺 `config` 表——即使某一行恰好写成 `Name: xxx` 或
 * `Version: xxx`，也不会触发 `[General]` 那套特判（官方 `ParseLine` 的 `switch (section)` 里
 * 根本没有对应 case，直接落到方法末尾的通用存储）。这与"无法识别的段落头"是两回事：后者对齐官方
 * 一个容易被忽略的细节——`Enum.TryParse(line[1..^1], out section)` 失败时，`out section` 落到
 * `default(Section)`，也就是枚举第一个成员 `General`，会让后续行被当成货真价实的 `[General]`
 * （连带 Name/Author/Version 特判）处理，直到下一个有效段落头出现。两种情形在这里分别对应
 * `'GenericOnly'` 与回退到 `'General'`，不能合并成同一个分支。
 */
function sectionFromHeader(name: string): Section {
  if (name === 'Colours') return 'Colours'
  if (name === 'CatchTheBeat') return 'CatchTheBeat'
  if (name === 'General') return 'General'
  if (KNOWN_SECTION_NAMES.has(name)) return 'GenericOnly'
  return 'General'
}

function handleGeneralLine(general: LegacySkinGeneralConfig, line: string): void {
  const [key, value] = splitKeyVal(line)
  switch (key) {
    case 'Name':
      general.name = value
      return
    case 'Author':
      general.creator = value
      return
    case 'Version':
      if (value === 'latest') {
        general.legacyVersion = LATEST_SKIN_VERSION
        general.isLatestVersion = true
      } else {
        // 对齐官方 `decimal.TryParse` 失败时**静默保留当前值**，不抛错——`Version` 写崩了的皮肤
        // 退回构造期就设好的默认值（1.0，未声明为最新），这正是"坏配置退回默认值"的一处具体样例。
        try {
          general.legacyVersion = parseFloatStrict(value)
          general.isLatestVersion = false
        } catch {
          // 保留默认值，不重新抛出——`Version` 与其它键不同，官方这里连 log 都不会打一条。
        }
      }
      return
  }
  if (key.length > 0) general.config[key] = value
}

/** 对齐官方 `LegacySkin.LegacySettingLookup` 系「行为开关」的解析——布尔特判 + 已知拼写变体。 */
function applyGeneralBehaviourFlags(general: LegacySkinGeneralConfig): void {
  const config = general.config
  const readBool = (key: string): boolean | undefined => (key in config ? parseLegacyBool(config[key]) : undefined)

  general.cursorExpand = readBool('CursorExpand')
  general.cursorRotate = readBool('CursorRotate')
  general.cursorCentre = readBool('CursorCentre')
  general.cursorTrailRotate = readBool('CursorTrailRotate')
  general.spinnerFrequencyModulate = readBool('SpinnerFrequencyModulate')
  general.spinnerNoBlink = readBool('SpinnerNoBlink')
  general.spinnerFadePlayfield = readBool('SpinnerFadePlayfield')
  general.layeredHitSounds = readBool('LayeredHitSounds')
  general.allowSliderBallTint = readBool('AllowSliderBallTint')
  general.sliderBallFlip = readBool('SliderBallFlip')
  general.hitCircleOverlayAboveNumber = readBool('HitCircleOverlayAboveNumber') ?? readBool('HitCircleOverlayAboveNumer')
}

function readFontsConfig(config: Record<string, string>): LegacySkinFontsConfig {
  const readOverlap = (key: string, fallback: number): number => {
    if (!(key in config)) return fallback
    try {
      return parseFloatStrict(config[key])
    } catch {
      return fallback
    }
  }

  return {
    scorePrefix: config.ScorePrefix ?? 'score',
    scoreOverlap: readOverlap('ScoreOverlap', 0),
    comboPrefix: config.ComboPrefix ?? 'score',
    comboOverlap: readOverlap('ComboOverlap', 0),
    hitCirclePrefix: config.HitCirclePrefix ?? 'default',
    hitCircleOverlap: readOverlap('HitCircleOverlap', -2),
  }
}

function createDefaultGeneralConfig(): LegacySkinGeneralConfig {
  return { name: '', creator: '', legacyVersion: 1.0, isLatestVersion: false, config: {} }
}

function storeGenericConfigValue(config: Record<string, string>, line: string): void {
  const [key, value] = splitKeyVal(line)
  if (key.length > 0) config[key] = value
}

/**
 * 把一份 `skin.ini` 文本解析成结构化配置。总函数：任何一行解析失败只跳过那一行并 warn，
 * 永不抛出——一份坏文件不会拖垮调用方的整包皮肤导入。
 */
export function parseSkinIni(text: string, options: ParseSkinIniOptions = {}): LegacySkinConfig {
  const warn = options.onWarning ?? ((message: string) => console.warn(`[skin.ini parser] ${message}`))

  const general = createDefaultGeneralConfig()
  const customComboColours: LegacyColour[] = []
  const customColours: Record<string, LegacyColour> = {}

  let section: Section = 'General'
  const skipSections = options.skipSections
  let skipping = false

  for (const rawLine of splitLines(text)) {
    // 58：被跳过的段里，不是以 `[` 起头的行一律略过（段头必须以 `[` 起头，见下面的 `startsWith('[')`），免去逐行 trim / 取注释。
    if (skipping && rawLine.charCodeAt(0) !== 0x5b) continue
    if (shouldSkipLine(rawLine)) continue

    // 皮肤配置没有 `.osu` 那种"Metadata 段落不剥离注释"的特判——那条规则本来就只为
    // `[Metadata]`（歌曲名可能包含字面 `//`）而设，skin.ini 不含这个段落，统一剥离即可。
    const line = stripComments(rawLine).trimEnd()
    if (line.trim().length === 0) continue

    if (line.startsWith('[') && line.endsWith(']')) {
      const name = line.slice(1, -1)
      section = sectionFromHeader(name)
      skipping = skipSections !== undefined && skipSections.has(name)
      continue
    }
    if (skipping) continue

    try {
      switch (section) {
        case 'Colours':
          applyColourLine(line, false, customComboColours, customColours)
          break
        case 'CatchTheBeat':
          applyColourLine(line, true, customComboColours, customColours)
          break
        case 'General':
          handleGeneralLine(general, line)
          break
        case 'GenericOnly':
          // 见 `sectionFromHeader` 注释：被识别但无专门代码路径的段落（[Fonts]/[Mania]/...），
          // 键值对无条件落进平铺表，不触发 Name/Author/Version 特判。
          storeGenericConfigValue(general.config, line)
          break
      }
    } catch (error) {
      warn(`failed to process line "${line}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  applyGeneralBehaviourFlags(general)

  return {
    general,
    customComboColours,
    customColours,
    catchColours: {
      hyperDash: customColours.HyperDash,
      hyperDashFruit: customColours.HyperDashFruit,
      hyperDashAfterImage: customColours.HyperDashAfterImage,
    },
    fonts: readFontsConfig(general.config),
  }
}

/**
 * 对齐官方 `SkinConfiguration.ComboColours` getter：有自定义连击色就用自定义的；没有的话，
 * `allowDefaultFallback=true`（默认）回退到内置四色表，`false` 时返回 `null`（而不是空数组——
 * 这是官方测试 `TestDecodeEmptySkinColoursNoFallback` 专门钉死的区别）。
 */
export function resolveComboColours(customComboColours: readonly LegacyColour[], allowDefaultFallback = true): LegacyColour[] | null {
  if (customComboColours.length > 0) return [...customComboColours]
  if (allowDefaultFallback) return [...DEFAULT_COMBO_COLOURS]
  return null
}
