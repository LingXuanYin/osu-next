// 选歌页的搜索 / 筛选 / 排序 / 分组 / 随机——34 号票范围。全部是纯函数，不碰 DOM/存储，方便
// `node --test` 直接跑。输入统一是 `StoredBeatmapSetMeta[]`（谱面库的轻量索引镜像，见
// `storage/library.ts`），不需要解压/解析任何归档就能筛选/排序/分组，这也是官方选歌页的前提
// （`BeatmapCarouselFilterMatching` 只读 `BeatmapInfo` 的索引字段，不触碰谱面文件）。
//
// 搜索语法参考 `osu.Game/Screens/Select/FilterQueryParser.cs`（`git show
// pinned-b11b274d:osu.Game/Screens/Select/FilterQueryParser.cs`）：这是"参考重写"而不是"照搬"——
// status / ranked / created / submitted 在官方里依赖在线同步（谱面状态、上架与提交时间）。本项目单机没有在线信息，
// 这些键的语法照官方解析，取值按官方对"没有在线信息"的谱面给的结果（规则表见 .tmp/34d/evidence/seg1/notes-01-rules.txt）：
//   status：谱面状态恒为 None（LOCAL_ONLINE_STATUS）；ranked/created/submitted：没有日期的谱面整条不匹配（官方 :88-89）。
// 其余键本地可判定，照官方比较：star/stars/sr、ar、od、cs、dr/hp、bpm、length、key/keys、ln/lns、divisor、played、
//   lastplayed、creator/author/mapper、artist、title、diff、source、tag，方括号难度名，以及不带键名的自由词
//   （对 title/titleUnicode/artist/artistUnicode/creator/version/tags 做子串匹配，全部词都要命中才算这个谱面匹配——
//   AND-across-terms、OR-across-fields，与 `BeatmapCarouselFilterMatching.CheckCriteriaMatch` 一致）。
// 操作符集合与官方 `FilterQueryParser.parseOperator` 一致：`:`/`=` 相等，`!:`/`!=` 不等，
// `>`/`<`/`>:`/`>=`/`<:`/`<=` 比较。数值键的容差与官方 `TryUpdateCriteriaRange` 默认值一致：
// star 容差 0（官方对 star 显式传 tolerance=0），ar/cs/od/dr 容差 0.05，bpm 容差 0.5。

import type { RulesetId } from '../beatmap/types.ts'
import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
import { maniaKeyCount } from '../modes/mania/columns.ts'
import { localRankKey, type LocalRankShown } from '../scores/localRank.ts'
import { floorToDecimalDigits } from '../scoring/formatUtils.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { RANK_UNPLAYED_KEY, RANK_UNPLAYED_ORDER, rankGroupKey, rankGroupOrder, rankGroupTitle } from './songSelectGroupRank.ts'

/** 筛选/排序/分组操作的最小单位——一个"难度行"，带着它所属的谱面集，因为筛选是按难度算的
 *  （官方 `CheckCriteriaMatch` 的入参是 `BeatmapInfo`，即单个难度），但选歌页 UI 需要知道
 *  这个难度属于哪个谱面集才能画卡片。 */
export interface SongSelectRow {
  set: StoredBeatmapSetMeta
  diff: StoredDifficultyMeta
}

export function flattenLibrary(sets: readonly StoredBeatmapSetMeta[]): SongSelectRow[] {
  const rows: SongSelectRow[] = []
  for (const set of sets) {
    for (const diff of set.sets) rows.push({ set, diff })
  }
  return rows
}

type CompareOp = 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte'

/**
 * 官方 `FilterCriteria.OptionalRange<T>`（`osu.Game/Screens/Select/FilterCriteria.cs:166-209`）：一个区间。
 * 同一个键写两次（`star>2.5 star<5`）时，每个条件只改它的一端，合成同一个区间（D200；写入规则见
 * `updateNumericRange`，逐个对应 `FilterQueryParser.cs:281-319`、`:337-379`、`:490-530` 三个重载）。
 * `min`/`max` 为 undefined 表示无该端；`invert` 对应官方 `InvertRange`（`!=` 写入）。
 */
export interface NumericFilter {
  min?: number
  max?: number
  lowerInclusive: boolean
  upperInclusive: boolean
  invert: boolean
}


/** 官方 `FilterCriteria.OptionalTextFilter`（`FilterCriteria.cs:211-286`）。`term` 为空表示没有过滤。 */
interface TextFilter {
  term: string
  mode: 'substring' | 'isolated' | 'full'
  exclude: boolean
}

/** 34b 第二修复轮：`lastplayed` 键——官方 `FilterQueryParser.tryUpdateDateAgoRange`
 *  （`osu.Game/Screens/Select/FilterQueryParser.cs:578`）专用的"N 时间之前"语义，与其它数值键的
 *  `NumericFilter` 形状不同：
 *    - 值是一段"多久之前"的时长（`1d`/`3h`/`2y3M`/裸数字=天），不是一个绝对数值。
 *    - `=`/`!=` 官方明确拒绝（`tryUpdateDateAgoRange` 的 `case Operator.NotEqual/Equal: return
 *      false`，注释解释"一个时间点的相等判定没有良好定义"）——不支持这两个操作符，解析失败后按
 *      通用策略退化成自由词，不是本类型的字段。
 *    - 操作符方向会被**反转**（`tryUpdateDateAgoRange` 的 `case Operator.Less: op = Operator.
 *      Greater` 等）：`lastplayed<1d` 是"比 1 天前更近"（最近玩过），落地成 `LastPlayed >
 *      现在-1天`；`lastplayed>1d`（比 1 天前更早）落地成 `LastPlayed < 现在-1天`。`op` 字段存的
 *      已经是反转后的方向，`cutoffMs` 是解析时算出的绝对时间戳（epoch ms）。 */
interface DateAgoFilter {
  op: 'gt' | 'gte' | 'lt' | 'lte'
  cutoffMs: number
}

/** `lastplayed<1d`/`>3h` 一类值的解析：与官方两条正则等价（
 *  `^((?<years>\d+)y)?((?<months>\d+)M)?((?<days>\d+(\.\d+)?)d)?((?<hours>\d+(\.\d+)?)h)?
 *  ((?<minutes>\d+(\.\d+)?)m)?((?<seconds>\d+(\.\d+)?)s)?$` 与裸数字 `^\d+(\.\d+)?$` = 天）。
 *  年/月用日历字段做真正的"减去 N 年/N 月"（`Date.setFullYear`/`setMonth`，等价官方
 *  `DateTimeOffset.AddYears`/`AddMonths`），不是按 365/30 天的固定毫秒近似——避免闰年/月长度
 *  不一致时算出的截止时间偏移几个小时到一天。全部单位缺失（空字符串、纯自由词误撞进这里）时
 *  返回 `null`，与官方 `!dateTimeOffset.HasValue` 时 `return false` 一致——解析失败，键值对整体
 *  按未识别处理，原样留在自由词里。 */
const DATE_AGO_BARE_DAYS = /^\d+(\.\d+)?$/
const DATE_AGO_UNITS = /^(?:(\d+)y)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)d)?(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/

function parseDateAgoCutoffMs(raw: string, nowMs: number): number | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null

  if (DATE_AGO_BARE_DAYS.test(trimmed)) {
    return nowMs - Number(trimmed) * 86_400_000
  }

  const match = DATE_AGO_UNITS.exec(trimmed)
  if (!match) return null
  const [, yearsRaw, monthsRaw, daysRaw, hoursRaw, minutesRaw, secondsRaw] = match
  if (!yearsRaw && !monthsRaw && !daysRaw && !hoursRaw && !minutesRaw && !secondsRaw) return null // 没有任何单位命中，视为解析失败

  const date = new Date(nowMs)
  if (yearsRaw) date.setFullYear(date.getFullYear() - Number(yearsRaw))
  if (monthsRaw) date.setMonth(date.getMonth() - Number(monthsRaw))
  const subDayMs = (Number(daysRaw ?? 0) * 86_400_000) + (Number(hoursRaw ?? 0) * 3_600_000) + (Number(minutesRaw ?? 0) * 60_000) + (Number(secondsRaw ?? 0) * 1000)
  return date.getTime() - subDayMs
}

/** `parseSearchQuery` 解析出的 `op` 是"用户写的方向"，`lastplayed` 需要反转（见 `DateAgoFilter`
 *  文档）；`=`/`!=` 官方拒绝，返回 `null` 表示解析失败。 */
function flipDateAgoOperator(op: CompareOp): DateAgoFilter['op'] | null {
  switch (op) {
    case 'lt':
      return 'gt'
    case 'lte':
      return 'gte'
    case 'gt':
      return 'lt'
    case 'gte':
      return 'lte'
    default:
      return null
  }
}

