// Argon 图集的烘焙调度（19f-b，「审 2a 后」第 1 条）：把 `argonAtlas.ts` 的烘焙放进 worker，用**可转移的 `ArrayBuffer`**
// 回传（不用 `SharedArrayBuffer`：本站不开跨源隔离（没有 COOP/COEP 响应头））；worker 起不来（没有 `Worker`、脚本加载失败、`error` / `messageerror`）时退到**分帧**烘焙。
//
// 一个页面会话只烘一次：`startArgonAtlasBake()` 返回模块级的同一个 Promise，之后复用；
// 渲染器在 `create()` 里 `await` 它。
// 图集与谱面、皮肤、CS 都无关，且确定（`blobNoisePosition` 由 `statelessRng` 派生），所以缓存没有失效条件。
//
// 两种路径逐字节相同（`argonAtlasBake.test.mts` 钉住：分帧结果 = 同步烘焙；worker 路径在真实浏览器里由 19f 的 e2e 读 `bake.mode`）。

import { argonAtlasLayout, argonBakeJobs, bakeArgonAtlas, runArgonBakeJob, type AtlasLayout } from './argonAtlas.ts'
import type { AtlasCacheStatus } from './argonAtlasCache.ts'

export type ArgonAtlasBakeMode = 'worker' | 'sliced'

export interface ArgonAtlasBake {
  readonly layout: AtlasLayout
  /** RGBA8，每行 `layout.width` 像素，白色 premultiplied。 */
  readonly data: Uint8Array
  readonly mode: ArgonAtlasBakeMode
  /** 从发起烘焙到数据就绪的墙钟毫秒（含 worker 启动与模块加载 / 分帧时让出的时间；缓存命中时是读盘 + 展开的时间）。 */
  readonly bakeMs: number
  /** `mode === 'sliced'` 时，worker 没能用上的原因；本来就没有 `Worker` 时为 'no-worker'。 */
  readonly workerFallbackReason: string | null
  /** 203：数据来自落盘缓存（'hit'）、现烘并已交给 worker 落盘（'miss'）、或没有用缓存（'off'：分帧路径、开发服务器）。 */
  readonly cache: AtlasCacheStatus
}

/** worker 请求 / 响应：请求只有 `tileScale`（单测用），响应是转移回来的 `ArrayBuffer`。 */
export interface ArgonAtlasWorkerRequest {
  readonly tileScale: number
}
export type ArgonAtlasWorkerResponse = { readonly ok: true; readonly buffer: ArrayBuffer; readonly cache?: AtlasCacheStatus } | { readonly ok: false; readonly error: string }

/** 抽象出来给单测注入（假 worker 失败 / 成功）。 */
export interface ArgonWorkerLike {
  onmessage: ((event: { data: ArgonAtlasWorkerResponse }) => void) | null
  onerror: ((event: unknown) => void) | null
  onmessageerror: ((event: unknown) => void) | null
  postMessage(message: ArgonAtlasWorkerRequest): void
  terminate(): void
}

export interface ArgonAtlasBakeDeps {
  /** 起 worker；返回 `null` 表示这个环境没有 worker。收到 `tileScale` 只为单测（真实实现忽略它）。 */
  readonly createWorker: (tileScale: number) => ArgonWorkerLike | null
  readonly now: () => number
  /** 分帧路径每片之间让出主线程。 */
  readonly yieldToEventLoop: () => Promise<void>
  /** 分帧路径每一片的时间预算（毫秒）。 */
  readonly sliceBudgetMs: number
  readonly tileScale: number
}

/** 默认每片 6 ms：一帧 16.7 ms（60 Hz）里留出渲染与输入处理的余量。 */
export const ARGON_BAKE_SLICE_BUDGET_MS = 6

function defaultCreateWorker(_tileScale: number): ArgonWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./argonAtlasWorker.ts', import.meta.url), { type: 'module' }) as unknown as ArgonWorkerLike
}

export function defaultBakeDeps(): ArgonAtlasBakeDeps {
  return {
    createWorker: defaultCreateWorker,
    now: () => performance.now(),
    yieldToEventLoop: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
    sliceBudgetMs: ARGON_BAKE_SLICE_BUDGET_MS,
    tileScale: 1,
  }
}

