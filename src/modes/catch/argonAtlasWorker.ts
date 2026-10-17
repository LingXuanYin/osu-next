// Argon 图集烘焙的 worker 入口（19f-b）。主线程侧见 `argonAtlasBake.ts`；`typeof Worker === 'undefined'` 的环境（Node 单测）
// 完全不会加载这个文件。写法照 `src/difficulty/worker.ts`：不引入 `webworker` lib，`self` 按 `any` 处理，只在这一小段边界代码里放宽类型。

import { bakeArgonAtlas } from './argonAtlas.ts'
import type { ArgonAtlasWorkerRequest, ArgonAtlasWorkerResponse } from './argonAtlasBake.ts'

// 照 `difficulty/worker.ts` 的做法：用 `globalThis` + 显式形状，不用 `self` 标识符（避免与 DOM lib 里已声明的 `self` 类型冲突）。
const scope = globalThis as unknown as {
  postMessage: (message: ArgonAtlasWorkerResponse, transfer?: ArrayBuffer[]) => void
  onmessage: ((event: { data: ArgonAtlasWorkerRequest }) => void) | null
}

scope.onmessage = (event: { data: ArgonAtlasWorkerRequest }): void => {
  let response: ArgonAtlasWorkerResponse
  try {
    const { data } = bakeArgonAtlas(event.data.tileScale)
    // 转移（不是拷贝）：`data.buffer` 恰好是整张图集（`new Uint8Array(w*h*4)` 独占一块 ArrayBuffer）。
    response = { ok: true, buffer: data.buffer as ArrayBuffer }
    scope.postMessage(response, [data.buffer as ArrayBuffer])
  } catch (err) {
    response = { ok: false, error: err instanceof Error ? err.message : String(err) }
    scope.postMessage(response)
  }
}