export interface FilterCriteria {
  /** 自由词——不带键名的词，全部要命中才算匹配（AND-across-terms）。 */
  freeTerms: string[]
  star?: NumericFilter
  /** 星级范围滑块写进来的区间（官方 `UserStarDifficulty`，`FilterCriteria.cs:40-44`、`FilterControl.cs:313-317`）：与 `star` 关键字是两个区间，同时生效
   *  （`BeatmapCarouselFilterMatching.cs:81`、`:143`）。由调用方用 `songSelectStarRange.ts` 的 `starRangeFilter` 算出，两端都是默认值时不设。 */
  userStar?: NumericFilter
  ar?: NumericFilter
  od?: NumericFilter
  cs?: NumericFilter
  hp?: NumericFilter
  bpm?: NumericFilter
  /** length 键的值单位是毫秒（`lengthMs` 与之直接比较）。容差由查询写法决定：`parseLengthQuery`，官方 `minScale / 2`（`FilterQueryParser.cs:552-572`）。 */
  length?: NumericFilter
  /** mania 键数（`key`/`keys`）：官方 `ManiaFilterCriteria` 的 `Keys` 集合（`ManiaFilterCriteria.cs:23-92`）。 */
  keys?: Set<number>
  /** mania 长条百分比（`ln`/`lns`）：官方 `ManiaFilterCriteria` 的 `LongNotePercentage` 区间（`ManiaFilterCriteria.cs:94-120`）。 */
  ln?: NumericFilter
  /** 拍子细分（`divisor`）：官方 `BeatDivisor`（`FilterQueryParser.cs:107-108`，generic 区间 :490-530）。 */
  divisor?: NumericFilter
  /** 在线状态集合（`status`）：官方 `OnlineStatus`（`FilterQueryParser.cs:110-111`，集合 :413-488）。多个 status 条件取交集。 */
  status?: Set<number>
  /** `played`（官方 `:83-106`）：true = 有游玩记录，false = 从未游玩。与 `lastPlayed` 分开存、两者同时生效（AND）。 */
  played?: boolean
  /** `ranked`（官方 DateRanked，`FilterQueryParser.cs:76-77`）：语法合法即记下；本地没有在线日期，恒不匹配。 */
  dateRanked?: true
  /** `created` / `submitted`（官方 DateSubmitted，`FilterQueryParser.cs:79-81`）：同上。 */
  dateSubmitted?: true
  creator?: TextFilter
  artist?: TextFilter
  title?: TextFilter
  diff?: TextFilter
  /** 官方 `Source`（`FilterQueryParser.cs:127-128`）。`DifficultyMeta.source` 导入时写入（34d 第一阶段），旧记录缺字段时按空串。 */
  source?: TextFilter
  /** 官方 `UserTags`：每个 tag 条件一项（`FilterQueryParser.cs:130-134`，`tag` 键恒返回 true）。 */
  tags?: TextFilter[]
  /** 34b 第二修复轮：`lastplayed` 键——35 号票已经把 `LastPlayed`（`markPlayed`/`markNotPlayed`）
   *  接到 `lastPlayedStore`，不再是"依赖成绩记录、这里做不了"的状态（`SortMode` 头注释那句
   *  遗留判断已经不成立，见下面 `SortMode`/`lastPlayed` 的订正）。实际的 md5 → 时间戳查表由
   *  `FilterContext.lastPlayedMap` 提供，本模块不碰存储。 */
  lastPlayed?: DateAgoFilter
  mode?: RulesetId
  /** 43v「仅看这一集」（官方 `FilterCriteria.SelectedBeatmapSet`，`FilterCriteria.cs:25`）：设了就只剩这个集合的难度，其余条件一律不看
   *  （`BeatmapCarouselFilterMatching.cs:58-62`）。已隐藏的难度由调用方在传进来之前就丢掉（`:41-42`）。 */
  scopedSetId?: string
}

const KEY_ALIASES: Record<string, keyof FilterCriteria> = {
  star: 'star',
  stars: 'star',
  sr: 'star',
  ar: 'ar',
  od: 'od',
  cs: 'cs',
  hp: 'hp',
  dr: 'hp',
  bpm: 'bpm',
  length: 'length',
  creator: 'creator',
  author: 'creator',
  mapper: 'creator',
  artist: 'artist',
  title: 'title',
  diff: 'diff',
  source: 'source',
  tag: 'tags',
  lastplayed: 'lastPlayed',
  played: 'played',
  divisor: 'divisor',
  status: 'status',
  ranked: 'dateRanked',
  created: 'dateSubmitted',
  submitted: 'dateSubmitted',
  key: 'keys',
  keys: 'keys',
  ln: 'ln',
  lns: 'ln',
}

type NumericKey = 'star' | 'ar' | 'od' | 'cs' | 'hp' | 'bpm' | 'length'
type TextKey = 'creator' | 'artist' | 'title' | 'diff' | 'source'
const NUMERIC_KEYS = new Set(['star', 'ar', 'od', 'cs', 'hp', 'bpm', 'length'])
// `length` 不在这张表里：它的容差**由查询自己写的最小时间单位决定**，见 `parseLengthQuery`。
const DEFAULT_TOLERANCE: Record<string, number> = { star: 0, ar: 0.05, od: 0.05, cs: 0.05, hp: 0.05, bpm: 0.5 }

function parseOperator(raw: string): CompareOp | null {
  switch (raw) {
    case '=':
    case ':':
      return 'eq'
    case '!=':
    case '!:':
      return 'neq'
    case '<':
      return 'lt'
    case '<=':
    case '<:':
      return 'lte'
    case '>':
      return 'gt'
    case '>=':
    case '>:':
      return 'gte'
    default:
      return null
  }
}

/**
 * 官方 `FilterQueryParser.tryUpdateLengthRange`（`FilterQueryParser.cs:532-573`）的解析：三个正则（:538-540）
 * 覆盖 `m:ss` / `h:mm:ss`、`1h2m3s`（各段可带小数）、纯秒数（可带小数）。除末段外段值 >= 60 不合法（:562-563），
 * 非首段含小数点不合法（:564-565）。每段按自己的单位换算成毫秒求和（`getLengthScale` :172-176：默认档是秒）。
 * 容差 = 各段 scale 的最小值 / 2（`minScale / 2.0`，:552-572）：只写 `1h2m` 时最小单位是分钟，容差 30000。
 * 返回 null 表示整条不解析（官方 :542-543、:560 等）。
 */
function parseLengthQuery(raw: string): { ms: number; toleranceMs: number } | null {
  const colon = /^(?:(\d+):)?(\d+):(\d+)$/.exec(raw)
  const unitForm = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(raw)
  const plain = /^(\d+(?:\.\d+)?)$/.exec(raw)

  // 与官方 :545-550 的 parts 顺序一致：先 seconds，再 minutes，再 hours（末段 = 存在的最大单位）。
  let parts: Array<{ text: string; unit: 's' | 'm' | 'h' }> = []
  if (colon) {
    // 官方第一个正则：hours 可选，minutes、seconds 必有（:538）。
    parts.push({ text: colon[3], unit: 's' })
    parts.push({ text: colon[2], unit: 'm' })
    if (colon[1] !== undefined) parts.push({ text: colon[1], unit: 'h' })
  } else if (unitForm && raw !== '') {
    if (unitForm[3] !== undefined) parts.push({ text: unitForm[3], unit: 's' })
    if (unitForm[2] !== undefined) parts.push({ text: unitForm[2], unit: 'm' })
    if (unitForm[1] !== undefined) parts.push({ text: unitForm[1], unit: 'h' })
  } else if (plain) {
    parts.push({ text: plain[1], unit: 's' })
  } else {
    return null
  }
  if (parts.length === 0) return null

  let totalMs = 0
  let minScale = 3_600_000
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    const length = Number(part.text)
    if (!Number.isFinite(length)) return null
    if (i !== parts.length - 1 && length >= 60) return null // 除末段外不得 >= 60（:562-563）
    if (i !== 0 && part.text.includes('.')) return null // 非首段不得含小数点（:564-565）
    const scale = part.unit === 'h' ? 3_600_000 : part.unit === 'm' ? 60_000 : 1000
    totalMs += length * scale
    minScale = Math.min(minScale, scale)
  }
  return { ms: totalMs, toleranceMs: minScale / 2 }
}

// `key(op)value`，value 可以是带引号的短语（含空格）或不带空格的裸词。与官方
// `query_syntax_regex` 同结构，只是用 JS 正则重写。
// 值部分允许引号短语后跟 `!`（官方 `("".*?""[!]?)`，FilterQueryParser.cs:20），`"..."!` 即完全短语。
const QUERY_TOKEN = /\b(\w+)(!?[:=]|[<>][:=]?)("[^"]*"!?|\S*)/gi

/** 把一句搜索框输入解析成结构化筛选条件——`key<op>value` 的键值对被抽走，剩下的原样词进
 *  `freeTerms`。识别失败的键（拼错、没有对应字段）原样留在自由词里，不静默丢弃——用户输入的
 *  东西找不到东西可搜时，退化成"当自由词搜"比"直接吃掉"更不容易让人以为筛选生效了但结果不对。 */
