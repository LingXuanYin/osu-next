// 38e（DEBTS D100）端到端测试侧工具：把点唱机换首的**加载窗口**放宽到可稳定观测。
//
// 为什么需要它：`JukeboxTrack.load()`（`src/screens/SongSelect.svelte` 的 `trackForRow`）要走
// `loadArchive()` → `library.raw.get(setId)`（idb-keyval，最终落到 `IDBObjectStore.prototype.get`）→
// `loadOsz()` 解压 → 难度解析。这段在空闲时只有 157–252 ms（38c 实测），负载下 1.0–3.2 s——按帧轮询去「撞」它
// 既不稳也不确定。这里把谱面集原始字节库那一次读的 `onsuccess` 推迟到一个**由测试给定的绝对时刻**，
// 窗口就变成测试控制的确定量。
//
// 语义：`widenJukeboxLoadWindow(page, ms)` 之后的 `ms` 毫秒内**发出**的每一次读，都在同一个时刻
// `windowEnd = 调用时刻 + ms` 才把结果交给调用方（读本身照常发出，只是兑现得晚）；`windowEnd` 之后的读
// 不受影响。所以窗口恰好 `ms` 毫秒，与窗口内有几次读无关（选歌页点行时除了点唱机，还可能有别的读）。
// 只拦 `osu-web-library` 这一个库（`src/storage/library.ts` 的 `raw`），不碰 `osu-web-library-meta`、
// 设置、皮肤等其它库。传 `onlyTitle` 时只拦那一份谱面集的读（147，见 `widenJukeboxLoadWindow`）。
//
// 一切都在测试侧：`page.addInitScript(installJukeboxLoadWindow)` 装、页面里开/关，产品代码一个字节都不改
// （票面「若要放慢 `track.load()` 才能稳定观察，只在测试侧做」）。
//
// 用法：
//   await page.addInitScript(installJukeboxLoadWindow)      // 必须在 goto 之前
//   ... 导入、选中第一首、等它稳定在播 ...
//   const { windowMs } = await widenJukeboxLoadWindow(page, 4_000)
//   ... 在窗口里触发换首、按键、进游玩 ...
//   await waitForJukeboxLoadWindowEnd(page)                  // 等窗口真的结束（页面时钟，不是 sleep 猜）

import type { Page } from '@playwright/test'

/** 页面里 `installJukeboxLoadWindow` 装的状态。 */
interface LoadWindowState {
  /** `performance.now()` 刻度的窗口结束时刻；`0` = 没有开着的窗口。 */
  windowEnd: number
  /** 窗口里被拦下来的读的次数。 */
  held: number
  /** 被拦下的读里已经交还调用方的次数。 */
  released: number
  /** 目标库的读总数（含没被拦的）。 */
  seen: number
  /** 非空时窗口只拦这些键（库里的谱面集 id）的读；`null` = 窗口里的读都拦。 */
  onlyKeys: string[] | null
}

interface LoadWindowWindow {
  __38eLoadWindow?: LoadWindowState
}

/**
 * 装到页面里（`page.addInitScript(installJukeboxLoadWindow)`）：包一层 `IDBObjectStore.prototype.get`。
 *
 * 注意：这个函数会被序列化后在浏览器里执行，**不能引用本文件的任何外部标识符**，所以库名等常量写成字面量。
 * `onsuccess` 的接法：idb-keyval 的 `promisifyRequest`（`idb-keyval/dist/index.js`）把回调写在**属性**上
 * （`request.oncomplete = request.onsuccess = () => resolve(request.result)`），不 `addEventListener`，
 * 所以这里用访问器接住那次赋值，把回调推迟到 `windowEnd`。
 */
