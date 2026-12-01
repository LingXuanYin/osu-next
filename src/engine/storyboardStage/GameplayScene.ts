// 36c 2a：游玩画面的「背景 + 故事板」场景装配（组合 `Backdrop` 与两个 `StoryboardStage`）。
// 放在 `storyboardStage/` 下只是为了守「两个新目录」的约定（它依赖 `backdrop/`，反向没有依赖）；2b 若想单独成目录，`git mv` 即可。
//
// 为什么单独一层：`Gameplay.svelte` 只该做三件事——创建、每帧 `update`、销毁；场景树的顺序、销毁的先后、
// 纹理所有权、测试钩子的挂摘都放在这里，node 里能直接单测。
//
// 场景树（对应官方 `Player.cs:438-537`；官方背景在 Player 之下的背景屏幕栈里，故事板在垫层，Overlay 在覆盖层最前）：
//   stage
//    ├ backdrop.root         背景图 / 渐变兜底 + dim + 官方模糊（不在内容层里，失败演出里它自己变暗）
//    └ contentRoot           「内容层」（21e）：官方 `FailAnimationContainer.Content`，失败演出的缩放、旋转、变灰作用在它上面
//       ├ [黑块]             仅失败演出期间：最底下铺满的黑色矩形（`FailAnimationContainer.cs:140-145`）
//       ├ under.root         故事板（除 Overlay 外的全部图层）
//       ├ [黑边 ×2]          仅休息段黑边开着时（341）：上下各一块全宽、高 0.125 × 屏高的黑矩形，不透明度由 `setLetterboxAlpha` 给（官方 `LetterboxOverlay.cs:24`）
//       ├ fountainRoot       游玩内 kiai 星幕喷泉的根（05c；官方 `Player.cs:438-458` 底层组的顺序：故事板、letterbox、`KiaiGameplayFountains`）
//       ├ playfieldRoot      各模式渲染器的根（`createModeRenderer` 收的那个 Container，不再是 `app.stage`）
//       └ over.root          故事板 Overlay 层（官方 `OverlayLayerContainer.CreateProxy()` 画在玩法之前面）
//   遮罩：仅失败演出期间，挂在 `contentRoot` 上，跟着它的缩放与旋转一起变（`:138` `Content.Masking = true`）。
//
// 销毁顺序（项目记忆 feedback-pixi-resource-cleanup-order）：调用方先 `modeRenderer.dispose()`（清空 `playfieldRoot`
// 里它自己加的东西），再 `scene.dispose()`，最后 `pixiApp.dispose()`。本类内部：先销毁故事板精灵（over → under），
// 再销毁它们共用的纹理缓存，再销毁背景（含背景图纹理），再销毁失败演出的黑块与遮罩，最后销毁 `contentRoot`
// （它的子节点此时已经都被销毁或摘掉，`destroy()` 默认不销毁子节点）。

import { Container, Graphics, type TextureSource } from 'pixi.js'
import { Backdrop, type BackdropRenderer, type BackdropTargets } from '../backdrop/Backdrop.ts'
import { TextureUploadQueue, type TextureUploadSink } from '../backdrop/textureUploadQueue.ts'
import { BACKDROP_SET_VISUAL_HOOK, BACKDROP_STATE_HOOK, registerBackdropHooks, registerHook, type BackdropVisualOverride, type HookHost } from '../backdrop/hooks.ts'
import { decodeImageTexture, guessImageMime, type ImageTextureHandle } from '../backdrop/imageTexture.ts'
import { resourceCounts, trackResource } from '../backdrop/resourceCounts.ts'
import { compiledSpritesFor } from '../../storyboard/evaluate.ts'
import type { Storyboard } from '../../storyboard/types.ts'
import { registerStoryboardHook } from './hooks.ts'
import { StoryboardFramePlan, skinKeyPrefixOf, splitSkinKeyName } from '../../storyboard/spriteFrames.ts'
import type { SkinSpriteSource } from '../../storyboard/skinSpriteSource.ts'
import { StoryboardStage, type StoryboardStageOptions } from './StoryboardStage.ts'
import type { StoryboardPlayback } from './storyboardVideoEntity.ts'
import { StoryboardTextureCache } from './textureCache.ts'

