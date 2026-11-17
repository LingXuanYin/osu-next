// 175：纹理桥「换套后旧套销毁」单测的帧时钟桩（不是产品代码）。桥在换套后用 `requestAnimationFrame` 数帧再销毁旧套（`textureSetRetirement.ts`），
// Node 里没有渲染帧，这里装一个手动推进的：`stepFrame()` 跑完此刻排着的回调（回调里新排的算下一帧），与浏览器逐帧的语义一致。

import type { TestContext } from 'node:test'

export interface FakeFrames {
  /** 推进一帧。 */
  stepFrame(): void
}

export function installFakeFrames(t: TestContext): FakeFrames {
  const g = globalThis as { requestAnimationFrame?: unknown }
  const had = 'requestAnimationFrame' in g
  const saved = g.requestAnimationFrame
  let queue: Array<() => void> = []
  g.requestAnimationFrame = (callback: () => void): number => queue.push(callback)
  t.after(() => {
    if (had) g.requestAnimationFrame = saved
    else delete g.requestAnimationFrame
  })
  return {
    stepFrame() {
      const running = queue
      queue = []
      for (const callback of running) callback()
    },
  }
}
