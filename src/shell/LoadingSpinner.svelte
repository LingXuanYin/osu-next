<script lang="ts" module>
  import { BOX_MAX, BOX_MIN, BOX_SIZE_FACTOR } from './loadingSpinnerRules.ts'

  /**
   * 盒子边长的 CSS 写法：官方 `LoadingLayer.cs:87` 的 `clamp(min(宽, 高) × 0.25, 20, 80)`（常量与 JS 版 `boxSize` 同源，
   * 见 `loadingSpinnerRules.ts`）。`cqmin` 取最近的「尺寸容器」祖先（`container-type: size`）的短边，所以宿主要自己声明它；
   * `unit` 是一个「单位」的 CSS 长度（排行榜楔形里是 `var(--u)`，别处是缺省的 `1px`）。
   */
  export function boxSizeCss(unit = '1px'): string {
    return `clamp(calc(${unit} * ${BOX_MIN}), ${BOX_SIZE_FACTOR * 100}cqmin, calc(${unit} * ${BOX_MAX}))`
  }

  /** 拍的来源：`timeMs` 是当前音轨时间（毫秒），`timingPointTimeMs` / `beatLengthMs` 是此刻生效的计时点。 */
  export interface LoadingSpinnerBeat {
    timeMs: number
    timingPointTimeMs: number
    beatLengthMs: number
  }
</script>

