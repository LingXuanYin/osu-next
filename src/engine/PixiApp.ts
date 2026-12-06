// Pixi 生命周期的薄封装：取用/挂载/resize/归还。**不**驱动任何渲染循环——渲染什么时候画、画不画
// 由调用方（`Gameplay.svelte` 里那一个"主循环只是泵"的 rAF）决定，这里只负责"给我一块 canvas 与
// 一个 stage，我拿着它们摆东西/画一帧"。16 号票正文第 3 条："不要再引入第三个每子系统的循环"——
// Pixi 自带的 `Ticker`/`autoStart` 会是那个多余的第三循环，本模块显式关掉它。
//
// 141：应用跨局复用。官方进程里只有一个渲染器，着色器启动时编一次之后全程复用（`osu.Game/Screens/Loader.cs:117-144`
// 的 `ShaderPrecompiler`）；浏览器里程序不跨 WebGL 上下文复用，每个上下文的 `app.init` 约 188 ms、第一个程序编译 155–220 ms（远端，
// c-ux-perf D-05），所以每局新建应用就是每局重付这笔。这里在模块级留一个槽：第一局建，之后每局取同一个应用，
// 归还时只把 canvas 移出 DOM、摘空舞台；上下文丢失或 `resetPixiAppForTests` 时才真销毁。四个模式共用它
// （Pixi 渲染器与模式无关，模式差别都在各自渲染器的 Container 里）。
//
// 无 GPU 开发机注意（CLAUDE.md）：**绝不**给 `Application.init()` 传 `powerPreference:
// 'high-performance'`——已经在 SwiftShader 纯软件 WebGL 上验证过会在约 40 秒后崩渲染进程，
// 表征像时序坏了、其实是渲染坏了。

import { Application, RendererType, type ApplicationOptions, type WebGLRenderer } from 'pixi.js'
import { t } from '../i18n/index.ts'
import { ModesStrings } from '../i18n/strings/modes.ts'
import { flushDisposals, pendingDisposals } from './deferredDisposal.ts'
import { linkGameplayPrograms, warmGameplayShaders } from './shaderWarmup.ts'
import { currentRenderResolution } from '../platform/mobileQuality.ts'
import type { ReadbackFixture, ReadbackResult } from './backdrop/textureReadback.ts'

