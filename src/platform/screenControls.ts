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

/** 本页的防息屏（非浏览器环境里是不支持的空壳）。 */
export const screenWakeLock: WakeLockKeeper = createWakeLockKeeper(
  typeof document === 'undefined' ? {} : { navigator: navigator as unknown as WakeLockEnv['navigator'], document },
)
