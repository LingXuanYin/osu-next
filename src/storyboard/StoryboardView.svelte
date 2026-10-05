<script lang="ts">
  // 纯 DOM/CSS 的故事板渲染（36 号票明确要求：不开第二个 WebGL 上下文）。
  //
  // 坐标系对齐官方 `DrawableStoryboard`：虚拟画布高度恒为 480 个"故事板像素"，宽度按
  // `widescreenStoryboard` 在 4:3(640) / 16:9(≈853.3) 间切换，整体居中撑满容器高度
  // （`DrawScale = parentHeight / 480`，`Size = (640,480)`，`Width = Height * aspect`——
  // `osu.Game/Storyboards/Drawables/DrawableStoryboard.cs` 构造函数）。
  //
  // 每个精灵的世界位置用 `left/top` 摆到虚拟画布坐标，再用 `transform-origin` + 前置的
  // `translate(-ox%,-oy%)` 把"锚点"（官方 9 个 Origin 之一）挪到那个坐标上——`translate` 的位移量
  // 不受 `transform-origin` 影响，只有后面的 `rotate`/`scale` 绕它转，这是把"物件坐标记的是锚点
  // 而不是包围盒左上角"这条语义搬进 CSS 的标准写法。
  //
  // 色彩（C 命令）用逐精灵一个 SVG `feColorMatrix` 滤镜做乘法染色（保留 alpha 通道，只按比例
  // 缩放 RGB），比"半透明色块叠加"更贴近官方"纹理颜色直接相乘"的语义,也不需要额外的
  // mask 元素。Additive（P,A）命令用 `mix-blend-mode: plus-lighter` 近似官方的加法混合——
  // **已知偏离**：官方是 WebGL 帧缓冲加法,`plus-lighter` 是 CSS 合成规范里最接近的等价物,
  // 但不完全是同一套颜色空间运算,标记在这里不去追求逐像素一致。
  import { evaluateElementAt, isLayerVisible, isSpriteAlive, compiledSpritesFor, type CompiledSprite } from './evaluate.ts'
  import { computeCanvas, framePath as computeFramePath } from './layout.ts'
  import type { Storyboard, StoryboardSprite } from './types.ts'

  interface Props {
    storyboard: Storyboard | null
    /** 判定时钟当前时间（毫秒）——本组件绝不自己起时钟,纯粹按这个值求值(36 号票硬约束)。 */
    trackTimeMs: number
    /** 当前是否"通过中"(health>=0.5)——驱动 Fail/Pass 图层可见性,见官方
     *  `DrawableStoryboard.updateLayerVisibility`。 */
    passing: boolean
    /** 按归档相对路径找字节;找不到返回 `undefined`。调用方通常是
     *  `(name) => getArchiveFile(archive, name)` 的包装——本组件不 import `beatmap/osz.ts`,
     *  素材来源由调用方决定。 */
    resolveAsset?: (name: string) => Uint8Array | undefined
    /** 修复轮 2：核实方证伪 #1/#2——`DimmableStoryboard` 继承 `UserDimContainer`
     *  （`osu.Game/Graphics/Containers/UserDimContainer.cs:101-106`），`UpdateVisuals()` 是
     *  `dimContent.FadeColour(OsuColour.Gray(1f - DimLevel))`：对**这一整个容器自身绘制的像素**
     *  做颜色相乘，容器里透明的区域(没有精灵覆盖的地方)乘完还是透明——不会额外压暗容器"后面"的
     *  任何东西。旧实现在 `Gameplay.svelte` 里叠一层不透明度为 `dim` 的纯黑 `<div>`，这是两个
     *  完全不同的操作：(a) 黑色不透明覆盖层挡在 Overlay 图层的 `z-index`(`frontness(-1_000_000)`
     *  = 1000000)之下，Overlay 图层因此完全不吃 dim——但官方原文"Overlay 层 should continue to
     *  display fully dimmed"，Overlay 恰恰不能例外；(b) 黑色覆盖层是不透明度合成，即便盖在
     *  故事板透明区域上也会让"背景层"再多暗一次——`BackgroundLayer.svelte` 自己已经按同一份
     *  `DimLevel` 暗过一次，两层黑色透明叠加数学上不等于只暗一次 `1-(1-a)*(1-a) != a`，是真实的
     *  双重压暗。`filter: brightness()` 是浏览器原生的"整个容器绘制结果做颜色标量相乘"，只影响
     *  这个容器**自己画出来的像素**的 RGB 通道(不影响 alpha、不会给透明区域凭空加不透明度)，
     *  是 `FadeColour(Gray(g))` 在 CSS 里的精确等价物——`g = 1 - DimLevel`，见下方 style。
     *  同时对容器整体生效，不区分图层，Overlay 图层不再能靠 `z-index` 逃过。 */
    dimOpacity?: number
    /** 修复轮 3：核实方证伪 #1——`storyboard.layers` 此前不分图层地整体渲染，导致 `Overlay`
     *  图层只能靠自己在这份列表内部的 `z-index`（`frontness(depth)`）称王,但这份列表整体仍然
     *  被挂在 playfield（`.stage`）**之下**，Overlay 图层因此永远画不到 playfield 前面——
     *  与官方 `DimmableStoryboard.cs:31-33` 注释"Overlay 层 should continue to display fully
     *  dimmed **in front of** the playfield"直接相反,`Player.cs:445`(`createUnderlayComponents`,
     *  含整份 `DimmableStoryboard`)与 `:483`(`createOverlayComponents`,单独把
     *  `DimmableStoryboard.OverlayLayerContainer` 的**代理**摆到 playfield 之后加进树,osu!
     *  framework `Container` 语义：后加入=画在上面)证实官方是把 `Overlay` 图层单独拿出来挂在
     *  playfield 前面,其余图层留在 playfield 之后——不是"整份故事板都在前面"也不是"整份都在
     *  后面"。本组件被挂两份实例（Gameplay.svelte，一份 `layerScope="underlay"` 挂在 `.stage`
     *  之前、一份 `layerScope="overlay"` 挂在 `.stage` 之后）,这个 prop 决定每份实例只渲染
     *  哪一半图层，避免同一个 `Overlay` 图层被渲染两次。 */
    layerScope?: 'all' | 'underlay' | 'overlay'
  }

  let { storyboard, trackTimeMs, passing, resolveAsset, dimOpacity = 0, layerScope = 'all' }: Props = $props()

  const dimBrightness = $derived(1 - Math.min(1, Math.max(0, dimOpacity)))

  /** 官方只把 `Overlay` 单独代理到 playfield 前面,其余图层（Video/Background/Fail/Pass/
   *  Foreground,以及任何自定义数值图层——`parser.ts` 的 `KNOWN_LAYER_DEPTHS` 之外那些走
   *  `--this.minimumDepth` 的图层同样属于"其余"）都留在原位。 */
  const scopedLayers = $derived.by(() => {
    if (!storyboard) return []
    if (layerScope === 'overlay') return storyboard.layers.filter((l) => l.name === 'Overlay')
    if (layerScope === 'underlay') return storyboard.layers.filter((l) => l.name !== 'Overlay')
    return storyboard.layers
  })

  const IMAGE_EXTENSIONS = ['', '.png', '.jpg', '.jpeg']

  function frontness(depth: number): number {
    // 官方"深度越大越靠后"——取负数即可让 CSS z-index 语义(越大越靠前)与之相反。
    return -depth
  }

  const aspect = $derived(storyboard?.widescreenStoryboard ? 16 / 9 : 4 / 3)

  let containerEl: HTMLDivElement | undefined = $state()
  let containerHeight = $state(0)
  let containerWidth = $state(0)

  $effect(() => {
    const el = containerEl
    if (!el) return
    const observer = new ResizeObserver(() => {
      containerHeight = el.clientHeight
      containerWidth = el.clientWidth
    })
    observer.observe(el)
    containerHeight = el.clientHeight
    containerWidth = el.clientWidth
    return () => observer.disconnect()
  })

  // 虚拟画布几何 + 精灵坐标系偏移——纯函数搬到 `layout.ts`（`computeCanvas`）以便单测，
  // 这里只负责喂容器尺寸。
  const canvas = $derived(computeCanvas(containerWidth, containerHeight, aspect))

  const compiledByLayer = $derived(storyboard ? compiledSpritesFor(storyboard.layers) : new Map<string, CompiledSprite[]>())

  const ORIGIN_PERCENT: Record<string, [number, number]> = {
    TopLeft: [0, 0],
    TopCentre: [50, 0],
    TopRight: [100, 0],
    CentreLeft: [0, 50],
    Centre: [50, 50],
    CentreRight: [100, 50],
    BottomLeft: [0, 100],
    BottomCentre: [50, 100],
    BottomRight: [100, 100],
  }

  /** 对齐官方 `DrawableStoryboardAnimation.addFramesFromStoryboardSource` 里的
   *  实现搬到 `layout.ts`（纯函数、单测在 `layout.test.mts`），这里只做参数适配。 */
  function framePath(sprite: StoryboardSprite, frameIndex: number): string {
    return computeFramePath(sprite.path, sprite.kind === 'animation', frameIndex)
  }

  function frameIndexFor(sprite: StoryboardSprite, t: number, earliest: number): number {
    if (sprite.kind !== 'animation' || sprite.frameCount <= 1 || sprite.frameDelayMs <= 0) return 0
    const elapsed = Math.max(0, t - earliest)
    const cycleLength = sprite.frameCount * sprite.frameDelayMs
    if (sprite.loopType === 'LoopOnce') {
      if (elapsed >= cycleLength) return sprite.frameCount - 1
      return Math.floor(elapsed / sprite.frameDelayMs)
    }
    const wrapped = cycleLength <= 0 ? 0 : elapsed % cycleLength
    return Math.floor(wrapped / sprite.frameDelayMs)
  }

  // ---------------------------------------------------------------------------
  // 素材字节 → blob URL,按路径缓存,组件销毁时统一释放。与 `BackgroundLayer.svelte` 同一手法。
  // ---------------------------------------------------------------------------
  const urlCache = new Map<string, string>()

  function guessMime(path: string): string {
    const ext = path.slice(path.lastIndexOf('.')).toLowerCase()
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
    return 'image/png'
  }

  function urlFor(path: string): string | null {
    const cached = urlCache.get(path)
    if (cached) return cached
    if (!resolveAsset) return null
    for (const ext of IMAGE_EXTENSIONS) {
      const bytes = resolveAsset(path + ext)
      if (!bytes) continue
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      const url = URL.createObjectURL(new Blob([buffer], { type: guessMime(path + ext) }))
      urlCache.set(path, url)
      return url
    }
    return null
  }

  $effect(() => {
    return () => {
      for (const url of urlCache.values()) URL.revokeObjectURL(url)
      urlCache.clear()
    }
  })

  function colourFilterId(r: number, g: number, b: number): string {
    return `sb-tint-${Math.round(r)}-${Math.round(g)}-${Math.round(b)}`
  }
