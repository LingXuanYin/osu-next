// 面板背景条带的缓存与引用计数（43q 段 3，裁定 4）。纯模块：读背景文件、建条带、等 DOM 摘掉、撤销 URL 都由调用方注入，所以单测不碰浏览器。
//
// 官方 `PanelSetBackground`：背景文件哈希相同就不换（`PanelSetBackground.cs:54-55,69-70`）；纹理只取图的中心条带（`BeatmapPanelBackgroundTextureLoaderStore.cs`）。
// 本仓：
//   · 键 = 调用方给的 `集合内容哈希|背景文件名`（与选歌页大背景同一个键函数，所以面板条带与大图是同一份素材）；同一个键只建一份，多个面板共用；
//   · 引用计数：面板挂载时 `acquire`、卸载时 `release`；归零就销毁——先等 DOM 把用到它的图片元素摘掉（`afterRemoval`），再撤销 URL（38c 的撤销顺序）；
//   · 同时在建的条带（= 同时解码的大图）不超过 `maxConcurrent`（缺省 2）；排队时就被释放的，从不读文件、不建条带；
//   · 建的过程中被全部释放：建完立刻销毁，回调不再被调用。

export interface StripImage {
  url: string
  width: number
  height: number
}

export interface StripRequest {
  /** 缓存键：`集合内容哈希|背景文件名`。 */
  key: string
  /** 谱面集 id 与背景文件名：交给 `readBytes` 读。 */
  setId: string
  file: string
}

export interface StripStoreDeps {
  /** 读背景文件的原始字节；没有这个文件就是 `null`。 */
  readBytes(setId: string, file: string): Promise<Uint8Array | null>
  /** 解码、裁中心条带、编码成 blob URL。 */
  build(bytes: Uint8Array): Promise<StripImage>
  /** 等用到条带的图片元素从 DOM 摘掉。 */
  afterRemoval(): Promise<void>
  revoke(url: string): void
  maxConcurrent?: number
}

export interface StripHandle {
  release(): void
}

export interface StripStore {
  /** `onReady` 收到条带，或 `null`（读不到背景文件 / 建失败）；已经建好的在下一个微任务里回调。 */
  acquire(request: StripRequest, onReady: (image: StripImage | null) => void): StripHandle
}

interface Entry {
  request: StripRequest
  refs: number
  listeners: Set<(image: StripImage | null) => void>
  state: 'queued' | 'building' | 'ready' | 'failed'
  image: StripImage | null
}

export function createStripStore(deps: StripStoreDeps): StripStore {
  const maxConcurrent = deps.maxConcurrent ?? 2
  const entries = new Map<string, Entry>()
  const queue: Entry[] = []
  let running = 0

  function destroy(image: StripImage | null): void {
    if (!image) return
    void deps.afterRemoval().then(() => deps.revoke(image.url))
  }

  function settle(entry: Entry, image: StripImage | null): void {
    entry.image = image
    entry.state = image ? 'ready' : 'failed'
    // 建的过程中已经全部释放（条目早已从表里摘掉）：不通知、直接销毁。
    if (entry.refs === 0) {
      destroy(image)
      return
    }
    for (const listener of entry.listeners) listener(image)
  }

  async function run(entry: Entry): Promise<void> {
    running += 1
    entry.state = 'building'
    try {
      const bytes = await deps.readBytes(entry.request.setId, entry.request.file)
      settle(entry, bytes ? await deps.build(bytes) : null)
    } catch {
      settle(entry, null)
    } finally {
      running -= 1
      pump()
    }
  }

  function pump(): void {
    while (running < maxConcurrent && queue.length > 0) {
      const next = queue.shift()!
      if (next.refs === 0) continue // 排队时就释放了：不读、不建
      void run(next)
    }
  }

  return {
    acquire(request, onReady) {
      let entry = entries.get(request.key)
      if (!entry) {
        entry = { request, refs: 0, listeners: new Set(), state: 'queued', image: null }
        entries.set(request.key, entry)
        queue.push(entry)
        entry.refs += 1
        entry.listeners.add(onReady)
        pump()
      } else {
        entry.refs += 1
        entry.listeners.add(onReady)
        if (entry.state === 'ready' || entry.state === 'failed') {
          const done = entry.image
          queueMicrotask(() => onReady(done))
        }
      }
      let released = false
      const held = entry
      return {
        release() {
          if (released) return
          released = true
          held.listeners.delete(onReady)
          held.refs -= 1
          if (held.refs > 0) return
          if (entries.get(held.request.key) === held) entries.delete(held.request.key)
          if (held.state === 'ready') destroy(held.image)
        },
      }
    },
  }
}