export function parseSearchQuery(query: string): FilterCriteria {
  const criteria: FilterCriteria = { freeTerms: [] }
  let remainder = query

  for (const match of query.matchAll(QUERY_TOKEN)) {
    const [whole, rawKey, rawOp, rawValue] = match
    const key = rawKey.toLowerCase()
    const mapped = KEY_ALIASES[key]
    const op = parseOperator(rawOp)
    if (!mapped || !op) continue

    // 值原样保留引号：官方 `query_syntax_regex` 的 value 不去引号（FilterQueryParser.cs:31），
    // 文本键由 textFilterFrom 按 `"..."` / `"..."!` 解释（FilterCriteria.cs:259-283）；数值键带引号即解析失败。
    const value = rawValue

    if (mapped === 'keys') {
      if (!tryParseKeysFilter(criteria, op, value)) continue
    } else if (mapped === 'ln') {
      const numeric = parseDecimalWithPoint(value)
      if (numeric === null) continue
      const range = criteria.ln ?? emptyNumericRange()
      updateNumericRange(range, op, numeric, 0.05, 'float')
      criteria.ln = range
    } else if (mapped === 'lastPlayed') {
      const flipped = flipDateAgoOperator(op)
      const cutoffMs = flipped === null ? null : parseDateAgoCutoffMs(value, Date.now())
      if (flipped === null || cutoffMs === null) continue // 解析失败（=/!= 或不认识的时长写法）：不消费这个 token，原样留在自由词里
      criteria.lastPlayed = { op: flipped, cutoffMs }
    } else if (mapped === 'divisor') {
      // 官方 :107-108 + tryParseInt（:184-185，NumberStyles.None）：只认十进制数字（无符号、无空白），且不超过 int 上限。
      if (!/^\d+$/.test(value) || Number(value) > 2_147_483_647) continue
      const range = criteria.divisor ?? emptyNumericRange()
      updateGenericRange(range, op, Number(value))
      criteria.divisor = range
    } else if (mapped === 'status') {
      if (!updateStatusSet(criteria, op, value)) continue
    } else if (mapped === 'played') {
      // 官方 :83-106：值按布尔解析，失败则整条不解析；比较符只有 `!=` 有效（取反），其余比较符被忽略（官方代码不看 op）。
      const flag = parseBoolLike(value)
      if (flag === null) continue
      criteria.played = op === 'neq' ? !flag : flag
    } else if (mapped === 'dateRanked' || mapped === 'dateSubmitted') {
      // 官方 :76-81。语法合法即记下；本地没有在线日期，matchesCriteria 对它恒不匹配。
      if (!isValidOnlineDateQuery(value, op)) continue
      criteria[mapped] = true
    } else if (NUMERIC_KEYS.has(mapped)) {
      // 官方 float/double 解析都是 NumberStyles.AllowDecimalPoint（FilterQueryParser.cs:178-182）：不接受符号、
      // 空白、科学计数法，也不接受空串（旧实现 Number('') === 0 会把 `star>` 当成 star>0，已修）。
      const parsed = mapped === 'length' ? parseLengthQuery(value) : null
      const numeric = mapped === 'length' ? (parsed?.ms ?? null) : parseDecimalWithPoint(value)
      if (numeric === null || !Number.isFinite(numeric)) continue
      const tolerance = mapped === 'length' ? (parsed?.toleranceMs ?? 0) : (DEFAULT_TOLERANCE[mapped] ?? 0.05)
      // D200：同一键多次出现时合成同一个区间，而不是覆盖（官方 TryUpdateCriteriaRange 逐次更新同一个 OptionalRange）。
      const field = mapped as NumericKey
      const range: NumericFilter = criteria[field] ?? emptyNumericRange()
      updateNumericRange(range, op, numeric, tolerance, mapped === 'star' || mapped === 'bpm' || mapped === 'length' ? 'double' : 'float')
      criteria[field] = range

    } else if (mapped === 'tags') {
      // 官方 :130-134：每个 tag 条件新建一个文本过滤加入列表，并恒返回 true（即使操作符不是 = / !=，
      // 此时过滤为空，等同于无过滤）。
      const tagFilter: TextFilter = op === 'eq' || op === 'neq' ? textFilterFrom(value, op === 'neq') : { term: '', mode: 'substring', exclude: false }
      criteria.tags = [...(criteria.tags ?? []), tagFilter]
    } else {
      if (op !== 'eq' && op !== 'neq') continue // 文本键只认相等/不等，与官方一致
      criteria[mapped as TextKey] = textFilterFrom(value, op === 'neq')
    }
    remainder = remainder.replace(whole, ' ')
  }

  // 方括号难度名（官方 FilterCriteria.cs:84-92，SearchText setter）：正则 (^|\s)\[(.*)(\]\s|$)，
  // 方括号前必须是串首或空白；内容去掉两端的 ] 作为难度名过滤（子串匹配，见 textFilterFrom）。
  // 每个匹配都重新赋值 DifficultyName（后一个覆盖前一个，且覆盖 diff: 键）。匹配串从剩余文本里删除。
  for (const bracket of remainder.matchAll(DIFFICULTY_BRACKET)) {
    criteria.diff = textFilterFrom(bracket[2].replace(/^\]+|\]+$/g, ''))
    remainder = remainder.split(bracket[0]).join('')
  }

  criteria.freeTerms = remainder
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)

  return criteria
}

/** 官方 `FilterCriteria.SearchText` 的方括号正则（`FilterCriteria.cs:84`）：(^|\s)\[(.*)(\]\s|$)，贪婪。 */
const DIFFICULTY_BRACKET = /(^|\s)\[(.*)(\]\s|$)/g

/**
 * 按官方 `OptionalTextFilter.SearchTerm` 的 setter（`FilterCriteria.cs:259-283`）解释一段文本：
 * 以 `"` 开头：以 `"!` 结尾且长度 >= 3 为完全短语（FullPhrase），否则为隔离短语（IsolatedPhrase），两者都去掉引号；
 * 否则为子串（Substring）。
 */
function textFilterFrom(raw: string, exclude = false): TextFilter {
  if (raw.startsWith('"')) {
    if (raw.endsWith('"!') && raw.length >= 3) {
      return { term: raw.replace(/!+$/, '').replace(/^"+|"+$/g, ''), mode: 'full', exclude }
    }
    return { term: raw.replace(/^"+|"+$/g, ''), mode: 'isolated', exclude }
  }
  return { term: raw, mode: 'substring', exclude }
}

/** 空区间（官方 `OptionalRange<T>` 的默认值：无两端、两端开、非反转）。 */
function emptyNumericRange(): NumericFilter {
  return { lowerInclusive: false, upperInclusive: false, invert: false }
}

/**
 * 按官方 `FilterQueryParser` 的写入规则，把一个条件合并进同一个区间（D200）。两种浮点重载的差别：
 *   - `double`（star/bpm/length，`FilterQueryParser.cs:337-379`）：gte、lte 在容差为 0 时写闭合标志；gt、lt 不写。
 *   - `float`（ar/od/cs/hp，`FilterQueryParser.cs:281-319`）：gt、gte、lt、lte 都不写闭合标志。
 *   两者共同：每次先 `invert = false`（:283/:339）；`neq` 置 invert 后按 eq 写；`eq` 在容差为 0 时两端闭。
 * 注意：这里不重置已有的闭合标志——与官方一致，`=5` 写的闭合保留到后面的 `>` 之后。
 */
function updateNumericRange(range: NumericFilter, op: CompareOp, value: number, tolerance: number, kind: 'double' | 'float'): void {
  range.invert = false
  const closed = tolerance === 0
  switch (op) {
    case 'neq':
      range.invert = true
      // 与 eq 同样的写入
      range.min = value - tolerance
      range.max = value + tolerance
      if (closed) range.lowerInclusive = range.upperInclusive = true
      return
    case 'eq':
      range.min = value - tolerance
      range.max = value + tolerance
      if (closed) range.lowerInclusive = range.upperInclusive = true
      return
    case 'gt':
      range.min = value + tolerance
      return
    case 'gte':
      range.min = value - tolerance
      if (kind === 'double' && closed) range.lowerInclusive = true
      return
    case 'lt':
      range.max = value - tolerance
      return
    case 'lte':
      range.max = value + tolerance
      if (kind === 'double' && closed) range.upperInclusive = true
      return
  }
}

/**
 * 官方 `OptionalRange<T>.IsInRange`（`FilterCriteria.cs:171-192`）：下界满足 = v > min 或 (v == min 且闭)；
 * 上界满足 = v < max 或 (v == max 且闭)；结果与 invert 异或。两端都无时恒为真（HasFilter 为假，见 :169）。
 */
function numericMatch(filter: NumericFilter | undefined, actual: number): boolean {
  if (!filter) return true
  let lowerOk = true
  let upperOk = true
  if (filter.min !== undefined) {
    lowerOk = actual > filter.min || (actual === filter.min && filter.lowerInclusive)
  }
  if (filter.max !== undefined) {
    upperOk = actual < filter.max || (actual === filter.max && filter.upperInclusive)
  }
  const result = lowerOk && upperOk
  return filter.invert ? !result : result
}


/**
 * 官方 `OptionalTextFilter.Matches`（`FilterCriteria.cs:217-250`）。无 term 恒真；空值返回 exclude（:223-224）；
 * 子串忽略大小写（:231-235）；隔离短语为词边界匹配（:237-240）；完全短语为忽略大小写的整串相等（:241-244）；
 * exclude 为真则取反（:246-247）。
 * 隔离短语的词边界：官方用 .NET 的 `\b`（Unicode 感知，`\w` 含字母、数字、连接号与组合标记）。这里用等价的
 * Unicode 属性断言（`\p{L}\p{Mn}\p{Nd}\p{Pc}`）；与 .NET `\b` 在"term 以非单词字符开头或结尾"时可能不同，已知近似。
 */
function textMatch(filter: TextFilter | undefined, actual: string): boolean {
  if (!filter || filter.term === '') return true
  if (actual === '') return filter.exclude
  let result: boolean
  switch (filter.mode) {
    case 'full':
      result = actual.toLowerCase() === filter.term.toLowerCase()
      break
    case 'isolated': {
      const word = '\\p{L}\\p{Mn}\\p{Nd}\\p{Pc}'
      const pattern = new RegExp(`(?<![${word}])${escapeRegExp(filter.term)}(?![${word}])`, 'iu')
      result = pattern.test(actual)
      break
    }
    default:
      result = actual.toLowerCase().includes(filter.term.toLowerCase())
  }
  return filter.exclude ? !result : result
}

/**
 * 官方 `ManiaFilterCriteria.TryParseCustomKeywordCriteria` 的 key / keys 分支（`ManiaFilterCriteria.cs:40-92`）。
 * 值按逗号切分，每段必须是 `int.TryParse`（默认样式：允许前后空白与正负号，不允许小数，:47）；任一段失败则整条不解析。
 * `=` 取交集（:57-59），`!=` 减去（:61-63）；`<` `<=` `>` `>=` 要求单值，否则不解析（:65-87）。
 * 初始集合为 1..2×MAX_STAGE_KEYS（`:23`，MAX_STAGE_KEYS = 10，`ManiaRuleset.cs:51`）。
 * 返回 false 表示整条不解析（留在自由词里）。
 */
const MANIA_MAX_STAGE_KEYS = 10