export { BACKDROP_SET_VISUAL_HOOK, BACKDROP_STATE_HOOK }

/** 只读钩子：返回 `resourceCounts()` 的快照（场景 / RT / 纹理 / 精灵壳的存活数）。跨卸载常驻，见 `installHooks`。 */
export const RESOURCE_COUNTS_HOOK = '__owGameplayResourceCounts'

/** 341：休息段黑边的只读钩子（e2e 读活的节点）：返回 `letterboxState()`；标志为 0 时没有黑边，返回 null。随场景摘挂。 */
export const BREAK_LETTERBOX_STATE_HOOK = '__owBreakLetterboxState'

function readResourceCounts(): ReturnType<typeof resourceCounts> {
  return resourceCounts()
}

export interface GameplaySceneOptions {
  /** `pixiApp.app.stage`。 */
  stage: Container
  renderer: BackdropRenderer
  width: number
  height: number
  dpr: number
  storyboard: Storyboard | null
  /** 按归档内路径取字节（与旧 `StoryboardView` 的 `resolveAsset` 同义）。 */
  resolveAsset?: (name: string) => Uint8Array | undefined
  /** 37c：游玩的皮肤链（`UseSkinSprites`，`spriteFrames.ts` 规则表）。故事板声明了 `UseSkinSprites` 才会问它；没给就没有皮肤可问。 */
  skin?: SkinSpriteSource
  /** 字节 → 纹理。默认是浏览器的 `decodeImageTexture`；单测注入假实现。 */
  decode?: (bytes: Uint8Array, mime: string) => Promise<ImageTextureHandle>
  /**
   * 349：纹理的上传口（Pixi 的纹理系统）。故事板与背景的纹理解码后排进上传队列，由 `pumpUploads()`（每帧）按官方预算上传，
   * 上传之后才交给渲染。不给时没有上传（单测），解码完即就绪。
   */
  uploadSink?: TextureUploadSink
  /** 兜底渐变纹理工厂；默认是浏览器的 canvas 实现。 */
  createFallbackTexture?: ConstructorParameters<typeof Backdrop>[0]['createFallbackTexture']
  /** 注入的模糊滤镜（单测用）。 */
  blur?: ConstructorParameters<typeof Backdrop>[0]['blur']
  layerRenderGroups?: boolean
  /** 视频来源，按视频元素给（37b）：游玩屏按元素自己的路径从归档取字节、按扩展名给 MIME；取不到返回空，只影响那一条。只给 underlay（Video 层在那里）。 */
  resolveVideo?: StoryboardStageOptions['resolveVideo']
  /** 故事板（含视频）进场时是否显示（官方 `ShowStoryboard`）。关着进来时不取字节、不建 `<video>`；缺省显示。 */
  storyboardShown?: boolean
  /** 50h：背景的视差（只作用在背景上，故事板与玩法不跟，官方背景栈的 `ParallaxContainer` 只包背景屏幕）；缺省不动。 */
  parallax?: ConstructorParameters<typeof Backdrop>[0]['parallax']
  /**
   * 341：谱面开了 `LetterboxInBreaks`（官方 `Player.cs:449-452`）：在故事板与喷泉之间建上下黑边。为假（缺省）时场景树与之前逐字相同。
   * 不透明度由宿主每帧用 `setLetterboxAlpha` 给（休息段时间表在屏幕层，见 `src/screens/breakOverlay/breakOverlayModel.ts`；场景不 import 屏幕层）。
   */
  letterboxInBreaks?: boolean
}

/** 341：官方 `LetterboxOverlay.cs:24` 的 `letterbox_height`，相对屏高。 */
const LETTERBOX_HEIGHT = 0.125

/**
 * 失败演出的内容层取值（与 `src/screens/failVisual.ts` 的 `failContentAt` 返回值同形；这里只要形状，不 import 屏幕层）。
 * `setFailContent(null)` 复原。
 */
