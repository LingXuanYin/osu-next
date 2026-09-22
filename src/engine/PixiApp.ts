// Pixi 生命周期的薄封装：创建/挂载/resize/销毁。**不**驱动任何渲染循环——渲染什么时候画、画不画
// 由调用方（`Gameplay.svelte` 里那一个"主循环只是泵"的 rAF）决定，这里只负责"给我一块 canvas 与
// 一个 stage，我拿着它们摆东西/画一帧"。16 号票正文第 3 条："不要再引入第三个每子系统的循环"——
// Pixi 自带的 `Ticker`/`autoStart` 会是那个多余的第三循环，本模块显式关掉它。
//
// 无 GPU 开发机注意（CLAUDE.md）：**绝不**给 `Application.init()` 传 `powerPreference:
// 'high-performance'`——已经在 SwiftShader 纯软件 WebGL 上验证过会在约 40 秒后崩渲染进程，
// 表征像时序坏了、其实是渲染坏了。

import { Application } from 'pixi.js'

export interface PixiAppHandle {
  readonly app: Application
  readonly canvas: HTMLCanvasElement
  /** 手动同步一次画布的像素尺寸（调用方决定何时算作"尺寸变了"，本类不自带 ResizeObserver——
   *  游玩舞台的尺寸策略属于 `Gameplay.svelte` 的职责，不在这层引擎封装里重复定义一遍）。 */
  resize(width: number, height: number): void
  /** 画一帧。调用方决定调用频率（限帧只节流这一半，见文件头）。 */
  render(): void
  /** 销毁 Pixi 应用与其 canvas。**不**遍历/销毁 `app.stage` 的子节点——那些子节点（命中圈等）
   *  的池化/销毁是各模式渲染器自己的职责，必须在调用本方法之前先完成，否则皮肤纹理这类共享
   *  资源的销毁时机会被这里的兜底销毁打乱。 */
  dispose(): void
}

export interface CreatePixiAppOptions {
  width: number
  height: number
  /** 背景色（十六进制 0xRRGGBB）。默认纯黑，贴近官方游玩背景处理前的兜底色。 */
  background?: number
  /** 36b 号票核实过程中发现：canvas 默认不透明（`backgroundAlpha` 缺省是 1）——这块 canvas
   *  铺满整个 `.stage`（与 `BackgroundLayer`/`StoryboardView` 同一块矩形），不透明就会把 z-index
   *  更低的背景/故事板层整个盖住，两者永远看不见（`<main>` 自己的 CSS `background:#000` 已经
   *  兜住"canvas 没画到的地方要黑"这件事，canvas 自身不需要再不透明一次）。默认仍是 1（不透明）
   *  以保持既有调用方不传这个参数时的行为不变；`Gameplay.svelte` 显式传 0。 */
  backgroundAlpha?: number
}

export async function createPixiApp(container: HTMLElement, options: CreatePixiAppOptions): Promise<PixiAppHandle> {
  const app = new Application()
  await app.init({
    width: options.width,
    height: options.height,
    background: options.background ?? 0x000000,
    backgroundAlpha: options.backgroundAlpha ?? 1,
    antialias: true,
    autoDensity: true,
    resolution: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    // autoStart:false + 不 add 任何 ticker 回调——本类完全不驱动渲染，调用方显式 render()。
    autoStart: false,
    sharedTicker: false,
    // 刻意不设置 powerPreference：见文件头注释。
  })
  app.ticker.stop()
  container.appendChild(app.canvas)

  return {
    app,
    canvas: app.canvas,
    resize(width: number, height: number) {
      app.renderer.resize(width, height)
    },
    render() {
      app.renderer.render(app.stage)
    },
    dispose() {
      // `true`（第一个参数）= removeView，顺带移出 canvas；`false`（第二个参数，等价不传
      // children/texture/textureSource）= 不触碰 stage 的子节点——各模式渲染器必须在调用本方法
      // 之前先排空/销毁自己的池，这里的 `app.stage.destroy(false)` 才不会替它们做错误的清理
      // （皮肤纹理是共享缓存，绝不能被这里的兜底销毁连坐）。
      app.destroy(true, false)
    },
  }
}