<script lang="ts">
  // 16b S2：共享的加载指示（官方 `LoadingSpinner`，带盒子的那一支）。本仓里同一份契约只留这一份：
  // 排行榜的读取指示（43p）与过渡屏缩略图上的加载层都用它。规则（盒子边长、自转、分段旋转、出现与消失）全在
  // `loadingSpinnerRules.ts`，本组件只负责每帧调用它们并把结果写进样式；**不用 CSS keyframes**（见 `loaderClock.ts` 头注释）。
  //
  // 官方出处（`pinned-b11b274d` `osu.Game/Graphics/UserInterface/LoadingSpinner.cs`、`LoadingLayer.cs`）与取舍：
  //   - 盒子：黑底 α0.7、圆角 = 边长 / 4（`:164`）、图标缩 0.6（`:91`）、图标 3150 ms 一圈顺时针线性（`:151`）。
  //   - PopIn：`MainContents` 缩放 500 ms OutQuint 到 1；整体 alpha 先 50 ms 压到 0.01 再 500 ms OutQuint 淡入（`:174-190`）。
  //     初始是隐藏态（`StartHidden`，缩放 0.6、alpha 0）。PopOut：缩放 500 ms 到 0.6、alpha 250 ms 到 0（`:192-196`）。
  //   - 分段旋转：每触发一次 `MainContents` 多转 90°，InOutQuart，时长 = 翻倍后的拍长（`:198-236`）；
  //     拍来自 beatSync，没有音轨时用自己的时间（`BeatSyncedContainer.cs:119`）+ 缺省拍长 1000 ms。
  //   - 不做：盒内 `TrianglesV2` 碎块（43p 的排行榜指示没有它，票面裁定 R9 只要求补分段旋转与 PopIn）；
  //     `prefers-reduced-motion`（决策地图明确不做）。
  //
  // 时间来源：`now` prop，缺省 `performance.now()`。过渡屏传 `loaderNow`，所以注入的时钟也能定格它的转角。
  import { onMount } from 'svelte'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'
  import { DEFAULT_BEAT_LENGTH } from '../beatmap/controlPoints.ts'
  import {
    nextStepTarget,
    popInAt,
    popOutAt,
    shouldStepOnBeat,
    spinnerTurnAt,
    stepPlan,
    stepRotationAt,
    targetRotationOnPopIn,
  } from './loadingSpinnerRules.ts'

  interface Props {
    /** 盒子边长（CSS 长度）。缺省按官方 `LoadingLayer` 的公式，宿主要是 `container-type: size`。 */
    size?: string
    /** 出现 / 消失。缺省 true：挂载即 PopIn（官方 `StartHidden` + `Show()`）。 */
    visible?: boolean
    label?: string
    testid?: string
    now?: () => number
    /** 拍的来源；缺省是自己的时间 + 1000 ms 拍长。 */
    getBeat?: () => LoadingSpinnerBeat | null
  }

  let { size = boxSizeCss(), visible = true, label, testid, now = () => performance.now(), getBeat }: Props = $props()

  let boxEl: HTMLDivElement | undefined = $state()

  // ---- 动画状态：全部是「某一时刻起的过渡」，每帧由 `frame()` 求值 ----
  /** 出现 / 消失过渡：起点时刻、起点值、方向。初始是隐藏态（alpha 0、缩放 0.6）。 */
  let pop: { mode: 'in' | 'out' | 'hidden'; startMs: number; fromAlpha: number; fromScale: number } = { mode: 'hidden', startMs: 0, fromAlpha: 0, fromScale: 0.6 }
  let lastAlpha = 0
  let lastScale = 0.6
  /** 分段旋转：目标角度（累计）、本次过渡的起点角度 / 起点时刻 / 时长。 */
  let targetRotation = 0
  let step = { fromDeg: 0, toDeg: 0, startMs: 0, lengthMs: 1 }
  let lastRotation = 0
  let lastBeatIndex: number | null = null
  let rafHandle = 0
  let lastVisible: boolean | null = null

  function applyVisibility(nowMs: number, shown: boolean): void {
    if (lastVisible === shown) return
    lastVisible = shown
    if (shown) {
      // `:176-181`：用户看不见（alpha < 0.5）时，累计旋转清零并把转角立即归零。
      const reset = targetRotationOnPopIn(targetRotation, lastAlpha)
      if (reset !== targetRotation) {
        targetRotation = reset
        step = { fromDeg: 0, toDeg: 0, startMs: nowMs, lengthMs: 1 }
        lastRotation = 0
      }
      pop = { mode: 'in', startMs: nowMs, fromAlpha: lastAlpha, fromScale: lastScale }
    } else {
      pop = { mode: 'out', startMs: nowMs, fromAlpha: lastAlpha, fromScale: lastScale }
    }
  }

  function beatNow(nowMs: number): LoadingSpinnerBeat {
    return getBeat?.() ?? { timeMs: nowMs, timingPointTimeMs: 0, beatLengthMs: DEFAULT_BEAT_LENGTH }
  }

  /** 拍事件：与官方 `LoadingSpinnerBeatSyncer.OnNewBeat` 同构——按翻倍后的步长隔拍触发，提前量加在音轨时间上。 */
  function pollBeat(nowMs: number): void {
    const beat = beatNow(nowMs)
    const plan = stepPlan(beat.beatLengthMs)
    const length = Number.isFinite(beat.beatLengthMs) && beat.beatLengthMs > 0 ? beat.beatLengthMs : DEFAULT_BEAT_LENGTH
    const index = Math.floor((beat.timeMs + plan.earlyActivationMs - beat.timingPointTimeMs) / length)
    if (lastBeatIndex === null) {
      lastBeatIndex = index
      return
    }
    if (index === lastBeatIndex) return
    lastBeatIndex = index
    if (!shouldStepOnBeat(index, plan.beatsPerStep)) return
    // `:198-202`：`targetRotation += 90`；`RotateTo(target, beatLength, InOutQuart)` 从**当前**转角起步。
    step = { fromDeg: lastRotation, toDeg: nextStepTarget(targetRotation), startMs: nowMs, lengthMs: plan.stepLengthMs }
    targetRotation = step.toDeg
  }

  function frame(): void {
    rafHandle = requestAnimationFrame(frame)
    const el = boxEl
    if (!el) return
    const nowMs = now()
    applyVisibility(nowMs, visible)
    pollBeat(nowMs)

    const elapsed = nowMs - pop.startMs
    const values = pop.mode === 'in' ? popInAt(elapsed, pop.fromAlpha, pop.fromScale) : pop.mode === 'out' ? popOutAt(elapsed, pop.fromAlpha, pop.fromScale) : { alpha: 0, scale: 0.6 }
    lastAlpha = values.alpha
    lastScale = values.scale
    lastRotation = stepRotationAt(nowMs - step.startMs, step.lengthMs, step.fromDeg, step.toDeg)

    el.style.setProperty('--ls-alpha', values.alpha.toFixed(4))
    el.style.setProperty('--ls-scale', values.scale.toFixed(4))
    el.style.setProperty('--ls-step-deg', `${lastRotation.toFixed(3)}deg`)
    el.style.setProperty('--ls-spin-deg', `${(spinnerTurnAt(nowMs) * 360).toFixed(3)}deg`)
  }

  onMount(() => {
    rafHandle = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(rafHandle)
  })
</script>

<div
  class="loading-spinner"
  bind:this={boxEl}
  role="status"
  aria-label={label ?? t(ShellStrings.loading)}
  data-testid={testid}
  style:--ls-size={size}
>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" /></svg>
</div>

<style>
  .loading-spinner {
    width: var(--ls-size);
    height: var(--ls-size);
    display: grid;
    place-items: center;
    flex: none;
    border-radius: calc(var(--ls-size) / 4); /* `LoadingSpinner.cs:164`：圆角 = 边长 / 4 */
    background: rgb(0 0 0 / 0.7);
    opacity: var(--ls-alpha, 0);
    transform: scale(var(--ls-scale, 0.6)) rotate(var(--ls-step-deg, 0deg));
  }

  .loading-spinner svg {
    width: 60%;
    height: 60%;
    fill: none;
    stroke: #fff;
    stroke-width: 3;
    stroke-linecap: round;
    transform: rotate(var(--ls-spin-deg, 0deg));
  }
</style>