export interface PixiAppHandle {
  readonly app: Application
  readonly canvas: HTMLCanvasElement
  /** 手动同步一次画布的像素尺寸（调用方决定何时算作"尺寸变了"，本类不自带 ResizeObserver——
   *  游玩舞台的尺寸策略属于 `Gameplay.svelte` 的职责，不在这层引擎封装里重复定义一遍）。 */
  resize(width: number, height: number): void
  /** 画一帧。调用方决定调用频率（限帧只节流这一半，见文件头）。 */
  render(): void
  /** 124 / D-05：游玩会用到的 WebGL 程序预热完成（逐条、中间让出，见 `shaderWarmup.ts`）。起播之前等它；不会 reject。
   *  141：只在新建应用时预热一次，之后各局拿到的是同一个（多半已经 resolve 的）promise。 */
  readonly warmed: Promise<void>
  /** 归还（141）：canvas 移出 DOM、`app.stage` 的子节点被摘下但**不销毁**，应用留在池里给下一局。
   *  那些子节点（命中圈等）的池化/销毁是各模式渲染器与场景自己的职责，必须在调用本方法之前先完成，
   *  否则皮肤纹理这类共享资源的销毁时机会被这里的兜底销毁打乱。归还之后这个句柄的 `render` / `resize` / `dispose` 都是空操作，
   *  不会碰到下一局手里的同一个应用。 */
  dispose(): void
  /** 213：只把 canvas 移出 DOM，应用仍借着。卸载时同步做这一步（游玩的最后一帧不再留在屏幕上、「局间 canvas 不在 DOM 里」，141），
   *  真正的归还（`dispose`）可以晚一点、排在空闲时段做。归还之后是空操作；重复调用无害。 */
  detach(): void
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
   *  （透明 canvas 上 `add` 会连 alpha 一起累加，合成成 `C + (1−A)·bg`，对背景不是加法，见 DEBTS D64）。
   *  141：它定在上下文创建时，所以池里应用的 alpha 与这次要的不同时不复用、重建。 */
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

/** 池对外界的全部依赖。单测注入假的（Node 里没有 WebGL）；产品用 `defaultDeps`。 */
export interface PixiAppPoolDeps {
  /** `new Application()` + `init(init)`。 */
  createApplication(init: Partial<ApplicationOptions>): Promise<Application>
  /** 着色器预热（124）：游玩用到的管线各画一次。`alive()` 为假时停下。247：第一次借出时才做。 */
  warm(app: Application, alive: () => boolean): Promise<void>
  /** 247：游玩用到的 WebGL 程序同步链完、装进 Pixi（见 `shaderPrelink.ts`）。只在启动期预建（`prewarm`）里调。不会抛。 */
  prelink(app: Application): void
  /** 上下文丢了（或丢过）的应用不再复用。 */
  isContextLost(app: Application): boolean
  devicePixelRatio(): number
  /** 归还时回收两局之间不该留着的 GPU 纹理（闲置超时的纹理从 GPU 卸载；不销毁仍可能被渲染器引用的纹理，见 `defaultDeps`）。 */
  purgeTextures(app: Application): void
}

/** 收到过 `webglcontextlost` 的画布。Pixi 会 `preventDefault` 等上下文恢复，但恢复后的状态不值得赌：丢过就重建。 */
const lostCanvases = new WeakSet<HTMLCanvasElement>()
/** 226：收到 `webglcontextlost` 的页内时刻（毫秒），给 `__owPixiPoolLog` 读。 */
const contextLostAt: number[] = []

/**
 * 226：池的决策记录（观察仪器，不参与任何决定）。141 的「整页只初始化一次」曾在远端偶发读到 2，原因没有证据：
 * 取应用时槽里的应用被借着、在建、已销毁、alpha 不符、上下文丢了，每一种都会另建一个。每次 `acquire` 记下当时槽的状态与走了哪条路，
 * 归还也记一行（同一条时间线上按序）。`tests/141-pixi-app-reuse.spec.ts` 在初始化次数不对时把它连同断言消息一起打出来。
 * 页内读取走 `window.__owPixiPoolLog()`（只读副本）。
 */
export type PoolLogEntry =
  | {
      kind: 'acquire'
      seq: number
      at: number
      /** 取之前延后销毁队列里还排着几项（flush 之前；`acquirePixiApp` 传入，直接用池时为 null）。 */
      pendingBefore: number | null
      /** 取的那一刻槽里的应用：空 / 空闲 / 被借着。 */
      slot: 'empty' | 'free' | 'leased'
      /** 取的那一刻有没有第一个应用正在建。 */
      creating: boolean
      /** 槽里有空闲应用时才有：它为什么没被复用（三项都为假才复用）。 */
      slotDestroyed: boolean | null
      alphaMismatch: boolean | null
      contextLost: boolean | null
      /** reuse：复用槽里的；rebuild：槽里的不能用、销毁后新建；unpooled：槽被借着或在建，另建不入池的；new：槽空，新建入池。 */
      outcome: 'reuse' | 'rebuild' | 'unpooled' | 'new'
    }
  | { kind: 'return'; at: number; pooled: boolean }
const nowMs = (): number => (typeof performance !== 'undefined' ? Math.round(performance.now() * 10) / 10 : 0)

const defaultDeps: PixiAppPoolDeps = {
  async createApplication(init) {
    const app = new Application()
    await app.init(init)
    app.canvas.addEventListener('webglcontextlost', () => {
      lostCanvases.add(app.canvas)
      contextLostAt.push(nowMs())
    })
    return app
  },
  warm: (app, alive) => warmGameplayShaders(app.renderer, alive),
  prelink: (app) => linkGameplayPrograms(app.renderer),
  isContextLost: (app) => lostCanvases.has(app.canvas) || (app.renderer as WebGLRenderer).context.isLost,
  // #159：触屏流畅档开着时封顶 2 倍（`platform/mobileQuality.ts`）；桌面就是 `window.devicePixelRatio`。
  devicePixelRatio: () => currentRenderResolution(),
  purgeTextures(app) {
    const renderer = app.renderer as WebGLRenderer
    // 每局新建应用时，上一局留下的 GPU 纹理随上下文一起释放；复用之后要在这里放掉。渲染器管着的纹理源（`GlTextureSystem` 的托管表）里，
    // 有一类是上一局丢了却没销毁的：例如谱面皮肤层每局重设、各模式的纹理桥按 `onSkinChanged` 换一套新的，旧的一套只是不再引用（`osu/skinTextureBridge.ts` 等）。
    // 以前它们随上下文销毁、JS 侧再被回收；现在托管表还拿着强引用，`TextureSource.autoGarbageCollect` 默认关着，Pixi 的 GC 也不会卸（本机诊断：每局多 7 张）。
    // 所以归还时把托管表里的纹理源全部 `unload()`：只放 GPU 那一份与托管表的引用，不销毁源；还在用的（共享的皮肤缓存）下一局第一次画时重新上传，
    // 与以前每局新上下文时一样。离屏渲染面（`RenderTexture` 与画布本身）**不卸**：`RenderTargetSystem` 不跟踪纹理源的卸载，帧缓冲会留着指向已删除纹理的附件。
    const renderSurfaces = new Set<unknown>()
    const targets = (renderer.renderTarget as unknown as { _renderSurfaceToRenderTargetHash: Map<unknown, { colorTextures: readonly unknown[] }> })._renderSurfaceToRenderTargetHash
    for (const target of targets.values()) for (const source of target.colorTextures) renderSurfaces.add(source)
    for (const source of renderer.texture.managedTextures) {
      // 托管表移除时留 null 墓碑（`GCManagedHash.remove`）。
      if (source && !renderSurfaces.has(source)) source.unload()
    }
    // Pixi 8 的资源回收：闲置超过 `gcMaxUnusedTime`（默认 60 s）且允许回收的资源从 GPU 卸载。平时它挂在渲染回合上按间隔跑，归还后不再渲染，这里补跑一次。
    // **不清 `TexturePool`**：`TexturePool.clear(true)` 会销毁池里的离屏纹理，而 `FilterSystem` 的全局绑定组（每个渲染器一个，`_globalFilterBindGroup`）还引用着上一次滤镜回合的输入 / 背景纹理，
    // 被引用的纹理一销毁，`BindGroup.onResourceChange` 就把绑定组自己销毁（`resources = null`），复用的渲染器下一次画滤镜就抛「Cannot read properties of null (reading '2')」
    // （本机第二局装配失败，CDP 栈顶 `FilterSystem._applyFiltersToTexture` → `BindGroup.setResource`）。池按尺寸取用，下一局同尺寸直接复用，不会逐局增长。
    app.renderer.gc.run()
  },
}

interface PoolEntry {
  readonly app: Application
  /** 逐条渲染的预热，第一次借出时才起（见 `warmedOf`）。 */
  warmed: Promise<void> | null
  readonly backgroundAlpha: number
  /** 被某一局借着（含正在新建）。 */
  leased: boolean
  destroyed: boolean
}

export interface PixiAppPool {
  acquire(container: HTMLElement, options: CreatePixiAppOptions, observed?: { pendingBefore: number }): Promise<PixiAppHandle>
  /** 226：决策记录（只读副本），见 `PoolLogEntry`。 */
  log(): readonly PoolLogEntry[]
  /** 真销毁池里的应用（下一次 acquire 新建）。借出中的不动。 */
  reset(): void
  /**
   * 247：启动期预建（官方渲染器与着色器在启动的 `Loader` 里备好，`osu.Game/Screens/Loader.cs:117-144`）：槽空时建一个应用放进池里，不借出、canvas 不进 DOM，
   * 建好后**同步**把游玩程序链完（`deps.prelink`）再落定（官方片头等 `ShaderPrecompiler` 编完）。这个浏览器的第一个 WebGL 上下文与扩展清单的初始化
   * （远端约 230 + 60–90 ms，GPU 进程主线程同时停住）与游玩程序的链接因此落在启动期（挂载之前，屏幕上还什么都没在动），不落在过渡屏。
   * 为什么不在后台链：异步链接（`KHR_parallel_shader_compile`）在远端并不省 GPU 进程的时间，链一个程序合成照样停 100–200 ms，
   * 放在片头里片头掉帧（126 / 140 C），放在主菜单里主菜单出长任务（140 B），只发不问、借出时再收则全部压到过渡屏里（700–930 ms，见报告）。
   * 为什么同步：挂载前等计时器或 rAF，装了假时钟的 spec（119 / 125）里永远等不到。
   * 游玩屏自己建的应用（预建失败、池里的被毁掉之后）不预链接：那时同步链接会停在过渡屏上，留给逐条渲染的预热照旧现编。
   * 槽里已有应用或正在建时什么也不做；失败（拿不到 WebGL 之类）不抛，之后游玩屏的 acquire 照常新建、照常报错。
   * `size` 传启动时的视口：游玩画布铺满视口，第一局同尺寸取用时 `resize` 不重新分配绘制缓冲（1×1 起步的话，第一局的 resize 要分配一整块，
   * GPU 进程忙时远端读到过这一步在过渡屏上停 100 ms）。
   */
  prewarm(size?: { width: number; height: number }): Promise<void>
}

export function createPixiAppPool(overrides: Partial<PixiAppPoolDeps> = {}): PixiAppPool {
  const deps: PixiAppPoolDeps = { ...defaultDeps, ...overrides }
  const log: PoolLogEntry[] = []
  let seq = 0
  let slot: PoolEntry | null = null
  /** 槽空、第一个应用正在建：这期间再来的 acquire 不等它，走不入池的分支。 */
  let creating = false
  /** 247：启动期预建在途（见 `prewarm`）。 */
  let prewarming: Promise<void> | null = null

  const destroy = (entry: PoolEntry): void => {
    if (entry.destroyed) return
    entry.destroyed = true
    // 349：读回钩子只认最近一次新建的应用；销毁的正是它，就清掉引用（钩子会等下一个应用）。
    if (latestApplication === entry.app) latestApplication = null
    // `true` = removeView；`false` = 不触碰 stage 的子节点（见 `PixiAppHandle.dispose`）。
    entry.app.destroy(true, false)
  }

  const create = async (options: CreatePixiAppOptions, backgroundAlpha: number): Promise<PoolEntry> => {
    const app = await deps.createApplication({
      width: options.width,
      height: options.height,
      background: options.background ?? 0x000000,
      backgroundAlpha,
      // 173：照官方不开 MSAA（主交换链只设 RGB8 / depth 16 / stencil 8，`osu.Framework/Platform/SDL2/SDL2GraphicsSurface.cs:35-40`；
      // Veldrid 的 swapchain 不设 sample count，`osu.Framework/Graphics/Veldrid/VeldridDevice.cs:106-123`）。
      // 边缘平滑由各图元自己做：滑条体是官方的路径纹理（`engine/smoothPath.ts`），其余是贴图或带抗锯齿的着色器。
      // 159：远端无头 ANGLE 下 MSAA 默认帧缓冲偶发整帧黑 / 缺一批绘制，关掉后 0 / 69806（close-2026-11-14/c-frames.md）。
      antialias: false,
      autoDensity: true,
      resolution: deps.devicePixelRatio(),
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
    latestApplication = app
    return { app, backgroundAlpha, leased: true, destroyed: false, warmed: null }
  }

  /** 124 / D-05：逐条渲染一遍的预热，第一次借出时才做（247：预建的应用程序已经链好，这一遍只剩建缓冲、绑定之类的小活）。 */
  const warmedOf = (entry: PoolEntry): Promise<void> => {
    entry.warmed ??= Promise.resolve().then(() => deps.warm(entry.app, () => !entry.destroyed))
    return entry.warmed
  }

  const lease = (entry: PoolEntry, container: HTMLElement, pooled: boolean): PixiAppHandle => {
    const { app } = entry
    container.appendChild(app.canvas)
    let returned = false
    return {
      app,
      canvas: app.canvas,
      warmed: warmedOf(entry),
      resize(width: number, height: number) {
        if (!returned) app.renderer.resize(width, height)
      },
      render() {
        if (!returned) app.renderer.render(app.stage)
      },
      detach() {
        if (!returned) app.canvas.remove()
      },
      dispose() {
        if (returned) return
        returned = true
        log.push({ kind: 'return', at: nowMs(), pooled })
        if (!pooled) {
          destroy(entry)
          return
        }
        app.canvas.remove()
        app.stage.removeChildren()
        deps.purgeTextures(app)
        entry.leased = false
      },
    }
  }

  return {
    async acquire(container, options, observed) {
      // 247：启动期预建还在途：等它落定再取（取到的就是它），不另建一个不入池的。
      if (prewarming) await prewarming
      const backgroundAlpha = options.backgroundAlpha ?? 1
      const current = slot
      const idle = current && !current.leased ? current : null
      const record: PoolLogEntry & { kind: 'acquire' } = {
        kind: 'acquire',
        seq: ++seq,
        at: nowMs(),
        pendingBefore: observed?.pendingBefore ?? null,
        slot: !current ? 'empty' : current.leased ? 'leased' : 'free',
        creating,
        slotDestroyed: idle ? idle.destroyed : null,
        alphaMismatch: idle ? idle.backgroundAlpha !== backgroundAlpha : null,
        contextLost: idle && !idle.destroyed ? deps.isContextLost(idle.app) : null,
        outcome: 'new',
      }
      log.push(record)
      if (current && !current.leased) {
        if (!current.destroyed && current.backgroundAlpha === backgroundAlpha && !deps.isContextLost(current.app)) {
          record.outcome = 'reuse'
          current.leased = true
          const { app } = current
          app.renderer.background.color = options.background ?? 0x000000
          app.renderer.resize(options.width, options.height, deps.devicePixelRatio())
          const handle = lease(current, container, true)
          // 舞台此时是空的：同步清一帧，挂上去的画布不会先露出上一局最后一帧。
          app.renderer.render(app.stage)
          return handle
        }
        record.outcome = 'rebuild'
        destroy(current)
        slot = null
      }
      if (current?.leased || creating) {
        // 上一局还没归还（重开时上一局的创建还在途等）：另建一个不入池的，归还即销毁。池里的那个不动。
        record.outcome = 'unpooled'
        return lease(await create(options, backgroundAlpha), container, false)
      }
      // 槽空：建一个放进槽里。
      creating = true
      let entry: PoolEntry
      try {
        entry = await create(options, backgroundAlpha)
      } finally {
        creating = false
      }
      slot = entry
      return lease(entry, container, true)
    },
    prewarm(size) {
      if (slot || creating || prewarming) return prewarming ?? Promise.resolve()
      creating = true
      const done = create({ width: Math.max(1, size?.width ?? 1), height: Math.max(1, size?.height ?? 1) }, 1)
        .then(
          (entry) => {
            // 启动（`main.ts`）等它落定，链接落在片头之前、什么都还没在动的时候。
            deps.prelink(entry.app)
            entry.leased = false
            slot = entry
            creating = false
          },
          (err: unknown) => {
            console.warn('[PixiApp] Start-up renderer warm-up failed; the first play creates it instead:', err)
          },
        )
        .finally(() => {
          creating = false
          prewarming = null
        })
      prewarming = done
      return done
    },
    log: () => log.slice(),
    reset() {
      const current = slot
      if (!current || current.leased) return
      destroy(current)
      slot = null
    },
  }
}

/** 349：最近一次新建的 Pixi 应用（只给 `__owTextureReadback` 用：像素对照要一个真的渲染器）。 */
let latestApplication: Application | null = null

const pool = createPixiAppPool()

// 226：测试读的池记录与上下文丢失时刻（只读副本）。
if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
  ;(window as unknown as { __owPixiPoolLog?: () => { pool: readonly PoolLogEntry[]; contextLostAt: readonly number[] } }).__owPixiPoolLog = () => ({ pool: pool.log(), contextLostAt: contextLostAt.slice() })
  // 349：故事板 / 背景纹理的像素对照（e2e 用，见 `engine/backdrop/textureReadback.ts`）：两条解码路径画出来的像素逐字节比较。
  ;(window as unknown as { __owTextureReadback?: (fixtures: ReadbackFixture[]) => Promise<ReadbackResult[]> }).__owTextureReadback = async (fixtures) => {
    // 对照模块用动态 import：只有调用这个钩子时才加载，不随启动路径的静态依赖进来。
    const { compareDecodePaths } = await import('./backdrop/textureReadback.ts')
    // 启动期的预建应用是异步的：等它出现（最多 15 秒）。
    for (let i = 0; i < 300 && !latestApplication; i++) await new Promise((resolve) => setTimeout(resolve, 50))
    const app = latestApplication
    if (!app) throw new Error('no pixi application yet')
    return compareDecodePaths(app.renderer, fixtures)
  }
}

/**
 * 取游玩用的 Pixi 应用（141：跨局复用同一个）。
 * 213：上一局卸载时的销毁与归还排在空闲时段逐项做（`deferredDisposal.ts`）；这里先把排着的做完再取，所以对池来说
 * 「上一局已经归还」这件事照旧发生在这一局取用之前（不会误判成上一局还借着、另建一个不入池的应用）。
 */
export function acquirePixiApp(container: HTMLElement, options: CreatePixiAppOptions): Promise<PixiAppHandle> {
  const pendingBefore = pendingDisposals()
  flushDisposals()
  return pool.acquire(container, options, { pendingBefore })
}

/** 247：启动期预建游玩用的 Pixi 应用（见 `PixiAppPool.prewarm`），尺寸取当前视口。不会 reject。 */
export function prewarmPixiApp(): Promise<void> {
  return pool.prewarm({ width: window.innerWidth, height: window.innerHeight })
}

/** 测试用：真销毁池里的应用。 */
export function resetPixiAppForTests(): void {
  flushDisposals()
  pool.reset()
}
