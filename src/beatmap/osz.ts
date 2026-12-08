// .osz（zip）归档的纯客户端解压——全部走 fflate，没有服务器往返。
//
// 10 号票范围边界：本文件只负责"归档字节 → 惰性可解析结构"，不负责持久化落盘（见
// src/storage/library.ts）、不负责谱面身份哈希（见 beatmapHash.ts，那边反过来依赖本文件的
// `getArchiveFile`）、也不负责难度计算本身——星级计算是 12 号票的职责，本文件把它当一个可选
// 注入的纯函数依赖（`StarRatingCalculator`），缺省时每个难度的 starRating 留 0，绝不因为调用方
// 还没接上难度计算模块就阻塞或报错。

import { unzipSync } from 'fflate'
import type { Beatmap, HitObject, RulesetId } from './types.ts'
import { parseBeatmap } from './parser.ts'
import { pickMainStoryboardFile } from '../storyboard/mainStoryboardFile.ts'
import { buildSliderModel } from '../modes/osu/sliderObjects.ts'
import { totalColumnsFromCircleSize } from '../modes/mania/columns.ts'
import { assertEntrySizeAllowed, assertNoCaseOnlyDuplicates, normalizeArchiveName, selectorMatches, type EntrySelector } from './oszWorkerProtocol.ts'
import { parseEntryOffThread, parseOsuOffThread, unzipOffThread } from './oszOffThread.ts'

/** 分块解压时，每一批"实际产出字节"（不是 zip 中央目录声明的字节，见下）的让出预算。
 *
 *  必须按实际产出字节而不是声明字节计——早期版本按 zip 中央目录里 entry 声明的 uncompressed
 *  size 分批，正常情况下两者一致，但两个真实（非合成）病态 mania 难度（各自压缩后 inflate 出
 *  约 23MB 几乎逐行重复的物件行）曾经出现"声明字节走到预算线之前，实际 inflate 已经产出了远超
 *  预算的字节"的情形，导致分块退化回一次不可中断的整档 inflate。按实际产出字节计预算不依赖 zip
 *  中央目录是否诚实。
 *
 *  这也是 2026-07 那次 OOM 事故（一个谱面集 7 个六万物件难度同时常驻）的另一半修法——见
 *  `DifficultyHandle.load` 的头注释，那一半管的是"常驻内存"，这一半管的是"解压本身别冻住主线程"。 */
export const LOAD_OSZ_CHUNK_BYTES = 1_000_000

/** 让出一次事件循环。优先用 `requestAnimationFrame`（浏览器里天然按渲染帧节奏让出），DOM 不存在
 *  时退回宏任务——`loadOsz`/`loadOszNarrow` 的单测直接在 Node 里跑（没有 DOM），这个回退分支正是
 *  为了让它们仍然可测：测试可以 monkey-patch 全局 `setTimeout` 来断言"确实让出过"。 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else setTimeout(resolve, 0)
  })
}

/** 星级计算的注入点——12 号票的 `DifficultyCalculator` 落地后，调用方传一个包着
 *  `calculate(beatmap, mode).starRating` 的闭包进来即可，本文件不 import 任何难度计算模块。
 *  允许同步或异步返回，允许抛错（调用方按"这个难度算不出星级，别把整包导入拖垮"处理，见
 *  `buildDifficultyMeta`）。 */
export type StarRatingCalculator = (beatmap: Beatmap) => number | Promise<number>

/**
 * 一份难度在"浏览/排序/列表"场景下需要的全部字段——不含 `hitObjects`。这是"常驻的是字节，延迟的
 * 是解析"这条设计的类型层保证：只要一个消费者只需要这些字段（选歌页列表、谱面库轻量索引镜像），
 * 它就永远不必持有一份完整解析出的 `Beatmap`。
 */
