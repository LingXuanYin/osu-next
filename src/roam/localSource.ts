// #199 漫游的本地谱面来源：把本地谱面库的索引（`storage/library.ts` 的 meta）转成漫游的候选集合，按调谐里的来源档（在线 / 混合 / 仅本地）与镜像的候选合起来。
// 纯逻辑：不读存储、不联网；装配在 `appRoam.ts`（读库、订库的变化）。官方没有漫游，有意偏离官方，见 #87。
//
// 本地集合按在线集合号认（`.osu` 里的 `BeatmapSetID` / `BeatmapID`）：漫游的会话、电台、缓存、历史、开局都按在线号走（`setIdForOnline` 先认库），
// 所以没提交过的自制谱（集合号 -1）不进漫游。没有在线的状态与年份，`filter.ts` 对 `local` 集合不筛这两项；星级、时长、标签照常。

import type { RulesetId } from '../beatmap/types.ts'
import type { CandidatePool, WaterResult } from './pool.ts'
import type { RoamCard, RoamDifficulty, RoamSet, RoamSource } from './types.ts'

/** 库里一份难度的索引里漫游要用的字段（`StoredDifficultyMeta` 的子集）。 */
export interface LocalDifficultyMeta {
  readonly beatmapId: number
  readonly beatmapSetId: number
  readonly mode: RulesetId
  readonly version: string
  readonly title: string
  readonly titleUnicode: string
  readonly artist: string
  readonly artistUnicode: string
  readonly creator: string
  readonly tags: readonly string[]
  readonly starRating: number
  readonly lengthMs: number
  readonly bpmMin: number
  readonly bpmMax: number
  readonly keyCount?: number
  readonly longNotePercent?: number
  readonly cs: number
  readonly ar: number
  readonly od: number
  readonly hp: number
  readonly hasVideo: boolean
  readonly beatmapMd5: string
}

export interface LocalSetMeta {
  readonly sets: readonly LocalDifficultyMeta[]
}

/** mania 的长条占比落到 `RoamDifficulty` 的圆圈 / 滑条数上（`filter.ts` 的 `lnRatio` = 滑条 / 总数）：按千分之一取整，只为占比，不是真实物件数；其余模式两个都是 0（不显示长条占比）。 */
function objectCounts(d: LocalDifficultyMeta): { circles: number; sliders: number } {
  if (d.mode !== 'mania') return { circles: 0, sliders: 0 }
  const ln = Math.round(Math.min(100, Math.max(0, d.longNotePercent ?? 0)) * 10)
  return { circles: 1000 - ln, sliders: ln }
}

function difficultyOf(d: LocalDifficultyMeta): RoamDifficulty {
  return {
    beatmapId: d.beatmapId,
    mode: d.mode,
    version: d.version,
    stars: d.starRating,
    lengthSec: d.lengthMs / 1000,
    // 库里只有 BPM 的上下限（官方显示的是最常见的那个，索引里没存）：取上限。
    bpm: d.bpmMax,
    keys: d.mode === 'mania' ? (d.keyCount ?? Math.round(d.cs)) : 0,
    ...objectCounts(d),
    md5: d.beatmapMd5,
    cs: d.cs,
    ar: d.ar,
    od: d.od,
    hp: d.hp,
  }
}

/**
 * 库里的集合 → 漫游的候选集合。只收有在线集合号的集合（取集里第一个正的 `beatmapSetId`），集里只收有在线难度号的难度；同一个在线集合号在库里有两份时只取先出现的。
 * 状态填 `ranked`、年份 `null`：本地没有这两项，`local` 标记让过滤跳过它们（状态只是占位，界面要标来源时读 `local`）。
 */
export function localRoamSets(metas: readonly LocalSetMeta[]): RoamSet[] {
  const out: RoamSet[] = []
  const seen = new Set<number>()
  for (const meta of metas) {
    const setId = meta.sets.find((d) => d.beatmapSetId > 0)?.beatmapSetId
    if (setId === undefined || seen.has(setId)) continue
    const diffs = meta.sets.filter((d) => d.beatmapId > 0 && d.beatmapSetId === setId)
    const first = diffs[0]
    if (first === undefined) continue
    seen.add(setId)
    out.push({
      setId,
      title: first.title,
      titleUnicode: first.titleUnicode,
      artist: first.artist,
      artistUnicode: first.artistUnicode,
      creator: first.creator,
      status: 'ranked',
      year: null,
      tags: first.tags,
      hasVideo: diffs.some((d) => d.hasVideo),
      coverUrl: '',
      previewUrl: '',
      difficulties: diffs.map(difficultyOf),
      local: true,
    })
  }
  return out
}

