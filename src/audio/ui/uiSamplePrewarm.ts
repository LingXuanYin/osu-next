// 232：界面音效样本的空闲期预合成。
//
// `uiSampleSamples` 第一次用到某个样本才合成（`settingsPopIn` 一次约 8 ms，远端读数，见 close-2026-11-14/c-settcold.md），合成就落在第一次点击 / 悬停的任务里。
// 这里在启动之后的空闲时段，把全部样本按序合成进同一份共享缓存（`sharedUiSampleCache`）：一个样本一个切片，一个切片就是一个空闲回调。
// 规矩同 `deferredDisposal.ts`（213）：空闲时段剩余时间不到一个切片（`SLICE_BUDGET_MS`）就等下一个空闲时段；一直等不到空闲，`FORCE_AFTER_MS` 后强制做一个。
// 合成参数与播放时序都不变：预合成只是把第一次合成的时刻提前，同一个 `SoundSpec` 恒得同一段采样。
//
// 235：232 的做法在主线程上合成，最长一片 19–23 ms（远端读数），超时强制时会压住一帧。现在优先把计算放进 Web Worker（`uiSynthWorker.ts`），
// 结果以可转移的 `ArrayBuffer` 回来，主线程只做入缓存；没有 Worker、起不来或中途出错就退回下面的空闲回调路径。播放时缓存没命中的同步合成不变。

import { sharedUiSampleCache, UI_SAMPLE_IDS, type UiSampleCache, type UiSampleId } from './uiSamples.ts'
import type { UiSynthRequest, UiSynthResponse } from './uiSynthWorkerCore.ts'

/** 一个切片需要的空闲时长（毫秒）：空闲时段剩余时间不到它就等下一个空闲时段。取 4 ms 与 213 的队列同档。Node 稳态下最重的 `pauseLoop`（2 s 循环底噪）约 5 ms；远端浏览器里首次合成的最长切片在 19–23 ms（两次运行，`pauseLoop` 一次为 22.9 ms），超出预算，见 `close-2026-11-14/c-presynth.md`。 */
export const SLICE_BUDGET_MS = 4
/** 一直等不到空闲（页面一直有动画）时，排着的下一个样本最迟这么久之后强制做：98 个样本 × 200 ms ≈ 20 s 是最坏情况的上界。远端主菜单上空闲回调大多按空闲报出：最终版一次读数里，首片开始到完成标记只用了约 1.8 s，超时很少成为瓶颈。 */
export const FORCE_AFTER_MS = 200

/** trace 里的标记名：一个切片一对，前后各打一个（按名字归因，同 213 的 `TEARDOWN_MARKS`）；队列走完（每个样本都轮到过一次）时打一次 `done`。 */
export const PREWARM_MARKS = {
  sliceBegin: 'ow:uisamples:slice:begin',
  sliceEnd: 'ow:uisamples:slice:end',
  done: 'ow:uisamples:prewarm:done',
  /** 235：预合成走哪条路（`detail` 为 `worker` 或 `idle`）；Worker 中途失败退回空闲回调时会再打一次 `idle`，取最后一个。 */
  mode: 'ow:uisamples:prewarm:mode',
} as const

/** 230 在设置抽屉挂载时就预合成的两个（展开、收起）：排在最前，抽屉首次展开的点击不必等整队。 */
export const PREWARM_FIRST: readonly UiSampleId[] = ['settingsPopIn', 'overlayPopOut']

export interface IdleDeadlineLike {
  readonly didTimeout: boolean
  timeRemaining(): number
}

/** 预合成对外界的全部依赖；单测注入假的。 */
export interface UiSamplePrewarmDeps {
  /** 排一个空闲回调，返回取消函数。 */
  requestIdle(callback: (deadline: IdleDeadlineLike) => void, timeoutMs: number): () => void
  /** 打一个标记；`detail` 是这个切片的样本 id。 */
  mark(name: string, detail?: string): void
  /** 某个样本合成抛错：报出去，但不拦着后面的样本。 */
  reportError(err: unknown): void
  /** 235：起预合成用的 Worker；返回 `null`（没有 `Worker` 的环境）或抛错都表示用不了，退回空闲回调。 */
  createWorker(): UiSynthWorkerLike | null
}

/** 抽象出来给单测注入（假 Worker）。形状是 `Worker` 的子集。 */
export interface UiSynthWorkerLike {
  onmessage: ((event: { data: UiSynthResponse }) => void) | null
  onerror: ((event: unknown) => void) | null
  onmessageerror: ((event: unknown) => void) | null
  postMessage(message: UiSynthRequest): void
  terminate(): void
}

