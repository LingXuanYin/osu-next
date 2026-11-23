// 300：点唱机跟着库走。设置页的维护动作改了谱面库之后（`onLocalLibraryChanged`），读出库里现在的集合 id，交给点唱机 `retainPresent`：
// 队列里不在库里的集合拿掉，删完以后下一首不会落到已经没有的谱面上（不会静默失败）；正在播的那首照常播（见 `jukebox.ts` 的 `retainPresent`）。
//
// 选歌页没挂载时（主菜单、工具栏）队列不会被选歌页重设，这里就是它唯一的更新途径；选歌页挂载时它照样生效，两者不冲突。
// 读的结果按发出的先后落定：先发出的读后回来时，结果已经过期，不覆盖后发出的那次。

import { onLocalLibraryChanged } from '../storage/localLibraryChanged.ts'
import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'

export interface JukeboxLibrarySyncOptions {
  /** 点唱机（只用 `retainPresent`）。 */
  player: { retainPresent(present: ReadonlySet<string>): void }
  /** 读出库里现在的集合 id。 */
  readSetIds: () => Promise<ReadonlySet<string>>
  /** 订阅库已变通知；默认是 `onLocalLibraryChanged`。测试注入假的。 */
  subscribe?: (listener: () => void) => () => void
  /** 读失败时怎么报；默认 `ignoreReportedStorageFailure`。 */
  report?: (err: unknown) => void
}

/** 开始跟着库走；返回取消订阅的函数。 */
export function syncJukeboxToLibrary(options: JukeboxLibrarySyncOptions): () => void {
  const subscribe = options.subscribe ?? onLocalLibraryChanged
  const report = options.report ?? ignoreReportedStorageFailure
  let latest = 0
  return subscribe(() => {
    const seq = ++latest
    // `.catch` 接住读失败，也接住 `retainPresent` 自己抛的错（只写在 `.then` 的第二个参数里，接不到后者）。
    options
      .readSetIds()
      .then((ids) => {
        if (seq === latest) options.player.retainPresent(ids)
      })
      .catch(report)
  })
}