export interface DifficultyMeta {
  difficultyFilename: string
  title: string
  titleUnicode: string
  artist: string
  artistUnicode: string
  creator: string
  version: string
  tags: string[]
  /** 官方 `Metadata.Source`（`[Metadata]` Source 行）。34d 之前导入的旧记录没有此字段，读的一侧按空串处理（songSelectFilter.ts `sourceOf`）。 */
  source?: string
  /** 官方 `BeatmapInfo.BeatDivisor`（`[Editor]` BeatDivisor，默认 4）。`divisor` 关键字用。34d 之前的旧记录没有此字段。 */
  beatDivisor?: number
  /** mania 键数（官方 `ManiaBeatmapConverter.GetColumnCount` 无模组的值，本仓用 `totalColumnsFromCircleSize(cs)`）。非 mania 为 0。`keys` 关键字用。 */
  keyCount?: number
  /** mania 长条百分比（官方 `ManiaFilterCriteria.calculateLongNotePercentage`，`ManiaFilterCriteria.cs:122-128`：长条数 / max(1,总物件数) * 100）。非 mania 为 0。`ln` 关键字用。 */
  longNotePercent?: number
  mode: RulesetId
  cs: number
  ar: number
  od: number
  hp: number
  bpmMin: number
  bpmMax: number
  lengthMs: number
  /** `current` 计算器、无 mod 的星级，导入/首次浏览时急算一次。0 表示"还没有计算器可用"或
   *  "这份难度算星级时抛了错"（`buildDifficultyMeta` 会吞掉那个错误，见其注释），不代表真实
   *  0 星，消费方不应把它当作"已确认是 0 星"来展示。 */
  starRating: number
  hasStoryboard: boolean
  hasVideo: boolean
  audioFilename: string
  previewTime: number
  backgroundFile: string | null
  beatmapId: number
  /** 官方谱面集提交后嵌入文件的 ID；未提交/自制谱面固定是解析器的默认值 -1。存储层用它做
   *  "重导入是否算同一谱面集的新版本"判据，见 storage/import.ts。 */
  beatmapSetId: number
}

/**
 * 一份难度的惰性句柄。`meta` 立即可用（浏览/排序不需要解析整份谱面）；`load()` 才会真正解析出
 * 完整 `Beatmap`（含 `hitObjects`）。
 *
 * 2026-07 OOM 修法：`BeatmapArchive.difficulties` 如果直接映射到已解析完毕的 `Beatmap`，打开/浏览
 * 一个归档就会让**每一个**难度的 `hitObjects` 同时常驻——对一个动辄几万物件、七个难度的谱面集，这
 * 曾经直接 OOM。`load()` 让只需要列表/排序/筛选字段的调用方白拿 `meta`，只为它真正要展示/开始游玩
 * 的**那一个**难度付解析成本。
 *
 * 刻意不在这里做 memoization：每次调用 `load()` 都从归档里已经常驻的原始字节重新解析。需要结果活得
 * 比一次交互更久的调用方（当前选中的难度、正在游玩的那一局）自己持有返回的 `Beatmap`，就像持有其它
 * 任何状态一样——不缓存是本文件的责任边界，"要不要缓存、缓存多久"交给调用方决定。
 */
export interface DifficultyHandle {
  meta: DifficultyMeta
  load(): Promise<Beatmap>
}

/** 一份已加载的 .osz：每个文件的原始字节，按归档内相对路径为键。 */
export interface BeatmapArchive {
  files: Map<string, Uint8Array>
  /** 归档里找到的难度，文件名 -> 惰性句柄（见 `DifficultyHandle`）。每个句柄的 `meta` 已经解析
   *  完毕；调用 `.load()` 才能拿到完整 `Beatmap`。 */
  difficulties: Map<string, DifficultyHandle>
}

export interface LoadOszOptions {
  calculateStarRating?: StarRatingCalculator
  /** 导入路径置真：归档里有名字只差大小写的条目就拒绝（`loadOszNarrow`，见 `assertNoCaseOnlyDuplicates`）。读已入库归档的路径不设。 */
  rejectCaseOnlyDuplicates?: boolean
}