</script>

<div class="storyboard-view" data-testid="storyboard-view" bind:this={containerEl} style:filter={`brightness(${dimBrightness})`}>
  <!-- 逐精灵一个乘法染色滤镜,按 (r,g,b) 去重;白色(255,255,255)不需要滤镜(恒等变换),跳过输出。 -->
  <svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <defs>
      {#if storyboard}
        {#each scopedLayers as layer (layer.name)}
          {#each compiledByLayer.get(layer.name) ?? [] as entry (entry.sprite)}
            {@const c = evaluateElementAt(entry.compiled, trackTimeMs, entry.sprite.initialPosition).colour}
            {#if c.r < 254.5 || c.g < 254.5 || c.b < 254.5}
              <filter id={colourFilterId(c.r, c.g, c.b)} color-interpolation-filters="sRGB">
                <feColorMatrix
                  type="matrix"
                  values={`${c.r / 255} 0 0 0 0  0 ${c.g / 255} 0 0 0  0 0 ${c.b / 255} 0 0  0 0 0 1 0`}
                />
              </filter>
            {/if}
          {/each}
        {/each}
      {/if}
    </defs>
  </svg>

  {#if storyboard && canvas.scale > 0}
    {#each scopedLayers as layer (layer.name)}
      <div
        class="sb-layer"
        data-testid="storyboard-layer"
        data-layer-name={layer.name}
        style:z-index={frontness(layer.depth)}
        style:display={isLayerVisible(layer, passing) ? 'block' : 'none'}
      >
        {#each compiledByLayer.get(layer.name) ?? [] as entry (entry.sprite)}
          {@const sprite = entry.sprite}
          {@const state = evaluateElementAt(entry.compiled, trackTimeMs, sprite.initialPosition)}
          {@const origin = ORIGIN_PERCENT[sprite.origin] ?? [0, 0]}
          {@const frameIndex = frameIndexFor(sprite, trackTimeMs, entry.earliestTransformTime)}
          {@const src = urlFor(framePath(sprite, frameIndex))}
          {#if state.visible && isSpriteAlive(entry, trackTimeMs) && src}
            <img
              class="sb-sprite"
              data-testid="storyboard-sprite"
              alt=""
              {src}
              style:left={`${canvas.spriteOffsetX + state.x * canvas.scale}px`}
              style:top={`${canvas.offsetY + state.y * canvas.scale}px`}
              style:opacity={Math.min(1, state.alpha)}
              style:transform-origin={`${origin[0]}% ${origin[1]}%`}
              style:transform={`translate(${-origin[0]}%, ${-origin[1]}%) rotate(${state.rotation}deg) scale(${
                (state.flipH ? -1 : 1) * state.scale * state.vectorScale.x * canvas.scale
              }, ${(state.flipV ? -1 : 1) * state.scale * state.vectorScale.y * canvas.scale})`}
              style:mix-blend-mode={state.additive ? 'plus-lighter' : 'normal'}
              style:filter={state.colour.r < 254.5 || state.colour.g < 254.5 || state.colour.b < 254.5
                ? `url(#${colourFilterId(state.colour.r, state.colour.g, state.colour.b)})`
                : 'none'}
            />
          {/if}
        {/each}
      </div>
    {/each}
  {/if}
</div>

<style>
  .storyboard-view {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none; /* 故事板从不吃输入——判定输入落在舞台 canvas 上 */
    transition: filter var(--fade-duration, 800ms) var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1));
  }

  .sb-layer {
    position: absolute;
    inset: 0;
  }

  .sb-sprite {
    position: absolute;
    /* 43 号票复核（判「保留」）：这条是**解除**默认约束（`none` 而不是某个封顶值），
     * 与 D55「官方全宽、我方收窄」是相反方向。官方故事板 sprite 按谱面 .osb 指令定位缩放、
     * 无对应容器封顶（`osu.Game/Storyboards/` 的 `StoryboardSprite` 只做位置/缩放/旋转），
     * 登记在本票对照表里只为穷尽。 */
    max-width: none;
    will-change: transform, opacity;
  }
</style>
