// 36c 2a：故事板的 Pixi 渲染器——把某一半图层（`underlay` 或 `overlay`，见 `math.ts` 的 `orderedLayers`）
// 画进游玩用的那一个 Pixi 帧缓冲，取代旧的 DOM 版 `StoryboardView.svelte`。
//
// 官方对照（`pinned-b11b274d`）：
//   - 树：`Player.cs:438-459`（垫层，含整份 `DimmableStoryboard`）与 `:483`（`OverlayLayerContainer.CreateProxy()` 画在玩法之前）。
//   - 画布：`DrawableStoryboard.cs:38,66,70`（640×480，宽 = 高 × 4/3 或 16/9，缩放 = 父高 / 480）= `layout.ts` 的 `computeCanvas`。
//   - 层：`DrawableStoryboardLayer.cs:29`（`Masking`）；元素按加入顺序画，后加的在上。
//   - dim：`UserDimContainer.UpdateVisuals` 的 `FadeColour(Gray(1 - DimLevel))`——对整个故事板容器的颜色相乘，
//     加法精灵同样被乘（官方先乘后混合）。这里是根容器的 `tint`，加法精灵直接加在**同一个不透明帧缓冲**里的背景上
//     （旧 DOM 版的 `filter: brightness()` 让容器成为隔离组，加法加不到背景上，见 DEBTS D185）。
//
// 求值是时间的纯函数：每帧对每个在场精灵调 `evaluateElementInto(buf, compiled, t, …)`，不读上一帧。
// 精灵「壳」按需从池里取、离场回池：场景树里只有在场的精灵（Pixi 在 `visible` 切换与增删子节点时都会重建渲染组指令，
// 常驻两万个壳会让每帧重建的代价正比于总数而不是在场数）。
//
// 不碰 `document` / `window`：纹理由注入的 `StoryboardTextureCache` 提供，所以 node 单测可以用真实的 Pixi 场景树
// 加假纹理缓存，逐帧断言在场集合、几何与图层顺序。

import { Container, Graphics, Sprite, Texture } from 'pixi.js'
import { computeCanvas, type Canvas } from '../../storyboard/layout.ts'
import {
  compiledSpritesFor,
  createElementStateBuffer,
  evaluateElementInto,
  isLayerVisible,
  isSpriteAlive,
  type CompiledSprite,
} from '../../storyboard/evaluate.ts'
import { storyboardOnlyHasVideo } from '../../storyboard/storyboardQueries.ts'
import type { Storyboard, StoryboardLayer, StoryboardVideo } from '../../storyboard/types.ts'
import { Tween, dimToTint } from '../backdrop/dimTransition.ts'
import { trackResource } from '../backdrop/resourceCounts.ts'
import type { StoryboardTextureCache } from './textureCache.ts'
import { StoryboardFramePlan } from '../../storyboard/spriteFrames.ts'
import { storyboardCanvasAspect } from './storyboardVideo.ts'
import { DEFAULT_PLAYBACK, StoryboardVideoEntity, type StoryboardPlayback, type StoryboardVideoOptions, type StoryboardVideoState } from './storyboardVideoEntity.ts'
import {
  adjustOrigin,
  animationFrameIndex,
  canvasMaskRect,
  colourToTint,
  isPresent,
  layerMasks,
  officialAlpha,
  orderedLayers,
  originAnchor,
  type LayerScope,
  type MaskRect,
} from './math.ts'

export interface StoryboardStageOptions {
  storyboard: Storyboard
  scope: LayerScope
  cache: StoryboardTextureCache
  /** 37c：每个精灵画哪些帧、从哪取（`UseSkinSprites` 与帧数 ≤ 0，`spriteFrames.ts`）。缺省 = 只用故事板自己的文件。 */
  frames?: StoryboardFramePlan
  /** 视口（舞台）尺寸，CSS 像素。 */
  width: number
  height: number
  /** 每层内容容器是否独立成渲染组（默认是）。2b 的性能实测要 A/B 这个开关。 */
  layerRenderGroups?: boolean
  /**
   * 视频来源，按视频元素给：Video 层每个视频元素各调用一次（官方 Video 层对每个可画元素都建 drawable，不挑「主视频」），返回那一条自己路径对应的字节与 MIME；
   * 返回空（文件缺失之类）只影响那一条。不传就不建视频实体；overlay 实例（没有 Video 层的槽）也不建。
   */
  resolveVideo?: (video: StoryboardVideo) => StoryboardVideoOptions | null | undefined
  /** 整层初始是否显示（官方 `ShowDimContent`，缺省显示）。不显示时不取字节、不建 `<video>`，第一次 `setShown(true)` 才建（官方 `DimmableStoryboard.cs:96-97`：总开关关着不建故事板）。 */
  shown?: boolean
}

