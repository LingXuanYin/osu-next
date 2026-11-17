import type { Page } from '@playwright/test'

// 159：读合成像素之前，让游玩画布的每一帧在交给合成器之前都已在 GPU 上画完。
//
// 远端（RTX 4090 D，Linux，headless ozone + ANGLE GL-EGL）取证（`.scratch/.../close-2026-11-14/c-frames.md`）：
// - 画布偶发整帧黑（36c 的加载夹具，postrender 里同帧读回 6 / 34719 帧）或缺一批绘制（19f 漏接夹具，截图里果实中心白点缺失，约 0.6% 的截图）。
// - 出事的帧发出的 WebGL 调用与前后的正常帧逐条相同（同一程序、VAO、纹理绑定，帧内没有缓冲 / 纹理上传，没有 RT、滤镜），
//   把同一帧原样再画一遍立即正确；本机 D3D11 从未出现。产品这一帧没有漏画，丢的是帧交出去之后的那一段。
// - 每帧画完后 `gl.finish()`：整帧黑 0 / 34911 帧；逐帧读回（同样会等 GPU 画完）时截图缺白点 0 次。
// 所以量像素的读法在读之前打开这个同步：它不改变产品画什么，只保证截到的是画完的帧——产品真的没画的东西（持续缺失）照样截不到、断言照样红。
//
// 做法：包一层 `requestAnimationFrame`，每个 rAF 回调跑完后对游玩画布的上下文 `finish()`。产品的渲染只发生在它自己的 rAF 回调里
// （`Gameplay.svelte` 的 loop / loadingFrame，Pixi ticker 关着），包装在调用时生效，所以装上后的下一帧起就覆盖到。不碰产品代码，也不需要 Pixi 的钩子。

/** 打开画布逐帧同步（幂等）；第一次打开后等两帧，保证此后截到的帧都是同步过的。 */
export async function syncCanvasFrames(page: Page): Promise<void> {
  const fresh = await page.evaluate(() => {
    const w = window as unknown as { __owFrameSync?: { finishes: number } }
    if (w.__owFrameSync) return false
    const state = { finishes: 0 }
    w.__owFrameSync = state
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb: FrameRequestCallback): number =>
      raf((ts) => {
        try {
          cb(ts)
        } finally {
          const canvas = document.querySelector('[data-testid="playfield-stage"] canvas') as HTMLCanvasElement | null
          const gl = canvas ? ((canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null) : null
          if (gl && !gl.isContextLost()) {
            gl.finish()
            state.finishes++
          }
        }
      })
    return true
  })
  if (!fresh) return
  // 装上之后，产品 loop 要先用新的 rAF 登记一次，下一帧才会被同步；再多等一帧，让合成器手里的也是同步过的帧。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      }),
  )
}
