// 124 / F-01：.osz 解包与谱面解析的 Worker 入口。协议与纯函数在 `oszWorkerProtocol.ts`，主线程客户端在 `oszOffThread.ts`。
// 类型取舍同 `difficulty/worker.ts`：不引入 `webworker` lib，Worker 全局按最小形状声明。

import { handleOszWorkerRequest, type OszWorkerRequest, type OszWorkerResponse } from './oszWorkerProtocol.ts'

const workerGlobal = globalThis as unknown as {
  postMessage?: (message: OszWorkerResponse, transfer: ArrayBuffer[]) => void
  onmessage?: (event: { data: OszWorkerRequest }) => void
}

if (typeof workerGlobal.postMessage === 'function') {
  workerGlobal.onmessage = (event) => {
    const { response, transfer } = handleOszWorkerRequest(event.data)
    workerGlobal.postMessage!(response, transfer)
  }
}
