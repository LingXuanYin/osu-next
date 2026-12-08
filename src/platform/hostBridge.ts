// #159 第 1 节：宿主桥接钩子。本站被装进别的应用里（应用内的 WebView，例如 Bilibili、小红书、抖音的内嵌浏览器，或自己打包的壳）时，
// 宿主可以在页面脚本运行之前往 `window.suweboHost` 注入一个对象，提供下面几项能力；**每一项都是可选的**，没有宿主、或宿主没提供某一项时，
// 这一项降级为浏览器自己的 API，浏览器也没有时是空操作。本仓不带任何平台 SDK。
//
// 宿主对象的接口（`SuweboHost`，全部可选，同步或返回 Promise 都行）：
//   - `share({ title?, text?, url? })`：调起宿主的分享面板。返回 false 表示没分享出去（用户取消也算）。
//     没有时退到 `navigator.share`（Web Share API）；再没有时返回 'unavailable'。
//   - `orientationHint('portrait' | 'landscape' | 'any')`：告诉宿主此刻适合的屏幕方向（宿主可以据此旋转或锁定）。只是提示，宿主可以忽略。
//     没有宿主时是空操作——浏览器的 `screen.orientation.lock()` 只在全屏里才有效，且会把方向锁死，作为一条「提示」太重，不调它。
//   - `isStoragePersisted()` / `requestStoragePersistence()`：本站的成绩、回放、谱面都在 IndexedDB 里，宿主若会清 WebView 的存储，
//     可以经这两项报告与申请「不被清」。没有时退到 `navigator.storage.persisted()` / `.persist()`；再没有时为 null（不知道）。
//
// 宿主的函数抛异常或 Promise 被拒时，这一次按「宿主没提供」处理、退到浏览器 API，不把错误抛给调用方。
//
// **边界（硬约束）**：桥接只读上面这几个具名函数，不读宿主对象的其它任何成员，也不向宿主暴露 DOM、设置或任何别的能力。
// **桥接不提供、以后也不得加入任何能隐藏、改写、遮挡许可证归属块（`MenuUnofficialNotice.svelte`）或第三方部署提示的能力**——
// 那两块是 `LICENSE` 第 2、3 节的要求，任何宿主、任何视口下都必须完整可见可点。

/** 宿主可以注入的对象（全部可选）。 */
export interface SuweboHost {
  share?(data: ShareData): unknown
  orientationHint?(hint: OrientationHint): unknown
  isStoragePersisted?(): unknown
  requestStoragePersistence?(): unknown
}

export interface ShareData {
  readonly title?: string
  readonly text?: string
  readonly url?: string
}

export type OrientationHint = 'portrait' | 'landscape' | 'any'

/** 分享的去向：`host` 宿主分享了，`browser` 浏览器分享面板分享了，`cancelled` 调起了但没分享出去，`unavailable` 两者都没有。 */
export type ShareOutcome = 'host' | 'browser' | 'cancelled' | 'unavailable'

export interface HostBridge {
  /** 页面是不是装在提供了桥接对象的宿主里。 */
  readonly hosted: boolean
  share(data: ShareData): Promise<ShareOutcome>
  orientationHint(hint: OrientationHint): Promise<void>
  /** 存储是否已持久化；不知道时为 null。 */
  isStoragePersisted(): Promise<boolean | null>
  /** 申请持久化，返回结果；不知道时为 null。 */
  requestStoragePersistence(): Promise<boolean | null>
}

/** 浏览器侧要用到的那一小块 `navigator`（单测里给假的）。 */
export interface BrowserNavigatorLike {
  share?(data: ShareData): Promise<void>
  storage?: { persisted?(): Promise<boolean>; persist?(): Promise<boolean> }
}

export interface HostBridgeEnv {
  /** 宿主注入的对象（`window.suweboHost`）；不是对象时视为没有宿主。 */
  readonly host?: unknown
  readonly navigator?: BrowserNavigatorLike
}

type HostFn = (...args: never[]) => unknown

/** 只取具名的函数成员；别的成员一概不碰。 */
function hostFn(host: unknown, name: keyof SuweboHost): HostFn | null {
  if (host === null || (typeof host !== 'object' && typeof host !== 'function')) return null
  let fn: unknown
  try {
    fn = (host as Record<string, unknown>)[name]
  } catch {
    return null
  }
  return typeof fn === 'function' ? (fn as HostFn).bind(host) : null
}

/** 调宿主的函数：抛异常或被拒时返回 `failed`。 */
async function callHost(fn: HostFn, ...args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await (fn as (...a: unknown[]) => unknown)(...args) }
  } catch {
    return { ok: false }
  }
}

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError'
}

export function createHostBridge(env: HostBridgeEnv): HostBridge {
  const { host, navigator: nav } = env
  const hostShare = hostFn(host, 'share')
  const hostOrientation = hostFn(host, 'orientationHint')
  const hostPersisted = hostFn(host, 'isStoragePersisted')
  const hostPersist = hostFn(host, 'requestStoragePersistence')

  async function storageCall(hostCall: HostFn | null, browserCall: (() => Promise<boolean>) | undefined): Promise<boolean | null> {
    if (hostCall) {
      const r = await callHost(hostCall)
      if (r.ok && typeof r.value === 'boolean') return r.value
    }
    if (!browserCall) return null
    try {
      return await browserCall()
    } catch {
      return null
    }
  }

  return {
    hosted: hostShare !== null || hostOrientation !== null || hostPersisted !== null || hostPersist !== null,
    async share(data) {
      const payload: ShareData = { ...(data.title !== undefined ? { title: data.title } : {}), ...(data.text !== undefined ? { text: data.text } : {}), ...(data.url !== undefined ? { url: data.url } : {}) }
      if (hostShare) {
        const r = await callHost(hostShare, payload)
        if (r.ok) return r.value === false ? 'cancelled' : 'host'
      }
      if (typeof nav?.share !== 'function') return 'unavailable'
      try {
        await nav.share(payload)
        return 'browser'
      } catch (err: unknown) {
        // 用户关掉分享面板是 AbortError；其余（不在手势里、数据不被接受）同样算没分享出去，不抛给调用方。
        return isAbortError(err) ? 'cancelled' : 'unavailable'
      }
    },
    async orientationHint(hint) {
      if (hostOrientation) await callHost(hostOrientation, hint)
    },
    isStoragePersisted() {
      const storage = nav?.storage
      return storageCall(hostPersisted, typeof storage?.persisted === 'function' ? () => storage.persisted!() : undefined)
    },
    requestStoragePersistence() {
      const storage = nav?.storage
      return storageCall(hostPersist, typeof storage?.persist === 'function' ? () => storage.persist!() : undefined)
    },
  }
}

/** 本页的桥接（模块加载时读一次 `window.suweboHost`，宿主要在页面脚本之前注入）。非浏览器环境里没有宿主、没有浏览器 API，全部是空操作。 */
export const hostBridge: HostBridge = createHostBridge(
  typeof window === 'undefined'
    ? {}
    : { host: (window as unknown as { suweboHost?: unknown }).suweboHost, navigator: window.navigator as unknown as BrowserNavigatorLike },
)
