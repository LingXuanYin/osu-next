// 300：改动通知通道。库（`localLibraryChanged.ts`）与模组预设（`mods/modPresetsChanged.ts`）各开一条，互不串台。
//
// 发出的时机由调用方决定：改动收尾时调 `after`（不论成功失败都发一次），或者自己在合适的地方调 `notify`；这里只管登记与分发，不碰存储。

export interface ChangeChannel {
  /** 订阅；返回的函数取消订阅。 */
  subscribe(listener: () => void): () => void
  /** 通知所有当前订阅者各一次。遍历的是一份快照：回调里取消订阅不影响这一轮。 */
  notify(): void
  /** 包住一次改动：改动成功或失败（抛错）都通知一次，错误原样抛出。删到一半失败时，订阅者要照已经变了的存储重读。 */
  after<T>(change: () => Promise<T>): Promise<T>
}

export function createChangeChannel(): ChangeChannel {
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    notify,
    async after<T>(change: () => Promise<T>): Promise<T> {
      try {
        return await change()
      } finally {
        notify()
      }
    },
  }
}
