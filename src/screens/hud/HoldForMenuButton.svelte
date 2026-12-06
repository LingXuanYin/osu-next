<script lang="ts">
  // 13hm：游玩画面右下的「按住以暂停」圆形按钮（官方 `HoldForMenuButton`，`osu.Game/Screens/Play/HUD/HoldForMenuButton.cs`，`pinned-b11b274d`；逻辑与出处在 `holdForMenuModel.ts` 头注释）。
  //
  // 版式（`:50-85`）：文字在左、按钮在右，水平排、间距 20、四周外边距 10；整组挂在右下元素组里（外边距 10，`HUDOverlay.cs:154-168`）。按钮直径 60：底盘 `Gray1` 半透明（0.5）、
  // 白色扇形进度环（`InnerRadius = 1`，实心扇形）、盖在上面的 0.9 倍深色圆、中间一个 15 的「×」（按住时放大到 1.2 倍）。`Gray1` = `#111`（`OsuColour.cs:384`）。
  // 「×」自绘（官方是 FontAwesome 字形，字体属 `ppy.osu.Game.Resources`，不可抄）。
  //
  // 垂直位置：官方 `HUDOverlay.Update` 把右下元素组抬到「主件层里最靠上的、锚在底部的皮肤件」的上沿之上（`HUDOverlay.cs:280-283`，挑件的循环 `:323-329`），Argon 默认布局里是按键计数器
  // （`ArgonSkin.cs:239-241`：锚右下、Y = −66，每键高 45，`KeyCounter.svelte` 头注释）。抬高量 `bottomLiftUnits` 由 `Gameplay.svelte` 按当前布局给。
  //
  // 不随 HUD 显隐：官方右下元素组不在 `hideTargets` 里（`HUDOverlay.cs:178`），`ShowHud` 为假时它仍是唯一接输入的子件（`HUDOverlay.cs:41-50`）。所以这个组件挂在 HUD 内容之外、同一个根里。
  //
  // 接指针的条件（`:34`）：设置「始终显示」或触屏；两者都不成立时整个按钮不接指针（没有悬停、点不了），只在键盘按住（进度 > 0 → 透明度 1）时露出。
  import { onDestroy, onMount } from 'svelte'
  import { Easing, applyEasing } from '../../storyboard/easing.ts'
  import { t } from '../../i18n/index.ts'
  import { GameplayStrings } from '../../i18n/strings/gameplay.ts'
  import {
    HOLD_FOR_MENU_BUTTON_SIZE,
    HOLD_FOR_MENU_GROUP_MARGIN,
    HOLD_FOR_MENU_MARGIN,
    HOLD_FOR_MENU_SPACING,
    HOLD_FOR_MENU_TEXT_FADE_MS,
    confirmAnimationAt,
    holdForMenuLabel,
    nextHoldForMenuAlpha,
    type HoldForMenu,
  } from './holdForMenuModel.ts'

  interface Props {
    controller: HoldForMenu
    /** 设置「始终显示该按钮」。 */
    alwaysShow: boolean
    /** 按住激活时长（毫秒），决定文字是「hold for menu」还是「press for menu」。 */
    activationDelayMs: number
    /** 右下元素组被抬高的官方单位（见头注释）。 */
    bottomLiftUnits: number
    /**
     * #159：非 null 时改锚右上，上沿在这个官方单位处（游玩屏传右上元素组的底边）。mania 触屏层占满下半屏全宽，按钮留在右下会压在最右一列的触摸格上；
     * 官方没有处理这个冲突（`HUDOverlay.cs:154-168` 的右下元素组不看触屏层），这里挪到右上，是登记过的偏离（`PRODUCT.md`）。缺省 null：照官方右下。
     */
    topAnchorUnits?: number | null
  }
  let { controller, alwaysShow, activationDelayMs, bottomLiftUnits, topAnchorUnits = null }: Props = $props()

  // ---- 视觉状态（逐帧写，只在需要时才有帧循环）----
  let alpha = $state(0)
  let progress = $state(0)
  let textAlpha = $state(0)
  let hovered = $state(false)
  let touchActive = $state(false)
  let overlayScale = $state(1)
  let overlayAlpha = $state(1)
  let iconScale = $state(1)
  let ringAlpha = $state(1)

  let buttonEl: HTMLDivElement | undefined = $state()
  /** 指针到按钮中心的距离，官方单位。官方初值 `positionalAdjust = 1`（`:119`）即 100 单位：没收到过指针移动时不靠近。 */
  let distanceUnits = 100

  let textTween = { from: 0, to: 0, start: 0 }
  let frame = 0
  let lastFrameAt = 0

  const label = $derived(holdForMenuLabel(activationDelayMs))
  const interactive = $derived(alwaysShow || touchActive)

  function textAlphaAt(now: number): number {
    const { from, to, start } = textTween
    const k = Math.min(1, Math.max(0, (now - start) / HOLD_FOR_MENU_TEXT_FADE_MS))
    return from + (to - from) * applyEasing(Easing.OutQuint, k)
  }

  function fadeText(to: number, now: number): void {
    textTween = { from: textAlphaAt(now), to, start: now }
    wake()
  }

  function step(now: number): boolean {
    controller.tick(now)
    const view = controller.view(now)
    progress = view.progress
    if (view.confirmAgeMs !== null) {
      const anim = confirmAnimationAt(view.confirmAgeMs, view.iconScaleAtConfirm)
      overlayScale = anim.overlayScale
      overlayAlpha = anim.overlayAlpha
      ringAlpha = anim.ringAlpha
      // 触发之后图标缩放被冻住（`Progress.UnbindAll()`），动画走完才回到随进度走的状态；非按住触发时进度为 0，两者一致。
      iconScale = anim.pending ? anim.iconScale : 1 + view.progress * 0.2
    } else {
      overlayScale = 1
      overlayAlpha = 1
      ringAlpha = 1
      iconScale = 1 + view.progress * 0.2
    }
    textAlpha = textAlphaAt(now)
    const elapsed = lastFrameAt === 0 ? 16 : now - lastFrameAt
    lastFrameAt = now
    const input = { textAlpha, progress, hovered, touchActive, alwaysShow, alpha, elapsedMs: elapsed, distanceUnits }
    alpha = nextHoldForMenuAlpha(input)
    // 还要不要下一帧：进度或动画在走、文字在淡、透明度离目标还远。
    const target = nextHoldForMenuAlpha({ ...input, alpha, elapsedMs: 200 })
    return controller.busy(now) || textAlpha !== textTween.to || Math.abs(target - alpha) > 0.002
  }

  function onFrame(): void {
    frame = 0
    if (step(performance.now())) frame = requestAnimationFrame(onFrame)
    else lastFrameAt = 0
  }

  /** 外部（按键进了控制器、鼠标事件）叫醒帧循环。 */
  export function wake(): void {
    if (frame === 0) frame = requestAnimationFrame(onFrame)
  }

  function unitPx(): number {
    return (buttonEl?.getBoundingClientRect().width ?? HOLD_FOR_MENU_BUTTON_SIZE) / HOLD_FOR_MENU_BUTTON_SIZE
  }

  function onWindowPointerMove(e: PointerEvent): void {
    const wasTouch = touchActive
    // 官方 `TouchInputInterceptor`：任何触屏事件置真，来自非触屏的鼠标事件置假（`Input/TouchInputInterceptor.cs:34-54`）。
    touchActive = e.pointerType === 'touch'
    if (!alwaysShow || !buttonEl) {
      if (wasTouch !== touchActive) wake()
      return
    }
    const rect = buttonEl.getBoundingClientRect()
    const dx = e.clientX - (rect.left + rect.width / 2)
    const dy = e.clientY - (rect.top + rect.height / 2)
    distanceUnits = Math.hypot(dx, dy) / unitPx()
    wake()
  }

  function onWindowPointerDown(e: PointerEvent): void {
    if ((e.pointerType === 'touch') !== touchActive) {
      touchActive = e.pointerType === 'touch'
      wake()
    }
  }

  function onPointerDown(e: PointerEvent): void {
    e.preventDefault()
    e.stopPropagation()
    buttonEl?.setPointerCapture(e.pointerId)
    // `e.buttons` 是位掩码：数一数此刻按着几个键（含这一下）。
    let count = 0
    for (let mask = e.buttons; mask > 0; mask >>= 1) count += mask & 1
    controller.pointerDown(count, performance.now())
    wake()
  }

  function onPointerUp(e: PointerEvent): void {
    controller.pointerUp(e.buttons !== 0, performance.now())
    if (buttonEl?.hasPointerCapture(e.pointerId)) buttonEl.releasePointerCapture(e.pointerId)
    wake()
  }

  function onEnter(): void {
    hovered = true
    fadeText(1, performance.now())
  }

  function onLeave(): void {
    hovered = false
    fadeText(0, performance.now())
  }

  let hideTextTimer: ReturnType<typeof setTimeout> | undefined
  onMount(() => {
    window.addEventListener('pointermove', onWindowPointerMove, true)
    window.addEventListener('pointerdown', onWindowPointerDown, true)
    wake()
  })
  onDestroy(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', onWindowPointerMove, true)
      window.removeEventListener('pointerdown', onWindowPointerDown, true)
    }
    if (frame !== 0) cancelAnimationFrame(frame)
    clearTimeout(hideTextTimer)
  })

  // 触屏一开始就处于激活（`:103-109`）：文字淡入 500 ms、停 1500 ms、再淡出 500 ms。
  $effect(() => {
    if (!touchActive) return
    const now = performance.now()
    textTween = { from: 0, to: 1, start: now }
    wake()
    hideTextTimer = setTimeout(() => fadeText(0, performance.now()), 2000)
    return () => clearTimeout(hideTextTimer)
  })

  const U = (n: number): string => `calc(var(--hud-u) * ${n})`