export function installJukeboxLoadWindow(): void {
  const state: { windowEnd: number; held: number; released: number; seen: number; onlyKeys: string[] | null } = {
    windowEnd: 0,
    held: 0,
    released: 0,
    seen: 0,
    onlyKeys: null,
  }
  ;(window as unknown as { __38eLoadWindow: typeof state }).__38eLoadWindow = state
  const originalGet = IDBObjectStore.prototype.get
  IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
    const request = originalGet.call(this, key)
    if (this.transaction.db.name !== 'osu-web-library') return request
    state.seen++
    if (performance.now() >= state.windowEnd) return request
    if (state.onlyKeys !== null && !state.onlyKeys.includes(String(key))) return request

    state.held++
    let handler: ((this: IDBRequest, ev: Event) => unknown) | null = null
    Object.defineProperty(request, 'onsuccess', {
      configurable: true,
      get: () => handler,
      set: (fn: ((this: IDBRequest, ev: Event) => unknown) | null) => {
        handler = fn
        if (fn === null) return
        request.addEventListener('success', (ev: Event) => {
          setTimeout(
            () => {
              state.released++
              fn.call(request, ev)
            },
            Math.max(0, state.windowEnd - performance.now()),
          )
        })
      },
    })
    return request
  }
}

/**
 * 从现在起 `windowMs` 毫秒内发出的谱面集原始字节读，全部拖到同一个结束时刻。返回窗口的页面时钟区间。
 *
 * `onlyTitle`（147）：只拦标题为它的那一份谱面集的读（按库元数据把标题换成库里的 id），别的集合照常读。
 * 「点唱机在加载乙的窗口里、从甲进游玩」要的是乙被拖住、甲不被拖住。124（36b20d87）起点唱机试听只解出音频与这一份难度、
 * 不再填选歌页的单份整归档缓存，点甲的「开始」时 `start()` 要读库；不分集合的窗口会把这次读也拖住，游玩要等窗口结束才挂载。
 */
export async function widenJukeboxLoadWindow(
  page: Page,
  windowMs: number,
  options: { onlyTitle?: string } = {},
): Promise<{ windowMs: number; startedAt: number; endsAt: number }> {
  const { startedAt, endsAt } = await page.evaluate(
    async ({ ms, onlyTitle }) => {
      const s = (window as unknown as LoadWindowWindow).__38eLoadWindow
      if (!s) throw new Error('没装 installJukeboxLoadWindow：要在 page.goto 之前 page.addInitScript(installJukeboxLoadWindow)')
      if (onlyTitle === undefined) {
        s.onlyKeys = null
      } else {
        // 库元数据（`src/storage/library.ts`：`osu-web-library-meta` 库的 `meta` 表，值是 `StoredBeatmapSetMeta`）里按标题找 id。它不是被拦的库。
        type Meta = { id: string; sets: Array<{ title: string }> }
        const metas = await new Promise<Meta[]>((resolve, reject) => {
          const open = indexedDB.open('osu-web-library-meta')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const all = open.result.transaction('meta', 'readonly').objectStore('meta').getAll()
            all.onerror = () => reject(all.error)
            all.onsuccess = () => {
              open.result.close()
              resolve(all.result as Meta[])
            }
          }
        })
        const ids = metas.filter((m) => m.sets.some((d) => d.title === onlyTitle)).map((m) => m.id)
        if (ids.length !== 1) throw new Error(`库里标题为「${onlyTitle}」的谱面集应当恰好一份，实际 ${ids.length} 份`)
        s.onlyKeys = ids
      }
      const startedAt = performance.now()
      s.windowEnd = startedAt + ms
      return { startedAt, endsAt: s.windowEnd }
    },
    { ms: windowMs, onlyTitle: options.onlyTitle },
  )
  return { windowMs, startedAt, endsAt }
}

export async function jukeboxLoadWindowStatus(page: Page): Promise<{ held: number; released: number; seen: number; remainingMs: number }> {
  return page.evaluate(() => {
    const s = (window as unknown as LoadWindowWindow).__38eLoadWindow
    return s
      ? { held: s.held, released: s.released, seen: s.seen, remainingMs: Math.max(0, s.windowEnd - performance.now()) }
      : { held: -1, released: -1, seen: -1, remainingMs: -1 }
  })
}

