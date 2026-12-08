// #159 第 1 节：全屏与防息屏的降级封装。本仓此前没有任何地方用这两个 API；现在的用处：
//   - 防息屏（Screen Wake Lock）：游玩屏（含过渡屏）在前台时持有，离开就放掉（`App.svelte`）。手机上看回放、电台自动接手的一局不会中途黑屏。
//   - 全屏（Fullscreen API）：触屏设备的设置里一个「全屏」按钮（`TouchSettings.svelte`），API 不存在时不显示。
// 两者在内嵌 WebView、iPhone Safari（没有元素全屏）、非安全上下文（没有 Wake Lock）里常常没有或被拒：一律静默降级，不抛、不出错误卡。
// 官方客户端没有对应物（桌面程序自己管窗口与息屏）。

/** 防息屏的锁（`WakeLockSentinel` 用到的那一点）。 */
export interface WakeLockSentinelLike {
  readonly released?: boolean
  release(): Promise<void>
  addEventListener?(type: 'release', listener: () => void): void
}

export interface WakeLockEnv {
  readonly navigator?: { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }
  readonly document?: {
    readonly visibilityState?: string
    addEventListener(type: 'visibilitychange', listener: () => void): void
  }
}

export interface WakeLockKeeper {
  /** 想不想保持亮屏。想要时尽力去拿（拿不到就算了）；页面切到后台时浏览器会自动放掉锁，回到前台时再拿一次。 */
  setWanted(wanted: boolean): void
  /** 此刻是否持有锁。 */
  readonly held: boolean
  /** 这个环境有没有 Wake Lock API。 */
  readonly supported: boolean
}

export function createWakeLockKeeper(env: WakeLockEnv): WakeLockKeeper {
  const api = env.navigator?.wakeLock
  const supported = typeof api?.request === 'function'
  let wanted = false
  let sentinel: WakeLockSentinelLike | null = null
  let requesting = false

  const acquire = (): void => {
    if (!supported || !wanted || sentinel !== null || requesting) return
    if (env.document?.visibilityState !== undefined && env.document.visibilityState !== 'visible') return
    requesting = true
    api!
      .request('screen')
      .then((lock) => {
        requesting = false
        if (!wanted) {
          void lock.release().catch(() => undefined)
          return
        }
        sentinel = lock
        lock.addEventListener?.('release', () => {
          if (sentinel === lock) sentinel = null
        })
      })
      .catch(() => {
        // 被拒（没有权限、省电模式、内嵌 WebView 不给）：静默，下次想要或回到前台时再试。
        requesting = false
      })
  }

  const release = (): void => {
    const lock = sentinel
    sentinel = null
    if (lock) void lock.release().catch(() => undefined)
  }

  if (supported) {
    env.document?.addEventListener('visibilitychange', () => {
      // 后台时浏览器已经放掉了锁（`release` 事件会把 sentinel 清空）；有的实现不发事件，这里按状态再清一次。
      if (env.document?.visibilityState === 'visible') {
        if (sentinel?.released) sentinel = null
        acquire()
      }
    })
  }

  return {
    get supported() {
      return supported
    },
    get held() {
      return sentinel !== null && sentinel.released !== true
    },
    setWanted(next) {
      wanted = next
      if (next) acquire()
      else release()
    },
  }
}

// ---- 全屏 ----

/** 全屏用到的那一块 `document`（含 WebKit 前缀，iPad Safari 与旧 WebView 只有前缀版）。 */
export interface FullscreenDocumentLike {
  readonly fullscreenEnabled?: boolean
  readonly webkitFullscreenEnabled?: boolean
  readonly fullscreenElement?: unknown
  readonly webkitFullscreenElement?: unknown
  readonly documentElement: { requestFullscreen?(): Promise<void>; webkitRequestFullscreen?(): unknown }
  exitFullscreen?(): Promise<void>
  webkitExitFullscreen?(): unknown
}