export interface FailContentState {
  /** 缩放（等比）。 */
  scale: number
  /** 旋转，单位度（顺时针）。 */
  rotationDeg: number
  /** 乘色灰度 0..1，三个通道都是 `round(colour × 255)`。 */
  colour: number
}

/** 产品算出来的视觉目标（`computeBackgroundVisual` 的结果 + 故事板自己的 dim 与显示开关）。 */
export interface ProductVisual {
  /** 背景的 dim（0..1）。 */
  backdropDim: number
  /** 背景的模糊 σ（屏幕物理像素）。 */
  blurSigma: number
  /** 故事板的 dim（0..1）。 */
  storyboardDim: number
  /** 官方 `ShowDimContent`：故事板整体显隐（默认显示）。 */
  storyboardShown?: boolean
}

export class GameplayScene {
  /** 交给 `createModeRenderer` 的根；各模式渲染器只往里加子节点。 */
  readonly playfieldRoot: Container
  /** 游玩内 kiai 星幕喷泉的根（05c）：在 underlay 故事板之上、玩法根之下；只放喷泉的精灵，由 `src/screens/fountain/` 管理。 */
  readonly fountainRoot: Container
  /** 内容层（21e，官方 `FailAnimationContainer.Content`）：故事板、玩法、故事板 Overlay 都在它里面；背景不在。 */
  readonly contentRoot: Container
  readonly backdrop: Backdrop
  readonly under: StoryboardStage | null
  readonly over: StoryboardStage | null
  readonly textures: StoryboardTextureCache | null

  readonly #storyboard: Storyboard | null
  /** 37c：每个精灵画哪些帧（皮肤优先时取皮肤的）；预载与两个故事板共用同一份。48u：游玩中换层时换成新的一份（`prepareSkinSwap`）。 */
  #frames: StoryboardFramePlan
  /** 48u：第 1 代起每次换层的皮肤源（第 0 代是构造时的 `options.skin`）；皮肤帧的缓存键带代数（`skinKeyPrefixOf`），纹理缓存按代数找回它。 */
  readonly #skinSources = new Map<number, SkinSpriteSource>()
  #skinGeneration = 0
  readonly #uploads: TextureUploadQueue
  #backgroundHandle: ImageTextureHandle | null = null
  /** 349：背景图解码完、还在上传队列里排着的纹理源（换背景时要取消它）。 */
  #queuedBackground: TextureSource | null = null
  #backgroundToken = 0
  #override: BackdropVisualOverride | null = null
  #product: ProductVisual | null = null
  #width: number
  #height: number
  #disposed = false
  #unhook: Array<() => void> = []
  /** 失败演出的黑块与遮罩（仅 `beginFail` 之后存在）。 */
  #failBlack: Graphics | null = null
  #failMask: Graphics | null = null
  /** 341：休息段黑边（仅 `letterboxInBreaks` 为真时存在）。 */
  #letterbox: Graphics | null = null