function tryParseKeysFilter(criteria: FilterCriteria, op: CompareOp, raw: string): boolean {
  const parts = raw.split(',')
  const values = new Set<number>()
  for (const part of parts) {
    const n = parseIntegerLike(part)
    if (n === null) return false
    values.add(n)
  }
  const single = values.size === 1 ? [...values][0] : null
  const included = criteria.keys ?? new Set(Array.from({ length: 2 * MANIA_MAX_STAGE_KEYS }, (_, i) => i + 1))

  switch (op) {
    case 'eq':
      for (const k of [...included]) if (!values.has(k)) included.delete(k)
      break
    case 'neq':
      for (const v of values) included.delete(v)
      break
    case 'lt':
      if (single === null) return false
      for (const k of [...included]) if (k >= single) included.delete(k)
      break
    case 'lte':
      if (single === null) return false
      for (const k of [...included]) if (k > single) included.delete(k)
      break
    case 'gt':
      if (single === null) return false
      for (const k of [...included]) if (k <= single) included.delete(k)
      break
    case 'gte':
      if (single === null) return false
      for (const k of [...included]) if (k < single) included.delete(k)
      break
    default:
      return false
  }
  criteria.keys = included
  return true
}

/** 官方 `int.TryParse(s)`（`NumberStyles.Integer`）：允许前后空白与前导正负号，只接受整数位。 */
/** 官方 `BeatmapOnlineStatus`（`osu.Game/Beatmaps/BeatmapOnlineStatus.cs:10-41`），按值升序列出（与 `Enum.GetNames` 同序，前缀匹配取第一个）。 */
const ONLINE_STATUS_VALUES: ReadonlyArray<readonly [name: string, value: number]> = [
  ['LocallyModified', -4],
  ['None', -3],
  ['Graveyard', -2],
  ['WIP', -1],
  ['Pending', 0],
  ['Ranked', 1],
  ['Approved', 2],
  ['Qualified', 3],
  ['Loved', 4],
]

/** 本仓没有在线信息，谱面的状态恒为 None（官方 `BeatmapInfo.Status` 默认值，`BeatmapInfo.cs:73-78`）。
 *  官方 `BeatmapCarouselFilterMatching.cs:93` 是 `OnlineStatus.IsInRange(beatmap.Status)`，所以只看这个值在不在集合里。 */
const LOCAL_ONLINE_STATUS = -3

/** `Enum.GetNames` 的顺序，前缀匹配按它取第一个：按无符号值排，负值排最后。由官方 `TestApplyTwoRangeStatusQuery`（:350-358）
 *  的期望反推——`status<l` 必须落到 Loved（4），不能是 LocallyModified（-4）。.NET 运行时的这个顺序本次没有在运行时里核过（notes-01 B12）。 */
const ONLINE_STATUS_NAME_ORDER: ReadonlyArray<readonly [name: string, value: number]> = [
  ['Pending', 0],
  ['Ranked', 1],
  ['Approved', 2],
  ['Qualified', 3],
  ['Loved', 4],
  ['LocallyModified', -4],
  ['None', -3],
  ['Graveyard', -2],
  ['WIP', -1],
]

/** 官方 `tryParseEnum`（`FilterQueryParser.cs:206-219`）：先精确匹配（忽略大小写，也认整数字串），再前缀匹配（取 `ONLINE_STATUS_NAME_ORDER` 里第一个）。 */
function parseOnlineStatus(raw: string): number | null {
  const lower = raw.toLowerCase()
  const exact = ONLINE_STATUS_VALUES.find(([name]) => name.toLowerCase() === lower)
  if (exact) return exact[1]
  if (/^[+-]?\d+$/.test(raw)) return Number(raw)
  const prefix = ONLINE_STATUS_NAME_ORDER.find(([name]) => name.toLowerCase().startsWith(lower))
  return prefix ? prefix[1] : null
}

/** 比较结果是否满足比较符（官方 `TryUpdateCriteriaSet` 单值分支的 switch，`FilterQueryParser.cs:454-482`）。 */
function compareHolds(cmp: number, op: CompareOp): boolean {
  switch (op) {
    case 'eq':
      return cmp === 0
    case 'neq':
      return cmp !== 0
    case 'lt':
      return cmp < 0
    case 'lte':
      return cmp <= 0
    case 'gt':
      return cmp > 0
    case 'gte':
      return cmp >= 0
  }
}

/** 官方 `TryUpdateCriteriaSet`（`FilterQueryParser.cs:413-488`）：逗号列表只认 `=`（并集）与 `!=`（补集）；
 *  单值按比较符选出全部满足的状态；结果与已有集合取交集（多个 status 条件相与，`:486`）。 */
function updateStatusSet(criteria: FilterCriteria, op: CompareOp, raw: string): boolean {
  const matching = new Set<number>()
  if (raw.includes(',')) {
    const parsed = new Set<number>()
    for (const piece of raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0)) {
      const value = parseOnlineStatus(piece)
      if (value === null) return false
      parsed.add(value)
    }
    if (op === 'eq') {
      for (const value of parsed) matching.add(value)
    } else if (op === 'neq') {
      for (const [, value] of ONLINE_STATUS_VALUES) if (!parsed.has(value)) matching.add(value)
    } else {
      return false
    }
  } else {
    const pivot = parseOnlineStatus(raw)
    if (pivot === null) return false
    for (const [, value] of ONLINE_STATUS_VALUES) if (compareHolds(Math.sign(value - pivot), op)) matching.add(value)
  }
  const current = criteria.status ?? new Set(ONLINE_STATUS_VALUES.map(([, value]) => value))
  criteria.status = new Set([...current].filter((value) => matching.has(value)))
  return true
}

/** 官方 generic `tryUpdateCriteriaRange<T>`（`FilterQueryParser.cs:490-530`，`divisor` 用）。与 float/double 重载不同：
 *  `>`、`>=`、`<`、`<=` 各自显式设定本端的闭开标志；`=` 与 `!=` 两端都闭；`!=` 只置 `invert`，不复位（官方同样不复位）。 */
function updateGenericRange(range: NumericFilter, op: CompareOp, value: number): void {
  if (op === 'neq') range.invert = true
  if (op === 'eq' || op === 'neq') {
    range.lowerInclusive = true
    range.upperInclusive = true
    range.min = value
    range.max = value
  } else if (op === 'gt') {
    range.lowerInclusive = false
    range.min = value
  } else if (op === 'gte') {
    range.lowerInclusive = true
    range.min = value
  } else if (op === 'lt') {
    range.upperInclusive = false
    range.max = value
  } else {
    range.upperInclusive = true
    range.max = value
  }
}