/**
 * `unzipSync(data)` 的分块、让出主线程版本——产出与一次性 `unzipSync(data, {filter})` 完全相同的
 * 文件集合，只是分摊到多个事件循环回合上。`shouldInclude` 缺省选中所有 entry（`loadOsz` 的用法）；
 * `loadOszNarrow` 的两遍窄解压各传一个更窄的判据，让"只解压一部分 entry"与"大 entry 也不会阻塞
 * 主线程"这两件事互不冲突——窄解压过去的实现里这一步是一次不分块的 `unzipSync` 调用，对绝大多数
 * 归档没问题，但 `LOAD_OSZ_CHUNK_BYTES` 文档里提到的两个真实病态 mania 难度（各 ~23MB）恰恰会落在
 * 这条"只解压 .osu"的窄路径里，不该只有 `loadOsz` 那条路径有让出保护。
 */
function unzipChunked(data: Uint8Array, selector: EntrySelector = { kind: 'all' }): Promise<Record<string, Uint8Array>> {
  // 124 / F-01：有 Worker 时整个解压在后台线程上做（`oszOffThread.ts`），主线程不 inflate 任何字节；下面的分块让出只是没有 Worker 时（Node 单测）的同线程做法。
  return unzipOffThread(data, selector, () => unzipChunkedInThread(data, (name) => selectorMatches(selector, name)))
}

async function unzipChunkedInThread(data: Uint8Array, shouldInclude: (name: string) => boolean): Promise<Record<string, Uint8Array>> {
  // 先枚举匹配 entry 的名字、不 inflate 任何字节——filter 回调对每个中央目录条目都会触发一次，
  // 只在这里记录名字、永远返回 false，就意味着这一遍不产出任何字节。
  const entryNames: string[] = []
  unzipSync(data, {
    filter: (file) => {
      if (shouldInclude(file.name)) {
        assertEntrySizeAllowed(file.name, file.originalSize) // 200 MiB 上限：还没 inflate 就拒绝（官方 `ZipArchiveReader.cs:36,58-60`）
        entryNames.push(file.name)
      }
      return false
    },
  })

  const out: Record<string, Uint8Array> = {}
  let producedSinceYield = 0

  for (const name of entryNames) {
    const part = unzipSync(data, { filter: (file) => file.name === name })
    Object.assign(out, part)
    producedSinceYield += part[name]?.length ?? 0
    if (producedSinceYield >= LOAD_OSZ_CHUNK_BYTES) {
      producedSinceYield = 0
      await yieldToEventLoop()
    }
  }

  return out
}

function timingBpms(beatmap: Beatmap): number[] {
  // `beatmap.timingPoints` 本身就已经只是"真正定义 BPM"的那一批（`ControlPointInfo.timingPoints`
  // 与承载 SV 的 `difficultyPoints` 是分开两个集合，见 controlPoints.ts），不需要再筛一次
  // "uninherited"——只需要防守 beatLength 非正的病态数据，避免除出 Infinity/负 BPM。
  return beatmap.timingPoints.filter((tp) => tp.beatLength > 0).map((tp) => 60000 / tp.beatLength)
}

/**
 * 谱面长度（毫秒）：首个物件的起点到**所有**物件结束时刻的最大值。对齐官方
 * `IBeatmap.CalculatePlayableLength` / `CalculatePlayableBounds`（`osu.Game/Beatmaps/IBeatmap.cs:189-205`）：
 * `lastObjectTime = objects.Max(o => o.GetEndTime())`、`firstObjectTime = objects.First().StartTime`。
 * 最后一个物件不一定是最晚结束的（滑条的结束在它的起点之后；mania 长条、转盘同理），所以不能只看它。
 * 滑条的结束时刻用共享的 `buildSliderModel`（与 `screens/songSelectDetails.ts` 的 `objectEnd` 同一契约），不另写公式。
 */
