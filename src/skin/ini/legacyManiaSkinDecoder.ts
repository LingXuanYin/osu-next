// `[Mania]` 分节解析——一份 `skin.ini` 可以有任意多个 `[Mania]` 段落，各自按 `Keys:` 声明的列数
// 精确分流。移植自 ppy/osu 的 osu.Game/Skinning/{LegacyManiaSkinDecoder,LegacyManiaSkinConfiguration}.cs
// （共享基类见 `legacyIniShared.ts`）。参照点 b11b274d。
//
// **与 `legacySkinDecoder.ts` 是两个完全独立的解码器**，官方架构如此：`LegacySkin.ParseConfigurationStream`
// 先用 `LegacySkinDecoder` 走一遍整份文本，再把流指针 seek 回开头、用 `LegacyManiaSkinDecoder` 重新
// 走一遍——两边各自维护自己的状态机，互不知道对方的存在（`[Mania]` 段落的键值对也会被前者当成
// 未识别段落、平铺进它自己的 `ConfigDictionary` 一份，两份数据谁都不看谁）。本文件对应第二遍。
//
// **待提交行缓冲区（`pendingLines`）是这里最容易漏的坑**：`Keys:` 之前出现的字段行不会被立即丢弃，
// 而是先攒着——直到遇到 `Keys:` 才一次性回放（因为在那之前不知道该往哪个列数的配置对象里写）。
// 一旦遇到新的段落头（哪怕是无法识别的），缓冲区连同"当前正在累积的配置对象"一起清空——**不会**
// 把攒了一半的字段应用到任何地方。`Keys:` 一旦确立，后续每一行都立即单独回放（缓冲区退化成
// "长度恒为 1"），这也是为什么"重复的 `Keys: 4`"只会让后续字段全部写进一个从未被真正收纳的
// 一次性对象——第一份同列数配置的数据原封不动，见 `TestParseDuplicateConfig` 附近的说明。
//
// **官方单行异常会打断同一次 flush 里剩余的行**（一次 `float.Parse` 崩溃会让 `foreach` 提前退出，
// 连带丢掉这一批里排在它后面、原本能正常解析的行）。这份移植**没有**照抄这个副作用——按本仓库
// `src/beatmap/parser.ts` 定的"总函数"纪律（每行独立 try/catch，一行坏不连累其它行），这里同样对
// 每一条待回放的行单独 try/catch。两者的最终解析结果在全部 15 个官方测试 + 本票新增夹具上完全一致
// （这些夹具都把 `Keys:` 放在最前面，缓冲区在遇到它之前只有 0 或 1 行，不会触发这个分支的差异），
// 差异只存在于"同一批待回放行里有一行写崩、且崩溃行之后还有别的字段行"这种没有测试覆盖、也不构成
// 验收线一部分的场景，为了不引入一条没有 golden 数据背书的官方怪癖而故意选择更稳健的那一种实现。

import { type LegacyColour, parseColourValue, parseFloatLenient, parseFloatStrict, parseIntStrict, shouldSkipLine, splitKeyVal, splitLines, stripComments } from './legacyIniShared.ts'

/** 官方 `LegacyManiaSkinConfiguration.POSITION_SCALE_FACTOR`：x480 基准坐标换算到 x768。 */
export const POSITION_SCALE_FACTOR = 1.6
/** 官方 `DEFAULT_COLUMN_SIZE = 30 * POSITION_SCALE_FACTOR`。 */
export const DEFAULT_COLUMN_SIZE = 30 * POSITION_SCALE_FACTOR
/** 官方 `DEFAULT_HIT_POSITION = (480 - 402) * POSITION_SCALE_FACTOR`。 */
export const DEFAULT_HIT_POSITION = (480 - 402) * POSITION_SCALE_FACTOR

/** 官方 `LegacyNoteBodyStyle`——枚举值 1（`Repeat`）官方自己也注释掉了（"wiki 上写是默认值，但源码
 *  其实不是"），这里照抄跳过，不补出一个官方都不用的值。 */
export type LegacyNoteBodyStyle = 'stretch' | 'repeatTop' | 'repeatBottom' | 'repeatTopAndBottom'
/** 官方 `LegacySpecialStyle`。 */
export type LegacySpecialStyle = 'none' | 'left' | 'right'
/** 官方 `LegacyComboBurstStyle`。 */
export type LegacyComboBurstStyle = 'left' | 'right' | 'both'
/** 官方 `LegacyManiaSkinConfigurationLookups.Hit0`…`Hit300g`：`[Mania]` 段里判定贴图的自定义文件名的键（`ManiaLegacySkinTransformer.cs:191-198`）。 */
export type LegacyHitKey = 'Hit0' | 'Hit50' | 'Hit100' | 'Hit200' | 'Hit300' | 'Hit300g'

