// 35 号票：谱面库管理里"软隐藏"与"标记已游玩/未游玩"两块状态的持久化层。
//
// **为什么不把这两个字段塞进 `StoredDifficultyMeta`（`library.ts` 的 `meta` store）**：
// `import.ts` 的替换语义是硬删除整份旧 `StoredBeatmapSetMeta` 再写一份全新的（`buildStoredDifficultyMetas`
// 每次都从归档重新构建，不是"合并旧记录"），`reconcileLibrary` 的自愈重建同样如此——如果隐藏/已游玩
// 状态存在 meta 里，一份 10 个难度的谱面集只更新其中 1 个难度也会把其余 9 个难度已经设好的隐藏/
// 已游玩状态一起冲掉。改成独立 store、按 `beatmapMd5`（内容级键，见 `beatmapHash.ts`）为主键，
// 与本项目"成绩记录按 beatmapMd5 关联"（`import.ts` 头注释、`scores/scoresOfDifficulty.ts`）
// 是同一套约定：难度内容没变 ⇒ md5 没变 ⇒ 隐藏/已游玩状态天然跨重导入存活；
// 内容变了 ⇒ md5 变了 ⇒ 旧状态自然找不到对应的新难度，不需要显式迁移代码，也不会引用悬空的旧 id。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，`osu.Game/Beatmaps/BeatmapManager.cs`）：
//   - `Hide(BeatmapInfo)` :231-248，失败返回 false（不抛错）。
//   - `CanHide(BeatmapInfo)` :250-256——`BeatmapSet.Beatmaps.Count(b => !b.Hidden) > 1`，
//     即"这份难度所在集合里，未隐藏的难度数必须大于 1"，隐藏最后一个可见难度会被拒绝。
//   - `Restore(BeatmapInfo)` :262-275（单个恢复）、`RestoreAll()` :277-289（全库恢复所有隐藏难度）。
//   - `MarkPlayed`/`MarkNotPlayed` :579-596——`LastPlayed = DateTimeOffset.Now` / `null`，
//     不是独立布尔字段，与"最近游玩"排序、`lastplayed` 搜索键共用同一个字段。

import type { KvStore } from './kvStore.ts'
import { createIdbStore } from './kvStore.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from './library.ts'

export type HiddenStore = KvStore<true>
/** 值是 `MarkPlayed` 时的时间戳（epoch ms）——`MarkNotPlayed` 直接删键，不是写 `null`，
 *  这样"有没有被手动标记过"与"在/不在" store 里是同一件事，跟 `favoritesStore` 同一个存储形状。 */
export type LastPlayedStore = KvStore<number>

/** 生产环境单例——两个独立 IndexedDB 数据库（CLAUDE.md 记录的既有事实："7 个 store 各自是一个
 *  独立的 IndexedDB 数据库"），与 `favoritesStore`/`scoreStore` 同一约定。 */
export const hiddenDifficultiesStore: HiddenStore = createIdbStore<true>('osu-web-library-hidden', 'hidden')
export const lastPlayedStore: LastPlayedStore = createIdbStore<number>('osu-web-library-lastplayed', 'lastplayed')

/** 一份难度算不出 `beatmapMd5`（归档损坏等边界情况，见 `library.ts` `buildStoredDifficultyMetas`
 *  的空字符串兜底）时，永远不允许被隐藏/标记——空字符串当键会让所有这类损坏难度互相共享同一条
 *  隐藏/已游玩记录，是比"这份难度管理不了"更糟的错误。 */
export function isDifficultyHidden(diff: StoredDifficultyMeta, hiddenMd5s: ReadonlySet<string>): boolean {
  return diff.beatmapMd5 !== '' && hiddenMd5s.has(diff.beatmapMd5)
}

/** 镜像官方 `CanHide`：已经隐藏的难度自己不受"最后一个可见"约束（它本来就不计入可见数），
 *  只有当前**未隐藏**的难度才需要检查"隐藏它会不会让整份集合的可见难度数量降到 0"。 */