  constructor(options: GameplaySceneOptions) {
    this.#storyboard = options.storyboard
    this.#width = options.width
    this.#height = options.height
    this.#uploads = new TextureUploadQueue(options.uploadSink ?? null)
    trackResource('scenes', 1)
    this.playfieldRoot = new Container({ label: 'playfield-root' })
    this.fountainRoot = new Container({ label: 'kiai-fountains' })
    this.contentRoot = new Container({ label: 'fail-content' })
    this.backdrop = new Backdrop({
      renderer: options.renderer,
      width: options.width,
      height: options.height,
      dpr: options.dpr,
      blur: options.blur,
      createFallbackTexture: options.createFallbackTexture,
      parallax: options.parallax,
    })
    options.stage.addChild(this.backdrop.root)
    options.stage.addChild(this.contentRoot)
    this.#centerContent(options.width, options.height)

    const sb = options.storyboard
    this.#frames = new StoryboardFramePlan(sb?.useSkinSprites && options.skin ? options.skin : null)
    if (sb && options.resolveAsset) {
      const initialSkin = options.skin
      const skinSources = this.#skinSources
      const skin = initialSkin
        ? {
            texture(rest: string) {
              const { generation, name } = splitSkinKeyName(rest)
              return (generation === 0 ? initialSkin : skinSources.get(generation))?.texture(name)
            },
          }
        : undefined
      this.textures = new StoryboardTextureCache({ resolveAsset: options.resolveAsset, decode: options.decode ?? decodeImageTexture, skin, uploads: this.#uploads })
      this.under = new StoryboardStage({
        storyboard: sb,
        scope: 'underlay',
        cache: this.textures,
        frames: this.#frames,
        width: options.width,
        height: options.height,
        layerRenderGroups: options.layerRenderGroups,
        resolveVideo: options.resolveVideo,
        shown: options.storyboardShown,
      })
      this.contentRoot.addChild(this.under.root)
    } else {
      this.textures = null
      this.under = null
    }
    if (options.letterboxInBreaks) {
      // 341：建好时不可见（不透明度 0）；第一帧之前宿主不会给值，不能让它以默认的 1 出现在加载屏上。
      this.#letterbox = new Graphics({ label: 'break-letterbox' })
      this.#letterbox.alpha = 0
      this.#letterbox.visible = false
      this.#sizeLetterbox(options.width, options.height)
      this.contentRoot.addChild(this.#letterbox)
    }
    this.contentRoot.addChild(this.fountainRoot)
    this.contentRoot.addChild(this.playfieldRoot)
    if (sb && this.textures) {
      this.over = new StoryboardStage({
        storyboard: sb,
        scope: 'overlay',
        cache: this.textures,
        frames: this.#frames,
        width: options.width,
        height: options.height,
        layerRenderGroups: options.layerRenderGroups,
        shown: options.storyboardShown,
      })
      this.contentRoot.addChild(this.over.root)
    } else {
      this.over = null
    }
  }

  /**
   * 背景图：字节 → 纹理 → `Backdrop`。`null` 回到渐变兜底。解码失败保持兜底并留一条告警。
   * 连续调用以最后一次为准；场景已销毁时晚到的解码结果当场销毁。
   */
  async setBackground(bytes: Uint8Array | null, filename: string | null, decode: (b: Uint8Array, mime: string) => Promise<ImageTextureHandle> = decodeImageTexture): Promise<void> {
    const token = ++this.#backgroundToken
    this.#cancelQueuedBackground()
    if (this.#disposed) return
    if (!bytes || !filename) {
      this.backdrop.setImage(null)
      this.#releaseBackground()
      return
    }
    let handle: ImageTextureHandle
    try {
      handle = await decode(bytes, guessImageMime(filename))
    } catch (err) {
      console.warn(`[GameplayScene] Background image failed to decode, keeping the gradient fallback: ${filename}`, err)
      return
    }
    if (this.#disposed || token !== this.#backgroundToken) {
      handle.dispose()
      return
    }
    // 349：解码完排进上传队列，上传之后才挂到背景上（渲染拿到的纹理已经在 GPU 上，不会在绘制时同步上传）。
    const source = handle.texture.source
    this.#queuedBackground = source
    const uploaded = await this.#uploads.enqueue(source)
    if (this.#queuedBackground === source) this.#queuedBackground = null
    if (!uploaded || this.#disposed || token !== this.#backgroundToken) {
      handle.dispose()
      return
    }
    this.backdrop.setImage(handle.texture)
    const old = this.#backgroundHandle
    this.#backgroundHandle = handle
    trackResource('imageTextures', 1)
    if (old) {
      old.dispose()
      trackResource('imageTextures', -1)
    }
  }

  /**
   * 349：上传这一帧排着的纹理（按官方预算，`textureUploadQueue.ts`）。每个 rAF 调用一次：加载期的 rAF 与游玩的主循环都要调，
   * 懒加载（`request`）与换层预载在游玩中也要有人上传。返回这一帧上传的张数（> 0 时画面可能变了，调用方据此补渲染）。
   */
  pumpUploads(): number {
    if (this.#disposed) return 0
    return this.#uploads.pump()
  }

  /** 预载故事板全部帧素材（按首次出现时间排序，并发有上限）。官方在加载阶段整体完成这一步。 */
  async prefetchStoryboard(): Promise<void> {
    const sb = this.#storyboard
    const cache = this.textures
    if (!sb || !cache) return
    const entries = [...compiledSpritesFor(sb.layers).values()].flat().sort((a, b) => a.lifetimeStart - b.lifetimeStart)
    const paths: string[] = []
    for (const e of entries) for (const p of this.#frames.framesOf(e.sprite)) paths.push(p)
    await cache.prefetch(paths)
  }

  /**
   * 48u：游玩中改「谱面皮肤」「谱面颜色」，`UseSkinSprites` 的精灵按新的皮肤链取图（官方 `DrawableStoryboardSprite` 在 `SourceChanged` 时重新取，`DrawableStoryboardSprite.cs:112-130`）。
   * 按 `skin`（目标开关下的皮肤链）另建一份帧计划，皮肤帧的键带新的代数；帧有变化的精灵先预载，返回的函数在换层提交的同步块里把两个故事板换到新计划上。
   * 故事板没声明 `UseSkinSprites`（或根本没有故事板）时什么也不用换。
   */
  async prepareSkinSwap(skin: SkinSpriteSource): Promise<() => void> {
    const sb = this.#storyboard
    const cache = this.textures
    if (!sb?.useSkinSprites || !cache || this.#disposed) return () => undefined
    const generation = ++this.#skinGeneration
    this.#skinSources.set(generation, skin)
    const plan = new StoryboardFramePlan(skin, skinKeyPrefixOf(generation))
    const current = this.#frames
    const entries = [...compiledSpritesFor(sb.layers).values()].flat().sort((a, b) => a.lifetimeStart - b.lifetimeStart)
    const paths: string[] = []
    for (const e of entries) {
      const next = plan.framesOf(e.sprite)
      const before = current.framesOf(e.sprite)
      if (next.length === before.length && next.every((p, i) => p === before[i])) continue
      for (const p of next) paths.push(p)
    }
    await cache.prefetch(paths)
    return () => {
      if (this.#disposed) return
      this.#frames = plan
      this.under?.setFrames(plan)
      this.over?.setFrames(plan)
    }
  }

  /** 产品算出的视觉目标；测试钩子的覆盖优先于它。`snap` 用于首次出现（不带过渡）。 */
  setProductVisual(visual: ProductVisual, nowMs: number, options: { snap?: boolean; durationMs?: number } = {}): void {
    this.#product = visual
    this.#applyVisual(nowMs, options)
  }

  /** 测试钩子写入口（D155：低 dim 在产品里没有入口）。`null` 取消覆盖，回到产品值。 */
  setOverride(override: BackdropVisualOverride | null, nowMs: number, durationMs = 0): void {
    this.#override = override
    this.#applyVisual(nowMs, { durationMs })
  }

  /**
   * 每帧调用一次（在 `pixiApp.render()` 之前）。返回画面这一帧相对上次有没有变化。
   * `playback` 是音轨的播放状态（是否在走、游玩速率），视频跟着它暂停与变速；缺省一直播放、速率 1。
   */
  update(trackTimeMs: number, passing: boolean, nowMs: number, playback?: StoryboardPlayback): boolean {
    if (this.#disposed) return false
    let changed = this.backdrop.update(nowMs)
    if (this.under?.update(trackTimeMs, passing, nowMs, playback)) changed = true
    if (this.over?.update(trackTimeMs, passing, nowMs)) changed = true
    return changed
  }

  resize(width: number, height: number): void {
    if (this.#disposed) return
    this.#width = width
    this.#height = height
    this.backdrop.resize(width, height)
    this.under?.resize(width, height)
    this.over?.resize(width, height)
    this.#centerContent(width, height)
    this.#sizeFailShapes(width, height)
    this.#sizeLetterbox(width, height)
  }

  /**
   * 341：休息段黑边的不透明度（0..1），宿主每帧给（`Gameplay.svelte`，与休息段覆盖层用同一份时间表）。
   * 不透明度为 0 时节点不可见；没有黑边（标志为假）或已销毁时是空操作。
   */
  setLetterboxAlpha(alpha: number): void {
    const lb = this.#letterbox
    if (!lb || this.#disposed) return
    lb.alpha = alpha
    lb.visible = alpha > 0
  }

  /** 341：黑边的读数（只读钩子用）：读的是活的节点；没有黑边时为 null。 */
  letterboxState(): { alpha: number; visible: boolean } | null {
    const lb = this.#letterbox
    return lb ? { alpha: lb.alpha, visible: lb.visible } : null
  }

  /**
   * 失败演出开始（官方 `FailAnimationContainer.Start()` 的 `:138-145`：`Content.Masking = true`，最底下垫一块黑 Box）。
   * 黑块在 `contentRoot` 的第 0 位（Pixi 后画的在上面，所以它在最底），遮罩挂在 `contentRoot` 上并作为它的子节点，
   * 跟着它一起缩放、旋转。重复调用先清掉上一次的。
   */
  beginFail(): void {
    if (this.#disposed) return
    this.#dropFailShapes()
    const black = new Graphics({ label: 'fail-black' })
    const mask = new Graphics({ label: 'fail-mask' })
    this.contentRoot.addChildAt(black, 0)
    this.contentRoot.addChild(mask)
    this.contentRoot.mask = mask
    this.#failBlack = black
    this.#failMask = mask
    this.#sizeFailShapes(this.#width, this.#height)
  }

  /**
   * 写入内容层的失败演出取值；`null` 复原（缩放 1、旋转 0、tint 白，摘掉黑块与遮罩并销毁它们）。
   * 旋转以弧度写进 Pixi（`rotation`），颜色三个通道都是 `round(colour × 255)`。
   */
  setFailContent(v: FailContentState | null): void {
    if (this.#disposed) return
    if (v === null) {
      this.contentRoot.scale.set(1)
      this.contentRoot.rotation = 0
      this.contentRoot.tint = 0xffffff
      this.#dropFailShapes()
      return
    }
    this.contentRoot.scale.set(v.scale)
    this.contentRoot.rotation = (v.rotationDeg * Math.PI) / 180
    const g = Math.round(v.colour * 255)
    this.contentRoot.tint = (g << 16) | (g << 8) | g
  }

  /** 挂上全部测试钩子；返回摘除函数（`dispose` 也会调用）。 */
  installHooks(nowMs: () => number, host?: HookHost): () => void {
    if (!__OW_TEST_HOOKS__) return () => undefined
    // 资源计数钩子只读模块级计数器，不属于哪一个场景：**不随场景摘除**，卸载之后仍能读到（泄漏检查要读「销毁之后」的值）。
    // 同一个函数对象反复挂上同一个键是幂等的。
    registerHook(RESOURCE_COUNTS_HOOK, readResourceCounts, host)
    const off = [
      registerBackdropHooks({ getState: () => this.backdrop.getState(nowMs()), setVisual: (o) => this.setOverride(o, nowMs()) }, host),
      registerStoryboardHook({ underlay: () => this.under?.getState() ?? null, overlay: () => this.over?.getState() ?? null }, host),
    ]
    // 341：黑边的钩子只在黑边存在（标志开着）时挂；标志为 0 时钩子表与之前逐字相同。
    if (this.#letterbox) off.push(registerHook(BREAK_LETTERBOX_STATE_HOOK, () => this.letterboxState(), host))
    const offAll = (): void => off.forEach((f) => f())
    this.#unhook.push(offAll)
    return offAll
  }

  get size(): { width: number; height: number } {
    return { width: this.#width, height: this.#height }
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    for (const off of this.#unhook) off()
    this.#unhook = []
    this.over?.dispose()
    this.under?.dispose()
    this.textures?.dispose()
    this.#uploads.clear() // 349：还在排队的上传全部取消（等它们的承诺落定，等待方才能收尾）
    this.backdrop.dispose()
    this.#releaseBackground()
    this.#dropFailShapes()
    this.#dropLetterbox()
    this.fountainRoot.destroy()
    this.playfieldRoot.destroy()
    this.contentRoot.destroy()
    trackResource('scenes', -1)
  }

  /**
   * 341：黑边的几何：上下各一块全宽、高 `0.125 × height` 的黑矩形（本地坐标，与 `contentRoot` 同一个坐标系）。
   * 官方 `Height = letterbox_height` 是相对父级的高（`LetterboxOverlay.cs:32-47`，两个 `Box`），所以这里跟着屏高走。
   */
  #sizeLetterbox(width: number, height: number): void {
    const lb = this.#letterbox
    if (!lb) return
    const bar = height * LETTERBOX_HEIGHT
    lb.clear().rect(0, 0, width, bar).fill(0x000000).rect(0, height - bar, width, bar).fill(0x000000)
  }

  /** 摘掉并销毁黑边（先清引用再销毁；没有黑边时是空操作）。 */
  #dropLetterbox(): void {
    const lb = this.#letterbox
    if (!lb) return
    this.#letterbox = null
    lb.destroy()
  }

  /** 失败演出的几何：黑块与遮罩都铺满当前的宽高（本地坐标 (0, 0, w, h)，`contentRoot` 的 pivot 在中心）。 */
  #sizeFailShapes(width: number, height: number): void {
    if (this.#failBlack) this.#failBlack.clear().rect(0, 0, width, height).fill(0x000000)
    if (this.#failMask) this.#failMask.clear().rect(0, 0, width, height).fill(0xffffff)
  }

  /** 把内容层的中心放到画布中心：pivot 与 position 都在 (w/2, h/2)，于是 `scale` / `rotation` 绕屏幕中心（`:57-62`）。 */
  #centerContent(width: number, height: number): void {
    this.contentRoot.pivot.set(width / 2, height / 2)
    this.contentRoot.position.set(width / 2, height / 2)
  }

  /**
   * 摘掉失败演出的遮罩并销毁黑块与遮罩。先把 `mask` 引用清成 null，再销毁（项目记忆：清引用用 null）。
   * 没有失败演出时是空操作。
   */
  #dropFailShapes(): void {
    if (!this.#failBlack && !this.#failMask) return
    this.contentRoot.mask = null
    this.#failMask?.destroy()
    this.#failMask = null
    this.#failBlack?.destroy()
    this.#failBlack = null
  }

  #releaseBackground(): void {
    if (!this.#backgroundHandle) return
    this.#backgroundHandle.dispose()
    this.#backgroundHandle = null
    trackResource('imageTextures', -1)
  }

  /** 349：换背景时，还在上传队列里排着的旧背景不再上传（它的 `setBackground` 调用见 token 已过期，自行销毁解码结果）。 */
  #cancelQueuedBackground(): void {
    if (!this.#queuedBackground) return
    this.#uploads.cancel(this.#queuedBackground)
    this.#queuedBackground = null
  }

  #applyVisual(nowMs: number, options: { snap?: boolean; durationMs?: number }): void {
    const p = this.#product
    if (!p || this.#disposed) return
    const targets: BackdropTargets = {
      dim: this.#override?.dim ?? p.backdropDim,
      blurSigma: this.#override?.blurSigma ?? p.blurSigma,
    }
    this.backdrop.setTargets(targets, nowMs, options)
    const sbDim = this.#override?.dim ?? p.storyboardDim
    this.under?.setDim(sbDim, nowMs, options)
    this.over?.setDim(sbDim, nowMs, options)
    const shown = p.storyboardShown ?? true
    this.under?.setShown(shown, nowMs, options)
    this.over?.setShown(shown, nowMs, options)
  }
}