/** 官方 `tryParseBool`（`FilterQueryParser.cs:187-204`）：`1`/`yes` 为真、`0`/`no` 为假（区分大小写），其余交给 `bool.TryParse`（忽略大小写的 true/false）。 */
function parseBoolLike(raw: string): boolean | null {
  if (raw === '1' || raw === 'yes') return true
  if (raw === '0' || raw === 'no') return false
  const trimmed = raw.trim().toLowerCase()
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  return null
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** 官方 `tryUpdateRankedDateRange`（`FilterQueryParser.cs:695-840`）的语法与日期合法性：`yyyy`、`yyyy-mm`、`yyyy-mm-dd`，
 *  分隔符可为 `-`、`/`、`.`（:697）。月日越界，或按比较符要算到下一个单位而年份越过 9999（官方 AddYears/AddMonths/AddDays
 *  抛 ArgumentOutOfRangeException，:837-839），都返回 false：整个 token 留在自由词里。 */
function isValidOnlineDateQuery(raw: string, op: CompareOp): boolean {
  const match = /^(\d+)(?:[-/.](\d+)(?:[-/.](\d+))?)?$/.exec(raw)
  if (!match) return false
  const year = Number(match[1])
  const month = match[2] === undefined ? 1 : Number(match[2])
  const day = match[3] === undefined ? 1 : Number(match[3])
  if (year < 1 || year > 9999 || month < 1 || month > 12) return false
  if (day < 1 || day > daysInMonth(year, month)) return false
  if (op === 'lte' || op === 'gt' || op === 'eq' || op === 'neq') {
    // 这几个比较符官方还要算"下一个单位"（:759、:766、:770、:785、:792、:796、:814、:823、:829）：越过 9999 年即抛异常。
    const carry = match[2] === undefined ? 1 : match[3] === undefined ? (month === 12 ? 1 : 0) : month === 12 && day === 31 ? 1 : 0
    if (year + carry > 9999) return false
  }
  return true
}

function parseIntegerLike(raw: string): number | null {
  const text = raw.trim()
  if (!/^[+-]?\d+$/.test(text)) return null
  const n = Number(text)
  return Number.isSafeInteger(n) ? n : null
}

/** 官方 `float.TryParse(s, NumberStyles.AllowDecimalPoint, Invariant)`（FilterQueryParser.cs:178-182）：只接受小数点，不接受符号与空白。 */
function parseDecimalWithPoint(raw: string): number | null {
  if (!/^\d*\.?\d+$|^\d+\.$/.test(raw)) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** 一个难度行是否命中某条自由词——对齐官方 `BeatmapInfo.Match`：Title/TitleUnicode/Artist/
 *  ArtistUnicode/Author/DifficultyName/Tags 任意一个子串命中即算这个词命中。 */
function matchesFreeTerm(row: SongSelectRow, term: string): boolean {
  const needle = term.toLowerCase()
  const haystacks = [
    row.diff.title,
    row.diff.titleUnicode,
    row.diff.artist,
    row.diff.artistUnicode,
    row.diff.creator,
    row.diff.version,
    ...row.diff.tags,
  ]
  return haystacks.some((h) => h.toLowerCase().includes(needle))
}

export interface FilterContext {
  /** `${setId}::${difficultyFilename}` 形式的收藏键集合（本地收藏库，见 songSelectFavorites.ts），只给 `favourites` 分组用；本模块不碰存储。 */
  favoriteKeys?: ReadonlySet<string>
  /** 34b 第二修复轮：`beatmapMd5 → markPlayed 时间戳（epoch ms）`——`lastPlayedStore`
   *  （35 号票，`libraryFlags.ts`）的内存镜像，供 `lastplayed` 搜索键与 `lastPlayed` 排序共用同一份
   *  数据（官方 `LastPlayed` 也是单一字段，见 `libraryFlags.ts` 文件头引用的 `BeatmapManager.cs`
   *  MarkPlayed/MarkNotPlayed 出处）。查不到（从没标记过已游玩）按"从未游玩"处理，见
   *  `lastPlayedValueMs`。 */
  lastPlayedMap?: ReadonlyMap<string, number>
  /** 301：全局模式（官方 `FilterCriteria.Ruleset`，`FilterControl.cs:306`）。设了就只列这个模式的谱面（无转谱，模式相等）；不设 = 不按模式筛。
   *  不放进 `FilterCriteria`：全局模式不走 250 ms 的搜索防抖（切换后列表即时更新），由调用方每次现取。 */
  ruleset?: RulesetId
  /** #13：`rankAchieved` 分组的数据：`localRankIndex`（`scores/localRank.ts`）的结果，键是 `localRankKey`（难度 md5 + 模式）。取的是总分最高那一局的评级，
   *  与难度面板上的小牌同一份（官方 `GetBeatmapInfoGuidToTopRankMapping`，`BeatmapCarousel.cs:833-852`）。没传 = 没有任何成绩。 */
  localRanks?: ReadonlyMap<string, LocalRankShown>
  /** 34b 第三修复轮：`lastPlayed` 分组的"现在"时刻——按官方 `defineGroupByDate` 用
   *  `DateTimeOffset.Now` 现取，本项目同样默认 `Date.now()`；注入点只为单测能钉死一个固定
   *  的"现在"，不改变生产路径的语义。 */
  nowMs?: number
}

/** 一份难度的"最近游玩"时间戳——查不到（从未标记为已游玩）时按 `0`（epoch 起点）处理，
 *  效果等价官方"从未游玩的谱面在 `lastplayed`/`LastPlayed` 排序里排到最旧"（`played:false`
 *  分支用 `DateTimeOffset.MinValue` 同一个思路，见 `FilterQueryParser.cs` 的 `case "played"`）。 */
function lastPlayedValueMs(row: SongSelectRow, lastPlayedMap: ReadonlyMap<string, number> | undefined): number {
  if (row.diff.beatmapMd5 === '' || !lastPlayedMap) return 0
  return lastPlayedMap.get(row.diff.beatmapMd5) ?? 0
}

function lastPlayedMatch(filter: DateAgoFilter | undefined, actualMs: number): boolean {
  if (!filter) return true
  switch (filter.op) {
    case 'gt':
      return actualMs > filter.cutoffMs
    case 'gte':
      return actualMs >= filter.cutoffMs
    case 'lt':
      return actualMs < filter.cutoffMs
    case 'lte':
      return actualMs <= filter.cutoffMs
  }
}

export function favoriteKey(setId: string, difficultyFilename: string): string {
  return `${setId}::${difficultyFilename}`
}

export function matchesCriteria(row: SongSelectRow, criteria: FilterCriteria, ctx: FilterContext = {}): boolean {
  // 301：全局模式（官方 `BeatmapCarouselFilterMatching.cs:56`，无转谱时 `AllowGameplayWithRuleset` = 模式相等，`BeatmapInfoExtensions.cs:70-79`）。
  // 在限定集合的分支之前判：官方 `:58-62` 限定集合时也是 `集合相等 && match`，所以仅看这一集时别的模式同样不列。
  if (ctx.ruleset !== undefined && row.diff.mode !== ctx.ruleset) return false
  // 官方 `BeatmapCarouselFilterMatching.cs:58-62`：限定了集合就只看「是不是这个集合」（模式在上面已经判过）。
  if (criteria.scopedSetId !== undefined) return row.set.id === criteria.scopedSetId
  if (criteria.mode && row.diff.mode !== criteria.mode) return false
  if (!criteria.freeTerms.every((term) => matchesFreeTerm(row, term))) return false
  // 官方 :81：star 关键字比较的是 `StarRating.FloorToDecimalDigits(2)`（49r），与本仓 formatStarRating 同一份取整。
  if (!numericMatch(criteria.star, floorToDecimalDigits(row.diff.starRating, 2))) return false
  // 官方 :143：滑块区间 `UserStarDifficulty` 与 `star` 关键字分开判，两者同时生效；滑块比原值，不取整。
  if (!numericMatch(criteria.userStar, row.diff.starRating)) return false
  if (!numericMatch(criteria.ar, row.diff.ar)) return false
  if (!numericMatch(criteria.od, row.diff.od)) return false
  if (!numericMatch(criteria.cs, row.diff.cs)) return false
  if (!numericMatch(criteria.hp, row.diff.hp)) return false
  if (!numericMatch(criteria.bpm, row.diff.bpmMax)) return false
  if (!numericMatch(criteria.length, row.diff.lengthMs)) return false
  // mania 键数与长条（官方 ManiaFilterCriteria.Matches :26-34）：只对 mania 谱面生效。
  // 本仓 keyCount 只为 mania 填写（非 mania 为 0），所以非 mania 谱面在这两个条件存在时不命中（见 notes）。
  if (criteria.keys && !(row.diff.mode === 'mania' && criteria.keys.has(row.diff.keyCount ?? 0))) return false
  // 旧记录没有 longNotePercent 时没有值可比，不匹配（同 divisor，不按 0 处理：0 是真实的「没有长条」）。
  if (criteria.ln && !(row.diff.mode === 'mania' && row.diff.longNotePercent !== undefined && numericMatch(criteria.ln, row.diff.longNotePercent))) return false
  // 官方 :92：BeatDivisor 是整数。旧记录没有这个字段时没有值可比，不匹配（读的一侧按"没有这个信息"处理，不抛错）。
  if (criteria.divisor && (row.diff.beatDivisor === undefined || !numericMatch(criteria.divisor, row.diff.beatDivisor))) return false
  // 官方 :93：本地谱面的状态恒为 None。
  if (criteria.status && !criteria.status.has(LOCAL_ONLINE_STATUS)) return false
  // 官方 :87：未玩过的谱面以 MinValue 参与比较，所以 played=true 即 LastPlayed > MinValue；本仓 lastPlayedValueMs 对未玩过返回 0。
  if (criteria.played !== undefined && (lastPlayedValueMs(row, ctx.lastPlayedMap) > 0) !== criteria.played) return false
  // 官方 :88-89：DateRanked / DateSubmitted 为 null 时整条不匹配。本仓没有在线日期，所以带这两个条件的谱面一律不匹配。
  if (criteria.dateRanked || criteria.dateSubmitted) return false
  if (!lastPlayedMatch(criteria.lastPlayed, lastPlayedValueMs(row, ctx.lastPlayedMap))) return false
  if (!textMatch(criteria.creator, row.diff.creator)) return false
  if (!textMatch(criteria.artist, row.diff.artist)) return false
  if (!textMatch(criteria.title, row.diff.title)) return false
  if (!textMatch(criteria.diff, row.diff.version)) return false
  if (!textMatch(criteria.source, sourceOf(row.diff))) return false // 官方 :116 Source：Matches(Metadata.Source)
  // 官方 UserTags（BeatmapCarouselFilterMatching.cs:118-141）：排除类每个标签都要通过；
  // 包含类至少一个标签命中。没有标签时，包含类不命中（:133-138 的 anyTagMatched 初值 false）。
  for (const tagFilter of criteria.tags ?? []) {
    if (tagFilter.exclude) {
      if (tagFilter.term === '') continue
      if (!row.diff.tags.every((tag) => textMatch(tagFilter, tag))) return false
    } else {
      if (tagFilter.term === '') continue
      if (!row.diff.tags.some((tag) => textMatch(tagFilter, tag))) return false
    }
  }
  return true
}

/**
 * 301：呈现一个集合时选它的哪一张（官方 `OsuGame.PresentBeatmap`，`OsuGame.cs:738-745`：推荐难度（离线推荐器恒空，不取）→ 当前模式的第一张 → 集合里第一张）。
 * `sameSet` 是这个集合的行，按显示次序排；没有就 `undefined`。
 */
export function presentRowFor<T extends { readonly diff: { readonly mode: RulesetId } }>(sameSet: readonly T[], mode: RulesetId): T | undefined {
  return sameSet.find((row) => row.diff.mode === mode) ?? sameSet[0]
}

export function filterRows(rows: readonly SongSelectRow[], criteria: FilterCriteria, ctx: FilterContext = {}): SongSelectRow[] {
  return rows.filter((row) => matchesCriteria(row, criteria, ctx))
}

/** 本地可用的排序键子集——对齐官方 `SortMode` 里"本地可判定"的那部分（Artist/Author/BPM/
 *  DateAdded/Difficulty/Length/Title）+ `lastPlayed`（34b 第二修复轮：35 号票已经把
 *  `LastPlayed` 接到 `lastPlayedStore`，这条不再是"依赖成绩记录、这里做不了"）。
 *  `DateRanked`/`DateSubmitted` 依赖在线数据，单机无来源，仍不实现。 */
/** 34d 第一阶段：`source` 对齐官方 `SortMode.Source`（`SortMode.cs:42-43`，比较 `Metadata.Source`，`BeatmapCarouselFilterSorting.cs:73-75`）。 */
export type SortMode = 'artist' | 'creator' | 'bpm' | 'dateAdded' | 'difficulty' | 'length' | 'source' | 'title' | 'lastPlayed'

// ---------------------------------------------------------------------------------------------
// 43o D193：排序比较器照官方 `BeatmapCarouselFilterSorting`（`pinned-b11b274d`，
// `osu.Game/Screens/Select/BeatmapCarouselFilterSorting.cs`，下面只写行号）。
//
//   · `:35-50`  成组（`ShouldGroupBeatmapsTogether`）时：同一集合内用 `compareDifficulty`，不同集合用 `compare(…, aggregate: true)`；
//               不成组时全部用 `compare(…, aggregate: false)`。
//   · `:134-142` `compareDifficulty`：先 `Ruleset.CompareTo`（`RulesetInfo.cs:54-57`，按 OnlineID），再星级；与排序键、方向无关。
//   · `:53-116` `compare`：Artist / Title / Author 取**集合元数据**（`BeatmapSetInfo.Metadata`，存储顺序第一个难度，`BeatmapSetInfo.cs:41`）；
//               Artist 相同再比 Title（`:59-63` `goto case Title`）；DateAdded 新的在前（`:82`）；LastPlayed 新的在前（`:93-98`）；
//               BPM / Length / LastPlayed 在成组时取该集合**未隐藏难度的最大值**（`:144-157` `compareUsingAggregateMax`，
//               不看搜索筛选，也不分 ruleset），不成组时逐难度比较。
//   · `:118-131` 平手依次：标题、添加日期（新的在前）、集合 ID（`b.ID.CompareTo(a.ID)`，注释写明「基本就是稳定的随机序」）。
//   · 字符串比较器 `OrdinalSortByCaseStringComparer`（`osu.Game/Utils/OrdinalSortByCaseStringComparer.cs:41-47`）：先忽略大小写的序数比较，
//               相等再用**取反的**区分大小写序数比较（小写在大写之前）。
//
// 本仓多出来的「反转」开关（leader 裁定 2026-10-16 第 6 条）：把官方顺序整体反过来，作用于**集合之间**（成组时）或全部行（不成组时）；
// 集内顺序（ruleset 再星级）不受反转影响。比较器返回 0 的行保持传入顺序（稳定）。
// 按钮上的「升序 / 降序」要说实话（leader 裁定 2026-10-16，2b 中途审排序方向标签）：官方对添加日期（`:81-82`）、最近游玩（`:93-97`）本来就是新的在前（降序），
// 其余键升序；`SORT_OFFICIAL_DESCENDING` 是这张表的**唯一出处**，实际方向 `effectiveDescending` 与按钮文案 `sortDirectionLabel` 都由它派生。
// 官方那边没有方向开关，这张表不涉及官方出处，只要求标签与实际顺序一致。
//
// 与官方不同、且有意保留的两处：
//   · 集合 ID 的平手比较：官方比较 GUID，本仓集合 id 是字符串，按字符串序数比较（同样是「稳定的随机序」，不是可观察的契约）。
//   · BPM 取 `diff.bpmMax`（沿用 34 号票的口径，没有「最常见 BPM」可取）。
// ---------------------------------------------------------------------------------------------

/** 官方 `RulesetInfo.OnlineID`（`RulesetInfo.CompareTo`、`SpreadDisplay` 的 `GroupBy(OnlineID)` 都按它）：四个内置 ruleset。 */
export const RULESET_ONLINE_ID: Readonly<Record<RulesetId, number>> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

/** 集合元数据 = 存储顺序里第一个难度（`BeatmapSetInfo.cs:41`）。集合里没有难度（只在单测里出现）时退回这一行自己的。 */
export function setMetadataOf(row: SongSelectRow): StoredDifficultyMeta {
  return row.set.sets[0] ?? row.diff
}

/**
 * 难度的来源（官方 `Metadata.Source`）。34d 之前导入的旧记录没有 `source` 字段：读的一侧按官方
 * 「没有这个信息」处理为空串，不抛错（brief 第 5 条；旧数据由 meta 版本号重建的部分另见 storage/library.ts）。
 */
export function sourceOf(meta: StoredDifficultyMeta): string {
  return typeof meta.source === 'string' ? meta.source : ''
}

function signOf(n: number): number {
  return n < 0 ? -1 : n > 0 ? 1 : 0
}

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** `StringComparer.Ordinal`：逐 UTF-16 码元比较，再比长度。 */
function compareOrdinal(a: string, b: string): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const d = a.charCodeAt(i) - b.charCodeAt(i)
    if (d !== 0) return signOf(d)
  }
  return signOf(a.length - b.length)
}