function estimateLengthMs(beatmap: Beatmap): number {
  const objects = beatmap.hitObjects
  if (objects.length === 0) return 0
  let latestEnd = -Infinity
  for (const object of objects) {
    const end = objectEndTimeMs(beatmap, object)
    if (end > latestEnd) latestEnd = end
  }
  return Math.max(0, latestEnd - objects[0].time)
}

function objectEndTimeMs(beatmap: Beatmap, object: HitObject): number {
  if (object.kind === 'spinner' || object.kind === 'maniaHold') return object.endTime
  if (object.kind === 'slider') return buildSliderModel(beatmap, object).endTime
  return object.time
}

/**
 * mania 长条百分比（官方 `ManiaFilterCriteria.calculateLongNotePercentage`，`ManiaFilterCriteria.cs:122-128`）：
 * `EndTimeObjectCount / max(1, TotalObjectCount) * 100`。`EndTimeObjectCount` 即官方 `IHasDuration` 物件数
 * （`BeatmapInfoExtensions.cs:22`），mania 谱面里只有长条（maniaHold）实现它。
 */
function longNotePercentOf(beatmap: Beatmap): number {
  const holdNotes = beatmap.hitObjects.filter((object) => object.kind === 'maniaHold').length
  const totalNotes = Math.max(1, beatmap.hitObjects.length)
  return (holdNotes / totalNotes) * 100
}

/** 从一份已解析的 `Beatmap` 建出 `DifficultyMeta`——`loadOsz`/`loadOszNarrow` 共用的唯一一处。
 *  在调用方那个"beatmap 局部变量仍在作用域内"的一次循环迭代里同步调用（`calculateStarRating` 除外
 *  的部分都是同步的），调用方随后必须让 `beatmap` 出作用域（见 `loadOsz` 循环里的说明）——这正是
 *  "同一时刻只有一个难度的 hitObjects 常驻"这条保证的落地方式。 */
async function buildDifficultyMeta(
  name: string,
  beatmap: Beatmap,
  hasMainOsb: () => boolean,
  calculateStarRating?: StarRatingCalculator,
): Promise<DifficultyMeta> {
  let starRating = 0
  if (calculateStarRating) {
    try {
      starRating = await calculateStarRating(beatmap)
    } catch (error) {
      // 一个病态谱面让计算器抛错，不能拖垮整包导入——0 只是排序时排在最前，和归档实现历来的行为
      // 一致，不代表"已确认零星"（见 DifficultyMeta.starRating 的文档）。
      // 34b 修复轮：这条 catch 与调用方（SongSelect.svelte 的 `calculateStarRating`）通常是同一次
      // 失败的两层防线——正常情况下调用方已经把错误吞成 0（不会抛到这里），这里再吞一次是防御性的
      // "调用方万一没兜住"兜底，加诊断信息的成本很低，同样不改变返回值。
      console.warn(`[buildDifficultyMeta] calculateStarRating threw, falling back to 0 (difficulty file: ${name}):`, error)
    }
  }
  return metaOf(name, beatmap, hasMainOsb, starRating)
}