interface Shell {
  readonly sprite: Sprite
  entryIndex: number
  path: string
}

interface LayerView {
  readonly layer: StoryboardLayer
  readonly entries: readonly CompiledSprite[]
  readonly holder: Container
  readonly content: Container
  readonly mask: Graphics | null
  /** 仅 `Video` 层有：留给 37b 放视频的屏幕空间槽（在 `content` 之后画的那些精灵的下面）。 */
  readonly slot: Container | null
  readonly shellOf: (Shell | null)[]
  active: Shell[]
  scratch: Shell[]
  readonly pool: Shell[]
  /** 本帧摘下、同步完子节点才回池的壳（见 `#syncChildren`）。 */
  readonly released: Shell[]
  shown: boolean
  /** `#syncChildren` 走差量路径 / 整体重建路径的累计次数（诊断用，2b 的性能实测与单测都读它）。 */
  syncs: { incremental: number; rebuild: number }
}

export interface StoryboardSpriteState {
  layer: string
  path: string
  /** 内层 640×480 坐标。 */
  x: number
  y: number
  alpha: number
  additive: boolean
  tint: number
  anchor: [number, number]
  scale: [number, number]
  angle: number
  /** 视口坐标下的包围盒。 */
  bounds: { x: number; y: number; width: number; height: number }
}

export interface StoryboardLayerState {
  name: string
  depth: number
  visible: boolean
  masked: boolean
  maskRect: MaskRect | null
  entryCount: number
  aliveCount: number
  poolSize: number
  childCount: number
  renderGroup: boolean
  syncs: { incremental: number; rebuild: number }
}

export interface StoryboardStageState {
  scope: LayerScope
  visible: boolean
  /** `ShowDimContent` 的目标值。 */
  shown: boolean
  canvas: Canvas | null
  dim: number
  tint: number
  passing: boolean
  layers: StoryboardLayerState[]
  /** 在场精灵（按绘制顺序，最多 `maxSprites` 个，防止钩子在超大故事板上卡死页面）。 */
  sprites: StoryboardSpriteState[]
  texture: { ready: number; loading: number; missing: number; decodedBytes: number }
  /** 视频实体的状态，按 Video 层里的元素顺序，每个已建出的实体一项（取不到字节的元素没有实体）；没有时为空数组。 */
  videos: StoryboardVideoState[]
}

/** 单帧里增删的精灵超过这个数就整体重建子节点列表（见 `#syncChildren`）。 */
const REBUILD_THRESHOLD = 48

