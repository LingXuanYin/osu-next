/**
 * 渲染调度器 + 可暂停的游戏时钟。
 * - 只有成对的 requestAnimationFrame / cancelAnimationFrame 都可用时才走 rAF，否则走 16ms Timer。
 * - 每次排帧持有 ticket，旧回调先校验 ticket，不一致直接返回（不清句柄、不绘制、不复活）。
 * - suspend()（页面隐藏）清掉全部 pending；resume()（页面显示）只恢复因隐藏而停下的循环；重复调用幂等。
 * - dispose() 是终态，之后 start / resume 都不再排帧。
 * 本文件在 opencard/src/game 与 src/game 各有一份，内容必须一致（修改时两边同步）。
 */

type TimerHandle = ReturnType<typeof setTimeout>

export interface SchedulerEnv {
  requestAnimationFrame?: (cb: (t: number) => void) => number
  cancelAnimationFrame?: (id: number) => void
  setTimeout: (cb: () => void, ms: number) => TimerHandle
  clearTimeout: (h: TimerHandle) => void
  now: () => number
  log?: (msg: string) => void
}

export interface FrameScheduler {
  start(): void
  stop(): void
  suspend(): void
  resume(): void
  dispose(): void
  isRunning(): boolean
  isSuspended(): boolean
  pendingCount(): number
}

export function defaultSchedulerEnv(log?: (msg: string) => void): SchedulerEnv {
  // 卡片的 JS 运行时没有 globalThis（直接引用会抛 ReferenceError，整页白屏），
  // 这里只用 typeof 探测全局函数，未声明的标识符 typeof 不会抛错。
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : undefined
  const caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : undefined
  return {
    requestAnimationFrame: raf && caf ? (cb) => raf(cb) : undefined,
    cancelAnimationFrame: raf && caf ? (id) => caf(id) : undefined,
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h),
    now: () => Date.now(),
    log,
  }
}

export function createFrameScheduler(onFrame: (now: number) => void, env: SchedulerEnv): FrameScheduler {
  const useRaf = typeof env.requestAnimationFrame === 'function' && typeof env.cancelAnimationFrame === 'function'
  let wanted = false // 业务希望循环在跑
  let suspended = false // 页面隐藏
  let disposed = false
  let ticket = 0
  let rafId: number | null = null
  let timer: TimerHandle | null = null

  const cancelPending = () => {
    ticket += 1
    if (rafId !== null && env.cancelAnimationFrame) env.cancelAnimationFrame(rafId)
    rafId = null
    if (timer !== null) env.clearTimeout(timer)
    timer = null
  }

  const schedule = () => {
    if (disposed || suspended || !wanted) return
    if (rafId !== null || timer !== null) return
    const my = ++ticket
    if (useRaf) {
      rafId = env.requestAnimationFrame!(() => {
        if (my !== ticket) return
        rafId = null
        tick()
      })
    } else {
      timer = env.setTimeout(() => {
        if (my !== ticket) return
        timer = null
        tick()
      }, 16)
    }
  }

  const tick = () => {
    if (disposed || suspended || !wanted) return
    onFrame(env.now())
    // onFrame 里可能调用了 stop / suspend / dispose
    schedule()
  }

  return {
    start() {
      if (disposed) return
      wanted = true
      schedule()
    },
    stop() {
      wanted = false
      cancelPending()
    },
    suspend() {
      if (disposed || suspended) {
        env.log?.('[scheduler] hide ignored (already hidden or disposed)')
        return
      }
      suspended = true
      cancelPending()
      env.log?.(`[scheduler] hide: paused render loop (wasRunning=${wanted})`)
    },
    resume() {
      if (disposed || !suspended) {
        env.log?.('[scheduler] show ignored (not hidden or disposed)')
        return
      }
      suspended = false
      schedule()
      env.log?.(`[scheduler] show: render loop ${wanted ? 'resumed' : 'stays idle'}`)
    },
    dispose() {
      disposed = true
      wanted = false
      cancelPending()
    },
    isRunning: () => wanted && !suspended && !disposed,
    isSuspended: () => suspended,
    pendingCount: () => (rafId !== null ? 1 : 0) + (timer !== null ? 1 : 0),
  }
}

/** 可暂停的歌曲时钟：time() 返回歌曲时间（毫秒），暂停期间不走 */
export interface GameClock {
  start(atSongMs?: number): void
  pause(): void
  resume(): void
  /** 用外部权威时间（如音频 currentTime）校正 */
  sync(songMs: number): void
  time(): number
  isPaused(): boolean
}

export function createGameClock(now: () => number): GameClock {
  let origin = 0
  let pausedAt: number | null = null
  return {
    start(atSongMs = 0) {
      origin = now() - atSongMs
      pausedAt = null
    },
    pause() {
      if (pausedAt === null) pausedAt = now()
    },
    resume() {
      if (pausedAt === null) return
      origin += now() - pausedAt
      pausedAt = null
    },
    sync(songMs: number) {
      origin = (pausedAt ?? now()) - songMs
    },
    time() {
      return (pausedAt ?? now()) - origin
    },
    isPaused: () => pausedAt !== null,
  }
}