/** `buildDifficultyMeta` 的同步部分：字段全部取自已解析的谱面，星级由调用方给。 */
function metaOf(name: string, beatmap: Beatmap, hasMainOsb: () => boolean, starRating: number): DifficultyMeta {
  const bpms = timingBpms(beatmap)
  return {
    difficultyFilename: name,
    title: beatmap.metadata.title,
    titleUnicode: beatmap.metadata.titleUnicode,
    artist: beatmap.metadata.artist,
    artistUnicode: beatmap.metadata.artistUnicode,
    creator: beatmap.metadata.creator,
    version: beatmap.metadata.version,
    tags: beatmap.metadata.tags,
    source: beatmap.metadata.source,
    beatDivisor: beatmap.editor.beatDivisor,
    keyCount: beatmap.general.mode === 'mania' ? totalColumnsFromCircleSize(beatmap.difficulty.circleSize) : 0,
    longNotePercent: beatmap.general.mode === 'mania' ? longNotePercentOf(beatmap) : 0,
    mode: beatmap.general.mode,
    cs: beatmap.difficulty.circleSize,
    ar: beatmap.difficulty.approachRate,
    od: beatmap.difficulty.overallDifficulty,
    hp: beatmap.difficulty.hpDrainRate,
    bpmMin: bpms.length ? Math.round(Math.min(...bpms)) : 0,
    bpmMax: bpms.length ? Math.round(Math.max(...bpms)) : 0,
    lengthMs: estimateLengthMs(beatmap),
    starRating,
    // 36 号票追加：`.osb` 只覆盖"有配套 .osb 文件"，漏了 `.osu` 自己 [Events] 段里的内联
    // storyboard 命令（`beatmap.hasInlineStoryboard`，见 `beatmap/types.ts`/`beatmap/parser.ts`）。
    // 85：「有配套 .osb」与游玩同一口径——只认主故事板文件名的那一份（`hasMainOsbOf`）。
    hasStoryboard: beatmap.hasInlineStoryboard || hasMainOsb(),
    hasVideo: !!beatmap.videoFile,
    audioFilename: beatmap.general.audioFilename,
    previewTime: beatmap.general.previewTime,
    backgroundFile: beatmap.backgroundFile,
    beatmapId: beatmap.metadata.beatmapId,
    beatmapSetId: beatmap.metadata.beatmapSetId,
  }
}

/**
 * 85：这一集「有没有会真被游玩读到的独立 .osb」，与游玩同一口径（`Gameplay.svelte` 的 48t：元数据取集内第一个难度，
 * `pickMainStoryboardFile`；官方 `WorkingBeatmapCache.cs:306-312`、`:354-361`）。官方的 `HasStoryboard` 只是联网 API 字段
 * （`APIBeatmapSet.cs:50`），本地没有对应判定，所以本仓自定为「游玩时确实有故事板」。
 * 返回记忆化的惰性函数：归档里没有任何 `.osb` 时一次都不解析；有时才解析集内第一份 `.osu`（惰性路径下这一步只在第一次有人读 `meta` 时发生，
 * 不为它提前解析整集）。第一份解析失败时按空谱面取元数据，匹配不上就是「没有」。
 */
function hasMainOsbOf(files: Map<string, Uint8Array>): () => boolean {
  let cached: boolean | null = null
  return () => {
    if (cached !== null) return cached
    const names = [...files.keys()]
    const firstOsu = names.find((n) => n.toLowerCase().endsWith('.osu'))
    if (firstOsu === undefined || !names.some((n) => n.toLowerCase().endsWith('.osb'))) return (cached = false)
    let first: Beatmap
    try {
      first = parseBeatmap(new TextDecoder('utf-8').decode(files.get(firstOsu) ?? new Uint8Array(0)))
    } catch {
      first = parseBeatmap('')
    }
    cached = pickMainStoryboardFile(names, {
      artist: first.metadata.artist,
      title: first.metadata.title,
      creator: first.metadata.creator,
      audioFilename: first.general.audioFilename,
    }) !== null
    return cached
  }
}

/** 某个 `DifficultyHandle.load()` 背后的无状态重新解析——从归档里已经常驻的原始字节重新
 *  `parseBeatmap`。刻意不 memoize，见 `DifficultyHandle` 的文档。 */
function reparseOne(files: Map<string, Uint8Array>, name: string): () => Promise<Beatmap> {
  return async () => {
    const bytes = files.get(name)
    if (!bytes) throw new Error(`osz: ${name} is no longer present in this archive`)
    // 124 / F-01：解析在后台线程上做（官方 `WorkingBeatmap.cs:228-253`）。没有 Worker 时同线程解析：解析本身可能很重（见 LOAD_OSZ_CHUNK_BYTES 的文档），
    // 解析前先让出一次，给调用方的加载态 UI 一个绘制机会。
    return parseOsuOffThread(bytes, async () => {
      await yieldToEventLoop()
      return parseBeatmap(new TextDecoder('utf-8').decode(bytes))
    })
  }
}