</script>

<div class="hfm-root">
  <div
    class="hfm"
    data-testid="hold-for-menu"
    data-alpha={alpha.toFixed(3)}
    data-progress={progress.toFixed(3)}
    data-label={label}
    data-interactive={interactive}
    style:opacity={alpha}
    style:right={U(HOLD_FOR_MENU_GROUP_MARGIN)}
    style:bottom={topAnchorUnits === null ? U(HOLD_FOR_MENU_GROUP_MARGIN + bottomLiftUnits) : undefined}
    style:top={topAnchorUnits === null ? undefined : U(HOLD_FOR_MENU_GROUP_MARGIN + topAnchorUnits)}
    style:padding={U(HOLD_FOR_MENU_MARGIN)}
    style:gap={U(HOLD_FOR_MENU_SPACING)}
  >
    <span class="hfm-text" data-testid="hold-for-menu-label" style:opacity={textAlpha}>{label === 'hold' ? t(GameplayStrings.holdForMenu) : t(GameplayStrings.pressForMenu)}</span>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="hfm-button"
      class:hfm-interactive={interactive}
      data-testid="hold-for-menu-button"
      bind:this={buttonEl}
      style:width={U(HOLD_FOR_MENU_BUTTON_SIZE)}
      style:height={U(HOLD_FOR_MENU_BUTTON_SIZE)}
      onpointerenter={onEnter}
      onpointerleave={onLeave}
      onpointerdown={onPointerDown}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
    >
      <div class="hfm-base"></div>
      <div class="hfm-ring" style:opacity={ringAlpha} style:background={`conic-gradient(#fff ${(progress * 360).toFixed(2)}deg, transparent 0)`}></div>
      <div class="hfm-cover" style:opacity={overlayAlpha} style:transform={`scale(${overlayScale})`}></div>
      <svg class="hfm-icon" viewBox="0 0 15 15" aria-hidden="true" style:width={U(15)} style:height={U(15)} style:transform={`translate(-50%, -50%) scale(${iconScale})`}>
        <path d="M2.5 2.5 L12.5 12.5 M12.5 2.5 L2.5 12.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none" />
      </svg>
    </div>
  </div>
