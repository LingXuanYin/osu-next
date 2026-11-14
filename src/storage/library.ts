// 谱面库持久化层：原始 .osz 字节（raw）+ 轻量索引镜像（meta）。两者是独立的 IndexedDB store
// （CLAUDE.md 记录的既有事实——"7 个 store 各自是一个独立的 IndexedDB 数据库，跨 store 的写入不可能
// 是原子的"），写 raw 与写 meta 之间如果中途失败（标签页关闭、崩溃），两个 store 就会漂移。
// `reconcileLibrary` 是这条边的自愈机制：以 raw（原始字节，权威）为准，缺失或版本过期的 meta 从归档重建，
// 多余的 meta（raw 已经没有对应条目）被清理。

import type { KvStore } from './kvStore.ts'
import { createIdbStore } from './kvStore.ts'
import type { BeatmapArchive, DifficultyMeta, StarRatingCalculator } from '../beatmap/osz.ts'
import { loadOszNarrow } from '../beatmap/osz.ts'
import { computeBeatmapMd5 } from '../beatmap/beatmapHash.ts'
import { computeSetContentHash } from './setContentHash.ts'

/** 每份难度 meta 的版本号（`StoredDifficultyMeta.metaVersion`）。派生出来的字段算法变了（谱面长度的官方口径、
 *  官方关键字要的新字段……）就把它加一。启动对账时，一组里任何一份缺版本号或低于它，整组从 raw 重建——
 *  思路照官方 `osu.Game/Database/BackgroundDataStoreProcessor.cs:116-143`：ruleset 记下的难度算法版本低于当前就重算。 */
export const STORED_META_VERSION = 1

export interface StoredDifficultyMeta extends DifficultyMeta {
  beatmapMd5: string
  /** 写入时的 `STORED_META_VERSION`。旧记录没有这个字段，对账时按过期处理（见 `isStale`）。 */
  metaVersion?: number
}

export interface StoredBeatmapSet {
  id: string
  addedAt: number
  filename: string
  /** 原始 .osz 字节，原封不动、从未被重新打包过——见 beatmap/osz.ts 头注释里"窄/宽解压"的区分，
   *  这里存的是解压之前的整份归档。 */
  data: ArrayBuffer
}

export interface StoredBeatmapSetMeta {
  id: string
  addedAt: number
  filename: string
  /** 整份集合的内容去重键，见 setContentHash.ts；import.ts 用它判断"是不是完全没变过的重复导入"。 */
  contentHash: string
  sets: StoredDifficultyMeta[]
}

export interface LibraryStore {
  raw: KvStore<StoredBeatmapSet>
  meta: KvStore<StoredBeatmapSetMeta>
}

export function createLibraryStore(
  raw: KvStore<StoredBeatmapSet>,
  meta: KvStore<StoredBeatmapSetMeta>,
): LibraryStore {
  return { raw, meta }
}

/** 生产环境单例——真正落 IndexedDB。测试不复用它：各测试文件用内存 `KvStore` 自己搭一个
 *  `LibraryStore` 传给 `createLibraryStore`，两边永远不会通过同一份持久化状态互相污染。 */
export const library: LibraryStore = createLibraryStore(
  createIdbStore<StoredBeatmapSet>('osu-web-library', 'beatmapsets'),
  createIdbStore<StoredBeatmapSetMeta>('osu-web-library-meta', 'meta'),
)

/** 从一份归档（导入时或自愈重建时通常是 `loadOszNarrow` 的窄归档，足够了——两条路径都只需要
 *  `DifficultyMeta` 已经涵盖的字段 + 每个难度的 .osu 原始字节）建出这个谱面集在存储层的完整
 *  meta 列表。是 import.ts 与 `reconcileLibrary` 共用的唯一一处，保证两条路径算出的字段完全一致，
 *  不会出现"正常导入产出的 meta"和"自愈重建出的 meta"字段不对齐的情况。 */