/**
 * 不急着解析的难度句柄（124 / F-01）：`load()` 照常；`meta` 第一次被读时才在当前线程解析这一份（星级留 0），之后复用。
 * 游玩、试听、看回放只读 `load()`，从不读 `meta`；读 `meta` 的只有游玩屏挑主故事板文件（集内第一份难度的艺术家 / 标题 / 谱师 / 音频名，`Gameplay.svelte`）。
 * 解析失败时 `meta` 取空谱面的默认值，不抛：读它的一侧只拿它去匹配文件名，匹配不上就是「没有主故事板」。
 */
function lazyHandle(files: Map<string, Uint8Array>, name: string, hasMainOsb: () => boolean): DifficultyHandle {
  let meta: DifficultyMeta | null = null
  return {
    get meta(): DifficultyMeta {
      if (meta) return meta
      let beatmap: Beatmap
      try {
        beatmap = parseBeatmap(new TextDecoder('utf-8').decode(files.get(name) ?? new Uint8Array(0)))
      } catch (err) {
        console.warn(`osz: failed to parse ${name}`, err)
        beatmap = parseBeatmap('')
      }
      meta = metaOf(name, beatmap, hasMainOsb, 0)
      return meta
    },
    load: reparseOne(files, name),
  }
}

function lazyArchive(files: Map<string, Uint8Array>, hasMainOsb: () => boolean): BeatmapArchive {
  const difficulties = new Map<string, DifficultyHandle>()
  for (const name of files.keys()) {
    if (name.toLowerCase().endsWith('.osu')) difficulties.set(name, lazyHandle(files, name, hasMainOsb))
  }
  return { files, difficulties }
}

/** 完整解压一份 .osz：每个文件的原始字节都进 `files`（游玩前必须这样——渲染需要背景/视频/
 *  storyboard 贴图，音效需要谱面自带采样）。大包场景下，分块 + 按实际产出字节让出（见
 *  `LOAD_OSZ_CHUNK_BYTES`）避免这一步冻住主线程。 */
export async function loadOsz(fileData: ArrayBuffer, options: LoadOszOptions = {}): Promise<BeatmapArchive> {
  const files = await unzipOsz(fileData, { kind: 'all' })

  // 124 / F-01：调用方不要星级时（游玩、试听、看回放，现有的全部调用方），不逐个解析难度：集里一份 24 MB 的难度曾让选中同集任何一份难度都冻住 1.4–2.4 s。
  // 官方只解析被选中的那一份（`WorkingBeatmap.cs:228-253`）。要星级的调用方仍然逐个解析，走下面的老路径。
  if (!options.calculateStarRating) return archiveFromFiles(files, true)
  const hasMainOsb = hasMainOsbOf(files)

  const difficulties = new Map<string, DifficultyHandle>()
  const decoder = new TextDecoder('utf-8')
  for (const [name, bytes] of files) {
    if (!name.toLowerCase().endsWith('.osu')) continue
    try {
      // `beatmap` 只在这一次循环迭代里存活——它的 meta 在这里同步提取完，随后存进 handle 的
      // `load` 闭包只捕获 `files`/`name`，从不捕获这个 `beatmap`，所以下一次循环开始前它就已经
      // 可以被回收。这正是"同一时刻只有一个难度的 hitObjects 常驻"的实际落地，不是靠约定，是靠
      // 闭包捕获了什么。
      const beatmap = parseBeatmap(decoder.decode(bytes))
      const meta = await buildDifficultyMeta(name, beatmap, hasMainOsb, options.calculateStarRating)
      difficulties.set(name, { meta, load: reparseOne(files, name) })
    } catch (err) {
      // 一个难度解析失败不能拖垮整包导入——见 CLAUDE.md 记录的"总函数"要求；parseBeatmap 自身
      // 已经很少抛错，这里的 try/catch 是最后一道防线（比如非法 UTF-8 字节序列）。
      console.warn(`osz: failed to parse ${name}`, err)
    }
    // 单个难度物件数很大时，光是这一次 parseBeatmap 调用本身就可能占大半秒——按难度数（而不是
    // 按字节预算）让出一次，避免多难度谱面集把这些时间连成一整段不可中断的阻塞。
    await yieldToEventLoop()
  }

  return { files, difficulties }
}

