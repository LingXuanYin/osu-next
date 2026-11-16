// Pixi 生命周期的薄封装：创建/挂载/resize/销毁。**不**驱动任何渲染循环——渲染什么时候画、画不画
// 由调用方（`Gameplay.svelte` 里那一个"主循环只是泵"的 rAF）决定，这里只负责"给我一块 canvas 与
// 一个 stage，我拿着它们摆东西/画一帧"。16 号票正文第 3 条："不要再引入第三个每子系统的循环"——
// Pixi 自带的 `Ticker`/`autoStart` 会是那个多余的第三循环，本模块显式关掉它。
//
// 无 GPU 开发机注意（CLAUDE.md）：**绝不**给 `Application.init()` 传 `powerPreference:
// 'high-performance'`——已经在 SwiftShader 纯软件 WebGL 上验证过会在约 40 秒后崩渲染进程，
// 表征像时序坏了、其实是渲染坏了。

import { Application, RendererType } from 'pixi.js'
import { t } from '../i18n/index.ts'
import { ModesStrings } from '../i18n/strings/modes.ts'
import { warmGameplayShaders } from './shaderWarmup.ts'

export interface PixiAppHandle {
  readonly app: Application
  readonly canvas: HTMLCanvasElement
  /** 手动同步一次画布的像素尺寸（调用方决定何时算作"尺寸变了"，本类不自带 ResizeObserver——
   *  游玩舞台的尺寸策略属于 `Gameplay.svelte` 的职责，不在这层引擎封装里重复定义一遍）。 */
  resize(width: number, height: number): void
  /** 画一帧。调用方决定调用频率（限帧只节流这一半，见文件头）。 */
  render(): void
  /** 124 / D-05：游玩会用到的 WebGL 程序预热完成（逐条、中间让出，见 `shaderWarmup.ts`）。起播之前等它；不会 reject。 */
  readonly warmed: Promise<void>
  /** 销毁 Pixi 应用与其 canvas。**不**遍历/销毁 `app.stage` 的子节点——那些子节点（命中圈等）
   *  的池化/销毁是各模式渲染器自己的职责，必须在调用本方法之前先完成，否则皮肤纹理这类共享
   *  资源的销毁时机会被这里的兜底销毁打乱。 */
  dispose(): void
}

export interface CreatePixiAppOptions {
  width: number
  height: number
  /** 背景色（十六进制 0xRRGGBB）。默认纯黑，对应官方 `Renderer.cs:268` 每帧 `Clear(Color4.Black)`。 */
  background?: number
  /** 清屏色的 alpha，默认 1（不透明）。**游玩画布保持 1**（36c）：`GlContextSystem` 按
   *  `background.alpha < 1` 决定 WebGL 上下文是否带 alpha 通道，不透明时上下文是 `alpha:false`，
   *  于是 `blendMode = 'add'` 的 `ONE, ONE` 直接加在帧缓冲里已有的背景上，等于官方的 `bg + ΔC`；
   *  背景与故事板由 `GameplayScene` 画进同一个帧缓冲，不再靠一块透明 canvas 透出 DOM 层
   *  （透明 canvas 上 `add` 会连 alpha 一起累加，合成成 `C + (1−A)·bg`，对背景不是加法，见 DEBTS D64）。 */
  backgroundAlpha?: number
}

/** 本项目的滤镜（`OfficialBlurFilter`）只有 WebGL 实现；其它后端拿不到模糊，所以不静默接受。 */
export class WebGLUnavailableError extends Error {
  constructor(actual: number) {
    // 这条消息经游玩屏的错误条到达界面（`Gameplay.svelte` 的 `gameplay-error`），所以走文案表。
    super(t(ModesStrings.webglUnavailable, { actual, webgl: RendererType.WEBGL, webgpu: RendererType.WEBGPU, canvas: RendererType.CANVAS }))
    this.name = 'WebGLUnavailableError'
  }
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
    // 36c：背景模糊滤镜只有 WebGL 实现。`preference` 只是偏好（拿不到 WebGL 时 Pixi 会退到 WebGPU / canvas），
    // 所以下面还要断言实际类型。
    preference: 'webgl',
    // autoStart:false + 不 add 任何 ticker 回调——本类完全不驱动渲染，调用方显式 render()。
    autoStart: false,
    sharedTicker: false,
    // 刻意不设置 powerPreference：见文件头注释。
  })
  if (app.renderer.type !== RendererType.WEBGL) {
    const actual = app.renderer.type
    app.destroy(true, false)
    throw new WebGLUnavailableError(actual)
  }
  app.ticker.stop()
  container.appendChild(app.canvas)
  // 124 / D-05：游玩会用到的程序在载入期编完，游玩中第一次画滑条不再同步编译（官方 `Loader.cs:117-144` 的 `ShaderPrecompiler`）。
  let disposed = false
  const warmed = warmGameplayShaders(app.renderer, () => !disposed)

  return {
    app,
    canvas: app.canvas,
    warmed,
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
      disposed = true
      app.destroy(true, false)
    },
  }
}