/** 分帧烘焙：按 job、按行推进，每片至少烘一行，超过预算就让出。结果与同步烘焙逐字节相同。 */
export async function bakeArgonAtlasSliced(deps: Pick<ArgonAtlasBakeDeps, 'now' | 'yieldToEventLoop' | 'sliceBudgetMs' | 'tileScale'>): Promise<{ layout: AtlasLayout; data: Uint8Array; slices: number }> {
  const layout = argonAtlasLayout(deps.tileScale)
  const data = new Uint8Array(layout.width * layout.height * 4)
  let sliceStart = deps.now()
  let slices = 1
  for (const job of argonBakeJobs(layout, deps.tileScale)) {
    for (let row = 0; row < job.rect.h; row++) {
      runArgonBakeJob(data, layout.width, job, row, row + 1)
      if (deps.now() - sliceStart >= deps.sliceBudgetMs) {
        await deps.yieldToEventLoop()
        sliceStart = deps.now()
        slices++
      }
    }
  }
  return { layout, data, slices }
}

async function bakeInWorker(worker: ArgonWorkerLike, deps: ArgonAtlasBakeDeps): Promise<{ data: Uint8Array; cache: AtlasCacheStatus }> {
  const layout = argonAtlasLayout(deps.tileScale)
  const expected = layout.width * layout.height * 4
  return new Promise((resolve, reject) => {
    worker.onmessage = (event) => {
      const response = event.data
      if (!response.ok) return reject(new Error(response.error))
      if (response.buffer.byteLength !== expected) return reject(new Error(`worker returned an ArrayBuffer of length ${response.buffer.byteLength}, expected ${expected}`))
      resolve({ data: new Uint8Array(response.buffer), cache: response.cache ?? 'off' })
    }
    worker.onerror = (event) => reject(new Error(`worker error: ${(event as { message?: string } | undefined)?.message ?? 'unknown'}`))
    worker.onmessageerror = () => reject(new Error('worker messageerror'))
    worker.postMessage({ tileScale: deps.tileScale })
  })
}

/** 烘一次：先试 worker，失败（含「没有 worker」）就分帧。不缓存——缓存见 `startArgonAtlasBake`。 */
export async function bakeArgonAtlasWith(deps: ArgonAtlasBakeDeps): Promise<ArgonAtlasBake> {
  const t0 = deps.now()
  let reason: string | null = null
  let worker: ArgonWorkerLike | null = null
  try {
    worker = deps.createWorker(deps.tileScale)
  } catch (err) {
    reason = `createWorker threw: ${err instanceof Error ? err.message : String(err)}`
  }
  if (worker) {
    try {
      const { data, cache } = await bakeInWorker(worker, deps)
      // 'miss'：worker 回完数据还要把它落盘（`argonAtlasCache.ts`），这时 terminate 会掐掉写到一半的事务；落盘完 worker 自己 `close()`。
      if (cache !== 'miss') worker.terminate()
      return { layout: argonAtlasLayout(deps.tileScale), data, mode: 'worker', bakeMs: deps.now() - t0, workerFallbackReason: null, cache }
    } catch (err) {
      reason = err instanceof Error ? err.message : String(err)
      try {
        worker.terminate()
      } catch {
        // terminate 自己失败不影响回退
      }
    }
  } else if (reason === null) {
    reason = 'no-worker'
  }
  const sliced = await bakeArgonAtlasSliced(deps)
  return { layout: sliced.layout, data: sliced.data, mode: 'sliced', bakeMs: deps.now() - t0, workerFallbackReason: reason, cache: 'off' }
}

let session: Promise<ArgonAtlasBake> | null = null

/** 本页面会话里的唯一一次烘焙（第一次调用时开始，之后都返回同一个 Promise；`deps` 只给单测注入）。 */
export function startArgonAtlasBake(deps: ArgonAtlasBakeDeps = defaultBakeDeps()): Promise<ArgonAtlasBake> {
  if (!session) {
    session = bakeArgonAtlasWith(deps).catch((err: unknown) => {
      session = null // 烘焙整体失败（不该发生）时允许下次重试，错误照常向上抛
      throw err
    })
  }
  return session
}

/** 只给单测：清掉会话缓存。 */
export function resetArgonAtlasBakeSessionForTest(): void {
  session = null
}

/** 同步烘焙的参照结果（单测对拍用），与 worker / 分帧结果逐字节相同。 */
export function bakeArgonAtlasReference(tileScale = 1): Uint8Array {
  return bakeArgonAtlas(tileScale).data
}