function upperUnit(code: number): number {
  const up = String.fromCharCode(code).toUpperCase()
  return up.length === 1 ? up.charCodeAt(0) : code
}

/** `StringComparer.OrdinalIgnoreCase`：逐码元先转大写（单码元映射）再按序数比较。 */
function compareOrdinalIgnoreCase(a: string, b: string): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i)
    const y = b.charCodeAt(i)
    if (x === y) continue
    const d = upperUnit(x) - upperUnit(y)
    if (d !== 0) return signOf(d)
  }
  return signOf(a.length - b.length)
}

/** 官方 `OrdinalSortByCaseStringComparer.DEFAULT.Compare`。例：`[A, B, a, b]` 排成 `[a, A, b, B]`。 */
export function compareOrdinalSortByCase(a: string, b: string): number {
  const result = compareOrdinalIgnoreCase(a, b)
  if (result !== 0) return result
  const tie = compareOrdinal(a, b)
  return tie === 0 ? 0 : -tie
}

/** `Nullable.Compare`：null 小于任何值，两个 null 相等。 */
function compareNullable(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : -1
  if (b === null) return 1
  return compareNumbers(a, b)
}

/** 官方 `compareDifficulty`（`:134-142`）：ruleset，再星级。 */
export function compareDifficultyInSet(a: SongSelectRow, b: SongSelectRow): number {
  const byRuleset = compareNumbers(RULESET_ONLINE_ID[a.diff.mode], RULESET_ONLINE_ID[b.diff.mode])
  return byRuleset !== 0 ? byRuleset : compareNumbers(a.diff.starRating, b.diff.starRating)
}

export interface SortContext extends FilterContext {
  /** 官方 `ShouldGroupBeatmapsTogether`（`songSelectCarousel.ts` 的 `setsGroupedTogether`）。**必填**：漏传会悄悄退化成逐难度平铺。 */
  readonly setsTogether: boolean
  /** 官方 `compareUsingAggregateMax` 的输入：该集合**全部未隐藏**的难度（不看搜索筛选）。
   *  缺省时退化为入参 `rows` 里该集合的行（已过筛选）——与官方不同，产品调用方必须传（2b 用 `allRows` 按集合分桶）。 */
  readonly nonHiddenRowsBySet?: ReadonlyMap<string, readonly SongSelectRow[]>
}

/** `DateTimeOffset.MinValue.ToUnixTimeSeconds()`：从未游玩的聚合值（`Sorting.cs:95`）。 */
const NEVER_PLAYED_UNIX_SECONDS = -62_135_596_800

/** 每个排序键的**官方方向**：`true` = 官方顺序本身就是降序（新的在前 / 大的在前）。本仓按钮文案与实际方向的唯一出处。 */
export const SORT_OFFICIAL_DESCENDING: Readonly<Record<SortMode, boolean>> = {
  artist: false,
  creator: false,
  bpm: false,
  dateAdded: true, // `BeatmapCarouselFilterSorting.cs:81-82`：`b.DateAdded.CompareTo(a.DateAdded)`，新的在前
  difficulty: false,
  length: false,
  source: false, // `:73-75`：Metadata.Source，升序
  title: false,
  lastPlayed: true, // `:93-97`：新的在前
}

/** 全部排序方式（与官方方向表同一份键，漏一个编译就报错）。设置里存的字符串先过 `isSortMode` 再用。 */
export const SORT_MODES = Object.keys(SORT_OFFICIAL_DESCENDING) as SortMode[]

export function isSortMode(value: unknown): value is SortMode {
  return typeof value === 'string' && Object.hasOwn(SORT_OFFICIAL_DESCENDING, value)
}

/** 当前排序实际是不是降序：官方方向，再按「是否反转」翻一次。 */
export function effectiveDescending(mode: SortMode, reversed: boolean): boolean {
  return SORT_OFFICIAL_DESCENDING[mode] !== reversed
}

/** 方向按钮上的文字：读 `effectiveDescending`，不自己再判一次。箭头不在文字里，由 SongSelect 按同一个布尔值画成图标（46f）。 */
export function sortDirectionLabel(mode: SortMode, reversed: boolean): string {
  return t(effectiveDescending(mode, reversed) ? SongSelectStrings.sortDescending : SongSelectStrings.sortAscending)
}