/** 这个环境能不能进全屏（API 存在且被允许）。iPhone Safari 没有元素全屏，返回 false。 */
export function fullscreenAvailable(doc: FullscreenDocumentLike | undefined): boolean {
  if (!doc) return false
  const el = doc.documentElement
  if (typeof el.requestFullscreen === 'function') return doc.fullscreenEnabled !== false
  if (typeof el.webkitRequestFullscreen === 'function') return doc.webkitFullscreenEnabled !== false
  return false
}

export function isFullscreen(doc: FullscreenDocumentLike | undefined): boolean {
  return !!doc && ((doc.fullscreenElement ?? null) !== null || (doc.webkitFullscreenElement ?? null) !== null)
}

/** 切换全屏。`entered` / `exited`：成功；`unavailable`：没有 API；`denied`：被拒（不在手势里、WebView 不给）。从不抛。 */
export async function toggleFullscreen(doc: FullscreenDocumentLike | undefined): Promise<'entered' | 'exited' | 'unavailable' | 'denied'> {
  if (!doc || !fullscreenAvailable(doc)) return 'unavailable'
  try {
    if (isFullscreen(doc)) {
      if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen()
      else await doc.webkitExitFullscreen?.()
      return 'exited'
    }
    const el = doc.documentElement
    if (typeof el.requestFullscreen === 'function') await el.requestFullscreen()
    else await el.webkitRequestFullscreen?.()
    return 'entered'
  } catch {
    return 'denied'
  }
}

// ---- 工具栏的一键全屏（#192）----

/** 判断「这页是不是已经作为独立应用打开」要用到的那一点环境。 */
export interface DisplayModeEnv {
  /** `window.matchMedia`。 */
  readonly matchMedia?: (query: string) => { readonly matches: boolean }
  /** iOS Safari 从主屏幕打开时为 true（非标准的 `navigator.standalone`）。 */
  readonly navigatorStandalone?: boolean
}

/**
 * 页面是不是以独立应用打开的（PWA 的 `standalone` / `fullscreen` 显示模式，或 iOS 主屏幕图标）。这时已经没有浏览器外壳，不需要全屏钮。
 * 注意：Chromium 在元素全屏（Fullscreen API）期间也让 `(display-mode: fullscreen)` 成立，调用方要先看 `isFullscreen`（见 `fullscreenButtonMode`）。
 */
export function isStandaloneDisplay(env: DisplayModeEnv): boolean {
  if (env.navigatorStandalone === true) return true
  const mq = env.matchMedia
  if (typeof mq !== 'function') return false
  return mq('(display-mode: standalone)').matches || mq('(display-mode: fullscreen)').matches
}

/**
 * 工具栏全屏钮的形态：
 *   - `hidden`：不是触屏设备，或页面已经作为独立应用打开；
 *   - `toggle`：有 Fullscreen API，点一下进 / 出全屏（已经在元素全屏里时也是它，按钮用来退出）；
 *   - `guide`：没有 API（iPhone Safari），点了给一条「分享 → 添加到主屏幕」的引导，不当死按钮。
 */
export type FullscreenButtonMode = 'hidden' | 'toggle' | 'guide'

export function fullscreenButtonMode(touch: boolean, doc: FullscreenDocumentLike | undefined, display: DisplayModeEnv): FullscreenButtonMode {
  if (!touch) return 'hidden'
  if (isFullscreen(doc)) return 'toggle'
  if (isStandaloneDisplay(display)) return 'hidden'
  return fullscreenAvailable(doc) ? 'toggle' : 'guide'
}

/** 订阅全屏状态变化（含 WebKit 前缀事件）。返回退订。 */
export function subscribeFullscreenChange(doc: Pick<Document, 'addEventListener' | 'removeEventListener'>, listener: () => void): () => void {
  doc.addEventListener('fullscreenchange', listener)
  doc.addEventListener('webkitfullscreenchange', listener)
  return () => {
    doc.removeEventListener('fullscreenchange', listener)
    doc.removeEventListener('webkitfullscreenchange', listener)
  }
}

/** 本页的防息屏（非浏览器环境里是不支持的空壳）。 */
export const screenWakeLock: WakeLockKeeper = createWakeLockKeeper(
  typeof document === 'undefined' ? {} : { navigator: navigator as unknown as WakeLockEnv['navigator'], document },
)
