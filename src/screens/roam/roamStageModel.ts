// #87 漫游台（Roam Stage）的纯逻辑：调谐抽屉的分段控件与过滤条件之间的映射、自动星级的折叠态、调谐摘要、卡片上只列真实存在的数值、
// 本趟统计、开局 / 回程的路由判定。官方没有漫游，这一整屏都是有意偏离官方，见 #87；页脚是与选歌页共用的底栏（`../footer/ScreenFooter.svelte`）。
// 本文件不碰 DOM、不 import `.svelte`，单测在旁边（`roamStageModel.test.mts`）。

import type { RulesetId } from '../../beatmap/types.ts'
import { lnRatio } from '../../roam/filter.ts'
import { isHandEndedRun, type RoamHistoryEntry } from '../../roam/history.ts'
import type { ListingStatus } from '../../mirror/types.ts'
import type { RoamCard, RoamFilters } from '../../roam/types.ts'
import { fallbackCoverUrl, nextUntriedUrl } from '../../mirror/adapters.ts'

// ---- 曲目时长：四段 ------------------------------------------------------------------------------------------------------
export type DurationSegment = 'short' | 'mid' | 'long' | 'any'
export const DURATION_SEGMENTS: readonly DurationSegment[] = ['short', 'mid', 'long', 'any']

/** 短曲 ≤ 2:00、2–4 分钟、长曲 ≥ 4:00、不限（闭区间，秒；上限 `null` = 不限）。 */
export const DURATION_RANGES: Readonly<Record<DurationSegment, readonly [number, number | null]>> = {
  short: [0, 120],
  mid: [120, 240],
  long: [240, null],
  any: [0, null],
}

/** 过滤条件里的时长区间落在哪一段；不是这四段之一（旧设置写的自定义区间）为 `null`：界面不高亮任何一段，玩家点一段就换掉它。 */
export function durationSegmentOf(range: readonly [number, number | null]): DurationSegment | null {
  for (const seg of DURATION_SEGMENTS) {
    const [lo, hi] = DURATION_RANGES[seg]
    if (range[0] === lo && range[1] === hi) return seg
  }
  return null
}

// ---- mania 长条比例：三段（预设同上游 1.5.6.1 键型页签的两个常用档） --------------------------------------------------------
export type LnSegment = 'any' | 'heavy' | 'light'
export const LN_SEGMENTS: readonly LnSegment[] = ['any', 'heavy', 'light']
export const LN_RANGES: Readonly<Record<LnSegment, readonly [number, number] | null>> = { any: null, heavy: [0.2, 1], light: [0, 0.3] }

export function lnSegmentOf(range: readonly [number, number] | null): LnSegment | null {
  if (range === null) return 'any'
  if (range[0] === 0.2 && range[1] === 1) return 'heavy'
  if (range[0] === 0 && range[1] === 0.3) return 'light'
  return null
}

// ---- mania 键数 ------------------------------------------------------------------------------------------------------------
/** 键数分段：`null` = 不限。 */
export const KEY_SEGMENTS: readonly (number | null)[] = [null, 4, 5, 6, 7]

// ---- 星级：自动 / 手动 -----------------------------------------------------------------------------------------------------
export interface StarRow {
  /** `auto`：只读一行（自动开着时不出现拖动区间）；`manual`：双柄区间。 */
  readonly kind: 'auto' | 'manual'
  readonly lo: number
  /** `null` = 不限。 */
  readonly hi: number | null
  /** 自动开着、但本地成绩不够算不出建议时为真（区间停在现有值上）。 */
  readonly noSample: boolean
}

/** 星级那一行的状态。自动开着时区间取本地成绩的建议（`suggestion`），没有建议时停在过滤条件现有的区间上。 */
export function starRowOf(filters: Pick<RoamFilters, 'autoStars' | 'stars'>, suggestion: readonly [number, number] | null): StarRow {
  if (!filters.autoStars) return { kind: 'manual', lo: filters.stars[0], hi: filters.stars[1], noSample: false }
  if (suggestion === null) return { kind: 'auto', lo: filters.stars[0], hi: filters.stars[1], noSample: true }
  return { kind: 'auto', lo: suggestion[0], hi: suggestion[1], noSample: false }
}

/** 建议区间写进过滤条件前取两位小数（显示与过滤用同一个数）。 */
export const roundStars = (v: number): number => Math.round(v * 100) / 100

/** 自动开着且有建议、而过滤条件里的区间与建议不同：要写回设置的新区间；不用写时 `null`。 */
export function autoStarsPatch(filters: Pick<RoamFilters, 'autoStars' | 'stars'>, suggestion: readonly [number, number] | null): readonly [number, number] | null {
  if (!filters.autoStars || suggestion === null) return null
  const next: [number, number] = [roundStars(suggestion[0]), roundStars(suggestion[1])]
  return filters.stars[0] === next[0] && filters.stars[1] === next[1] ? null : next
}