/** 按来源档合起候选：在线只要镜像的；仅本地只要库的；混合是镜像的加上镜像里没有的库集合（同一个集合号镜像那份元数据更全，留它）。 */
export function combineRoamSources(online: readonly RoamSet[], local: readonly RoamSet[], source: RoamSource): readonly RoamSet[] {
  if (source === 'online') return online
  if (source === 'local') return local
  const known = new Set(online.map((s) => s.setId))
  return [...online, ...local.filter((s) => !known.has(s.setId))]
}

/** 换了来源档之后，列表里的这张卡还能不能留：仅本地只留库里有的；在线不留本地转出来的卡（它们没有在线的状态与封面）；混合都留。 */
export function cardFitsSource(card: RoamCard, source: RoamSource, inLibrary: (onlineSetId: number) => boolean): boolean {
  if (source === 'local') return inLibrary(card.set.setId)
  if (source === 'online') return card.set.local !== true
  return true
}

/** 排序时算「库里已有、垫底」的集合：只有在线档这样（现状）；混合与仅本地里库里的集合就是候选本身，不垫底。 */
export function spentSetIdsFor(source: RoamSource, localSetIds: ReadonlySet<number>): ReadonlySet<number> {
  return source === 'online' ? localSetIds : EMPTY
}
const EMPTY: ReadonlySet<number> = new Set()

// ---- 按来源档给候选的池 --------------------------------------------------------------------------------------------------------

export interface SourcedPoolDeps {
  /** 镜像那一边的池（`pool.ts`）。 */
  readonly raw: CandidatePool
  /** 此刻的来源档（现读设置）。 */
  source(): RoamSource
  /** 读谱面库、转成候选（`localRoamSets`）。读失败时抛出。 */
  loadLocal(): Promise<readonly RoamSet[]>
  /** 还没给过玩家的达标候选数、水位（同 `pool.ts`）：仅本地档按它们给补水结果。 */
  freshQualified(): number
  waterLevel(): number
}

export interface SourcedPool extends CandidatePool {
  /** 调谐里换了来源档：清掉镜像池的放弃冷却；换到仅本地时，在途的镜像补给中止（不再翻页、不再发请求），那一轮按本地的结果收尾。 */
  sourceChanged(source: RoamSource): void
  /** 最近一次读到的本地候选。 */
  localSets(): readonly RoamSet[]
}

/**
 * 按来源档给候选的池：在线只向镜像要水；仅本地每次补水重读谱面库、不碰镜像，水位够了 `full`、不够 `exhausted`（库就这么多，不会再长）；
 * 混合先读库再向镜像要水（镜像翻页期间库的已经在候选里）。
 */
export function createSourcedPool(deps: SourcedPoolDeps): SourcedPool {
  let local: readonly RoamSet[] = []
  /** 换到仅本地时中止在途的镜像补给。 */
  let supply = new AbortController()
  const refresh = async (): Promise<void> => {
    local = await deps.loadLocal()
  }
  const localWater = (): WaterResult => (deps.freshQualified() >= deps.waterLevel() ? 'full' : 'exhausted')

  return {
    sets: () => combineRoamSources(deps.raw.sets(), local, deps.source()),
    pagesUsed: () => deps.raw.pagesUsed(),
    rearm: () => deps.raw.rearm(),
    localSets: () => local,
    async ensureWater(signal) {
      if (deps.source() !== 'local') {
        if (deps.source() === 'mixed') await refresh()
        const switched = supply.signal
        try {
          const status = await deps.raw.ensureWater(signal === undefined ? switched : AbortSignal.any([signal, switched]))
          if (deps.source() !== 'local') {
            if (deps.source() === 'mixed') await refresh()
            return status
          }
        } catch (error) {
          // 只有「换到仅本地」这一种中止在这里接住：这一轮改按本地收尾（下面）。调用方自己的中止（离开漫游）与搜索失败照旧抛出。
          if (!switched.aborted || signal?.aborted === true) throw error
        }
      }
      await refresh()
      return localWater()
    },
    sourceChanged(source) {
      deps.raw.rearm()
      if (source !== 'local') return
      supply.abort()
      supply = new AbortController()
    },
  }
}