/** 等窗口结束并且被拦下的读全部交还（页面时钟判断，不靠测试侧 sleep）。窗口里一次读都没拦到会直接报错——那说明测的不是加载窗口。 */
export async function waitForJukeboxLoadWindowEnd(page: Page, timeoutMs = 20_000): Promise<{ held: number; released: number }> {
  await page.waitForFunction(
    () => {
      const s = (window as unknown as LoadWindowWindow).__38eLoadWindow
      return !!s && performance.now() >= s.windowEnd && s.released >= s.held
    },
    undefined,
    { timeout: timeoutMs },
  )
  const { held, released } = await jukeboxLoadWindowStatus(page)
  if (held === 0) throw new Error('加载窗口里没有拦到任何一次谱面集原始字节读：窗口没有罩住点唱机的 load()，这次观测无效')
  return { held, released }
}

// -------------------------------------------------------------------------------------------
// 点唱机元素探针。点唱机的 `<audio>`（`src/shell/jukebox.ts` 的 `defaultAudioHost`：`new Audio(url)`）不挂 DOM，
// 页面里看不到它。这里在页面里包一层 `window.Audio` 构造器与 `HTMLMediaElement.prototype.play`，记录
// 「建过哪些 blob 元素、每个元素的 `play()` 调过几次」。只认 `blob:` 开头的 src——点唱机的元素永远是 blob URL。
// 比 38c 的 `recordBlobAudioPlays` 多一样：**建了但从没 play 过**的元素也看得到，这正是「暂停被保留」的形状
// （元素建好、停在预览起点、不播）。
// -------------------------------------------------------------------------------------------

type ProbedAudio = HTMLAudioElement & { __38ePlayCalls?: number }

interface JukeboxAudioProbeState {
  created: ProbedAudio[]
}

interface JukeboxAudioProbeWindow {
  __38eAudioProbe?: JukeboxAudioProbeState
}

/** `page.addInitScript(installJukeboxAudioProbe)`。同样会被序列化到浏览器里执行，不引用外部标识符。 */
export function installJukeboxAudioProbe(): void {
  const state: { created: ProbedAudio[] } = { created: [] }
  ;(window as unknown as { __38eAudioProbe: typeof state }).__38eAudioProbe = state

  const OriginalAudio = window.Audio
  const ProbedAudioCtor = function (this: unknown, src?: string): HTMLAudioElement {
    const el = new OriginalAudio(src) as ProbedAudio
    if (typeof src === 'string' && src.startsWith('blob:')) {
      el.__38ePlayCalls = 0
      state.created.push(el)
    }
    return el
  } as unknown as typeof Audio
  ProbedAudioCtor.prototype = OriginalAudio.prototype
  window.Audio = ProbedAudioCtor

  const originalPlay = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    const el = this as ProbedAudio
    if (el.__38ePlayCalls !== undefined) el.__38ePlayCalls++
    return originalPlay.call(this)
  }
}

export interface JukeboxAudioElementSeen {
  /** 构造顺序，从 1 起。 */
  readonly seq: number
  /** `getAttribute('src')`：被释放（`removeAttribute('src')`）的元素是 `null`。 */
  readonly src: string | null
  readonly paused: boolean
  readonly currentTime: number
  /** 这个元素上 `play()` 被调用的次数。 */
  readonly playCalls: number
  /** `HTMLMediaElement.played` 的区间数：`0` = 从来没有真的播过（不只是没调 `play()`）。 */
  readonly playedRanges: number
}

export async function readJukeboxAudioProbe(page: Page): Promise<JukeboxAudioElementSeen[]> {
  return page.evaluate(() => {
    const s = (window as unknown as JukeboxAudioProbeWindow).__38eAudioProbe
    if (!s) throw new Error('没装 installJukeboxAudioProbe：要在 page.goto 之前 page.addInitScript(installJukeboxAudioProbe)')
    return s.created.map((el, i) => ({
      seq: i + 1,
      src: el.getAttribute('src'),
      paused: el.paused,
      currentTime: el.currentTime,
      playCalls: el.__38ePlayCalls ?? 0,
      playedRanges: el.played.length,
    }))
  })
}
