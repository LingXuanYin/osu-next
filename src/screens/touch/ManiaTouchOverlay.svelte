<script lang="ts">
  // #159 mania 触屏层：下半屏全宽、每列一格的触摸区，照官方 `ManiaTouchInputArea`（参照树 latest-20261126，
  // `osu.Game.Rulesets.Mania/UI/ManiaTouchInputArea.cs`）。几何与命中在 `modes/mania/touchLayout.ts`，多指到判定输入在 `modes/mania/touchInput.ts`。
  // 显示：
  //   - 每格圆角 10 单位的白底，alpha 0.15（:139-150）；按下时叠一层加法混合的白，80 ms OutQuint 升到 0.1，松开 400 ms OutQuint 回 0（:173-186）；
  //   - 整层起初不可见（`VisibilityContainer` 缺省隐藏），第一次触摸时 500 ms OutQuint 淡入（:104-108、:110-113）；用了键盘就 300 ms 淡出（:98-102、:115-118）。
  //     不可见时照样接触摸（`AlwaysPresent`，:84）。
  // 层次：游玩画布（`.stage`）之上、HUD 之下——官方它在 `DrawableRuleset` 的输入管理器里，HUD 盖在它上面（HUD 上的按钮先收到触摸）。
  import { onMount } from 'svelte'
  import { createManiaTouchInput, attachManiaTouchInput, type AttachedManiaTouchInput } from '../../modes/mania/touchInput.ts'
  import {
    MANIA_TOUCH_AREA_HEIGHT_FRACTION,
    MANIA_TOUCH_CORNER_RADIUS_UNITS,
    MANIA_TOUCH_HIGHLIGHT_ALPHA,
    MANIA_TOUCH_RECEPTOR_ALPHA,
    MANIA_TOUCH_SPACING_UNITS,
    touchReceptorRects,
    uiUnitPx,
  } from '../../modes/mania/touchLayout.ts'
  import type { ManiaInputEvent } from '../../modes/mania/ManiaRuleset.ts'

  interface Props {
    /** 总列数（跨舞台）。 */
    columns: number
    /** 事件时间戳 → 谱面时间（与键盘同一个换算）。 */
    toTrackTimeMs: (timeStampMs: number) => number
    /** 判定输入出口（`ruleset.applyInput`）。 */
    apply: (event: ManiaInputEvent) => void
  }

  let { columns, toTrackTimeMs, apply }: Props = $props()

  let el: HTMLDivElement | undefined = $state()
  let width = $state(0)
  let height = $state(0)
  let shown = $state(false)
  let pressed: ReadonlySet<number> = $state(new Set())

  /** 一个逻辑单位折合的 CSS 像素：按整块游玩屏（触摸区高 / 0.5）算。 */
  const unit = $derived(height > 0 ? uiUnitPx(width, height / MANIA_TOUCH_AREA_HEIGHT_FRACTION) : 0)
  const spacingPx = $derived(MANIA_TOUCH_SPACING_UNITS * unit)
  const rects = $derived(touchReceptorRects(width, columns, spacingPx))

  const input = createManiaTouchInput({
    geometry: () => {
      const rect = el?.getBoundingClientRect()
      const w = rect?.width ?? 0
      const h = rect?.height ?? 0
      return { width: w, height: h, columns, spacingPx: h > 0 ? MANIA_TOUCH_SPACING_UNITS * uiUnitPx(w, h / MANIA_TOUCH_AREA_HEIGHT_FRACTION) : 0 }
    },
    toTrackTimeMs: (ts) => toTrackTimeMs(ts),
    apply: (e) => apply(e),
    onPressedChange: (p) => (pressed = p),
  })

  let attached: AttachedManiaTouchInput | null = null

  /** 全部松开（暂停、失焦、离开游玩）：仍按着的列各补发一次 release。 */
  export function releaseAll(): void {
    attached?.releaseAll()
  }

  function onTouchDown(e: PointerEvent): void {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') shown = true
  }

  function onKeyDown(): void {
    shown = false
  }

  onMount(() => {
    if (!el) return
    attached = attachManiaTouchInput(el, input)
    el.addEventListener('pointerdown', onTouchDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      el?.removeEventListener('pointerdown', onTouchDown)
      window.removeEventListener('keydown', onKeyDown, true)
      attached?.detach()
      attached = null
    }
  })
</script>

<div
  class="mania-touch"
  class:mania-touch-shown={shown}
  data-testid="mania-touch-area"
  data-shown={shown}
  data-pressed={[...pressed].sort((a, b) => a - b).join(',')}
  bind:this={el}
  bind:clientWidth={width}
  bind:clientHeight={height}
  aria-hidden="true"
>
  {#each rects as rect, i (i)}
    <div
      class="mania-touch-receptor"
      class:mania-touch-receptor-pressed={pressed.has(i)}
      style:left="{rect.left}px"
      style:width="{rect.width}px"
      style:border-radius="{MANIA_TOUCH_CORNER_RADIUS_UNITS * unit}px"
      style:background-color="rgb(255 255 255 / {MANIA_TOUCH_RECEPTOR_ALPHA})"
    >
      <div class="mania-touch-highlight" style:opacity={pressed.has(i) ? MANIA_TOUCH_HIGHLIGHT_ALPHA : 0}></div>
    </div>
  {/each}
</div>

<style>
  .mania-touch {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 50%; /* `ManiaTouchInputArea.cs:53`，与 `MANIA_TOUCH_AREA_HEIGHT_FRACTION` 同值 */
    z-index: 2; /* `.stage`(1) 之上、`.hud`(5) 之下 */
    touch-action: none; /* 触摸不拿去滚动、缩放 */
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    opacity: 0;
    transition: opacity 300ms linear; /* PopOut：FadeOut(300)，无缓动 */
  }

  .mania-touch-shown {
    opacity: 1;
    transition: opacity 500ms var(--ease-out-quint); /* PopIn：FadeIn(500, OutQuint) */
  }

  .mania-touch-receptor {
    position: absolute;
    top: 0;
    bottom: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .mania-touch-highlight {
    position: absolute;
    inset: 0;
    background-color: white;
    mix-blend-mode: plus-lighter; /* 官方 `BlendingParameters.Additive` */
    transition: opacity 400ms var(--ease-out-quint); /* 松开：FadeTo(0, 400, OutQuint) */
  }

  .mania-touch-receptor-pressed .mania-touch-highlight {
    transition: opacity 80ms var(--ease-out-quint); /* 按下：FadeTo(0.1, 80, OutQuint) */
  }
</style>
