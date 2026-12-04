// #87 开局、星级、游玩内排行榜读谱面时用的「集合来源」：先读谱面库，没有再读漫游缓存（两边同形，id 都是 `generateId()` 生成的，不会撞）。
// 只给「按 id 读一集」的地方用；列谱面（选歌页、点唱机的库队列、库内计数）仍只读谱面库：漫游缓存里的谱面不进库，见 `src/roam/roamCache.ts`。

import type { KvStore } from './kvStore.ts'
import type { LibraryStore, StoredBeatmapSet, StoredBeatmapSetMeta } from './library.ts'

export type SetKind = 'library' | 'cache'

export interface SetSource {
  metaOf(id: string): Promise<StoredBeatmapSetMeta | undefined>
  rawOf(id: string): Promise<StoredBeatmapSet | undefined>
  /** 这一集在哪边；两边都没有为 `null`。 */
  kind(id: string): Promise<SetKind | null>
  /** 只读的 `{ get }`：给只要按 id 读 meta 的调用方（游玩内排行榜的历史成绩）。 */
  readonly meta: Pick<KvStore<StoredBeatmapSetMeta>, 'get'>
}

export function createSetSource(library: LibraryStore, cache: LibraryStore): SetSource {
  const metaOf = async (id: string): Promise<StoredBeatmapSetMeta | undefined> => (await library.meta.get(id)) ?? (await cache.meta.get(id))
  return {
    metaOf,
    rawOf: async (id) => (await library.raw.get(id)) ?? (await cache.raw.get(id)),
    async kind(id) {
      if ((await library.meta.get(id)) !== undefined) return 'library'
      if ((await cache.meta.get(id)) !== undefined) return 'cache'
      return null
    },
    meta: { get: metaOf },
  }
}
