// 23c：音轨时间伸缩的 worker 入口。主线程侧见 `stretchTrack.ts`。一首 3 分钟的立体声在本机要几百毫秒（`timeStretch.ts`），
// 放在主线程会卡住过渡屏的动画，所以挪到这里。写法照 `src/modes/catch/argonAtlasWorker.ts`：`self` 用 `globalThis` + 显式形状。

import { timeStretch } from './timeStretch.ts'
import type { TimeStretchRequest, TimeStretchResponse } from './stretchTrack.ts'

const scope = globalThis as unknown as {
  postMessage: (message: TimeStretchResponse, transfer?: ArrayBuffer[]) => void
  onmessage: ((event: { data: TimeStretchRequest }) => void) | null
}

scope.onmessage = (event: { data: TimeStretchRequest }): void => {
  const { channels, sampleRate, tempo } = event.data
  const out = timeStretch(channels, sampleRate, tempo)
  scope.postMessage({ channels: out }, out.map((c) => c.buffer as ArrayBuffer))
}
