<script lang="ts" module>
  /** 一次节拍（`BeatSyncedContainer.OnNewBeat`）：序号与拍长。每拍换一个新对象，层据此判断「这一拍是新的」。 */
  export interface PanelBeat {
    readonly index: number
    readonly lengthMs: number
  }
  /** 一次激活：`key` 是被激活的面板，`seq` 每次加一，同一个面板连点两次也能重新闪。 */
  export interface PanelActivation {
    readonly key: string
    readonly seq: number
  }
</script>

<script lang="ts">
  // 43n：选歌页面板上的三层加色层（官方 `Panel` 的 `hoverLayer`、`selectionLayer`（`PulsatingBox`）、`activationFlash`，`Panel.cs:136-151,159-162,171-206,338-348,391-394`）。
  // 键盘选中层不在这里：它挂在面板自己的 `[data-keyboard-selected]::after` 上（43m 的状态，43n 只加淡入淡出，见 `SongSelect.svelte`）。
  // 边缘阴影也不在这里（它画在面板自己的盒子上，`[data-lit]` 驱动）。
  // 颜色本站自选（官方 hex 不抄）：悬停层是带 0.1 不透明度的蓝；选中层是面板强调色（没有强调色时白色）的横向渐变，左 0 右 0.5；闪光层是带 0.4 不透明度的白。
  import { EASE_OUT_QUAD, EASE_OUT_QUINT, PANEL_LAYER_TIMING, PULSE_FLOOR, PULSE_PEAK, PULSE_RISE_MS, pulseFallMs, pulseFlashes } from './songSelectPanelLayers.ts'

  let {
    itemKey,
    lit,
    depth,
    beat,
    activation,
  }: {
    itemKey: string
    /** 面板选中或展开（官方 `Expanded.Value || Selected.Value`）。 */
    lit: boolean
    /** 官方 `CarouselItem.DepthLayer`：分组标题 −2、集合 −1、难度 0；`FlashOffset = −depth`。 */
    depth: number
    beat: PanelBeat | null
    activation: PanelActivation | null
  } = $props()

  let pulseBox: HTMLSpanElement | undefined = $state()
  let flashLayer: HTMLSpanElement | undefined = $state()
  let lastBeat: PanelBeat | null = null
  let lastActivationSeq = 0

  // 脉动（`Panel.PulsatingBox.OnNewBeat`，`:181-200`）：节拍序号能被 2^FlashOffset 整除才闪；`FadeTo(0.8, 40, Out).Then().FadeTo(0.4, 拍长, Out)`，
  // 起点是触发那一刻盒子的值。只在选中层可见（`lit`）时触发，不可见的面板不跑动画。
  $effect(() => {
    const b = beat
    const box = pulseBox
    if (!b || !box || b === lastBeat) return
    lastBeat = b
    if (!lit || !pulseFlashes(b.index, depth)) return
    const from = Number.parseFloat(getComputedStyle(box).opacity)
    const fall = pulseFallMs(b.lengthMs)
    const total = PULSE_RISE_MS + fall
    box.getAnimations().forEach((a) => a.cancel())
    box.animate(
      [
        { opacity: from, offset: 0, easing: EASE_OUT_QUAD },
        { opacity: PULSE_PEAK, offset: PULSE_RISE_MS / total, easing: EASE_OUT_QUAD },
        { opacity: PULSE_FLOOR, offset: 1 },
      ],
      { duration: total, fill: 'forwards' },
    )
  })

  // 激活闪光（`Panel.Activated`，`:391-394` `FadeOutFromOne(1000, OutQuint)`）：层的不透明度从 1 起降到 0，颜色自带 0.4，所以有效亮度从 0.4 起。
  $effect(() => {
    const a = activation
    const layer = flashLayer
    if (!a || !layer || a.key !== itemKey || a.seq === lastActivationSeq) return
    lastActivationSeq = a.seq
    layer.getAnimations().forEach((x) => x.cancel())
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: PANEL_LAYER_TIMING.activationMs, easing: EASE_OUT_QUINT })
  })
</script>

<span class="pl-hover" data-testid="panel-hover-layer" aria-hidden="true"></span>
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
   * 颜色：带 0.1 不透明度的蓝（官方 `colours.Blue.Opacity(0.1)`，色值本站自选）。 */
  .pl-hover {
    inset: 0;
    background: hsl(210 95% 62% / 0.1);
    transition: opacity 1000ms var(--ease-out-quint);
  }

  :global(.ss-group-header:hover) > .pl-hover,
  :global(.ss-set:hover) > .pl-hover,
  :global(.ss-row:hover) > .pl-hover {
    opacity: 1;
    transition-duration: 100ms;
  }

  /* 选中层：锚在面板右上、宽 0.8 倍面板宽；选中或展开时 100 ms OutQuint 淡入，否则 200 ms OutQuint 淡出（`Panel.cs:143-151,314-318`）。
   * 渐变是面板强调色（`--pl-accent`，难度面板取星级色，没有时白）的横向渐变，左端 0、右端 0.5（`:277-284`）；盒子随节拍脉动（初始 1，闪过之后 0.4–0.8）。 */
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
    background: linear-gradient(to right, transparent, color-mix(in srgb, var(--pl-accent, #fff) 50%, transparent));
  }

  /* 激活闪光：白色自带 0.4 不透明度、加色混合；初始不可见，被激活时由脚本把层的不透明度从 1 起 1000 ms OutQuint 降到 0（`Panel.cs:159-162,391-394`）。 */
  .pl-flash {
    inset: 0;
    background: rgb(255 255 255 / 0.4);
  }
</style>
