// 213：卸载时的重活（销毁渲染器的池、场景的精灵与纹理、归还 Pixi 应用）挪出卸载那一刻，排在浏览器空闲时逐项做。
//
// 官方 `Player.cs:1198` 的注释写明「子组件的销毁是异步的」（`disposal of child components is asynchronous`）：Player 退出时，
// 屏幕栈只摘掉它，销毁在后台线程做，不占 UI 帧。浏览器里没有后台线程可用（Pixi / GL 对象都在主线程上），能做的是不压在退出后的那几帧里：
// 退出回到选歌页时，选歌页的入场动画、工具栏滑入正在逐帧跑，游玩屏卸载同步做完 7–15 ms（远端读数），叠在其中某一帧上。
//
// 规矩：
//   · 排进来的步骤按入队顺序做，一个步骤一个切片；每个切片自己是一个任务，前后打 `performance.mark`（trace 里按名字归因）。
//   · 空闲时段里剩余时间够一个切片（`SLICE_BUDGET_MS`）才做；一直等不到空闲就在 `FORCE_AFTER_MS` 后强制做一个，保证队列走得完。
//   · `flush()` 把剩下的全部同步做完，供「接下来要用到它们腾出的东西」的一方调用（下一局取 Pixi 应用之前，见 `PixiApp.ts`），
//     所以排队只改变销毁发生的时刻，不改变「下一局开始时上一局的销毁已经完成」这条顺序。
//   · 一个步骤抛错不拦着后面的：错误照常冒出去（页面照样报；`flush` 里交给 `reportError`，不打断调用方），队列接着走。

export interface DisposalStep {
  /** 只用于 trace 里分辨切片。 */
  readonly name: string
  run(): void
}

/** 一个切片按多长估算：空闲时段剩余时间不到它就等下一个空闲时段。当前最重的一个（模式渲染器自己的销毁）远端 3–6 ms。 */
export const SLICE_BUDGET_MS = 4
/** 一直等不到空闲（页面一直有动画）时，排着的第一步最迟这么久之后强制做。 */
export const FORCE_AFTER_MS = 1500

/** trace 里的标记名；`tests/213-gameplay-teardown.spec.ts` 按它归因。 */
export const TEARDOWN_MARKS = {
  syncBegin: 'ow:teardown:sync:begin',
  syncEnd: 'ow:teardown:sync:end',
  sliceBegin: 'ow:teardown:slice:begin',
  sliceEnd: 'ow:teardown:slice:end',
} as const

export interface IdleDeadlineLike {
  readonly didTimeout: boolean
  timeRemaining(): number
}

/** 队列对外界的全部依赖；单测注入假的。 */
export interface DisposalQueueDeps {
  /** 排一个空闲回调，返回取消函数。没有 `requestIdleCallback` 的环境退到定时器（每次按超时被叫醒处理，只做一个切片）。 */
  requestIdle(callback: (deadline: IdleDeadlineLike) => void, timeoutMs: number): () => void
  mark(name: string): void
  /** `flush` 里某一步抛了错：报出去但不抛给调用方。 */
  reportError(err: unknown): void
}

export interface DisposalQueue {
  /** 入队。已有的步骤排在前面。 */
  defer(steps: readonly DisposalStep[]): void
  /** 把排着的步骤全部同步做完（顺序不变）。队列空时是空操作。 */
  flush(): void
  /** 还排着几个步骤。 */
  readonly pending: number
}

export function createDisposalQueue(deps: DisposalQueueDeps): DisposalQueue {
  const queue: DisposalStep[] = []
  let cancelScheduled: (() => void) | null = null

  const runSlice = (step: DisposalStep): void => {
    deps.mark(TEARDOWN_MARKS.sliceBegin)
    try {
      step.run()
    } finally {
      deps.mark(TEARDOWN_MARKS.sliceEnd)
    }
  }

  const schedule = (): void => {
    if (cancelScheduled || queue.length === 0) return
    cancelScheduled = deps.requestIdle((deadline) => {
      cancelScheduled = null
      try {
        // 超时是被强制叫醒的：只做一个，让出之后再说；否则空闲时段里能装几个装几个。
        while (queue.length > 0) {
          if (!deadline.didTimeout && deadline.timeRemaining() < SLICE_BUDGET_MS) break
          runSlice(queue.shift()!)
          if (deadline.didTimeout) break
        }
      } finally {
        schedule()
      }
    }, FORCE_AFTER_MS)
  }

  return {
    defer(steps) {
      queue.push(...steps)
      schedule()
    },
    flush() {
      if (cancelScheduled) {
        cancelScheduled()
        cancelScheduled = null
      }
      while (queue.length > 0) {
        try {
          runSlice(queue.shift()!)
        } catch (err) {
          // 调用方（下一局取应用）要接着往下走，也不能打断后面的步骤：错误交给 `reportError`（默认挪到微任务里抛，页面照样报）。
          deps.reportError(err)
        }
      }
    },
    get pending() {
      return queue.length
    },
  }
}

const defaultDeps: DisposalQueueDeps = {
  requestIdle(callback, timeoutMs) {
    const w = window as { requestIdleCallback?: (cb: (d: IdleDeadlineLike) => void, opts: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
    if (w.requestIdleCallback && w.cancelIdleCallback) {
      const id = w.requestIdleCallback(callback, { timeout: timeoutMs })
      return () => w.cancelIdleCallback!(id)
    }
    // 没有空闲信号：每次定时器只做一个切片（按「超时被叫醒」的路径走）。
    const id = setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 100)
    return () => clearTimeout(id)
  },
  reportError(err) {
    queueMicrotask(() => {
      throw err
    })
  },
  mark(name) {
    // 标记只是给 trace 看的；不支持的环境（单测的 Node）静默。
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(name)
  },
}

const shared = createDisposalQueue(defaultDeps)

/** 游玩屏卸载的重活入队（见文件头）。 */
export function deferDisposal(steps: readonly DisposalStep[]): void {
  shared.defer(steps)
}

/** 做完所有排着的销毁。 */
export function flushDisposals(): void {
  shared.flush()
}

export function pendingDisposals(): number {
  return shared.pending
}

// 220：只读的「队列已空」信号给测试（`tests/141-pixi-app-reuse.spec.ts` 读 GPU 纹理源之前等它为 0，不用固定延时）。
// 游玩屏卸载把销毁排进空闲队列（213），结算页刚露面时队列里常还有 4–5 项，此刻读到的纹理源是「销毁做到一半」的数。
if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') (window as unknown as { __owPendingDisposals?: () => number }).__owPendingDisposals = pendingDisposals

/** 卸载里同步做的那一段的起止标记（切片的标记由队列自己打）。 */
export function markTeardown(name: typeof TEARDOWN_MARKS.syncBegin | typeof TEARDOWN_MARKS.syncEnd): void {
  defaultDeps.mark(name)
}
