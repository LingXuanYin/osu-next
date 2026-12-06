<script lang="ts" module>
  /** 一次节拍（`BeatSyncedContainer.OnNewBeat`）：序号、拍长与拍号分子。每拍换一个新对象，层据此判断「这一拍是新的」。 */
  export interface PanelBeat {
    readonly index: number
    readonly lengthMs: number
    /** 官方 `timingPoint.TimeSignature.Numerator`：脉动与小节对齐用（ppy/osu PR 38827）。 */
    readonly beatsPerBar: number
  }
  /** 一次激活：`key` 是被激活的面板，`seq` 每次加一，同一个面板连点两次也能重新闪。 */
  export interface PanelActivation {
    readonly key: string
    readonly seq: number
  }
</script>

<script lang="ts">
  // 43n：选歌页面板上的三层加色层（官方 `Panel` 的 `hoverLayer`、`selectionLayer`（`PulsatingBox`）、`activationFlash`，`Panel.cs:136-151,159-162,171-206,338-348,391-394`）。
  // 键盘选中层的外观在面板自己的 `::after` 上（43m 的状态与外观，见 `SongSelect.svelte`），它的淡入淡出时序（`Panel.cs:225-237`）由这里按 `keyboard` 驱动。
  // 边缘阴影也不在这里（它画在面板自己的盒子上，`[data-lit]` 驱动）。
  // 颜色本站自选（官方 hex 不抄）：悬停层是带 0.1 不透明度的蓝；选中层是面板强调色（没有强调色时白色）的横向渐变，左 0 右 0.5；闪光层是带 0.4 不透明度的白。
  // 102：悬停层与选中层的 alpha 再乘 `--panel-layer-gain`（`app.css`，键盘光标层同样乘它），理由见那个令牌的注释；闪光层是一次性瞬态，保持官方强度。
  import { EASE_OUT_QUAD, EASE_OUT_QUINT, PANEL_LAYER_TIMING, PULSE_FLOOR, PULSE_PEAK, PULSE_RISE_MS, keyboardLayerOpacityAt, pulseFallMs, pulseFlashes, pulseOpacityAt, type KeyboardFadeRun, type PulseRun } from './songSelectPanelLayers.ts'
  import { onDestroy } from 'svelte'
  import { animateNow } from '../design/animateNow.ts'
  const KEYBOARD_IN_TOTAL_MS = PANEL_LAYER_TIMING.keyboardInMs + PANEL_LAYER_TIMING.keyboardSettleMs

  let {
    itemKey,
    lit,
    keyboard,
    depth,
    beat,
    activation,
  }: {
    itemKey: string
    /** 面板选中或展开（官方 `Expanded.Value || Selected.Value`）。 */
    lit: boolean
    /** 面板是键盘光标所在项（官方 `KeyboardSelected`）。 */
    keyboard: boolean
    /** 官方 `CarouselItem.DepthLayer`：分组标题 −2、集合 −1、难度 0；`FlashOffset = −depth`。 */
    depth: number
    beat: PanelBeat | null
    activation: PanelActivation | null
  } = $props()

  let hoverLayer: HTMLSpanElement | undefined = $state()
  let pulseBox: HTMLSpanElement | undefined = $state()
  let flashLayer: HTMLSpanElement | undefined = $state()
  let lastBeat: PanelBeat | null = null
  /** 盒子上一次脉动（起点、起点值、降落时长），换了盒子节点就作废。新一拍的起点值由它算（`pulseOpacityAt`），不读计算样式。 */
  let pulseRun: { box: HTMLSpanElement; run: PulseRun } | null = null
  let lastActivationSeq = 0
  /** 脉动盒与闪光层上此刻的那一条动画（见下面两处 `cancel()` 的注释）。 */
  let pulseAnimation: Animation | null = null
  let flashAnimation: Animation | null = null

  // 脉动（`Panel.PulsatingBox.OnNewBeat`，`:181-200`）：节拍序号能被「与小节对齐的间隔」整除才闪（`pulseFlashInterval`，拍号分子的质因数逐层相乘）；`FadeTo(0.8, 40, Out).Then().FadeTo(0.4, 拍长, Out)`，
  // 起点是触发那一刻盒子的值。只在选中层可见（`lit`）时触发，不可见的面板不跑动画。
  $effect(() => {
    const b = beat
    const box = pulseBox
    if (!b || !box || b === lastBeat) return
    lastBeat = b
    if (!lit || !pulseFlashes(b.index, depth, b.beatsPerBar)) return
    // 124 / F-04：起点值由上一次脉动的包络算出（原先 `getComputedStyle`：每个点亮面板每拍强制一次样式重算，进选歌页那一帧 18.7 ms）。
    const now = document.timeline.currentTime
    const nowMs = typeof now === 'number' ? now : performance.now()
    const from = pulseOpacityAt(pulseRun?.box === box ? pulseRun.run : null, nowMs)
    const fall = pulseFallMs(b.lengthMs)
    const total = PULSE_RISE_MS + fall
    pulseRun = { box, run: { startMs: nowMs, from, fallMs: fall } }
    // 254 / F-04：取消的是自己记下的上一条脉动，不用 `box.getAnimations()`——它要先把样式算到最新，进选歌页挂载轮播的那次刷新里
    // 第一个点亮面板就在脚本中途逼浏览器把刚挂上的整页算一遍样式与布局（远端 26–40 ms），之后每拍每个点亮面板也各逼一次样式重算。盒子上只有这一条动画（没有 CSS 动画 / 过渡）。
    pulseAnimation?.cancel()
    pulseAnimation = animateNow(
      box,
      [
        { opacity: from, offset: 0, easing: EASE_OUT_QUAD },
        { opacity: PULSE_PEAK, offset: PULSE_RISE_MS / total, easing: EASE_OUT_QUAD },
        { opacity: PULSE_FLOOR, offset: 1 },
      ],
      { duration: total, fill: 'forwards' },
    )
  })

  // 键盘选中层的淡入淡出（`Panel.cs:225-237`）：成为键盘选中项 ⇒ `FadeTo(1, 80, Out).Then().FadeTo(0.5, 2000, OutQuint)`；不再是 ⇒ `FadeOut(1000, OutQuint)`。
  // 都从层**此刻**的不透明度起（`FadeTo` 相对当前值；连按方向键时旧行的淡出从动画当时的值接着走，不跳）。层是面板的 `::after`，用 `pseudoElement` 选项在面板元素上起动画；
  // `fill: forwards` 停在终值（与 CSS 里的稳态值一致：选中 0.5、否则 0）。新挂载且不是键盘选中项的面板没有东西可淡出。
  let keyboardAnimation: Animation | null = null
  let keyboardPrevious: boolean | null = null
  /** 281：最近一段淡入 / 淡出（起点时刻、方向、起点值）。下一段的起点值由它算（`keyboardLayerOpacityAt`），不读 `::after` 的计算样式。 */
  let keyboardRun: KeyboardFadeRun | null = null
  /** 261 / 281：淡入淡出挪到下一帧的 rAF 里起（见下）。 */
  let keyboardStartFrame = 0
  $effect(() => {
    const on = keyboard
    const host = hoverLayer?.parentElement
    if (!host || on === keyboardPrevious) return
    const initial = keyboardPrevious === null
    keyboardPrevious = on
    cancelAnimationFrame(keyboardStartFrame)
    keyboardStartFrame = 0
    if (!on && initial) return
    // 起点值：新挂载的面板是样式里的基础值 0（官方 `keyboardSelectionLayer` 的 `Alpha = 0`，`Panel.cs:152-158`）；之后是上一段在此刻的值（`FadeTo` / `FadeOut` 相对当前值）。
    // 261 / 281：不读 `::after` 的计算样式，动画也放到下一帧的 rAF 里起，起点回填成此刻。对伪元素读样式或建动画都要先把宿主的样式算到最新：
    // 挂载时（261）会在挂载轮播的那次脚本中途逼整页先排一遍；点面板时（281）在点击任务里把刚改过类的整列面板算一遍（远端 164 个元素 6.4 ms）。
    // rAF 在这一帧画之前跑，画出来的第一帧已是回填起点后的值；在 rAF 里触发的（键盘遍历走每帧合并槽）晚一帧建，那一帧旧动画仍在、新层的值就是起点值，画面相同。
    const at = performance.now()
    const run: KeyboardFadeRun = { startMs: at, on, from: initial ? 0 : keyboardLayerOpacityAt(keyboardRun, at) }
    keyboardRun = run
    keyboardStartFrame = requestAnimationFrame(() => {
      keyboardStartFrame = 0
      startKeyboardFade(host, run.on, run.from)
      if (keyboardAnimation) keyboardAnimation.startTime = run.startMs
    })
  })
  onDestroy(() => cancelAnimationFrame(keyboardStartFrame))
  function startKeyboardFade(host: HTMLElement, on: boolean, from: number): void {
    keyboardAnimation?.cancel()
    keyboardAnimation = on
      ? animateNow(
          host,
          [
            { opacity: from, offset: 0, easing: EASE_OUT_QUAD },
            { opacity: 1, offset: PANEL_LAYER_TIMING.keyboardInMs / KEYBOARD_IN_TOTAL_MS, easing: EASE_OUT_QUINT },
            { opacity: PANEL_LAYER_TIMING.keyboardSettleAlpha, offset: 1 },
          ],
          { duration: KEYBOARD_IN_TOTAL_MS, fill: 'forwards', pseudoElement: '::after' },
        )
      : animateNow(host, [{ opacity: from, easing: EASE_OUT_QUINT }, { opacity: 0 }], { duration: PANEL_LAYER_TIMING.keyboardOutMs, fill: 'forwards', pseudoElement: '::after' })
  }

  // 激活闪光（`Panel.Activated`，`:391-394` `FadeOutFromOne(1000, OutQuint)`）：层的不透明度从 1 起降到 0，颜色自带 0.4，所以有效亮度从 0.4 起。
  $effect(() => {
    const a = activation
    const layer = flashLayer
    if (!a || !layer || a.key !== itemKey || a.seq === lastActivationSeq) return
    lastActivationSeq = a.seq
    // 同脉动：取消自己记下的那一条，不用 `getAnimations()`（它会逼一次样式重算）。
    flashAnimation?.cancel()
    flashAnimation = animateNow(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: PANEL_LAYER_TIMING.activationMs, easing: EASE_OUT_QUINT })
  })