</div>

<style>
  /* 自成一个度量层：一个官方单位 = `--hud-u` 个屏幕像素（参考画布 1024 × 768 取短边，同 `ArgonHud` 的 `.hud-root`）。 */
  .hfm-root {
    position: absolute;
    inset: 0;
    container-type: size;
    --hud-u: min(calc(100cqw / 1024), calc(100cqh / 768));
    pointer-events: none;
  }

  .hfm {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    pointer-events: none;
    color: #fff;
    font-family: var(--font-family-base, sans-serif);
  }

  .hfm-text {
    font-weight: 700;
    font-size: calc(var(--hud-u) * 16);
    line-height: 1;
    white-space: nowrap;
    user-select: none;
  }

  .hfm-button {
    position: relative;
    flex: none;
    border-radius: 50%;
    overflow: hidden;
    pointer-events: none;
    touch-action: none;
    user-select: none;
  }

  .hfm-button.hfm-interactive {
    pointer-events: auto;
  }

  .hfm-base {
    position: absolute;
    inset: 0;
    background: #111;
    opacity: 0.5;
  }

  .hfm-ring {
    position: absolute;
    inset: 0;
  }

  .hfm-cover {
    position: absolute;
    inset: 5%;
    border-radius: 50%;
    background: #111;
  }

  .hfm-icon {
    position: absolute;
    left: 50%;
    top: 50%;
  }
</style>