/** `reversed` = 把官方顺序整体反过来（默认 `false` = 官方顺序）。 */
export function sortRows(rows: readonly SongSelectRow[], mode: SortMode, reversed: boolean, ctx: SortContext): SongSelectRow[] {
  const setsTogether = ctx.setsTogether

  let fallbackBySet: Map<string, SongSelectRow[]> | null = null
  const rowsOfSet = (setId: string): readonly SongSelectRow[] => {
    const given = ctx.nonHiddenRowsBySet?.get(setId)
    if (given) return given
    if (!fallbackBySet) {
      fallbackBySet = new Map()
      for (const row of rows) {
        const list = fallbackBySet.get(row.set.id)
        if (list) list.push(row)
        else fallbackBySet.set(row.set.id, [row])
      }
    }
    return fallbackBySet.get(setId) ?? []
  }

  const lastPlayedOf = (row: SongSelectRow): number | null => {
    if (row.diff.beatmapMd5 === '' || !ctx.lastPlayedMap) return null
    return ctx.lastPlayedMap.get(row.diff.beatmapMd5) ?? null
  }

  const aggregateCache = new Map<string, number>()
  /** `compareUsingAggregateMax`（`:144-157`）：两边都没有未隐藏难度 ⇒ 0；只有一边没有 ⇒ 没有的那边更小。 */
  const compareAggregate = (a: SongSelectRow, b: SongSelectRow, value: (row: SongSelectRow) => number): number => {
    const maxOf = (setId: string): number | null => {
      const cached = aggregateCache.get(setId)
      if (cached !== undefined) return cached
      const list = rowsOfSet(setId)
      if (list.length === 0) return null
      let max = -Infinity
      for (const row of list) max = Math.max(max, value(row))
      aggregateCache.set(setId, max)
      return max
    }
    return compareNullable(maxOf(a.set.id), maxOf(b.set.id))
  }

  const compareTitles = (a: SongSelectRow, b: SongSelectRow) => compareOrdinalSortByCase(setMetadataOf(a).title, setMetadataOf(b).title)
  const lastPlayedSeconds = (row: SongSelectRow): number => {
    const ms = lastPlayedOf(row)
    return ms === null ? NEVER_PLAYED_UNIX_SECONDS : Math.floor(ms / 1000)
  }

  /** 官方 `compare(a, b, sort, aggregate)`（`:53-132`）。 */
  const official = (a: SongSelectRow, b: SongSelectRow): number => {
    let c: number
    switch (mode) {
      case 'artist':
        c = compareOrdinalSortByCase(setMetadataOf(a).artist, setMetadataOf(b).artist)
        if (c === 0) c = compareTitles(a, b)
        break
      case 'title':
        c = compareTitles(a, b)
        break
      case 'creator':
        c = compareOrdinalSortByCase(setMetadataOf(a).creator, setMetadataOf(b).creator)
        break
      case 'difficulty':
        c = compareNumbers(a.diff.starRating, b.diff.starRating)
        break
      case 'dateAdded':
        c = compareNumbers(b.set.addedAt, a.set.addedAt)
        break
      case 'lastPlayed':
        // 聚合时官方把参数调换（`compareUsingAggregateMax(b, a, …)`）：新的在前。
        c = setsTogether ? compareAggregate(b, a, lastPlayedSeconds) : compareNullable(lastPlayedOf(b), lastPlayedOf(a))
        break
      case 'bpm':
        c = setsTogether ? compareAggregate(a, b, (r) => r.diff.bpmMax) : compareNumbers(a.diff.bpmMax, b.diff.bpmMax)
        break
      case 'length':
        c = setsTogether ? compareAggregate(a, b, (r) => r.diff.lengthMs) : compareNumbers(a.diff.lengthMs, b.diff.lengthMs)
        break
      case 'source':
        // 官方 :73-75 比较集合的 Metadata.Source（本仓取集合第一个难度，与 artist/title 同口径）。
        c = compareOrdinalSortByCase(sourceOf(setMetadataOf(a)), sourceOf(setMetadataOf(b)))
        break
    }
    if (c === 0) c = compareTitles(a, b)
    if (c === 0) c = compareNumbers(b.set.addedAt, a.set.addedAt)
    if (c === 0) c = b.set.id < a.set.id ? -1 : b.set.id > a.set.id ? 1 : 0
    return c
  }

  const indexed = rows.map((row, index) => ({ row, index }))
  indexed.sort((x, y) => {
    if (setsTogether && x.row.set.id === y.row.set.id) {
      const c = compareDifficultyInSet(x.row, y.row)
      return c !== 0 ? c : x.index - y.index
    }
    const c = official(x.row, y.row)
    if (c !== 0) return reversed ? -c : c
    return x.index - y.index
  })
  return indexed.map((e) => e.row)
}

/** 本地可用的分组键子集——对齐官方 `GroupMode` 里"本地可判定"的那部分（`None`/`Artist`/`Author`/`BPM`/`Difficulty`/`Length`/`Title`
 *  + `Favourites`/`LastPlayed`/`Source`/`DateAdded`（后两个 51 R2 P2-46 补上，只用本地数据）。`Favourites` 对应官方
 *  `BeatmapCarouselFilterGrouping.cs:232-235`（`defineGroupByFavourites` `:477-482`），官方数据源是在线收藏，本站取本地收藏库（293，所有者 2026-11-19）。
 *  `RankAchieved`（`:226-230`、`:469-475`，数据是本地成绩，#13）→ `rankAchieved`；`Variant`（`:238-246`、`:485-490`，只有变体数 > 1 的 ruleset 才有，即 mania）→ `keyCount`（#13）。
 *  `Collections`（命名分组）按票面「延后」不实现；`RankedStatus`/`MyMaps`/`DateRanked` 依赖在线数据，同上一段理由不实现。 */
export type GroupMode =
  | 'none'
  | 'artist'
  | 'creator'
  | 'bpm'
  | 'difficulty'
  | 'length'
  | 'title'
  | 'favourites'
  | 'lastPlayed'
  | 'source'
  | 'dateAdded'
  | 'rankAchieved'
  | 'keyCount'

const GROUP_MODE_TABLE: Readonly<Record<GroupMode, true>> = {
  none: true,
  artist: true,
  creator: true,
  bpm: true,
  difficulty: true,
  length: true,
  title: true,
  favourites: true,
  lastPlayed: true,
  source: true,
  dateAdded: true,
  rankAchieved: true,
  keyCount: true,
}

/** 全部分组方式（表里漏一个编译就报错）。设置里存的字符串先过 `isGroupMode` 再用。 */
export const GROUP_MODES = Object.keys(GROUP_MODE_TABLE) as GroupMode[]

export function isGroupMode(value: unknown): value is GroupMode {
  return typeof value === 'string' && Object.hasOwn(GROUP_MODE_TABLE, value)
}

/** 这个分组方式在当前模式的下拉里有没有。官方只有变体数 > 1 的 ruleset 才列 Variant（`FilterControl.cs:459-469`，`AvailableVariants.Count() <= 1` 就跳过），本仓只有 mania 有变体。 */
export function isGroupModeAvailable(mode: GroupMode, ruleset: RulesetId): boolean {
  return mode !== 'keyCount' || ruleset === 'mania'
}

/**
 * 设置里存的分组方式在当前模式下**实际生效**的那个：不可用的（osu! / taiko / catch 下的「按键数」）按「不分组」（`FilterControl.cs:480-487` 缺项时选 None；
 * `BeatmapCarouselFilterGrouping.cs:242-243` Variant 回落 None）。只用于显示与分组，**不写回设置**：官方在这种回落里也不写配置（`FilterControl.cs:494-505`），
 * 切回 mania 时「按键数」自动恢复。
 */
export function groupModeForRuleset(mode: GroupMode, ruleset: RulesetId): GroupMode {
  return isGroupModeAvailable(mode, ruleset) ? mode : 'none'
}

function bpmBucket(bpm: number): string {
  const lo = Math.floor(bpm / 50) * 50
  return `${lo}-${lo + 50}`
}

/** 照官方 `defineGroupByStars`（`osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:369-382`）：`starInt = (int)stars`（截断，不四舍五入）；
 *  0 → 「低于 1 星」（order 0）；1–14 → 「N 星」（order N）；≥15 → 「15 星以上」（order 15）。
 *  分组用导入时存下的无 mod 星级（官方 `b.StarRating`，`:209`）。身份是 `starInt` 的数字串（与界面语言无关），标题随语言。 */
function difficultyGroup(star: number): { order: number; id: string; label: string } {
  const starInt = Number.isFinite(star) ? Math.trunc(star) : 0
  if (starInt < 1) return { order: 0, id: '0', label: t(SongSelectStrings.groupBelowStars) }
  if (starInt < 15) {
    const label = t(starInt === 1 ? SongSelectStrings.starRangeStarsOne : SongSelectStrings.starRangeStarsMany, { value: starInt })
    return { order: starInt, id: String(starInt), label }
  }
  return { order: 15, id: '15', label: t(SongSelectStrings.groupOverStars, { count: 15 }) }
}

function lengthBucket(ms: number): string {
  const minutes = Math.floor(ms / 60000)
  return `${minutes}-${minutes + 1} min`
}

/** 官方 `BeatmapCarouselFilterGrouping.defineGroupByDate`（`pinned-b11b274d`，
 *  `osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:287-309`）逐字对齐的分桶边界：
 *  `elapsed`（现在减去时间戳）< 1 天 → 今天（order 0）；< 2 天 → 昨天（order 1）；< 7 天 →
 *  上周（order 2）；< 30 天 → 上个月（order 3）；然后按 `for (i = 60; i <= 150; i += 30)` 依次
 *  试探 < i 天 → "`i/30 - 1` 个月前"（order = i，即 60/90/120/150 分别对应 1/2/3/4 个月前）；
 *  都不满足 → "5 个月以前"（order 151，对应官方 `OverMonthsAgo(5)`）。
 *  从未游玩（`LastPlayed == null`）单独一支：order `Number.MAX_SAFE_INTEGER`（对齐官方
 *  `int.MaxValue`），标签"从未游玩"（`BeatmapCarouselFilterGroupingStrings.NeverPlayed`）。
 *  排序方向固定"越近越靠前"，与官方 `getGroups` 对 `GroupMapping` 按 `Order` 升序排列一致——
 *  这条分组不跟随 `sortReversed` 开关（官方分组顺序本就与排序方向是两件独立的事）。 */
function lastPlayedBucket(row: SongSelectRow, lastPlayedMap: ReadonlyMap<string, number> | undefined, nowMs: number): DateBucket {
  const ts = row.diff.beatmapMd5 !== '' ? lastPlayedMap?.get(row.diff.beatmapMd5) : undefined
  if (ts === undefined) return { order: Number.MAX_SAFE_INTEGER, id: 'date:never', label: t(SongSelectStrings.groupNever) }
  return dateBucket(ts, nowMs)
}