/**
 * 只解出点名的几个文件（124 / F-01）：点唱机试听只要音频与这一份难度（拿控制点），不该为它解出视频、故事板素材和别的难度。
 * 名字按 `getArchiveFile` 的规则比较（忽略大小写与斜杠方向）。结果与 `loadOsz` 同形：`files` 里只有点名且存在的文件，`difficulties` 是其中的 `.osu`（惰性句柄）。
 */
export async function loadOszEntries(fileData: ArrayBuffer, names: readonly string[]): Promise<BeatmapArchive> {
  return archiveFromFiles(await unzipOsz(fileData, { kind: 'names', names: names.map(normalizeArchiveName) }), false)
}

/** 解出 `selector` 选中的条目（有 Worker 时在后台线程上），以归档内的原名为键。152：选歌页的归档缓存分两次解（试听一次、开局补解一次）时直接用它。 */
export async function unzipOsz(fileData: ArrayBuffer, selector: EntrySelector): Promise<Map<string, Uint8Array>> {
  return new Map<string, Uint8Array>(Object.entries(await unzipChunked(new Uint8Array(fileData), selector)))
}

/**
 * 已解出的文件 → 归档（难度是惰性句柄，同 `loadOsz` 不要星级时）。`whole`：`files` 是不是整份归档——只有整份才看得出有没有主故事板；
 * 只解出一部分时（试听）按「没有」，同 `loadOszEntries`。
 */
export function archiveFromFiles(files: Map<string, Uint8Array>, whole: boolean): BeatmapArchive {
  return lazyArchive(files, whole ? hasMainOsbOf(files) : () => false)
}

/**
 * 窄解压：只用于浏览（选歌页列表/星级排序），不用于真正开始游玩。只解压：
 *   - `.osu` 难度文件本身（每个难度仍然完整解析，星级/BPM/时长这些字段都准）；
 *   - `.osb` storyboard 文件（用于 `hasStoryboard` 标记，只认主故事板文件名那一份，文本体积很小）；
 *   - 被至少一个难度引用到的背景图与音频文件；
 * 视频与 storyboard 贴图/动画素材**根本不解压**——它们往往是整份归档里最重的部分，浏览列表不需要
 * 它们，真正进入游玩时会走 `loadOsz` 的完整解压。fflate 的逐 entry `filter` 保证被跳过的条目从未
 * 被 inflate 过（不是"inflate 完再丢弃"）。
 *
 * 需要两遍扫描中央目录（filter 检查本身不 inflate 任何内容，很便宜）：背景/音频引用集合只有解析完
 * 所有 `.osu` 之后才知道。
 */