// ---- 页脚「漫游调谐」按钮上的摘要 ---------------------------------------------------------------------------------------
export interface TuningSummaryParts {
  /** `★ 3.8–4.8`（上限不限时 `★ 3.8+`）。 */
  readonly stars: string
  readonly auto: boolean
  /** mania 才有：`4K`；不限时 `null`。 */
  readonly keys: string | null
  /** mania 才有：长条分段；不限时 `null`。 */
  readonly ln: LnSegment | null
}

const oneDecimal = (v: number): string => (Math.round(v * 10) / 10).toFixed(1)

export function tuningSummaryOf(f: RoamFilters): TuningSummaryParts {
  const stars = f.stars[1] === null ? `★ ${oneDecimal(f.stars[0])}+` : `★ ${oneDecimal(f.stars[0])}–${oneDecimal(f.stars[1])}`
  const mania = f.mode === 'mania'
  const ln = mania ? lnSegmentOf(f.lnRatio) : null
  return { stars, auto: f.autoStars, keys: mania && f.maniaKeys !== null ? `${f.maniaKeys}K` : null, ln: ln === 'any' ? null : ln }
}

// ---- 卡片的数值一栏：只列镜像里真有的字段 ---------------------------------------------------------------------------------
export type MetricKey = 'keys' | 'ln' | 'cs' | 'ar' | 'od' | 'hp'
export interface Metric {
  readonly key: MetricKey
  readonly value: string
}

const finite = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const stat = (v: number): string => (Math.round(v * 10) / 10).toFixed(1)

/**
 * 时长 / BPM 之下那一行。mania：键数、长条占比（镜像的物件计数都为 0 时不列占比，免得写出一个假的 0%）、OD、HP；
 * 其余模式：CS、AR、OD、HP（taiko 没有 CS / AR 的意义，不列）。镜像没给的字段一律不列，不编数。
 */
export function metricsOf(card: RoamCard): Metric[] {
  const d = card.diff
  const out: Metric[] = []
  if (d.mode === 'mania') {
    if (d.keys > 0) out.push({ key: 'keys', value: `${d.keys}K` })
    if (d.circles + d.sliders > 0) out.push({ key: 'ln', value: `${Math.round(lnRatio(d) * 100)}%` })
  } else if (d.mode !== 'taiko') {
    if (finite(d.cs)) out.push({ key: 'cs', value: stat(d.cs) })
    if (finite(d.ar)) out.push({ key: 'ar', value: stat(d.ar) })
  }
  if (finite(d.od)) out.push({ key: 'od', value: stat(d.od) })
  if (finite(d.hp)) out.push({ key: 'hp', value: stat(d.hp) })
  return out
}