function sameShells(a: readonly Shell[], b: readonly Shell[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export class StoryboardStage {
  /** 加进场景树的根；`tint` 即 dim。 */
  readonly root: Container
  readonly scope: LayerScope

  readonly #cache: StoryboardTextureCache
  #frames: StoryboardFramePlan
  readonly #aspect: number
  readonly #dim = new Tween(0)
  /** 官方 `UserDimContainer.ShowDimContent` 的 `FadeTo(show ? 1 : 0)`（`UserDimContainer.cs:101-106`）。 */
  readonly #shown = new Tween(1)
  readonly #buf = createElementStateBuffer()
  readonly #renderGroups: boolean
  #layers: LayerView[] = []
  #canvas: Canvas | null = null
  #width: number
  #height: number
  #passing = true
  #lastDim = 0
  /** 上一次 `update` 写给根的 tint / alpha（初值 = 新建根的值），用来判断「这一帧的色调有没有变」。 */
  #lastTint = 0xffffff
  #lastAlpha = 1
  readonly #resolveVideo: StoryboardStageOptions['resolveVideo']
  /** Video 层里的视频元素（按出现顺序）；实体在第一次显示时才建（`#buildVideos`）。 */
  readonly #videoElements: readonly StoryboardVideo[]
  #videos: StoryboardVideoEntity[] = []
  #videosBuilt = false
  /** 整层完全隐藏后，视频已经被告知暂停（之后不再逐帧驱动它们，直到重新显示）。 */
  #videosPausedForHidden = false
  #disposed = false

  constructor(options: StoryboardStageOptions) {
    this.scope = options.scope
    this.#cache = options.cache
    this.#frames = options.frames ?? new StoryboardFramePlan(null)
    this.#width = options.width
    this.#height = options.height
    this.#aspect = storyboardCanvasAspect({ widescreen: options.storyboard.widescreenStoryboard, onlyVideo: storyboardOnlyHasVideo(options.storyboard) })
    this.#renderGroups = options.layerRenderGroups ?? true
    this.#resolveVideo = options.resolveVideo
    if (options.shown === false) this.#shown.snap(0)
    this.root = new Container({ label: `storyboard-${options.scope}` })

    const compiled = compiledSpritesFor(options.storyboard.layers)
    for (const layer of orderedLayers(options.storyboard.layers, options.scope)) {
      this.#layers.push(this.#createLayer(layer, compiled.get(layer.name) ?? []))
    }
    this.#videoElements = this.videoSlot ? (options.storyboard.layers.find((l) => l.name === 'Video')?.elements.filter((e): e is StoryboardVideo => e.kind === 'video') ?? []) : []
    if (this.#shown.target === 1) this.#buildVideos()
    this.resize(this.#width, this.#height)
  }

  /** 为 Video 层的每个视频元素各建一个实体（只建一次）。取不到来源的元素跳过，不影响别的。 */
  #buildVideos(): void {
    const slot = this.videoSlot
    if (this.#videosBuilt || this.#disposed || !this.#resolveVideo || !slot) return
    this.#videosBuilt = true
    for (const video of this.#videoElements) {
      const options = this.#resolveVideo(video)
      if (options) this.#videos.push(new StoryboardVideoEntity({ video, options, slot }))
    }
  }

  /** 48u：换一份帧计划（游玩中改「谱面皮肤」「谱面颜色」，`UseSkinSprites` 的精灵按新的皮肤链取图）。下一次 `update` 起按它取帧；新计划用到的纹理由调用方先预载好。 */
  setFrames(frames: StoryboardFramePlan): void {
    this.#frames = frames
  }

  /** Video 层的屏幕空间槽（37b 把视频放进去）。overlay 实例或没有 Video 层时为 `null`。 */
  get videoSlot(): Container | null {
    return this.#layers.find((l) => l.slot !== null)?.slot ?? null
  }

  /** 故事板画布矩形（视口坐标）；视口为空时 `null`。37b 用它摆视频。 */
  getCanvasRect(): MaskRect | null {
    return this.#canvas && this.#canvas.scale > 0 ? canvasMaskRect(this.#canvas) : null
  }

  setDim(dim: number, nowMs: number, options: { snap?: boolean; durationMs?: number } = {}): void {
    if (this.#disposed) return
    if (options.snap) this.#dim.snap(dim)
    else this.#dim.retarget(dim, nowMs, options.durationMs ?? 0)
  }

  /** 整体显隐（官方 `ShowDimContent`）：按同一条 OutQuint 过渡改根的 alpha；完全隐藏且过渡结束后不再逐帧求值。 */
  setShown(shown: boolean, nowMs: number, options: { snap?: boolean; durationMs?: number } = {}): void {
    if (this.#disposed) return
    if (options.snap) this.#shown.snap(shown ? 1 : 0)
    else this.#shown.retarget(shown ? 1 : 0, nowMs, options.durationMs ?? 0)
    if (shown) this.#buildVideos()
  }

  resize(width: number, height: number): void {
    if (this.#disposed) return
    // 不夹最小值：视口为 0（祖先 `display:none` 之类）时 `computeCanvas` 返回零缩放，整个根隐藏、不求值。
    this.#width = width
    this.#height = height
    const canvas = computeCanvas(this.#width, this.#height, this.#aspect)
    this.#canvas = canvas
    this.root.visible = canvas.scale > 0
    if (canvas.scale <= 0) return
    const rect = canvasMaskRect(canvas)
    for (const view of this.#layers) {
      view.content.position.set(canvas.spriteOffsetX, canvas.offsetY)
      view.content.scale.set(canvas.scale)
      if (view.mask) view.mask.clear().rect(rect.x, rect.y, rect.width, rect.height).fill(0xffffff)
    }
  }

  /**
   * 每帧调用一次（`pixiApp.render()` 之前）。`passing` 决定 Fail / Pass 层显隐（官方 `health >= 0.5`）。
   * 返回「画面的色调相对上一次调用有没有变化、或过渡还在进行」（加载期没有游玩主循环时，调用方据此决定要不要补渲染；
   * 过渡走完的那一帧 tint / alpha 仍然会变到终值，所以那一帧也返回 true，之后才是 false）。视频在播且可见时每帧返回 true。
   *
   * `playback` 是音轨的播放状态（37b 段 B）：`playing` 为假时视频暂停，`rate` 是游玩速率，视频元素的播放速率跟它。缺省 {playing: true, rate: 1}。
   */
  update(trackTimeMs: number, passing: boolean, nowMs: number, playback: StoryboardPlayback = DEFAULT_PLAYBACK): boolean {
    if (this.#disposed) return false
    this.#passing = passing
    this.#lastDim = this.#dim.valueAt(nowMs)
    const tint = dimToTint(this.#lastDim)
    this.root.tint = tint
    const shown = this.#shown.valueAt(nowMs)
    this.root.alpha = shown
    const videoChanged = this.#updateVideos(trackTimeMs, playback, shown === 0)
    const active = this.#dim.isRunning(nowMs) || this.#shown.isRunning(nowMs) || tint !== this.#lastTint || shown !== this.#lastAlpha
    this.#lastTint = tint
    this.#lastAlpha = shown
    if (!this.root.visible) return false
    // 完全隐藏且色调没有在变：画面上看不到，不求值（求值是时间的纯函数，重新显示的第一帧不需要追赶）。
    if (shown === 0 && !active) return false
    for (const view of this.#layers) this.#updateLayer(view, trackTimeMs, passing)
    return active || videoChanged
  }

  /**
   * 驱动所有视频实体。整层完全隐藏（`hidden`）时只在转入隐藏的那一帧告知暂停，之后不再逐帧驱动（不解码、不 seek）；重新显示的第一帧实体按位置偏差（`videoNeedsResync`）
   * 重新对齐再播。返回任何一个实体的画面这一帧有没有变化。
   */
  #updateVideos(trackTimeMs: number, playback: StoryboardPlayback, hidden: boolean): boolean {
    if (this.#videos.length === 0) return false
    if (hidden) {
      if (this.#videosPausedForHidden) return false
      this.#videosPausedForHidden = true
      playback = { playing: false, rate: playback.rate }
    } else {
      this.#videosPausedForHidden = false
    }
    const canvas = this.getCanvasRect()
    let changed = false
    for (const video of this.#videos) if (video.update(trackTimeMs, playback, canvas)) changed = true
    return changed
  }

  getState(maxSprites = 500): StoryboardStageState {
    const sprites: StoryboardSpriteState[] = []
    const layers: StoryboardLayerState[] = []
    const canvas = this.#canvas && this.#canvas.scale > 0 ? this.#canvas : null
    for (const view of this.#layers) {
      layers.push({
        name: view.layer.name,
        depth: view.layer.depth,
        visible: view.holder.visible,
        masked: view.mask !== null,
        maskRect: view.mask && canvas ? canvasMaskRect(canvas) : null,
        entryCount: view.entries.length,
        aliveCount: view.active.length,
        poolSize: view.pool.length,
        childCount: view.content.children.length,
        renderGroup: view.content.isRenderGroup,
        syncs: { incremental: view.syncs.incremental, rebuild: view.syncs.rebuild },
      })
      if (!view.holder.visible) continue
      for (const shell of view.active) {
        if (sprites.length >= maxSprites) break
        const sp = shell.sprite
        const b = sp.getBounds()
        sprites.push({
          layer: view.layer.name,
          path: shell.path,
          x: sp.position.x,
          y: sp.position.y,
          alpha: sp.alpha,
          additive: sp.blendMode === 'add',
          tint: sp.tint,
          anchor: [sp.anchor.x, sp.anchor.y],
          scale: [sp.scale.x, sp.scale.y],
          angle: sp.angle,
          bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
        })
      }
    }
    const t = this.#cache.stats()
    return {
      scope: this.scope,
      visible: this.root.visible,
      shown: this.#shown.target === 1,
      canvas,
      dim: this.#lastDim,
      tint: this.root.tint,
      passing: this.#passing,
      layers,
      sprites,
      texture: { ready: t.ready, loading: t.loading, missing: t.missing, decodedBytes: t.decodedBytes },
      videos: this.#videos.map((v) => v.getState()),
    }
  }

  /** 叶先根后销毁，最后置空（项目记忆 feedback-pixi-resource-cleanup-order）；纹理归缓存，不在这里销毁。可重复调用。 */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    // 视频实体先撤销：它的精灵在视频槽里，槽随图层一起销毁；`<video>`、blob URL、纹理由它自己的撤销顺序处理。
    for (const video of this.#videos) video.dispose()
    this.#videos = []
    for (const view of this.#layers) {
      view.content.removeChildren()
      for (const shell of [...view.active, ...view.pool, ...view.released]) {
        // 永久销毁：先断开纹理引用再销毁精灵（项目记忆 feedback-object-pool-geometry-lifecycle）。
        shell.sprite.texture = Texture.EMPTY
        shell.sprite.destroy({ texture: false })
        trackResource('stageSprites', -1)
      }
      view.active.length = 0
      view.scratch.length = 0
      view.pool.length = 0
      view.released.length = 0
      view.shellOf.length = 0
      if (view.mask) {
        view.holder.mask = null
        view.holder.removeChild(view.mask)
        view.mask.destroy()
      }
      view.holder.removeChild(view.content)
      view.content.destroy()
      view.slot?.destroy()
      this.root.removeChild(view.holder)
      view.holder.destroy()
    }
    this.#layers = []
    this.root.destroy()
    this.#canvas = null
  }

  #createLayer(layer: StoryboardLayer, entries: readonly CompiledSprite[]): LayerView {
    const holder = new Container({ label: `sb-layer:${layer.name}` })
    const content = new Container({ label: `sb-content:${layer.name}`, isRenderGroup: this.#renderGroups })
    const slot = layer.name === 'Video' ? new Container({ label: 'sb-video-slot' }) : null
    let mask: Graphics | null = null
    if (layerMasks(layer)) {
      mask = new Graphics()
      mask.label = `sb-mask:${layer.name}`
      // 遮罩作为被遮容器的子节点：Pixi 会替它更新世界变换（holder 本身没有变换，矩形坐标即视口坐标）。
      holder.addChild(mask)
      holder.mask = mask
    }
    if (slot) holder.addChild(slot)
    holder.addChild(content)
    this.root.addChild(holder)
    return { layer, entries, holder, content, mask, slot, shellOf: new Array<Shell | null>(entries.length).fill(null), active: [], scratch: [], pool: [], released: [], shown: true, syncs: { incremental: 0, rebuild: 0 } }
  }

  #acquire(view: LayerView, entryIndex: number): Shell {
    let shell = view.pool.pop()
    if (!shell) {
      shell = { sprite: new Sprite(Texture.EMPTY), entryIndex, path: '' }
      trackResource('stageSprites', 1)
    }
    shell.entryIndex = entryIndex
    view.shellOf[entryIndex] = shell
    return shell
  }

  #release(view: LayerView, entryIndex: number): void {
    const shell = view.shellOf[entryIndex]
    if (!shell) return
    view.shellOf[entryIndex] = null
    view.released.push(shell)
  }

  #updateLayer(view: LayerView, t: number, passing: boolean): void {
    const visible = isLayerVisible(view.layer, passing)
    if (view.shown !== visible) {
      view.shown = visible
      view.holder.visible = visible
    }
    if (!visible) return

    const buf = this.#buf
    const next = view.scratch
    next.length = 0
    const entries = view.entries
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      if (!isSpriteAlive(entry, t)) {
        this.#release(view, i)
        continue
      }
      evaluateElementInto(buf, entry.compiled, t, entry.sprite.initialPosition)
      const alpha = officialAlpha(buf.alpha)
      const sx = (buf.flipH ? -1 : 1) * buf.scale * buf.vectorScale.x
      const sy = (buf.flipV ? -1 : 1) * buf.scale * buf.vectorScale.y
      if (!isPresent(alpha, sx, sy)) {
        this.#release(view, i)
        continue
      }
      // 37c：帧列表来自帧计划（`UseSkinSprites` 取皮肤的帧时帧数以皮肤为准；帧数 ≤ 0 的动画没有帧，官方没有贴图、不画，D374）。
      const frames = this.#frames.framesOf(entry.sprite)
      if (frames.length === 0) {
        this.#release(view, i)
        continue
      }
      const path = frames[animationFrameIndex(entry.sprite, t, entry.earliestTransformTime, frames.length)]
      const texture = this.#cache.get(path)
      if (!texture) {
        this.#cache.request(path)
        this.#release(view, i)
        continue
      }
      const shell = view.shellOf[i] ?? this.#acquire(view, i)
      shell.path = path
      const sp = shell.sprite
      if (sp.texture !== texture) sp.texture = texture
      sp.position.set(buf.x, buf.y)
      // 官方 `Size = Texture.DisplayWidth/Height`：皮肤里 `@2x` 的图（ScaleAdjust = 2）显示成像素尺寸的一半。
      const adjust = this.#cache.scaleAdjust(path)
      sp.scale.set(sx / adjust, sy / adjust)
      sp.angle = buf.rotation
      const anchor = originAnchor(adjustOrigin(entry.sprite.origin, buf.vectorScale, buf.flipH, buf.flipV))
      sp.anchor.set(anchor[0], anchor[1])
      sp.alpha = alpha
      sp.tint = colourToTint(buf.colour.r, buf.colour.g, buf.colour.b)
      sp.blendMode = buf.additive ? 'add' : 'normal'
      next.push(shell)
    }

    if (!sameShells(view.active, next)) this.#syncChildren(view, next)
    for (const shell of view.released) view.pool.push(shell)
    view.released.length = 0
    view.scratch = view.active
    view.active = next
  }

  /**
   * 让 `content` 的子节点恰好是 `next`（按元素顺序）。两个列表都按 `entryIndex` 升序，所以一趟归并就能算出
   * 「要摘的」与「要插的」，无需分配；变动少时（常态）只动变化的那几个，变动超过 `REBUILD_THRESHOLD`
   * （整体 seek、一批精灵同帧出现）时整体重建，避免逐个中间插入的二次方代价。
   *
   * 正确性前提：同一帧内摘下的壳不会被同一帧新进场的元素复用（`#release` 先记进 `released`，同步完才回池），
   * 所以「两个列表里都有的壳」代表同一个元素、相对顺序没变。
   */
  #syncChildren(view: LayerView, next: readonly Shell[]): void {
    const content = view.content
    const prev = view.active
    let changes = 0
    for (let i = 0, j = 0; i < prev.length || j < next.length; ) {
      const a = prev[i]
      const b = next[j]
      if (a !== undefined && a === b) {
        i++
        j++
      } else if (b === undefined || (a !== undefined && a.entryIndex < b.entryIndex)) {
        changes++
        i++
      } else {
        changes++
        j++
      }
    }
    if (changes > REBUILD_THRESHOLD) {
      view.syncs.rebuild++
      content.removeChildren()
      for (const shell of next) content.addChild(shell.sprite)
      return
    }
    view.syncs.incremental++
    // 不变量：children[0..j) 已经等于 next[0..j)，其后是 prev[i..]。
    for (let i = 0, j = 0; i < prev.length || j < next.length; ) {
      const a = prev[i]
      const b = next[j]
      if (a !== undefined && a === b) {
        i++
        j++
      } else if (b === undefined || (a !== undefined && a.entryIndex < b.entryIndex)) {
        content.removeChildAt(j)
        i++
      } else {
        content.addChildAt(b.sprite, j)
        j++
      }
    }
  }
}
