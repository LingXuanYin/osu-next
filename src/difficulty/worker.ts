// 星级计算的 worker 入口脚本——真正在后台线程里跑计算的地方。`workerClient.ts` 是主线程侧的
// 客户端，两者通过结构化克隆的消息互通；`typeof Worker === 'undefined'` 的环境（Node 测试）完全
// 不会加载这个文件，走的是 `workerClient.ts` 里的本地同步 fallback。
//
// **本文件不是"主线程冻结问题的解法"，是解法本身**：真正的解法就是把计算搬到这个独立线程里跑，
// `chunkYield.ts` 的让出闸门只是在没有真实 Worker 的环境（Node 测试）下，让同一份计算逻辑不至于
// 长时间独占事件循环——两者是叠加关系，不是二选一（14 号票草稿 §2.5 已更正 `chunkYield.ts` 旧头
// 注释里"闸门=解法"这个说法）。
//
// **类型层面的取舍**：本项目 `tsconfig.app.json` 走 DOM lib（Svelte 组件需要），而 Worker 全局作用域
// 的类型来自 `webworker` lib——两者在同一个 TS program 里混用会互相冲突（`self`/`postMessage` 等
// 全局声明打架）。这里不额外引入 `webworker` lib，`self` 按 `any` 处理，只在这一个文件、这一小段
// 边界代码里放宽类型；其余代码仍然全程类型安全。

import { createChunkGate } from './chunkYield.ts'
import { rehydrateBeatmapControlPoints } from './beatmapWorkerSnapshot.ts'
import { ArchiveBeatmapCache, computeDifficulty, type ArchiveDifficultyRequest } from './archiveDifficulty.ts'
import type { RulesetId } from './types.ts'
import type { Beatmap } from '../beatmap/types.ts'
import type { ControlPoint } from '../beatmap/controlPoints.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

export interface DifficultyWorkerRequest {
  readonly id: number
  readonly mode: RulesetId
  readonly mods: readonly string[]
  /** 22i：mod 的设置值（`src/mods/modSettings.ts` 的 `SelectedModSettings`）；缺省全取默认。 */
  readonly modSettings?: SelectedModSettings
  readonly beatmap: Beatmap
  readonly controlPointSnapshot: readonly ControlPoint[]
}

/** 250：从归档字节直接算（`archiveDifficulty.ts`）。回的 `attributes` 是 `ArchiveDifficultyOutcome`。 */
export interface DifficultyWorkerArchiveRequest {
  readonly id: number
  readonly kind: 'archive'
  readonly request: ArchiveDifficultyRequest
}

/** 250：丢掉键以 `prefix` 开头的解析结果。不回消息。 */
export interface DifficultyWorkerForgetMessage {
  readonly kind: 'forget'
  readonly prefix: string
}

export type DifficultyWorkerMessage = DifficultyWorkerRequest | DifficultyWorkerArchiveRequest | DifficultyWorkerForgetMessage

export type DifficultyWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly attributes: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string }

export async function handleDifficultyWorkerRequest(request: DifficultyWorkerRequest): Promise<DifficultyWorkerResponse> {
  try {
    // 34b 修复轮：`rehydrateBeatmapControlPoints` 原本在 try 外面调用——它一旦抛错（例如
    // `controlPointSnapshot` 里混进了畸形数据），`handleDifficultyWorkerRequest` 本身就会
    // reject，而 worker.ts 底部的 `onmessage` 只有 `.then(...)` 没有 `.catch(...)`，
    // 这个 reject 会变成 worker 全局作用域里的一个未处理 rejection——它**不会**触发主线程
    // `workerClient.ts` 的 `worker.onerror`（那是给同步异常/脚本加载失败用的，跨 Worker 边界
    // 的 unhandled rejection 不会转成 `ErrorEvent`），于是这条请求的 `pending` 条目永远等不到
    // resolve/reject，`calculateStarRating` 的 `await` 也就永远挂起，导入进度卡死不报错。挪进
    // try 之后，同一个错误改走下面 `catch` 分支正常 `postMessage` 一个 `{ok:false}` 响应，
    // `workerClient.ts` 的 pending 条目会被正常 reject，`calculateStarRating` 的 catch 能接住。
    const beatmap = rehydrateBeatmapControlPoints(request.beatmap, request.controlPointSnapshot)

    // 四个模式全部走带闸门的分片路径——12 号票（osu!）与 13 号票（taiko/catch/mania）的计算器
    // 都接受同一个 `ChunkGate` 参数，语义完全一致（见 `chunkYield.ts` 头注释）。
    const attributes = await computeDifficulty(beatmap, request.mode, request.mods, createChunkGate(), request.modSettings)
    return { id: request.id, ok: true, attributes }
  } catch (error) {
    return { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// 只在真正的 Worker 全局作用域里挂监听——`handleDifficultyWorkerRequest` 本身是纯函数，
// `workerClient.ts` 的 Node fallback 与测试都可以直接调用它，不需要经过 `self`。用 `globalThis`
// + `any` 而不是 `self` 标识符本身，是为了不与 DOM lib 里已经全局声明的 `self`（类型不同）打架
// ——这段只在真正的 Worker 环境里才会执行到，运行时形状由 Worker 全局作用域保证，这里不追求
// 编译期类型精确。
/** 250：归档直算的请求。解析缓存是这个线程自己的（`ArchiveBeatmapCache`）；出错同上面一样回 `{ok:false}`，不留未处理的 rejection。 */
export async function handleArchiveDifficultyRequest(cache: ArchiveBeatmapCache, message: DifficultyWorkerArchiveRequest): Promise<DifficultyWorkerResponse> {
  try {
    // `calculate` 的同步段（查缓存、解析、落缓存）在这次消息处理里就做完，后到的 `forget` 消息一定排在它后面（见 `archiveDifficulty.ts` 文件头）。
    return { id: message.id, ok: true, attributes: await cache.calculate(message.request, createChunkGate()) }
  } catch (error) {
    return { id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const workerGlobal = globalThis as unknown as { postMessage?: (message: DifficultyWorkerResponse) => void; onmessage?: (event: { data: DifficultyWorkerMessage }) => void }

if (typeof workerGlobal.postMessage === 'function') {
  const archiveCache = new ArchiveBeatmapCache()
  workerGlobal.onmessage = (event) => {
    const message = event.data
    if ('kind' in message) {
      if (message.kind === 'forget') archiveCache.forget(message.prefix)
      else void handleArchiveDifficultyRequest(archiveCache, message).then((response) => workerGlobal.postMessage!(response))
      return
    }
    void handleDifficultyWorkerRequest(message).then((response) => workerGlobal.postMessage!(response))
  }
}