</script>

<span class="pl-hover" data-testid="panel-hover-layer" bind:this={hoverLayer} aria-hidden="true"></span>
<span class="pl-selection" class:is-lit={lit} data-testid="panel-selection-layer" aria-hidden="true"><span class="pl-pulse" data-testid="panel-pulse-box" bind:this={pulseBox}></span></span>
<span class="pl-flash" data-testid="panel-activation-flash" bind:this={flashLayer} aria-hidden="true"></span>

<style>
  .pl-hover,
  .pl-selection,
  .pl-flash {
    position: absolute;
    pointer-events: none;
    mix-blend-mode: plus-lighter;
    opacity: 0;
  }

  /* 悬停层：铺满面板；进入 100 ms OutQuint 淡入（下面 `:hover` 规则里的 transition 是淡入的时长），离开 1000 ms OutQuint 淡出（`Panel.cs:338-348`）。
   * 颜色：带 0.1 × 强度系数 不透明度的蓝（官方 `colours.Blue.Opacity(0.1)`，色值本站自选；系数见 `--panel-layer-gain`）。 */
  .pl-hover {
    inset: 0;
    background: hsl(210 95% 62% / calc(0.1 * var(--panel-layer-gain)));
    transition: opacity 1000ms var(--ease-out-quint);
  }

  :global(.ss-group-header:hover) > .pl-hover,
  :global(.ss-set:hover) > .pl-hover,
  :global(.ss-row:hover) > .pl-hover {
    opacity: 1;
    transition-duration: 100ms;
  }

  /* 选中层：锚在面板右上、宽 0.8 倍面板宽；选中或展开时 100 ms OutQuint 淡入，否则 200 ms OutQuint 淡出（`Panel.cs:143-151,314-318`）。
   * 渐变是面板强调色（`--pl-accent`，难度面板取星级色，没有时白）的横向渐变，左端 0、右端 0.5 × 强度系数（`:277-284`；系数见 `--panel-layer-gain`）；盒子随节拍脉动（初始 1，闪过之后 0.4–0.8）。 */
  .pl-selection {
    top: 0;
    right: 0;
    bottom: 0;
    width: 80%;
    transition: opacity 200ms var(--ease-out-quint);
  }

  .pl-selection.is-lit {
    opacity: 1;
    transition-duration: 100ms;
  }

  .pl-pulse {
    position: absolute;
    inset: 0;
    background: linear-gradient(to right, transparent, color-mix(in srgb, var(--pl-accent, #fff) calc(50% * var(--panel-layer-gain)), transparent));
  }

  /* 激活闪光：白色自带 0.4 不透明度、加色混合；初始不可见，被激活时由脚本把层的不透明度从 1 起 1000 ms OutQuint 降到 0（`Panel.cs:159-162,391-394`）。 */
  .pl-flash {
    inset: 0;
    background: rgb(255 255 255 / 0.4);
  }
</style>
