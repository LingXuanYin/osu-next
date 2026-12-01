<script lang="ts" module>
  /** 一张背景图：`key` 是调用方给的身份（同一个 key 不重复换图），`bytes` 是图片文件的原始字节。 */
  export interface BackgroundImage {
    key: string
    bytes: Uint8Array
  }
</script>

<script lang="ts">
  // 谱面背景的 DOM 层（43q 段 1，裁定 3）：选歌页的大背景与游玩前过渡屏的背景替身共用这一份。
  //
  // 输入是图片字节（或 null）、模糊、亮度；内部最多两层图片元素做官方的换图交叉淡化（`BackgroundScreenBeatmap.cs:104-118`：
  // 旧图 250 ms 线性淡出，新图从 0 起 500 ms OutQuint 淡入；每一刻的不透明度是纯函数，见 `backgroundCrossfade.ts`）。
  // 没有图时（`fallback` 打开）底下是兜底渐变（`fallbackGradient.ts`，与游玩画面 Pixi 背景同一份常量）。
  //
  // object URL 的生命周期（38c / 37b 的撤销顺序契约）：
  //   · 新图先 `img.decode()` 完成才进层、才开始淡入；解码期间换了别的图，这张图在解码落定后撤销，从不进 DOM。
  //   · 淡出移除（或被更新的换图挤掉）之后，等 DOM 把这层摘掉（`tick()`）才撤销 URL——不在图片元素还引用它时撤销。
  //   · 同时存在的图不超过两张。
  // `instant`（过渡屏用）：新图不等解码、不淡入，立即满不透明度——过渡屏的背景替身是填补 Gameplay 装配前那段黑屏的，观感与此前一致。
  import { onMount, tick, untrack } from 'svelte'
  import { registerHook } from '../../engine/backdrop/hooks.ts'
  import { BACKGROUND_FADE_DURATION_MS } from './backgroundVisuals.ts'
  import { expireLayers, layerAlpha, layersAnimating, swapLayers, type CrossfadeLayer } from './backgroundCrossfade.ts'
  import { fallbackGradientCss } from './fallbackGradient.ts'
  import { backgroundParallaxContent } from './parallaxDriver.ts'

  interface Shown {
    key: string
    url: string
  }

  interface Props {
    image: BackgroundImage | null
    /** `filter: blur()` 的像素值（官方 sigma 直接当 CSS px 用，见 `backgroundVisuals.ts` 头注释）。 */
    blurPx?: number
    /** `filter: brightness()` 的值：数字（1 = 原样）或 CSS 表达式（过渡屏传 `var(--loader-backdrop-brightness, 1)`）。 */
    brightness?: number | string
    /** 没有图时底下画兜底渐变。 */
    fallback?: boolean
    instant?: boolean
    /** 模糊与亮度变化的过渡时长（毫秒，OutQuint）；0 = 不过渡。 */
    transitionMs?: number
    /** 只读测试钩子的名字（`window[hookName]()` 读出当前状态）；不传就不挂。 */
    hookName?: string
    testid?: string
    /** 跟不跟背景栈的视差（默认跟）。177：挂起的选歌页传假，游玩期间视差驱动不再每帧往它身上写变换。 */
    parallax?: boolean
  }

  let { image, blurPx = 0, brightness = 1, fallback = false, instant = false, transitionMs = 0, hookName, testid, parallax = true }: Props = $props()

  let layers = $state.raw<CrossfadeLayer<Shown>[]>([])
  let alphas = $state.raw<number[]>([])

  let seq = 0
  let targetKey: string | null | undefined = undefined
  let destroyed = false
  let raf = 0
  /** 钩子读数：创建过 / 撤销过的 object URL 数、真的换过图的次数。 */
  let createdUrls = 0
  let revokedUrls = 0
  let swaps = 0

  const now = (): number => performance.now()

  function release(url: string): void {
    URL.revokeObjectURL(url)
    revokedUrls += 1
  }

  /** 这些图已经离开层集合：等 DOM 摘掉它们的图片元素（`tick()`）再撤销 URL。 */
  function retire(dropped: Shown[]): void {
    if (dropped.length === 0) return
    void tick().then(() => {
      for (const d of dropped) release(d.url)
    })
  }

  function paint(t: number): void {
    alphas = layers.map((l) => layerAlpha(l, t))
  }

  function frame(): void {
    raf = 0
    const t = now()
    const expired = expireLayers(layers, t)
    if (expired.dropped.length > 0) {
      layers = expired.layers
      retire(expired.dropped.map((s) => s))
    }
    paint(t)
    if (layersAnimating(layers, t)) raf = requestAnimationFrame(frame)
  }

  function apply(next: Shown | null): void {
    const t = now()
    const change = swapLayers(layers, next, t, instant)
    layers = change.layers
    swaps += 1
    retire(change.dropped)
    paint(t)
    if (!raf && layersAnimating(layers, t)) raf = requestAnimationFrame(frame)
  }

  function setImage(next: BackgroundImage | null): void {
    const key = next === null ? null : next.key
    if (key === targetKey) return
    targetKey = key
    const mine = ++seq
    if (next === null) {
      apply(null)
      return
    }
    const url = URL.createObjectURL(new Blob([next.bytes as BlobPart]))
    createdUrls += 1
    if (instant) {
      apply({ key: next.key, url })
      return
    }
    const probe = new Image()
    probe.src = url
    probe.decode().then(
      () => {
        if (mine !== seq || destroyed) release(url)
        else apply({ key: next.key, url })
      },
      () => {
        // 解码失败（文件不是可解码的图）：当作没有图。
        release(url)
        if (mine === seq && !destroyed) apply(null)
      },
    )
  }

  $effect(() => {
    const next = image
    untrack(() => setImage(next))
  })

  $effect(() => {
    return () => {
      destroyed = true
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      const left = layers.map((l) => l.item)
      layers = []
      retire(left)
    }
  })

  function snapshot() {
    const t = now()
    const current = layers.filter((l) => l.state === 'in').at(-1)
    return {
      mode: current ? 'image' : fallback ? 'fallback' : 'none',
      key: current?.item.key ?? null,
      targetKey: targetKey ?? null,
      layers: layers.map((l) => ({ key: l.item.key, state: l.state, alpha: layerAlpha(l, t) })),
      liveUrls: createdUrls - revokedUrls,
      createdUrls,
      swaps,
      blurPx,
      brightness: String(brightness),
    }
  }

  onMount(() => {
    if (!__OW_TEST_HOOKS__ || !hookName) return
    return registerHook(hookName, snapshot)
  })

  const brightnessCss = $derived(typeof brightness === 'number' ? String(brightness) : brightness)
  /** 糊边会向内渗黑，按模糊量放大一点把边缘推出画面（过渡屏 σ15 时是 1.08）。 */
  const edgeScale = $derived(1 + blurPx * (0.08 / 15))
