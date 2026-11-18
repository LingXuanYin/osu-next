// 235：界面音效预合成的 Worker 入口。主线程侧见 `uiSamplePrewarm.ts`；`typeof Worker === 'undefined'` 的环境（Node 单测）完全不会加载这个文件。
// 写法照 `src/modes/catch/argonAtlasWorker.ts`：不引入 `webworker` lib，用 `globalThis` + 显式形状，只在这一小段边界代码里放宽类型。

import { runUiSynthRequest, type UiSynthRequest, type UiSynthResponse } from './uiSynthWorkerCore.ts'

const scope = globalThis as unknown as {
  postMessage: (message: UiSynthResponse, transfer: ArrayBuffer[]) => void
  onmessage: ((event: { data: UiSynthRequest }) => void) | null
}

scope.onmessage = (event) => {
  runUiSynthRequest(event.data, (response, transfer) => scope.postMessage(response, transfer))
}
