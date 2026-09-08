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

import { getDifficultyCalculator } from './registry.ts'
import { createChunkGate } from './chunkYield.ts'
import { rehydrateBeatmapControlPoints } from './beatmapWorkerSnapshot.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'
import type { RulesetId } from './types.ts'
import type { Beatmap } from '../beatmap/types.ts'
import type { ControlPoint } from '../beatmap/controlPoints.ts'

export interface DifficultyWorkerRequest {
  readonly id: number
  readonly mode: RulesetId
  readonly mods: readonly string[]
  readonly beatmap: Beatmap
  readonly controlPointSnapshot: readonly ControlPoint[]
}

export type DifficultyWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly attributes: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string }

export async function handleDifficultyWorkerRequest(request: DifficultyWorkerRequest): Promise<DifficultyWorkerResponse> {
  const beatmap = rehydrateBeatmapControlPoints(request.beatmap, request.controlPointSnapshot)

  try {
    // osu! 走带闸门的分片路径（唯一目前实现的模式，13 号票落地后在这里按 mode 分支）；
    // 其余模式暂时经 `getDifficultyCalculator` 走各自默认（不分片）的 `calculate`，
    // 待 13 号票补上各自的分片入口后再切过来。
    const attributes =
      request.mode === 'osu' ? await calculateOsuDifficulty(beatmap, request.mods, createChunkGate()) : await getDifficultyCalculator(request.mode).calculate(beatmap, request.mods)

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
const workerGlobal = globalThis as unknown as { postMessage?: (message: DifficultyWorkerResponse) => void; onmessage?: (event: { data: DifficultyWorkerRequest }) => void }

if (typeof workerGlobal.postMessage === 'function') {
  workerGlobal.onmessage = (event) => {
    void handleDifficultyWorkerRequest(event.data).then((response) => workerGlobal.postMessage!(response))
  }
}