</script>

<div class="bg-image-layer" data-testid={testid} aria-hidden="true">
  <!-- 50h：背景栈的视差内容（官方背景屏幕栈包在 `ParallaxContainer` 里，`OsuScreenStack.cs:28-31`）。外层 `.bg-image-layer` 是容器，这一层每帧写变换；
       压暗、模糊与糊边放大都在它里面，跟官方「背景（含模糊缓冲）整块被视差容器缩放、平移」同序。 -->
  <div class="bg-parallax" data-testid={testid ? `${testid}-parallax` : undefined} data-parallax="background" use:backgroundParallaxContent={parallax}>
    <div
      class="bg-stage"
      style:--bg-blur="{blurPx}px"
      style:--bg-brightness={brightnessCss}
      style:--bg-edge-scale={edgeScale}
      style:--bg-transition="{transitionMs}ms"
    >
      {#if fallback}
        <div class="bg-fallback" data-testid={testid ? `${testid}-fallback` : undefined} style:background={fallbackGradientCss()}></div>
      {/if}
      {#each layers as layer, i (layer.item.url)}
        <img class="bg-img" src={layer.item.url} alt="" data-bg-key={layer.item.key} style:opacity={alphas[i] ?? 0} />
      {/each}
    </div>
  </div>
</div>

<style>
  .bg-image-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  /* 50h：变换由 `parallaxDriver.ts` 每帧写在行内；缺省 `transform-origin` 就是中心（官方内容 Anchor / Origin = Centre）。
   * `will-change` 让它单独成层，逐帧改变换只走合成、不重绘整屏背景。 */
  .bg-parallax {
    position: absolute;
    inset: 0;
    will-change: transform;
  }

  .bg-stage {
    position: absolute;
    inset: 0;
    transform: scale(var(--bg-edge-scale, 1));
    filter: blur(var(--bg-blur, 0px)) brightness(var(--bg-brightness, 1));
    /* 官方 `BlurTo(…, 800, OutQuint)`（`BackgroundScreenBeatmap.cs:202`）与压暗的 `FadeColour(…, 800, OutQuint)`（`UserDimContainer.cs:105-106`）。 */
    transition:
      filter var(--bg-transition, 0ms) var(--ease-out-quint),
      transform var(--bg-transition, 0ms) var(--ease-out-quint);
  }

  .bg-fallback,
  .bg-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .bg-img {
    object-fit: cover;
  }
</style>