export function canHideDifficulty(
  set: StoredBeatmapSetMeta,
  difficultyFilename: string,
  hiddenMd5s: ReadonlySet<string>,
): boolean {
  const target = set.sets.find((d) => d.difficultyFilename === difficultyFilename)
  if (!target || target.beatmapMd5 === '') return false
  if (isDifficultyHidden(target, hiddenMd5s)) return true
  const visibleCount = set.sets.filter((d) => !isDifficultyHidden(d, hiddenMd5s)).length
  return visibleCount > 1
}

/** 读取当前完整的隐藏 md5 集合——调用方（`SongSelect.svelte`）在挂载与每次改动后重新读一次，
 *  与 `songSelectFavorites.ts` 的 `loadFavoriteKeys` 同一个"惰性刷新，不搭响应式订阅"约定。 */
export async function loadHiddenMd5s(store: HiddenStore): Promise<Set<string>> {
  return new Set(await store.keys())
}

/**
 * 隐藏一份难度。镜像官方 `Hide()`：`CanHide` 不通过时返回 `false`、不抛错、不产生任何写入
 * （票面/spec 故事 489："软隐藏会拒绝隐藏最后一个可见难度"）。
 */
export async function hideDifficulty(
  store: HiddenStore,
  set: StoredBeatmapSetMeta,
  difficultyFilename: string,
  hiddenMd5s: ReadonlySet<string>,
): Promise<boolean> {
  if (!canHideDifficulty(set, difficultyFilename, hiddenMd5s)) return false
  const target = set.sets.find((d) => d.difficultyFilename === difficultyFilename)!
  await store.set(target.beatmapMd5, true)
  return true
}

/** 镜像官方 `Restore(BeatmapInfo)`：单个恢复，按 `beatmapMd5` 删键即可（不存在也是空操作）。 */
export async function restoreDifficulty(store: HiddenStore, beatmapMd5: string): Promise<void> {
  await store.del(beatmapMd5)
}

/** 镜像官方 `RestoreAll()`（`BeatmapManager.cs:277-289`，300 设置页「恢复全部隐藏难度」）：全库清空隐藏记录，不分集合；已游玩与收藏记录不动。 */
export async function restoreAllHiddenDifficulties(store: HiddenStore): Promise<void> {
  for (const md5 of await store.keys()) await store.del(md5)
}

/** 镜像官方按集合范围恢复（核实方证伪：此前这里写的"本项目在官方 `RestoreAll` 之外的显式追加"
 *  是错的——官方本来就有这个粒度，`ISongSelect.cs:27` 声明 `RestoreAllHidden(BeatmapSetInfo)`，
 *  `SongSelect.cs:1254-1258` 实现为对集合内每个 `BeatmapInfo` 调 `beatmaps.Restore(b)`；
 *  跟扫全库的 `RestoreAll()`（`BeatmapManager.cs:277-289`）是两个不同粒度的方法，都是官方的，
 *  不是我们发明的第三种）。spec 故事 199 落的是这条官方按集合恢复的语义。 */
export async function restoreAllHiddenInSet(store: HiddenStore, set: StoredBeatmapSetMeta): Promise<string[]> {
  const restored: string[] = []
  for (const diff of set.sets) {
    if (diff.beatmapMd5 === '') continue
    if ((await store.get(diff.beatmapMd5)) === true) {
      await store.del(diff.beatmapMd5)
      restored.push(diff.beatmapMd5)
    }
  }
  return restored
}

/** 读取当前"已游玩"标记的完整镜像。 */
export async function loadLastPlayedMap(store: LastPlayedStore): Promise<Map<string, number>> {
  const keys = await store.keys()
  const map = new Map<string, number>()
  for (const key of keys) {
    const value = await store.get(key)
    if (value !== undefined) map.set(key, value)
  }
  return map
}

/** 镜像官方 `MarkPlayed`：`LastPlayed = DateTimeOffset.Now`。空 md5（损坏难度）静默跳过。 */
export async function markPlayed(store: LastPlayedStore, beatmapMd5: string, now: () => number = Date.now): Promise<void> {
  if (beatmapMd5 === '') return
  await store.set(beatmapMd5, now())
}

/** 镜像官方 `MarkNotPlayed`：`LastPlayed = null`——这里等价于删键（见 `LastPlayedStore` 头注释）。 */
export async function markNotPlayed(store: LastPlayedStore, beatmapMd5: string): Promise<void> {
  if (beatmapMd5 === '') return
  await store.del(beatmapMd5)
}