/** 浏览器里的默认依赖：空闲信号用 `requestIdleCallback`；没有它的环境退到定时器（每次按超时被叫醒，只做一个切片）。 */
const browserDeps: UiSamplePrewarmDeps = {
  requestIdle(callback, timeoutMs) {
    const w = window as { requestIdleCallback?: (cb: (d: IdleDeadlineLike) => void, opts: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
    if (w.requestIdleCallback && w.cancelIdleCallback) {
      const id = w.requestIdleCallback(callback, { timeout: timeoutMs })
      return () => w.cancelIdleCallback!(id)
    }
    const id = setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 100)
    return () => clearTimeout(id)
  },
  mark(name, detail) {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(name, detail === undefined ? undefined : { detail })
  },
  reportError(err) {
    queueMicrotask(() => {
      throw err
    })
  },
  createWorker() {
    if (typeof Worker === 'undefined') return null
    return new Worker(new URL('./uiSynthWorker.ts', import.meta.url), { type: 'module' }) as unknown as UiSynthWorkerLike
  },
}

/** 启动预合成：返回取消函数。全部样本都进了缓存之后自行停。不传的依赖用浏览器的；缓存默认是 `uiSampleSamples` 共用的那一份。
 *
 *  235：先试 Worker（计算在后台线程，主线程每个样本只做一次入缓存）；没有 Worker、起不来、或者中途出错，退回 232 的空闲回调做法接着合成没送达的。 */
export function startUiSamplePrewarm(overrides: Partial<UiSamplePrewarmDeps> = {}, cache: UiSampleCache = sharedUiSampleCache): () => void {
  const deps: UiSamplePrewarmDeps = { ...browserDeps, ...overrides }
  const order: readonly UiSampleId[] = [...PREWARM_FIRST, ...UI_SAMPLE_IDS]
  let finished = false
  let cancelPath: () => void = () => {}

  const markDone = (): void => {
    if (finished) return
    finished = true
    deps.mark(PREWARM_MARKS.done)
  }
  const runIdlePath = (): void => {
    deps.mark(PREWARM_MARKS.mode, 'idle')
    cancelPath = startIdlePath(deps, cache, order, markDone)
  }

  const worker = tryCreateWorker(deps)
  const workerCancel = worker ? startWorkerPath(worker, deps, cache, order, markDone, runIdlePath) : null
  if (workerCancel) cancelPath = workerCancel
  else runIdlePath()

  return () => {
    cancelPath()
    cancelPath = () => {}
  }
}

function tryCreateWorker(deps: UiSamplePrewarmDeps): UiSynthWorkerLike | null {
  try {
    return deps.createWorker()
  } catch {
    return null
  }
}

/** 232 的空闲回调路径：一个样本一个空闲回调，主线程同步合成。返回取消函数。 */
function startIdlePath(deps: UiSamplePrewarmDeps, cache: UiSampleCache, order: readonly UiSampleId[], markDone: () => void): () => void {
  let cursor = 0
  let stopped = false
  let cancelIdle: (() => void) | null = null

  /** 下一个还没进缓存的样本（已经被别处合成过的跳过）。 */
  const nextCold = (): UiSampleId | undefined => {
    while (cursor < order.length && cache.has(order[cursor]!)) cursor++
    return order[cursor]
  }
  const schedule = (): void => {
    if (stopped || cancelIdle) return
    if (nextCold() === undefined) {
      markDone()
      return
    }
    cancelIdle = deps.requestIdle((deadline) => {
      cancelIdle = null
      if (stopped) return
      // 超时是被强制叫醒的：做一个。否则只在剩余时间够一个切片时做，不够就让到下一个空闲时段。
      const id = nextCold()
      if (id !== undefined && (deadline.didTimeout || deadline.timeRemaining() >= SLICE_BUDGET_MS)) {
        deps.mark(PREWARM_MARKS.sliceBegin, id)
        try {
          cache.samples(id)
        } catch (err) {
          deps.reportError(err)
        } finally {
          cursor++
          deps.mark(PREWARM_MARKS.sliceEnd, id)
        }
      }
      schedule()
    }, FORCE_AFTER_MS)
  }

  schedule()
  return () => {
    stopped = true
    cancelIdle?.()
    cancelIdle = null
  }
}

/** 235 的 Worker 路径：一次请求交出整队（去重、跳过已在缓存里的），Worker 按序一个个算好转移回来；主线程每收到一个就入缓存。
 *  返回取消函数；返回 null 表示没能起来（`postMessage` 抛错），由调用方走空闲路径。起来之后的失败（`error` / `messageerror`）经 `fallback` 退回空闲路径。 */
function startWorkerPath(worker: UiSynthWorkerLike, deps: UiSamplePrewarmDeps, cache: UiSampleCache, order: readonly UiSampleId[], markDone: () => void, fallback: () => void): (() => void) | null {
  const ids = [...new Set(order)].filter((id) => !cache.has(id))
  let closed = false
  let settled = 0

  const close = (): void => {
    if (closed) return
    closed = true
    worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    try {
      worker.terminate()
    } catch {
      // terminate 自己失败不影响后面
    }
  }
  const fail = (): void => {
    if (closed) return
    close()
    fallback()
  }

  worker.onmessage = (event) => {
    if (closed) return
    const response = event.data
    settled++
    if (!response.ok) {
      deps.reportError(new Error(`ui sample presynth worker failed on ${response.id}: ${response.error}`))
    } else if (!cache.has(response.id)) {
      // 主线程上属于预合成的全部工作就是这一小段：把转移过来的 ArrayBuffer 包成 Int16Array 放进缓存。
      deps.mark(PREWARM_MARKS.sliceBegin, response.id)
      try {
        cache.put(response.id, new Int16Array(response.buffer))
      } catch (err) {
        deps.reportError(err)
      } finally {
        deps.mark(PREWARM_MARKS.sliceEnd, response.id)
      }
    }
    if (settled >= ids.length) {
      close()
      markDone()
    }
  }
  worker.onerror = fail
  worker.onmessageerror = fail

  if (ids.length === 0) {
    close()
    markDone()
    return () => {}
  }
  deps.mark(PREWARM_MARKS.mode, 'worker')
  try {
    worker.postMessage({ ids })
  } catch {
    close()
    return null
  }
  return close
}
