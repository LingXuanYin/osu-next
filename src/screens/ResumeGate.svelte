<script lang="ts">
  // 21 号票：恢复确认门。**四个模式都有**，只是放行方式不同——这一条在本票初版里被写反过，
  // 更正记录如下，因为错的是"依据"而不只是结论：
  //
  // 初版声称「taiko/catch/mania 都没有覆写 DrawableRuleset.CreateResumeOverlay()，恒为 null，
  // RequestResume 直接落到 else continueResume() 分支」，并据此裁定确认门仅 osu! 需要。
  // 去参照树核实后发现**四个 ruleset 全部覆写了它**：
  //   DrawableOsuRuleset   → OsuResumeOverlay      （点中橙色光标才放行）
  //   DrawableTaikoRuleset → DelayedResumeOverlay  （countdown_time = 2000，total_count = 3）
  //   DrawableCatchRuleset → DelayedResumeOverlay  （Scale 0.65，其余同上）
  //   DrawableManiaRuleset → DelayedResumeOverlay
  // 基类的 `=> null` 默认值从来没有被任何 ruleset 用到；`RequestResume` 里
  // `ResumeOverlay != null && UseResumeOverlay`（后者默认 true）对四个模式都成立。
  //
  // ⇒ 让 taiko/catch/mania 点「继续」后零延迟直接回到 playing，既不是官方行为、也不是一种
  //   有意的降级，而是**基于错误依据做出的裁定**。现在改成：osu! 走点击门，其余三个走 2 秒倒计时门。
  //
  // 121（C-03、C-04、C-07）照官方补齐两种门的结构、时序与按键：
  //   - 倒数门 = `DelayedResumeOverlay`：圆盘、进度环、弹出与每档的脉冲。时间线与版式是纯函数（`resumeCountdown.ts`，单测），这里每帧读它、只负责画。
  //     数完那一刻放行，之后进度环 300 ms OutQuint 放大淡出（`DelayedResumeOverlay.cs:137-152`，用本组件的 out 过渡画）。
  //   - 点击门 = `OsuResumeOverlay`：整门 500 ms OutQuint 淡入淡出（`ResumeOverlay.cs:72-74`）；提示字在游玩区 Y = 0.4、字号 30、字距 5（`:56-68`，单位是 osu! 游玩区的单位）；
  //     橙色光标出现时从 4 倍 1000 ms OutQuint 缩回（`OsuResumeOverlay.cs:154-161`，缩放只在内层，命中区不跟着放大，同官方 `:158-159` 的注释），
  //     悬停时 400 ms OutQuint 变白（`:163-166`），放行时 500 ms OutQuint 放大到 2（`:142`）。
  //     放行键：鼠标左右键点中光标，或光标悬停在它上面时按 osu! 的左 / 右键（缺省 Z / X，`:133-148`）。键盘这一路在 `Gameplay.svelte`：
  //     判定输入（`InputCapture.ts`）认出左 / 右键之后，门打开期间若 `cursorHovered` 为真就放行，这一下不进判定（`playState` 还不是 playing，
  //     等价于官方 `OsuResumeOverlayInputBlocker` 吃掉那一下）。悬停按指针位置与光标的包围盒算（官方 `IsHovered`），所以门一出现、指针没动时也算得出来。
  //   - 128：官方门期间显示游玩光标、菜单光标收起（`OsuResumeOverlay.cs:82-83`：门里另起一个 `OsuCursorContainer`，门显示时 `LocalCursor` 返回它）。
  //     本仓游玩光标画在 osu! 渲染器里：点击门把自己登记成光标提供者（应用级光标层据此收起菜单光标，等价 `LocalCursor != null`），
  //     `Gameplay.svelte` 每帧把真实指针位置交给渲染器（`setLiveCursorPosition`），渲染器的光标层照指针画、不推进游戏时钟，也不记任何输入。
  //
  // 与 PauseMenu.svelte 同一个结构性理由：本组件是 .stage 的**兄弟节点**而非子节点，点击落在
  // 这个元素上不会经过 stageEl 的捕获阶段监听，天然不会被 InputCapture 当成一次判定输入。

  import { onMount } from 'svelte'
  import type { TransitionConfig } from 'svelte/transition'
  import type { RulesetId } from '../beatmap/types.ts'
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { cursorDisplay } from '../shell/menuCursorService.ts'
  import { resumeCountdownPitch } from './resumeGateSounds.ts'
  import { Easing, applyEasing } from '../storyboard/easing.ts'
  import { linearEasingCss, outQuint } from '../design/officialEasing.ts'
  import { animateNow } from '../design/animateNow.ts'
  import {
    RESUME_COUNTDOWN_FONT_SIZE,
    RESUME_COUNTDOWN_INNER_SIZE,
    RESUME_COUNTDOWN_OUTER_SIZE,
    RESUME_COUNTDOWN_POP_OUT_MS,
    RESUME_COUNTDOWN_PROGRESS_STROKE,
    osuResumeLayout,
    resumeCountdownFrame,
    resumeCountdownLayout,
    resumeCountdownPopOut,
    type ResumeCountdownFrame,
  } from './resumeCountdown.ts'

  /** `ResumeOverlay.TRANSITION_TIME`（`ResumeOverlay.cs:34`）。 */
  const TRANSITION_MS = 500
  /** 官方 `OsuCursor.SIZE`（osu! 游玩区单位）。门里的光标至少 1 倍（`OsuResumeOverlay.cs:117-119`）。 */
  const CURSOR_SIZE_UNITS = 28
  const OUT_QUINT_CSS = linearEasingCss(outQuint, 30)
  const outQuintEase = (x: number): number => applyEasing(Easing.OutQuint, x)

  interface Props {
    /** 橙色光标的位置：暂停前光标最后所在处（游玩屏内的像素坐标）。仅点击门用。 */
    x: number
    y: number
    /** `'click'` = osu! 的 OsuResumeOverlay；`'countdown'` = 其余三模式的 DelayedResumeOverlay。 */
    kind: 'click' | 'countdown'
    /** 本局模式：倒数门的单位与中心随模式不同（`resumeCountdownLayout`）。 */
    mode: RulesetId
    /** 门出现时指针的视口坐标（`null` = 不知道）。门一出现、指针没动时用它判断是否悬停在光标上。 */
    pointer: { readonly x: number; readonly y: number } | null
    onResumeConfirmed: () => void
  }
  let { x, y, kind, mode, pointer, onResumeConfirmed }: Props = $props()

  let width = $state(0)
  let height = $state(0)
  let gateEl: HTMLElement | undefined = $state()

  // 128：点击门是光标提供者（官方 `OsuResumeOverlay.LocalCursor`，`OsuResumeOverlay.cs:25`）：指针悬停在门上时菜单光标收起，由 `Gameplay.svelte` 让游玩光标出现。
  // 倒数门没有（官方 `DelayedResumeOverlay` 不覆写 `LocalCursor`）。放行后的 500 ms 淡出里仍登记着：游玩光标不间断地留在指针处，不先闪一下菜单光标。
  $effect(() => {
    const el = gateEl
    if (!el || kind !== 'click') return
    return cursorDisplay.registerProvider(el, { providing: () => true })
  })

  /** 128：指针此刻悬停在点击门上（应用级光标层上一帧的判定）；`Gameplay.svelte` 据此让游玩光标显示。 */
  export function cursorProvided(): boolean {
    return gateEl !== undefined && cursorDisplay.isProviderHovered(gateEl)
  }

  // ---- 点击门 ----
  const osuLayout = $derived(osuResumeLayout(width, height))
  const cursorSizePx = $derived(CURSOR_SIZE_UNITS * osuLayout.unit)
  let cursorEl: HTMLButtonElement | undefined = $state()
  let cursorScaleEl: HTMLSpanElement | undefined = $state()
  let appearAnimation: Animation | null = null
  let confirmed = false
  /** 指针是否悬停在橙色光标上（官方 `IsHovered`）：变白与键盘放行都看它。 */
  let cursorHovered = $state(false)
  // svelte-ignore state_referenced_locally
  let lastPointer: { x: number; y: number } | null = pointer ? { x: pointer.x, y: pointer.y } : null

  function updateHover(): void {
    if (kind !== 'click' || !cursorEl || !lastPointer) return
    const r = cursorEl.getBoundingClientRect()
    const hovered = lastPointer.x >= r.left && lastPointer.x <= r.right && lastPointer.y >= r.top && lastPointer.y <= r.bottom
    if (hovered !== cursorHovered) cursorHovered = hovered
  }

  function onWindowPointermove(e: PointerEvent): void {
    lastPointer = { x: e.clientX, y: e.clientY }
    updateHover()
  }

  function confirm(): void {
    if (confirmed) return
    confirmed = true
    // 放行时光标放大到 2（500 ms OutQuint，`OsuResumeOverlay.cs:142`），从此刻的缩放起（出现时的缩回可能还没走完）。
    if (cursorScaleEl) {
      const current = new DOMMatrixReadOnly(getComputedStyle(cursorScaleEl).transform).a || 1
      appearAnimation?.cancel()
      animateNow(cursorScaleEl, [{ transform: `scale(${current})` }, { transform: 'scale(2)' }], { duration: TRANSITION_MS, easing: OUT_QUINT_CSS, fill: 'forwards' })
    }
    onResumeConfirmed()
  }

  /** 门打开期间按下 osu! 的左 / 右键（`Gameplay.svelte` 从判定输入转过来）：光标悬停在橙色光标上就放行（`OsuResumeOverlay.cs:133-148`）。返回是否放行。 */
  export function pressResumeKey(): boolean {
    if (kind !== 'click' || confirmed) return false
    updateHover()
    if (!cursorHovered) return false
    confirm()
    return true
  }

  function onCursorPointerdown(e: PointerEvent): void {
    // 右键同样是 osu! 的一个点击动作（缺省 `rightButton` 绑鼠标右键）。左键走 `onclick`（也覆盖触摸与读屏的激活）。
    if (e.button !== 2) return
    e.preventDefault()
    confirm()
  }

  // ---- 倒数门 ----
  // 用真实时钟：官方 DelayedResumeOverlay 挂在 Drawable 的 Update 上、按墙钟推进（暂停期间谱面时钟是停的）。
  const countdownLayout = $derived(resumeCountdownLayout(mode, width, height))
  let frame = $state<ResumeCountdownFrame>(resumeCountdownFrame(0))
  let elapsedMs = $state(0)
  let countdownDone = false
  let ringEl: SVGCircleElement | undefined = $state()
  let hideOnPopOut: HTMLElement[] = []
  let outerEl: HTMLElement | undefined = $state()
  let innerEl: HTMLElement | undefined = $state()

  // 提示音（44 段 D，C12；官方 `DelayedResumeOverlay.cs:184-190`）：倒数每变一档响一声（开始数时的 3 算第一档），数到 0 那一声音高 0.5；只有倒数门响，点击门不响。
  function playCountdownTick(count: number): void {
    uiSounds.play({ sample: 'resumeCountdown', pitch: resumeCountdownPitch(count), tag: `resume-countdown:${count}` })
  }

  onMount(() => {
    if (kind === 'click') {
      // 出现：光标 4 → 1（1000 ms OutQuint）。
      appearAnimation = cursorScaleEl ? animateNow(cursorScaleEl, [{ transform: 'scale(4)' }, { transform: 'scale(1)' }], { duration: 1000, easing: OUT_QUINT_CSS }) : null
      updateHover()
      return
    }
    const start = performance.now()
    let lastCount: number | null = null
    let raf = 0
    const tick = (): void => {
      elapsedMs = performance.now() - start
      const next = resumeCountdownFrame(elapsedMs)
      frame = next
      if (next.count !== null && next.count !== lastCount) {
        lastCount = next.count
        playCountdownTick(next.count)
      }
      if (next.complete) {
        countdownDone = true
        onResumeConfirmed()
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  })

  // ---- 进出场 ----
  function gateIn(_node: HTMLElement): TransitionConfig {
    // 点击门 500 ms OutQuint 淡入（`ResumeOverlay.PopIn`）；倒数门整体立即可见（`DelayedResumeOverlay.PopIn` 的 `this.FadeIn()`），弹出由每帧的参数画。
    if (kind !== 'click') return { duration: 0 }
    return { duration: TRANSITION_MS, easing: outQuintEase, css: (p) => `opacity: ${p}` }
  }

  function gateOut(_node: HTMLElement): TransitionConfig {
    if (kind === 'click') {
      // 500 ms OutQuint 淡出（`ResumeOverlay.PopOut`）。Svelte 的 out 过渡里 t 从 1 走到 0，`easing` 作用在 1 − t 上。
      return { duration: TRANSITION_MS, easing: outQuintEase, css: (p) => `opacity: ${p}` }
    }
    // 倒数门：中途取消（再按 Esc）时官方所有可见部分立即消失；数完时外圆、底色、数字立即消失，进度环 300 ms 放大淡出。
    if (!countdownDone) return { duration: 0 }
    hideOnPopOut = [outerEl, innerEl?.querySelector<HTMLElement>('.cd-bg'), innerEl?.querySelector<HTMLElement>('.cd-number')].filter(
      (el): el is HTMLElement => el !== undefined && el !== null,
    )
    return {
      duration: RESUME_COUNTDOWN_POP_OUT_MS,
      tick: (_p, u) => {
        for (const el of hideOnPopOut) el.style.opacity = '0'
        const { ringScale, ringAlpha } = resumeCountdownPopOut(u * RESUME_COUNTDOWN_POP_OUT_MS)
        if (ringEl) {
          // 线宽不随缩放变（`DelayedResumeOverlay.cs:169` 按缩放修正 InnerRadius）：中线半径 = 76.75 × s − 1.75。
          ringEl.setAttribute('r', String((progressSize / 2) * ringScale - RESUME_COUNTDOWN_PROGRESS_STROKE / 4))
          ringEl.style.opacity = String(ringAlpha)
        }
      },
    }
  }

  /** 进度环的外径（`progress_size = inner_size + stroke / 2`，`:33`）。环的线宽是 stroke / 2（框架 `sh_CircularProgressUtils.h`：pathRadius = InnerRadius / 4），中线落在内圆边上。 */
  const progressSize = RESUME_COUNTDOWN_INNER_SIZE + RESUME_COUNTDOWN_PROGRESS_STROKE / 2
  const ringRadius = progressSize / 2 - RESUME_COUNTDOWN_PROGRESS_STROKE / 4
  const flashMix = $derived(Math.round(frame.flash * 1000) / 10)
</script>

<svelte:window onpointermovecapture={kind === 'click' ? onWindowPointermove : undefined} />

<div class="resume-gate" data-testid="resume-gate" data-kind={kind} bind:this={gateEl} bind:clientWidth={width} bind:clientHeight={height} in:gateIn out:gateOut>
  {#if kind === 'click'}
    <p
      class="message"
      style:top={`${osuLayout.messageTop}px`}
      style:font-size={`${30 * osuLayout.unit}px`}
      style:letter-spacing={`${5 * osuLayout.unit}px`}
      style:text-shadow={`0 ${30 * 0.06 * osuLayout.unit}px 0 rgba(0, 0, 0, 0.25)`}
    >
      {t(GameplayStrings.resumeMessage)}
    </p>
    <button
      bind:this={cursorEl}
      type="button"
      class="resume-cursor"
      class:hovered={cursorHovered}
      data-testid="resume-cursor"
      data-hovered={cursorHovered ? 'true' : 'false'}
      style:left={`${x}px`}
      style:top={`${y}px`}
      style:width={`${cursorSizePx}px`}
      style:height={`${cursorSizePx}px`}
      onclick={confirm}
      onpointerdown={onCursorPointerdown}
      oncontextmenu={(e) => e.preventDefault()}
      aria-label={t(GameplayStrings.resumeCursorLabel)}
      ><span class="resume-cursor-scale" bind:this={cursorScaleEl}><span class="resume-cursor-ring" style:border-width={`${cursorSizePx * 0.14}px`}></span></span></button
    >
  {:else}
    <!-- 颜色：官方用 Purple 方案的 Background6 / 4 / 3（`DelayedResumeOverlay.cs:28`、`:69`、`:84`、`:181`）；色相照本仓的约定自选（`overlayColourProvider.ts` 的 SCREEN_HUES），
         借主菜单的色相（268，与官方 Purple 的 255 相邻但不相同），结构不变。 -->
    <div
      class="countdown"
      data-theme="main-menu"
      data-testid="resume-countdown"
      data-count={frame.count ?? ''}
      data-elapsed={Math.round(elapsedMs)}
      style:left={`${countdownLayout.cx}px`}
      style:top={`${countdownLayout.cy}px`}
      style:width={`${RESUME_COUNTDOWN_OUTER_SIZE * countdownLayout.unit}px`}
      style:height={`${RESUME_COUNTDOWN_OUTER_SIZE * countdownLayout.unit}px`}
      style:opacity={frame.gateAlpha}
    >
      <div class="cd-outer" bind:this={outerEl} style:transform={`scale(${frame.outerScale})`}></div>
      <div class="cd-inner" bind:this={innerEl} style:transform={`scale(${frame.innerScale})`}>
        <div
          class="cd-bg"
          style:width={`${RESUME_COUNTDOWN_INNER_SIZE * countdownLayout.unit}px`}
          style:height={`${RESUME_COUNTDOWN_INNER_SIZE * countdownLayout.unit}px`}
          style:background={`color-mix(in srgb, var(--ov-background3) ${flashMix}%, var(--ov-background4))`}></div>
        <div class="cd-components" style:opacity={frame.componentsAlpha}>
          <svg class="cd-ring" viewBox="0 0 {RESUME_COUNTDOWN_OUTER_SIZE} {RESUME_COUNTDOWN_OUTER_SIZE}" aria-hidden="true">
            <circle
              bind:this={ringEl}
              cx={RESUME_COUNTDOWN_OUTER_SIZE / 2}
              cy={RESUME_COUNTDOWN_OUTER_SIZE / 2}
              r={ringRadius}
              pathLength="1"
              stroke-width={RESUME_COUNTDOWN_PROGRESS_STROKE / 2}
              stroke-dasharray={`${frame.progress} 1`}
            />
          </svg>
          <span class="cd-number" data-testid="resume-countdown-number" style:transform={`scale(${frame.textScale})`} style:font-size={`${RESUME_COUNTDOWN_FONT_SIZE * countdownLayout.unit}px`}
            >{frame.count === null || frame.count === 0 ? '' : frame.count}</span
          >
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .resume-gate {
    position: absolute;
    inset: 0;
    z-index: 20; /* 与 PauseMenu 同一档——恢复确认门期间同样必须盖住游玩画面的交互层 */
  }

  /* 提示字（`ResumeOverlay.cs:56-68`）：字号 30、字距 5、阴影（以 osu! 游玩区单位计，由脚本写成行内 px），Yellow（本仓 `--gameplay-menu-title`），
     字重缺省（Medium → Torus 落到 Regular），阴影 黑 0.25；水平居中、顶在游玩区 0.4 处。 */
  .message {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
    color: var(--gameplay-menu-title);
    font-family: var(--font-family-base, sans-serif);
    font-weight: 400;
    line-height: 1;
    white-space: nowrap;
    pointer-events: none;
  }

  /* 光标：命中区就是这个盒子（官方缩放只作用在内层，`OsuResumeOverlay.cs:158-159`），中心对准 left / top。 */
  .resume-cursor {
    position: absolute;
    translate: -50% -50%;
    border: 0;
    border-radius: var(--radius-pill, 999px);
    background: transparent;
    padding: 0;
    color: #ffa500; /* 官方 `Color4.Orange`（`OsuResumeOverlay.cs:165`，System.Drawing 的 Orange = #ffa500），写在 osu.Game 源码里的常量 */
    cursor: pointer;
    transition: color 400ms linear(0, 0.2262, 0.4095, 0.5563, 0.6723, 0.7627, 0.8319, 0.884, 0.9222, 0.9497, 0.9688, 0.9815, 0.9898, 0.9947, 0.9976, 0.999, 0.9997, 0.9999, 1, 1, 1);
  }

  /* 悬停变白（`Color4.White`，400 ms OutQuint，`:163-166`）。悬停由指针位置算（`data-hovered`），不靠 `:hover`：门出现时指针没动也要对。 */
  .resume-cursor.hovered {
    color: #fff;
  }

  .resume-cursor-scale {
    position: absolute;
    inset: 0;
    display: block;
    pointer-events: none;
  }

  /* 光标外观自绘（官方贴图属于 osu-resources，不可抄）：一圈粗描边（宽度由脚本写）加半透明的芯，颜色跟着 `color` 走。 */
  .resume-cursor-ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border-style: solid;
    border-color: currentColor;
    background: color-mix(in srgb, currentColor 35%, transparent);
    box-sizing: border-box;
  }

  /* 倒数门：中心对准 left / top，尺寸以门所在容器的单位计（由脚本写成行内 px）。 */
  .countdown {
    position: absolute;
    translate: -50% -50%;
    pointer-events: none;
  }

  .cd-outer,
  .cd-inner,
  .cd-components {
    position: absolute;
    inset: 0;
  }

  .cd-outer {
    border-radius: 50%;
    background: var(--ov-background6);
  }

  .cd-bg {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    border-radius: 50%;
  }

  .cd-ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    rotate: -90deg; /* 从 12 点起顺时针走（框架 `sh_CircularProgressUtils.h` 的角度从正上方量起） */
  }

  .cd-ring circle {
    fill: none;
    stroke: #fff;
    stroke-linecap: round; /* `RoundedCaps = true`（`:97`） */
  }

  /* 数字：Torus 70 Light（`:105`），白，居中。字族用本仓的 `--font-family-base`。 */
  .cd-number {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
    color: #fff;
    font-family: var(--font-family-base, sans-serif);
    font-weight: var(--font-weight-light);
    line-height: 1;
  }
</style>
