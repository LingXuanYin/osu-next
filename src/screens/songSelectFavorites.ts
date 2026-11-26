// 收藏——34 号票范围（票面原话「收藏只做一份本地收藏，命名分组延后」）。
//
// 存储形状故意极简：一个 `KvStore<true>`，键是 `favoriteKey(setId, difficultyFilename)`
// （定义在 songSelectFilter.ts，两个模块共用同一个键格式，靠这一处 import 保证不会各写一份漂移），
// 值恒为 `true`——收藏是"在/不在"的二元状态，不需要携带时间戳或其它字段。删除即 `store.del(key)`。
//
// 依赖注入 `KvStore<true>` 而不是直接 import `createIdbStore`，让本文件在 `node --test`（无 IndexedDB
// 全局）下可测——与 `storage/library.ts` 头注释里"生产实例/测试实例分离"的既有约定一致。

import type { KvStore } from '../storage/kvStore.ts'
import { createIdbStore } from '../storage/kvStore.ts'
import { favoriteKey } from './songSelectFilter.ts'

export type FavoritesStore = KvStore<true>

/** 生产环境单例——独立 IndexedDB 数据库，不与谱面库/成绩等其它 store 共库
 *  （CLAUDE.md 记录的既有事实："7 个 store 各自是一个独立的 IndexedDB 数据库"）。 */
export const favoritesStore: FavoritesStore = createIdbStore<true>('osu-web-favorites', 'favorites')

/** 收藏当前状态——把整份 `keys()` 读成一个 `Set`，供 songSelectFilter.ts 的
 *  `groupRows`（「收藏」分组，经 `FilterContext.favoriteKeys`）直接使用。
 *  调用方应该在挂载时读一次、收藏动作后重新读一次，不需要更细的响应式接线——收藏改动频率远低于
 *  搜索/筛选，没有必要为它单独搭一套订阅机制。 */
export async function loadFavoriteKeys(store: FavoritesStore): Promise<Set<string>> {
  const keys = await store.keys()
  return new Set(keys)
}

export async function isFavorite(store: FavoritesStore, setId: string, difficultyFilename: string): Promise<boolean> {
  const value = await store.get(favoriteKey(setId, difficultyFilename))
  return value === true
}

/** 切换收藏状态，返回切换后的新状态（调用方据此更新本地的 `Set` 镜像，不需要再读一次整个 store）。 */
export async function toggleFavorite(store: FavoritesStore, setId: string, difficultyFilename: string): Promise<boolean> {
  const key = favoriteKey(setId, difficultyFilename)
  const wasFavorite = (await store.get(key)) === true
  if (wasFavorite) {
    await store.del(key)
    return false
  }
  await store.set(key, true)
  return true
}
