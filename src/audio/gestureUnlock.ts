// #159 第 1 节：移动端的音频解锁。浏览器要求 `AudioContext` 在用户手势里 `resume()` 才真正出声（autoplay policy），而各家认的手势不一样：
//   - 桌面 Chrome / Firefox：`pointerdown`（鼠标）、`keydown`、`click`；
//   - Android Chrome：触屏的 `pointerdown` **不算**激活手势，`pointerup` / `touchend` / `click` 才算（HTML 标准的 activation-triggering 事件表）；
//   - iOS Safari 与 iOS 上的内嵌 WebView：`touchend` / `click`；部分 WebView 还要在手势里真正起播一个音源，context 才会跑起来，
//     所以手势里顺带播一个 1 个采样长的静音缓冲（不可闻）。
// 解锁之后 iOS 在来电、切后台、拔耳机时会把 context 置为 `interrupted` / `suspended`，回来后要再一次手势：监听 `statechange`，
// 一旦不在跑就重新挂上手势监听；页面回到前台时也顺手 `resume()` 一次（不在手势里时浏览器可能拒绝，静默）。
// iOS 的静音拨片默认会把网页音频静音（Web Audio 的会话类型缺省是 ambient）：有 `navigator.audioSession` 的浏览器（Safari 16.4+）把类型设为 `playback`，
// 与原生音游一样不受拨片影响。
// 监听都在捕获阶段、`passive`，只负责解锁，不拦、不吞事件本身。官方客户端没有对应物（原生程序不受 autoplay 限制）。

/** 解锁用的手势事件。 */
export const UNLOCK_GESTURE_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const

/** 解锁用到的那一点 `AudioContext`。 */
export interface UnlockableContext {
  /** 'suspended' | 'running' | 'closed'，iOS 另有 'interrupted'。 */
  readonly state: string
  resume(): Promise<void>
  readonly sampleRate?: number
  readonly destination?: unknown
  createBuffer?(channels: number, length: number, sampleRate: number): unknown
  createBufferSource?(): { buffer: unknown; connect(destination: never): unknown; start(when?: number): void }
  addEventListener?(type: 'statechange', listener: () => void): void
}

export interface ListenerTarget {
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions | boolean): void
  removeEventListener(type: string, listener: () => void, options?: EventListenerOptions | boolean): void
}

export interface VisibilitySource {
  readonly visibilityState?: string
  addEventListener(type: 'visibilitychange', listener: () => void): void
}

export interface GestureUnlock {
  /** 此刻手势监听是否挂着。 */
  readonly armed: boolean
}

const LISTENER_OPTIONS: AddEventListenerOptions = { capture: true, passive: true }

/** 在手势里播一个 1 个采样的静音缓冲：iOS 部分 WebView 要有音源真正起播才肯让 context 跑起来。任何一步不支持或抛异常都跳过。 */
function primeWithSilence(ctx: UnlockableContext): void {
  if (typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function' || ctx.destination === undefined) return
  try {
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate ?? 44100)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination as never)
    source.start(0)
  } catch {
    // 不支持就算了，`resume()` 本身在多数浏览器上已经够了。
  }
}

/**
 * 给 context 装上手势解锁。context 不在跑时挂上监听；跑起来之后摘掉；之后再被挂起（iOS 来电、切后台）时重新挂上。
 * `target` 通常是 `window`；`visibility` 通常是 `document`（可省）。
 */
export function installGestureUnlock(target: ListenerTarget, ctx: UnlockableContext, visibility?: VisibilitySource): GestureUnlock {
  let armed = false

  const disarm = (): void => {
    if (!armed) return
    armed = false
    for (const type of UNLOCK_GESTURE_EVENTS) target.removeEventListener(type, onGesture, LISTENER_OPTIONS)
  }

  const onGesture = (): void => {
    if (ctx.state === 'running' || ctx.state === 'closed') {
      disarm()
      return
    }
    primeWithSilence(ctx)
    ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') disarm()
      })
      .catch(() => {
        // 不算激活手势的事件（例如安卓触屏的 pointerdown）里会被拒；同一次点按的 pointerup / touchend / click 会再试。
      })
  }

  const arm = (): void => {
    if (armed || ctx.state === 'running' || ctx.state === 'closed') return
    armed = true
    for (const type of UNLOCK_GESTURE_EVENTS) target.addEventListener(type, onGesture, LISTENER_OPTIONS)
  }

  ctx.addEventListener?.('statechange', () => {
    if (ctx.state === 'running' || ctx.state === 'closed') disarm()
    else arm()
  })
  visibility?.addEventListener('visibilitychange', () => {
    if (visibility.visibilityState !== 'visible' || ctx.state === 'running' || ctx.state === 'closed') return
    ctx.resume().catch(() => undefined)
  })
  arm()

  return {
    get armed() {
      return armed
    },
  }
}

/** iOS 静音拨片：有 `navigator.audioSession`（Safari 16.4+）时把会话类型设为 `playback`。没有这个 API 或设置失败时什么都不做。 */
export function preferPlaybackAudioSession(nav: unknown): void {
  const session = (nav as { audioSession?: { type?: string } } | undefined)?.audioSession
  if (!session || typeof session !== 'object') return
  try {
    session.type = 'playback'
  } catch {
    // 只读或不认这个值：保持浏览器缺省。
  }
}