const NOTE_BODY_STYLE_MAP: Record<string, LegacyNoteBodyStyle> = {
  Stretch: 'stretch',
  RepeatTop: 'repeatTop',
  RepeatBottom: 'repeatBottom',
  RepeatTopAndBottom: 'repeatTopAndBottom',
}
const SPECIAL_STYLE_MAP: Record<string, LegacySpecialStyle> = { None: 'none', Left: 'left', Right: 'right' }
const COMBO_BURST_STYLE_MAP: Record<string, LegacyComboBurstStyle> = { Left: 'left', Right: 'right', Both: 'both' }

export interface LegacyManiaSkinConfig {
  keys: number

  /** 长度 `keys + 1`，默认全部填 2（列分隔线，左右各一条，含最外侧两条）。 */
  columnLineWidth: number[]
  /** 长度 `keys - 1`，默认全部填 0。 */
  columnSpacing: number[]
  /** 长度 `keys`，默认全部填 `DEFAULT_COLUMN_SIZE`。 */
  columnWidth: number[]
  /** 长度 `keys`，默认全部填 0（0 时消费方按 `columnWidth` 折算，逻辑不在本票范围）。 */
  explosionWidth: number[]
  /** 长度 `keys`，默认全部填 0，语义同上。 */
  holdNoteLightWidth: number[]

  hitPosition: number
  lightPosition: number
  comboPosition: number
  scorePosition: number
  barLineHeight: number
  showJudgementLine: boolean
  keysUnderNotes: boolean
  lightFramePerSecond: number
  widthForNoteHeightScale: number

  noteBodyStyle: LegacyNoteBodyStyle | null
  customColours: Record<string, LegacyColour>
  imageLookups: Record<string, string>
  flipSettings: Record<string, string>
  /** 判定贴图的自定义文件名（`Hit0`…`Hit300g`，只收写了的键）。没写的键不出现，渲染器回落到官方默认名 `mania-hit0`…`mania-hit300g`
   *  （`ManiaLegacySkinTransformer.cs:195-196` 的 `?? default_hit_result_skin_filenames[result]`）。 */
  hitFilenames?: Partial<Record<LegacyHitKey, string>>

  // 官方注释原文"Unimplemented properties, at this time present primarily for encode-decode
  // stability"——解析但不接入任何渲染/玩法逻辑，与官方行为等价（`.scratch/rebuild/drafts/09-skinning.md`
  // §2.1/2.6 明确列为"官方零消费的键"）。留在数据契约里只是为了将来编码器（若要做）往返一致。
  specialStyle: LegacySpecialStyle | null
  columnStart: number
  columnRight: number
  upsideDown: boolean
  separateScore: boolean
  splitStages: boolean
  stageSeparation: number
  comboBurstStyle: LegacyComboBurstStyle | null

  /** 派生字段，不接受任何输入——只在整份文件解析结束后统一计算一次（`Math.min(...columnWidth)`），
   *  对齐官方 `MinimumColumnWidth` 只读 getter。 */
  minimumColumnWidth: number
}

export interface ParseManiaSkinIniOptions {
  onWarning?: (message: string) => void
}

/** 官方 `LegacyManiaSkinConfiguration(int keys)` 构造函数（`LegacyManiaSkinConfiguration.cs:67-80`）
 *  逐字段对应：`ColumnWidth` 全填 `DEFAULT_COLUMN_SIZE`（48）、`HitPosition = DEFAULT_HIT_POSITION`
 *  （124.8），ColumnLineWidth 全填 2、ColumnSpacing/ExplosionWidth/HoldNoteLightWidth 全零、MinimumColumnWidth 取 ColumnWidth 最小值（48）。导出给 `LegacySkinLayer.getConfig` 用——官方 `LegacySkin.lookupForMania`
 *  （`LegacySkin.cs:136-139`）在 `ManiaConfigurations` 查不到某个 `TotalColumns` 时就是现造一份这个
 *  默认配置并缓存，不是回落到"没有皮肤"的版式（39c-mania L1，leader 2026-09-23 裁定）。 */
