// 300：本地库被设置页的「维护」动作改动之后的通知。涵盖谱面集、隐藏与已游玩记录、成绩、模组预设。
//
// 选歌页订阅它：抽屉开在选歌页上时改了库，列表、隐藏与已游玩记录、成绩要照新的读，但轮播不重挂载（`SongSelect.svelte`）。
// 模组预设列同样订阅它，重读预设。皮肤库不走这里：它有自己的 `onLibraryChanged`（`skin/currentSkin.ts`），两条通道互不串台。
//
// 发出的时机由调用方决定（设置页的维护动作在存储写完之后调用）；这里只管登记与分发，不碰存储。

type LocalLibraryChangedListener = () => void

const listeners = new Set<LocalLibraryChangedListener>()

/** 订阅；返回的函数取消订阅。 */
export function onLocalLibraryChanged(listener: LocalLibraryChangedListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 通知所有当前订阅者各一次。遍历的是一份快照：回调里取消订阅不影响这一轮。 */
export function notifyLocalLibraryChanged(): void {
  for (const listener of [...listeners]) listener()
}