export async function loadOszNarrow(fileData: ArrayBuffer, options: LoadOszOptions = {}): Promise<BeatmapArchive> {
  const data = new Uint8Array(fileData)
  // 导入防御（ppy/osu PR 38792）：文件名只差大小写的归档拒绝导入。只在导入路径查（`rejectCaseOnlyDuplicates`），已入库的旧归档照常读。
  if (options.rejectCaseOnlyDuplicates === true) assertNoCaseOnlyDuplicates(data)

  // 第一遍——只解压 .osu（与 .osb，体积很小），保证每个难度都能完整解析。走 unzipChunked 而不是
  // 一次性 unzipSync：.osu 本身通常很小，但 LOAD_OSZ_CHUNK_BYTES 文档里记录的两个真实病态 mania
  // 难度（各 ~23MB）恰好会落在这一遍里，窄解压不该因为"只解压一小部分文件"就被认为不需要分块。
  const osuUnzipped = await unzipChunked(data, { kind: 'extensions', extensions: ['.osu', '.osb'] })

  const files = new Map<string, Uint8Array>(Object.entries(osuUnzipped))
  const hasMainOsb = hasMainOsbOf(files)
  const difficulties = new Map<string, DifficultyHandle>()
  const decoder = new TextDecoder('utf-8')
  const referenced = new Set<string>()
  for (const [name, bytes] of files) {
    if (!name.toLowerCase().endsWith('.osu')) continue
    try {
      // 与 loadOsz 相同的作用域纪律：beatmap 只在这一次迭代里存活。
      const beatmap = parseBeatmap(decoder.decode(bytes))
      const meta = await buildDifficultyMeta(name, beatmap, hasMainOsb, options.calculateStarRating)
      difficulties.set(name, { meta, load: reparseOne(files, name) })
      if (beatmap.backgroundFile) referenced.add(normalizeArchiveName(beatmap.backgroundFile))
      if (beatmap.general.audioFilename) referenced.add(normalizeArchiveName(beatmap.general.audioFilename))
      // 刻意不加 beatmap.videoFile——不解压视频正是这个函数存在的意义。
    } catch (err) {
      console.warn(`osz: failed to parse ${name}`, err)
    }
    await yieldToEventLoop()
  }

  // 第二遍——只解压被引用到的背景/音频资源（跳过视频与 storyboard 贴图素材），同样走分块。
  if (referenced.size > 0) {
    const assetUnzipped = await unzipChunked(data, { kind: 'names', names: [...referenced] })
    for (const [name, bytes] of Object.entries(assetUnzipped)) files.set(name, bytes)
  }

  return { files, difficulties }
}

/**
 * 只取**一个**难度：从归档里挑出名字（忽略大小写与斜杠方向，同 `getArchiveFile`）等于
 * `difficultyFilename` 的那一个 `.osu` 条目解压并解析，其余条目——包括同一份归档里另外几个
 * `.osu`、以及音频/背景等资源——一个字节都不 inflate。找不到该难度时返回 `null`。
 *
 * 43d R6a（第 11 条）：选歌页详情区此前对每次选中都调 `loadOszNarrow`，那会把整份归档里
 * **每一个** `.osu` 都解析一遍（外加解压全部被引用的背景与音频）——而详情只描述当前选中的
 * 那一个难度，多出来的解析既有代价又没有任何消费方。这里复用 `unzipChunked`（同样分块 +
 * 让出，窄路径也有 `LOAD_OSZ_CHUNK_BYTES` 的保护）而不是 `unzipSync`。
 *
 * 与 `DifficultyHandle.load()` 一样**刻意不 memoize**：调用方需要结果活得更久就自己持有。
 */
export async function loadOszDifficulty(fileData: ArrayBuffer, difficultyFilename: string): Promise<Beatmap | null> {
  const data = new Uint8Array(fileData)
  // 124 / F-01：解压与解析一起在后台线程上做，只有解析结果回到主线程。
  return parseEntryOffThread(data, difficultyFilename, async () => {
    const target = normalizeArchiveName(difficultyFilename)
    const unzipped = await unzipChunkedInThread(data, (name) => normalizeArchiveName(name) === target)
    const entry = Object.entries(unzipped)[0]
    if (!entry) return null
    await yieldToEventLoop()
    return parseBeatmap(new TextDecoder('utf-8').decode(entry[1]))
  })
}

/** 按归档内相对路径查找一个文件的原始字节，忽略大小写与斜杠方向差异（引用它的 .osu 字段与实际
 *  归档条目名有时大小写或分隔符不一致）。 */
export function getArchiveFile(archive: BeatmapArchive, filename: string): Uint8Array | undefined {
  const normalized = normalizeArchiveName(filename)
  for (const [name, bytes] of archive.files) {
    if (normalizeArchiveName(name) === normalized) return bytes
  }
  return undefined
}