export function createDefaultManiaConfig(keys: number): LegacyManiaSkinConfig {
  return {
    keys,
    columnLineWidth: new Array(keys + 1).fill(2),
    columnSpacing: new Array(Math.max(0, keys - 1)).fill(0),
    columnWidth: new Array(keys).fill(DEFAULT_COLUMN_SIZE),
    explosionWidth: new Array(keys).fill(0),
    holdNoteLightWidth: new Array(keys).fill(0),
    hitPosition: DEFAULT_HIT_POSITION,
    lightPosition: (480 - 413) * POSITION_SCALE_FACTOR,
    comboPosition: 111 * POSITION_SCALE_FACTOR,
    scorePosition: 300 * POSITION_SCALE_FACTOR,
    barLineHeight: 1.2,
    showJudgementLine: true,
    keysUnderNotes: false,
    lightFramePerSecond: 60,
    widthForNoteHeightScale: 0,
    noteBodyStyle: null,
    customColours: {},
    imageLookups: {},
    flipSettings: {},
    specialStyle: null,
    columnStart: 136,
    columnRight: 19,
    upsideDown: false,
    separateScore: true,
    splitStages: false,
    stageSeparation: 40,
    comboBurstStyle: null,
    minimumColumnWidth: DEFAULT_COLUMN_SIZE, // 官方 `MinimumColumnWidth => ColumnWidth.Min()`：列宽全填 DEFAULT_COLUMN_SIZE，最小值即 48。解析路径会在 `parseManiaSkinIni` 末尾按实际 columnWidth 重算。
  }
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/** 对齐官方 `parseArrayValue`：只写前 `output.length` 个元素，多出的输入静默丢弃
 *  （`TestParseWithUnnecessaryExtraData`），单个元素解析失败按 0 处理而不是报废整行
 *  （`TestParseArrayWithSomeEmptyElements`）。 */
function parseArrayValue(value: string, output: number[], applyScaleFactor: boolean): void {
  const parts = value.split(',')
  for (let i = 0; i < parts.length && i < output.length; i++) {
    const parsed = parseFloatLenient(parts[i])
    output[i] = applyScaleFactor ? parsed * POSITION_SCALE_FACTOR : parsed
  }
}

function applyManiaConfigLine(config: LegacyManiaSkinConfig, line: string): void {
  const [key, value] = splitKeyVal(line)

  switch (key) {
    case 'ColumnLineWidth':
      parseArrayValue(value, config.columnLineWidth, false)
      return
    case 'ColumnSpacing':
      parseArrayValue(value, config.columnSpacing, true)
      return
    case 'ColumnWidth':
      parseArrayValue(value, config.columnWidth, true)
      return
    case 'BarlineHeight':
      config.barLineHeight = parseFloatStrict(value)
      return
    case 'HitPosition':
      config.hitPosition = (480 - clamp(parseFloatStrict(value), 240, 480)) * POSITION_SCALE_FACTOR
      return
    case 'LightPosition':
      config.lightPosition = (480 - parseFloatStrict(value)) * POSITION_SCALE_FACTOR
      return
    case 'ComboPosition':
      config.comboPosition = parseFloatStrict(value) * POSITION_SCALE_FACTOR
      return
    case 'ScorePosition':
      config.scorePosition = parseFloatStrict(value) * POSITION_SCALE_FACTOR
      return
    case 'JudgementLine':
      config.showJudgementLine = value === '1'
      return
    case 'KeysUnderNotes':
      config.keysUnderNotes = value === '1'
      return
    case 'LightingNWidth':
      parseArrayValue(value, config.explosionWidth, true)
      return
    case 'LightingLWidth':
      parseArrayValue(value, config.holdNoteLightWidth, true)
      return
    case 'NoteBodyStyle': {
      const style = NOTE_BODY_STYLE_MAP[value]
      if (style !== undefined) config.noteBodyStyle = style
      return
    }
    case 'Hit0':
    case 'Hit50':
    case 'Hit100':
    case 'Hit200':
    case 'Hit300':
    case 'Hit300g': {
      // 20h 段 3：判定贴图的自定义文件名（官方 `GetManiaSkinConfig<string>` 原样取值，空串视为没写）。
      const name = value.trim()
      if (name === '') return
      const filenames = config.hitFilenames ?? (config.hitFilenames = {})
      filenames[key as LegacyHitKey] = name
      return
    }
    case 'WidthForNoteHeightScale':
      config.widthForNoteHeightScale = parseFloatStrict(value) * POSITION_SCALE_FACTOR
      return
    case 'LightFramePerSecond': {
      const fps = parseIntStrict(value)
      config.lightFramePerSecond = fps > 0 ? fps : 24
      return
    }
    case 'SpecialStyle': {
      const style = SPECIAL_STYLE_MAP[value]
      if (style !== undefined) config.specialStyle = style
      return
    }
    case 'ColumnStart':
      config.columnStart = parseFloatStrict(value) // 官方源码自己标注 "TODO: likely needs POSITION_SCALE_FACTOR"——
      return // 这是官方尚未修的已知怪癖，照抄现状而不是替它"修好"。
    case 'ColumnRight':
      config.columnRight = parseFloatStrict(value) // 同上，官方现状未乘 POSITION_SCALE_FACTOR。
      return
    case 'UpsideDown':
      config.upsideDown = value === '1'
      return
    case 'SeparateScore':
      config.separateScore = value === '1'
      return
    case 'SplitStages':
      config.splitStages = value === '1'
      return
    case 'StageSeparation':
      config.stageSeparation = parseFloatStrict(value)
      return
    case 'ComboBurstStyle': {
      const style = COMBO_BURST_STYLE_MAP[value]
      if (style !== undefined) config.comboBurstStyle = style
      return
    }
  }

  if (key.startsWith('Colour')) {
    // 官方共享的 `HandleColours` 会先判定 `ComboN` 再决定进连击色还是具名颜色表，但 mania 这边
    // 全部键名都是英式拼写 `Colour*`（`ColourBarline`/`Colour{n}`/`ColourLight{n}`/...），永远不会
    // 命中 `Combo` 前缀判定，因此这里直接进具名颜色表，不必重复那道分支。
    config.customColours[key] = parseColourValue(value, true)
    return
  }

  if (key.startsWith('NoteImage') || key.startsWith('KeyImage') || key.startsWith('Hit') || key.startsWith('Stage') || key.startsWith('Lighting') || key === 'WarningArrow') {
    config.imageLookups[key] = value
    return
  }

  if (key.startsWith('KeyFlipWhenUpsideDown') || key.startsWith('NoteFlipWhenUpsideDown')) {
    config.flipSettings[key] = value
  }
}

type Section = 'Mania' | 'Other'

interface ParseState {
  section: Section
  pendingLines: string[]
  currentConfig: LegacyManiaSkinConfig | null
}

function flushPendingLines(state: ParseState, warn: (message: string) => void): void {
  const config = state.currentConfig
  if (config) {
    for (const line of state.pendingLines) {
      try {
        applyManiaConfigLine(config, line)
      } catch (error) {
        warn(`failed to process line "${line}": ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  state.pendingLines = []
}

/**
 * 把一份 `skin.ini` 文本里全部 `[Mania]` 段落解析成配置数组，按 `Keys:` 精确分流、无就近回退。
 * 总函数：任何一行解析失败只跳过那一行并 warn，永不抛出。
 */
export function parseManiaSkinIni(text: string, options: ParseManiaSkinIniOptions = {}): LegacyManiaSkinConfig[] {
  const warn = options.onWarning ?? ((message: string) => console.warn(`[mania skin.ini parser] ${message}`))

  const output: LegacyManiaSkinConfig[] = []
  const state: ParseState = { section: 'Other', pendingLines: [], currentConfig: null }

  for (const rawLine of splitLines(text)) {
    if (shouldSkipLine(rawLine)) continue

    const line = stripComments(rawLine).trimEnd()
    if (line.trim().length === 0) continue

    if (line.startsWith('[') && line.endsWith(']')) {
      // 对齐官方 `OnBeginNewSection`：任何段落头（哪怕是无法识别的）都清空缓冲区与当前配置对象，
      // 攒了一半的字段就此作废，不会应用到任何地方。
      state.section = line.slice(1, -1) === 'Mania' ? 'Mania' : 'Other'
      state.pendingLines = []
      state.currentConfig = null
      continue
    }

    if (state.section !== 'Mania') continue

    const [key, value] = splitKeyVal(line)
    if (key === 'Keys') {
      try {
        const keys = parseIntStrict(value)
        const config = createDefaultManiaConfig(keys)
        // 静默忽略重复列数——但 `currentConfig` 仍然指向这份新对象（对齐官方语义：即使被丢弃，
        // 后续字段行依然写进它，只是这份数据从未进入 `output`，等价于整段重复配置被吞掉，
        // 不是"合并进已存在的那份"）。
        if (!output.some((existing) => existing.keys === keys)) output.push(config)
        state.currentConfig = config
        flushPendingLines(state, warn)
      } catch (error) {
        warn(`failed to process line "${line}": ${error instanceof Error ? error.message : String(error)}`)
      }
      continue
    }

    state.pendingLines.push(line)
    if (state.currentConfig) flushPendingLines(state, warn)
  }

  for (const config of output) config.minimumColumnWidth = Math.min(...config.columnWidth)

  return output
}
