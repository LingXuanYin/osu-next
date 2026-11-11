// 34c：窗口拖放与目录导入的端到端零件（用例与视觉截图脚本共用）。
//
// 拖放有两种派发方式，实测都能触发产品在 `window` 上的监听（`src/shell/FileDropOverlay.svelte`）：
//   · CDP `Input.dispatchDragEvent`（`cdpDrag` / `cdpDropPaths`）：浏览器自己造事件，`isTrusted === true`，文件是磁盘上的真实路径，
//     路径可以是目录（`webkitGetAsEntry().isDirectory === true`）；事件没被 preventDefault 时浏览器照常执行默认动作（导航去打开文件）。
//     主路径用它：「drop 不 preventDefault 会导航」「拖入文件夹」都能真实复现。
//   · 页面里 `new DataTransfer()` 放进 `File`，对元素派发 `DragEvent`（`fireDrag`，`isTrusted === false`，浏览器不为它执行默认动作）：
//     CDP 做不到的两件事用它——文字拖动（`types` 里没有 `Files`）、`dragenter` / `dragleave` 在子元素之间成对出现的计数；返回每个事件的 `defaultPrevented`。
import type { CDPSession, Page } from '@playwright/test'

export type DragType = 'dragenter' | 'dragover' | 'dragleave' | 'drop'

const cdpSessions = new WeakMap<Page, Promise<CDPSession>>()

function cdpSession(page: Page): Promise<CDPSession> {
  let session = cdpSessions.get(page)
  if (!session) {
    session = page.context().newCDPSession(page)
    cdpSessions.set(page, session)
  }
  return session
}

export type CdpDragType = 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel'

/** 用 CDP 派发一个真实的拖放事件，`paths` 是磁盘上的文件或目录的绝对路径。 */
export async function cdpDrag(page: Page, type: CdpDragType, paths: readonly string[], at?: { x: number; y: number }): Promise<void> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 }
  const session = await cdpSession(page)
  await session.send('Input.dispatchDragEvent' as never, {
    type,
    x: at?.x ?? viewport.width / 2,
    y: at?.y ?? viewport.height / 2,
    data: { items: [], files: [...paths], dragOperationsMask: 1 },
  } as never)
}

/** 一次完整的拖入并放下（dragEnter → dragOver → drop）。 */
export async function cdpDropPaths(page: Page, paths: readonly string[], at?: { x: number; y: number }): Promise<void> {
  await cdpDrag(page, 'dragEnter', paths, at)
  await cdpDrag(page, 'dragOver', paths, at)
  await cdpDrag(page, 'drop', paths, at)
}

export interface DragPayload {
  /** 带进去的假文件（只有名字与内容；要真实磁盘文件或目录用 `cdpDropPaths`）。 */
  readonly files?: readonly { readonly name: string; readonly buffer: Buffer }[]
  /** 只拖文字（`types` 里没有 `Files`）。 */
  readonly text?: string
}

export interface DragResult {
  readonly type: DragType
  readonly defaultPrevented: boolean
}

/** 脚本合成：对 `(x, y)` 处的元素（缺省取视口中心）依次派发 `steps`，共用同一个 DataTransfer；返回每个事件的 `defaultPrevented`。 */
export async function fireDrag(page: Page, steps: readonly DragType[], payload: DragPayload, at?: { x: number; y: number }): Promise<DragResult[]> {
  const files = (payload.files ?? []).map((f) => ({ name: f.name, b64: f.buffer.toString('base64') }))
  return page.evaluate(
    ({ steps, files, text, at }) => {
      const dt = new DataTransfer()
      for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name))
      if (text !== undefined) dt.items.add(text, 'text/plain')
      const x = at?.x ?? window.innerWidth / 2
      const y = at?.y ?? window.innerHeight / 2
      const target = document.elementFromPoint(x, y) ?? document.body
      const out: { type: string; defaultPrevented: boolean }[] = []
      for (const type of steps) {
        const ev = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y })
        target.dispatchEvent(ev)
        out.push({ type, defaultPrevented: ev.defaultPrevented })
      }
      return out
    },
    { steps: [...steps], files, text: payload.text, at },
  ) as Promise<DragResult[]>
}

export interface LibraryEntry {
  readonly filename: string
  readonly difficulties: string[]
}

/** 直接读 IndexedDB 里的谱面库元数据（`osu-web-library-meta` / `meta`），按文件名排序。库还没建出来时是空数组。 */
export async function readLibrary(page: Page): Promise<LibraryEntry[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      if (!db.objectStoreNames.contains('meta')) return []
      const all = await new Promise<{ filename: string; sets: { difficultyFilename: string }[] }[]>((resolve, reject) => {
        const req = db.transaction('meta', 'readonly').objectStore('meta').getAll()
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      return all.map((m) => ({ filename: m.filename, difficulties: m.sets.map((d) => d.difficultyFilename).sort() })).sort((a, b) => (a.filename < b.filename ? -1 : 1))
    } finally {
      db.close()
    }
  })
}

/** 进度卡文字的录像：每次进度卡的 `.message` 变了就记一条，带着当时 `Blob.arrayBuffer` 已经发起的次数（`installReadMeter` 装过才有意义）。 */
export interface ProgressSample {
  readonly message: string
  readonly readsStarted: number
}

export async function installProgressRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __ow34cProgress?: { message: string; readsStarted: number }[]; __ow34cReads?: { started: number } }
    const log: { message: string; readsStarted: number }[] = []
    w.__ow34cProgress = log
    let last = ''
    new MutationObserver(() => {
      const el = document.querySelector('[data-testid="notification-item"][data-kind="progress"] .message')
      const message = el?.textContent ?? ''
      if (message !== '' && message !== last) {
        last = message
        log.push({ message, readsStarted: w.__ow34cReads?.started ?? 0 })
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
}

export async function readProgressLog(page: Page): Promise<ProgressSample[]> {
  return page.evaluate(() => (window as unknown as { __ow34cProgress?: ProgressSample[] }).__ow34cProgress ?? [])
}

/** 包一层 `Blob.prototype.arrayBuffer`（`File` 继承自它）：记发起的次数与同一时刻最多有几份在读。不改产品代码。 */
export async function installReadMeter(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __ow34cReads?: { started: number; active: number; max: number } }
    const meter = { started: 0, active: 0, max: 0 }
    w.__ow34cReads = meter
    const original = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = function (this: Blob) {
      meter.started++
      meter.active++
      meter.max = Math.max(meter.max, meter.active)
      return original.call(this).finally(() => {
        meter.active--
      })
    }
  })
}

export async function readReadMeter(page: Page): Promise<{ started: number; max: number }> {
  return page.evaluate(() => (window as unknown as { __ow34cReads: { started: number; max: number } }).__ow34cReads)
}