/** `m:ss`（时长、试听进度）。 */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 时长显示 `mm:ss`（同选歌页详情的两位分钟）。 */
export function formatLength(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

// ---- 本趟统计 ---------------------------------------------------------------------------------------------------------------
export interface TripSummary {
  /** #120：本趟人亲手打完的局数（真人局，与最后由人打完的电台辅助局）；结束时自动在手的不算。 */
  readonly played: number
  /** 0..1，只平均真人打完的局；一局都没有时 `null`。 */
  readonly averageAccuracy: number | null
}

/** `results`：本趟人亲手打完的每一局（`tripResultOf`），真人局是准确率，电台接过手的一局是 `null`（算一首，不进平均，决定 Q9）。 */
export function tripSummaryOf(results: readonly (number | null)[]): TripSummary {
  const human = results.filter((a): a is number => a !== null)
  return { played: results.length, averageAccuracy: human.length === 0 ? null : human.reduce((a, b) => a + b, 0) / human.length }
}

/**
 * #120：结算的这一局在本趟里怎么记。真人局记准确率；电台接过手、最后由人打完的混合局记 `null`（算一首，不进平均，Q9）；
 * 结束时自动在手的（混合局最后交给自动、纯自动）不记（`undefined`），巡航记录同样不列它（`tripLogOf`）。取代 #116「打完的每一局都算」。
 */
export function tripResultOf(
  run: { readonly everAuto: boolean; readonly endedUnderAuto: boolean; readonly kind?: 'human' | 'mixed' | 'auto'; readonly rewound?: boolean; readonly resumed?: boolean } | undefined,
  accuracy: number,
): number | null | undefined {
  if (run?.endedUnderAuto === true || run?.kind === 'auto') return undefined
  // #121：回退过、由人打完的一局同混合局：算一首、列进巡航记录，不进平均（准确率是回退之后重打出来的）。#135 中段接续的一局同样（前段是自动打的）。
  return run?.everAuto === true || run?.rewound === true || run?.resumed === true ? null : accuracy
}

/** #120：巡航记录列的条目：只列人亲手打完的局（`isHandEndedRun`），顺序不变。历史本身照样记每一种结局（去重、负反馈、缓存都要读）。 */
export function tripLogOf<T extends Pick<RoamHistoryEntry, 'outcome' | 'endedUnderAuto'>>(entries: readonly T[]): T[] {
  return entries.filter(isHandEndedRun)
}

// ---- 卡片顺序：当前卡与「下一首」 -------------------------------------------------------------------------------------------
/** 舞台上显示的卡（列表第一张）与状态条上的「下一首」（第二张）。 */
export function stageCardsOf(list: readonly RoamCard[]): { current: RoamCard | null; next: RoamCard | null } {
  return { current: list[0] ?? null, next: list[1] ?? null }
}

// ---- 路由：从哪儿开的局，退出来回哪儿 -------------------------------------------------------------------------------------
/** 这一局是从哪一屏开的。 */
export type PlayOrigin = 'select' | 'roam'

/**
 * 离开游玩 / 结算时回哪一屏。从漫游台开的局（▶、结算页 Next、重试都算同一趟）回漫游台；从选歌页开的回选歌页。
 * 通知「点击查看」这类呈现谱面的请求（`present`）一律去选歌页：它要在选歌页里选中那一集。
 */
export function backTargetAfterPlay(origin: PlayOrigin, reason: 'back' | 'present'): PlayOrigin {
  if (reason === 'present') return 'select'
  return origin
}

// ---- 哪类局接到漫游引擎上 ---------------------------------------------------------------------------------------------------
/** 一局的类别（`App.svelte` 的 `lastPlay.kind`）。 */
export type PlayKind = 'live' | 'watch' | 'autoplay'

/**
 * 这一局的开局 / 结算要不要交给漫游引擎（预下载、流前进）。实况局与 Autoplay 局都算：AT 在漫游的 Mods 抽屉里，
 * 只认实况局时 AT 局永远不前进，回到漫游台总是第一张、Next 在两张之间来回（#87）。看回放不算：回放不是从流上开的局。
 */
export function roamHookApplies(kind: PlayKind | undefined): boolean {
  return kind === 'live' || kind === 'autoplay'
}

// ---- 保存到曲库（#87）：漫游台、暂停菜单、结算页、巡航记录共用的按钮状态 ----------------------------------------------------------
/** `none`：哪儿都没有（没下载），不显示；`save`：在漫游缓存里，可以保存；`saving`：在搬；`already`：已在曲库。 */
export type RoamSaveState = 'none' | 'save' | 'saving' | 'already'

export function roamSaveStateOf(onlineSetId: number, library: ReadonlySet<number>, cache: ReadonlySet<number>, saving: boolean): RoamSaveState {
  if (library.has(onlineSetId)) return 'already'
  if (saving) return 'saving'
  if (cache.has(onlineSetId)) return 'save'
  return 'none'
}

// ---- 库里认难度：开局要的难度文件名 --------------------------------------------------------------------------------------
/** 这一集里在线难度号等于 `beatmapId` 的那份；号认不出（库里那张的 `BeatmapID` 是 0）时按 md5 认。都认不出是 `undefined`。 */
export function libraryDifficultyOf<T extends { readonly beatmapId: number; readonly beatmapMd5: string }>(
  difficulties: readonly T[],
  beatmapId: number,
  md5: string,
): T | undefined {
  if (beatmapId > 0) {
    const byId = difficulties.find((d) => d.beatmapId === beatmapId)
    if (byId !== undefined) return byId
  }
  if (md5 === '') return undefined
  return difficulties.find((d) => d.beatmapMd5 === md5)
}

// ---- 舞台的模式跟着工具栏 -------------------------------------------------------------------------------------------------
/** 工具栏的模式换了：过滤条件要不要跟着换（换模式时键数与长条比例只在 mania 有意义，留着不影响别的模式）。 */
export function modePatch(filters: Pick<RoamFilters, 'mode'>, ruleset: RulesetId): Partial<RoamFilters> | null {
  return filters.mode === ruleset ? null : { mode: ruleset }
}

// ---- 手动星级区间 ↔ 选歌页的斜切双柄滑条（`StarRangeSlider.svelte`，上界 10.1 = 不限「∞」） ----------------------------------
/** 选歌页滑条的「不限」上界（`songSelectStarRange.ts` 的 `STAR_RANGE_DEFAULT_UPPER`）。 */
export const SLIDER_UNBOUNDED_UPPER = 10.1

export function sliderRangeOf(stars: readonly [number, number | null]): { lower: number; upper: number } {
  return { lower: stars[0], upper: stars[1] === null ? SLIDER_UNBOUNDED_UPPER : Math.min(stars[1], SLIDER_UNBOUNDED_UPPER) }
}

export function starsOfSliderRange(range: { lower: number; upper: number }): readonly [number, number | null] {
  return [range.lower, range.upper >= SLIDER_UNBOUNDED_UPPER ? null : range.upper]
}

// ---- 封面：舞台铺满全屏，取能拿到的最大的图 ------------------------------------------------------------------------------
/** 封面回退链要读的卡片字段。`local` 是 #199 本地曲库来源给的标记（`RoamSet.local`）。 */
export interface StageCoverCard {
  readonly setId: number
  readonly coverUrl: string
  readonly local?: true
}

/**
 * #199：卡片元信息行里状态位置显示什么。本地曲库来的卡没有在线状态（`status` 只是占位的 `ranked`），显示「本地」：
 * 「在线 + 本地」混排时，玩家要能看出这首不用下载、直接能玩。
 */
export function stageStatusKey(set: { readonly status: ListingStatus; readonly local?: true }): ListingStatus | 'local' {
  return set.local === true ? 'local' : set.status
}

const OFFICIAL_CARD_COVER = /\/covers\/card(@2x)?\.jpg(\?.*)?$/

/**
 * #170 舞台封面的回退链（漫游台全屏铺满，卡片封面 `covers/card.jpg` 只有 400 × 140）：
 *   1. 本地背景图（这一集已在库里、所选难度或集里第一个难度有背景时，`localUrl`；不联网，难度也对得上）；
 *   2. 官方 `covers/fullsize.jpg`（谱面背景原图，不裁成横幅）；
 *   3. 官方 `covers/cover@2x.jpg`（1800 × 500 的横幅）；
 *   4. #122 的镜像背景图（`fallbackCoverUrl`，按集合号拼）。
 * 卡片上的地址不是官方 `card` 形状时原样排在镜像背景图之前；空串跳过。失败的地址由调用方记下，`stageCoverUrl` 不再给（每个地址最多一次请求）。
 * #199：本地曲库来的卡（`local`）只有第 1 项：「仅本地」不发任何网络请求；没有本地背景时链为空，舞台走没有封面的兜底（石墨底）。
 */
export function stageCoverCandidates(card: StageCoverCard, localUrl: string | null): string[] {
  const urls: string[] = []
  if (localUrl !== null && localUrl !== '') urls.push(localUrl)
  if (card.local === true) return urls
  if (OFFICIAL_CARD_COVER.test(card.coverUrl)) {
    urls.push(card.coverUrl.replace(OFFICIAL_CARD_COVER, '/covers/fullsize.jpg$2'), card.coverUrl.replace(OFFICIAL_CARD_COVER, '/covers/cover@2x.jpg$2'))
  } else if (card.coverUrl !== '') {
    urls.push(card.coverUrl)
  }
  urls.push(fallbackCoverUrl(card.setId))
  return urls
}

/** #170：舞台此刻该显示的封面地址（回退链里第一个还没失败过的，`nextUntriedUrl`）；全失败为 `null`，只剩石墨底。失败按地址记，地址里有集合号，换卡不用清、换回来也不重试。 */
export function stageCoverUrl(card: StageCoverCard, localUrl: string | null, failed: ReadonlySet<string>): string | null {
  return nextUntriedUrl(stageCoverCandidates(card, localUrl), failed)
}

/**
 * #170：舞台封面的本地背景取哪一个文件。库里有这一集（按在线集合号认，同 `librarySetIdOf`）时，优先取卡片那个难度（在线难度号）的背景，
 * 没有就取集里存储顺序第一个有背景的难度；库里没有、或集里一个背景都没有为 `null`。
 */
export function localBackgroundPick(
  metas: readonly { readonly id: string; readonly sets: readonly { readonly beatmapSetId: number; readonly beatmapId: number; readonly backgroundFile: string | null }[] }[],
  onlineSetId: number,
  beatmapId: number,
): { librarySetId: string; file: string } | null {
  if (onlineSetId <= 0) return null
  const meta = metas.find((m) => m.sets.some((d) => d.beatmapSetId === onlineSetId))
  if (meta === undefined) return null
  const picked = meta.sets.find((d) => d.beatmapId === beatmapId && d.backgroundFile) ?? meta.sets.find((d) => d.backgroundFile)
  return picked?.backgroundFile ? { librarySetId: meta.id, file: picked.backgroundFile } : null
}

/** #192 U2：宿主（`RoamStage.svelte`）经 context 把根节点上的 `--ss-*` 变量串交给抽屉：竖屏的底部抽屉挂在 `document.body` 下，继承不到宿主的变量。 */
export const ROAM_HOST_VARS = 'roam-host-vars'