export function buildStoredDifficultyMetas(archive: BeatmapArchive): StoredDifficultyMeta[] {
  return [...archive.difficulties.entries()].map(([filename, handle]) => ({
    ...handle.meta,
    beatmapMd5: computeBeatmapMd5(archive, filename) ?? '',
    metaVersion: STORED_META_VERSION,
  }))
}

/** 一组里任何一份缺版本号（按 0 处理）或版本低于 `STORED_META_VERSION`，整组过期。 */
function isStale(set: StoredBeatmapSetMeta): boolean {
  return set.sets.some((d) => (d.metaVersion ?? 0) < STORED_META_VERSION)
}

export interface ReconcileResult {
  /** meta 缺失或已过期，从 raw 的原始字节重建成功的 id。 */
  rebuilt: string[]
  /** meta 存在但 raw 里已经没有对应条目、被清理掉的孤儿索引 id。 */
  pruned: string[]
  /** meta 缺失或已过期、但从 raw 重建失败（该条目的原始字节本身已经损坏/不是合法 zip）的 id——保持
   *  "有 raw 没 meta"的状态（过期的则保留旧记录），下次 reconcile 还会再尝试，不会被静默丢弃。 */
  failed: string[]
}

/**
 * 自愈：以 `store.raw`（原始字节）为权威，把 `store.meta`（轻量索引镜像）拉回一致状态。
 *
 * 两个 store 是独立的 IndexedDB 数据库，`importOszFiles` 先写 raw 再写 meta（见 import.ts）——
 * 中途失败会留下"有 raw 没 meta"或反过来的记录。调用方（典型地是选歌页挂载时）应该在真正读 meta
 * 之前跑一次这个函数，而不是假设两个 store 永远同步；不调用也不会导致数据丢失（raw 始终是权威），
 * 只是漂移期间浏览列表可能缺项或多出无法定位到归档的孤儿索引。
 */
export async function reconcileLibrary(
  store: LibraryStore,
  calculateStarRating?: StarRatingCalculator,
): Promise<ReconcileResult> {
  // 先取 meta 快照，再取 raw 键集合（49t）：导入是「先写 raw、再写 meta」，两次读之间若有一次导入，
  // 倒过来读会让刚写下的 meta 在旧的 raw 键集合里缺席、被当孤儿清掉。这样孤儿只可能是「读 meta 时已存在、
  // 读 raw 时 raw 已经没有」的条目，删除谱面集（先删 raw、后删 meta）留下的孤儿照常清。
  const metaEntries = await store.meta.values()
  const rawIds = new Set(await store.raw.keys())
  const metaIds = new Set(metaEntries.map((m) => m.id))
  const staleIds = new Set(metaEntries.filter(isStale).map((m) => m.id))

  const rebuilt: string[] = []
  const pruned: string[] = []
  const failed: string[] = []

  // 多余：meta 有、raw 没有——raw 是权威，孤儿索引直接清掉。
  for (const m of metaEntries) {
    if (!rawIds.has(m.id)) {
      await store.meta.del(m.id)
      pruned.push(m.id)
    }
  }

  // 缺失或过期：raw 有、meta 没有，或 meta 过期——从归档重建（id、addedAt、filename 取自 raw，与导入时写入的一致）。
  for (const id of rawIds) {
    if (metaIds.has(id) && !staleIds.has(id)) continue
    const entry = await store.raw.get(id)
    if (!entry) continue
    try {
      const archive = await loadOszNarrow(entry.data, { calculateStarRating })
      const setMeta: StoredBeatmapSetMeta = {
        id,
        addedAt: entry.addedAt,
        filename: entry.filename,
        contentHash: computeSetContentHash(archive),
        sets: buildStoredDifficultyMetas(archive),
      }
      await store.meta.set(id, setMeta)
      rebuilt.push(id)
    } catch (err) {
      console.warn(`library: failed to rebuild meta for ${id}`, err)
      failed.push(id)
    }
  }

  return { rebuilt, pruned, failed }
}

export async function deleteBeatmapSet(store: LibraryStore, setId: string): Promise<void> {
  await store.raw.del(setId)
  await store.meta.del(setId)
}