/** 官方 `defineGroupByDate` 本体（见上）：「最近游玩」与「添加日期」两种分组共用（官方 `:185-186`、`:214-215` 同样共用它）。 */
function dateBucket(ts: number, nowMs: number): DateBucket {
  const elapsedDays = (nowMs - ts) / 86_400_000
  if (elapsedDays < 1) return { order: 0, id: 'date:0', label: t(SongSelectStrings.groupToday) }
  if (elapsedDays < 2) return { order: 1, id: 'date:1', label: t(SongSelectStrings.groupYesterday) }
  if (elapsedDays < 7) return { order: 2, id: 'date:2', label: t(SongSelectStrings.groupLastWeek) }
  if (elapsedDays < 30) return { order: 3, id: 'date:3', label: t(SongSelectStrings.groupLastMonth) }
  for (let i = 60; i <= 150; i += 30) {
    if (elapsedDays < i) {
      const count = i / 30 - 1
      return { order: i, id: `date:${i}`, label: t(count === 1 ? SongSelectStrings.groupMonthsAgoOne : SongSelectStrings.groupMonthsAgoMany, { count }) }
    }
  }
  return { order: 151, id: 'date:151', label: t(SongSelectStrings.groupOverMonthsAgo, { count: 5 }) }
}

/** 日期分桶的结果：`id` 与语言无关（官方 `order` 值本身就是桶的身份），`label` 是随界面语言的显示文字。 */
interface DateBucket {
  order: number
  id: string
  label: string
}

/** `int.MinValue` / `int.MaxValue`：官方 `defineGroupAlphabetically` 用它们把「0-9」排在最前、「其他符号」排在最后。 */
const INT_MIN = -2_147_483_648
const INT_MAX = 2_147_483_647
/** 「其他符号」分组的标题（官方 `BeatmapCarouselFilterGroupingStrings.OtherSymbols`），随界面语言，所以是函数。 */
export function otherSymbolsGroupTitle(): string {
  return t(SongSelectStrings.groupOtherSymbols)
}

/**
 * 官方 `defineGroupAlphabetically`（`BeatmapCarouselFilterGrouping.cs:274-285`，D192）：取名字的第一个字符——
 * ASCII 数字 ⇒ 「0-9」（order `int.MinValue`）；ASCII 字母 ⇒ 大写字母本身（order = 字母序号）；其余（含空串，`FirstOrDefault` 得到 `'\0'`）
 * ⇒ 「其他符号」（order `int.MaxValue`）。按字符（UTF-16 码元）判，不是按码点，与官方一致。
 */
export function defineGroupAlphabetically(name: string): { order: number; label: string } {
  const code = name.length > 0 ? name.charCodeAt(0) : 0
  if (code >= 0x30 && code <= 0x39) return { order: INT_MIN, label: '0-9' }
  const isUpper = code >= 0x41 && code <= 0x5a
  const isLower = code >= 0x61 && code <= 0x7a
  if (isUpper || isLower) {
    const upper = isLower ? code - 0x20 : code
    return { order: upper - 0x41, label: String.fromCharCode(upper) }
  }
  return { order: INT_MAX, label: otherSymbolsGroupTitle() }
}

/** 艺术家 / 谱师 / 标题三种分组取**集合元数据**（`:177,180,183` `b.BeatmapSet!.Metadata.…`），所以同一集合的全部难度落在同一个分组里。 */
const ALPHABETICAL_GROUP_NAME: Partial<Record<GroupMode, (row: SongSelectRow) => string>> = {
  artist: (r) => setMetadataOf(r).artist,
  creator: (r) => setMetadataOf(r).creator,
  title: (r) => setMetadataOf(r).title,
}

const GROUP_KEY: Partial<Record<GroupMode, (row: SongSelectRow) => string>> = {
  bpm: (r) => bpmBucket(r.diff.bpmMax),
  length: (r) => lengthBucket(r.diff.lengthMs),
}

export interface SongSelectGroup {
  /** 分组的**身份**：与界面语言无关、同一分组方式内唯一（244）。轮播的项键、展开状态、滚动焦点都用它；换语言不改变它。
   *  官方 `GroupDefinition(int Order, LocalisableString Title)` 的标题是 `LocalisableString`，换语言只就地换字，身份不动。 */
  key: string
  /** 显示文字，随界面语言（`t()`）；只给标题行画字用，不当键。`none` 时为空串。 */
  title: string
  rows: SongSelectRow[]
}

/** 按分组键分桶，桶内保持传入顺序（调用方应该先 `sortRows` 再分组，这样桶内也是有序的——
 *  与官方"排序在分组之前生效、组内仍按排序序"一致）。`favourites` 照官方只有一个「Favourites」组、只含收藏的行，没收藏的不列出，
 *  一个收藏也没有时返回空数组（`defineGroupByFavourites`，`BeatmapCarouselFilterGrouping.cs:477-482` 对非收藏返回空）。
 *  `none` 返回单一桶，key 是空字符串（调用方据 `groupMode === 'none'` 决定不画分组标题，不看 key 是否为空）。
 *  分组顺序：先 `Order`、再标题字符串（`Grouping.cs:268-271`）；艺术家 / 谱师 / 标题三种有明确的 order（D192），
 *  星级（`difficultyGroup`，order = 星数）同样有明确的 order；BPM 与时长沿用标题字符串序（它们的标题本身就是有序的区间名）。 */
export function groupRows(rows: readonly SongSelectRow[], requested: GroupMode, ctx: FilterContext = {}): SongSelectGroup[] {
  // 没有变体的 ruleset 上的「按键数」回落成不分组（官方 `BeatmapCarouselFilterGrouping.cs:242-243`）。没传模式就看行自己的（选歌页只列当前模式的谱面）。
  const mode = groupModeForRuleset(requested, ctx.ruleset ?? rows[0]?.diff.mode ?? 'osu')
  if (mode === 'none') return [{ key: '', title: '', rows: [...rows] }]

  if (mode === 'favourites') {
    const favoured = rows.filter((row) => ctx.favoriteKeys?.has(favoriteKey(row.set.id, row.diff.difficultyFilename)) ?? false)
    return favoured.length ? [{ key: 'fav:yes', title: t(SongSelectStrings.groupFavourited), rows: favoured }] : []
  }

  const buckets = new Map<string, { order: number; title: string; rows: SongSelectRow[] }>()
  const add = (row: SongSelectRow, order: number, id: string, title: string) => {
    const bucket = buckets.get(id)
    if (bucket) bucket.rows.push(row)
    else buckets.set(id, { order, title, rows: [row] })
  }

  if (mode === 'lastPlayed') {
    const nowMs = ctx.nowMs ?? Date.now()
    for (const row of rows) {
      const { order, id, label } = lastPlayedBucket(row, ctx.lastPlayedMap, nowMs)
      add(row, order, id, label)
    }
  } else if (mode === 'dateAdded') {
    // 官方 `GroupMode.DateAdded`（`BeatmapCarouselFilterGrouping.cs:185-186`）：集合的添加时间，同一份日期分桶。
    const nowMs = ctx.nowMs ?? Date.now()
    for (const row of rows) {
      const { order, id, label } = dateBucket(row.set.addedAt, nowMs)
      add(row, order, id, label)
    }
  } else if (mode === 'source') {
    // 官方 `defineGroupBySource`（`:214-215`、`:398-404`）：集合元数据的 Source；空来源单独一桶，order 1 排在有来源的桶（order 0）之后。
    for (const row of rows) {
      const source = sourceOf(setMetadataOf(row))
      if (source === '') add(row, 1, 'src:none', t(SongSelectStrings.groupUnsourced))
      else add(row, 0, `src:${source}`, source)
    }
  } else if (ALPHABETICAL_GROUP_NAME[mode]) {
    const nameOf = ALPHABETICAL_GROUP_NAME[mode]!
    for (const row of rows) {
      const { order, label } = defineGroupAlphabetically(nameOf(row))
      // 「其他符号」的标题随语言，身份固定为 'other'；`0-9` 与字母本身不随语言，直接当身份。
      add(row, order, order === INT_MAX ? 'other' : label, label)
    }
  } else if (mode === 'rankAchieved') {
    // 官方 `defineGroupByRankAchieved`（`:469-475`）：有本地成绩的难度进它最佳成绩评级的组，没有的进「Unplayed」。
    for (const row of rows) {
      const shown = ctx.localRanks?.get(localRankKey({ beatmapMd5: row.diff.beatmapMd5, mode: row.diff.mode }))
      if (shown) add(row, rankGroupOrder(shown.rank), rankGroupKey(shown.rank), rankGroupTitle(shown.rank))
      else add(row, RANK_UNPLAYED_ORDER, RANK_UNPLAYED_KEY, t(SongSelectStrings.groupUnplayed))
    }
  } else if (mode === 'keyCount') {
    // 官方 `defineGroupByVariant`（`:485-490`）：order = 变体值（键数），名字 `{n}K`（`ManiaRuleset.GetVariantName`）；身份用数字，不随语言。
    // 键位 mod 对原生 mania 谱面不起作用（`maniaKeyCount` 注释），所以这里不看选中的 mods。
    for (const row of rows) {
      const keys = maniaKeyCount(row.diff.cs)
      add(row, keys, `keys:${keys}`, `${keys}K`)
    }
  } else if (mode === 'difficulty') {
    // 官方 `defineGroupByStars`：按整数星分组，身份是星数（`difficultyGroup`），标题随语言。
    for (const row of rows) {
      const { order, id, label } = difficultyGroup(row.diff.starRating)
      add(row, order, id, label)
    }
  } else {
    const keyFn = GROUP_KEY[mode]
    if (!keyFn) return [{ key: '', title: '', rows: [...rows] }]
    // 区间名不随语言，标题就是身份。
    for (const row of rows) {
      const name = keyFn(row)
      add(row, 0, name, name)
    }
  }

  return [...buckets.entries()]
    .sort((a, b) => a[1].order - b[1].order || (a[1].title < b[1].title ? -1 : a[1].title > b[1].title ? 1 : 0))
    .map(([key, bucket]) => ({ key, title: bucket.title, rows: bucket.rows }))
}

/** 注入式随机数源，纯函数可测——真实调用方传 `Math.random`。随机选择本身在 `songSelectRandom.ts`（43h）。 */
export type RandomSource = () => number
