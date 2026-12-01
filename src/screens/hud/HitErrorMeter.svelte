<script lang="ts">
  // 07b：判定误差条（官方 `BarHitErrorMeter.cs`，`pinned-b11b274d`）。Argon 的 HUD 清单里有两份：一份贴左边、一份贴右边并镜像（`ArgonSkin.cs:210-226`、`:275-276`）；内容完全相同。
  //
  // 盒子：外边距 2 + 内层高 200 / 宽 22（箭头列 8 + 色条列 14）= 26 × 204（`hudLayout.ts` 的 `HIT_ERROR`）。
  // 色条：各档判定窗按「窗 ÷ 最大窗」堆叠（先大后小，小的在上），早的一半向上、晚的一半向下，宽 2；第一条（最大窗）末尾 20% 渐隐。出现时高度 0 → 1，800 ms OutQuint（`:183-184`）。
  // 中心标记：圆（8，最高档的颜色）+ 小圆（4，该色变暗 30%），出现 500 ms 淡入 + 1000 ms OutElasticHalf 缩放（`:230-246`、`:283-286`）。
  // 判定线：宽 14（`:50`）、粗 4（`:31`）、圆头、加法混合（`:449`）；位置 = 相对偏差；0.6 透明度、淡入 100 ms 后淡出 5000 ms，宽度同时 0 → 1 → 0（`:468-484`）。342：每侧一张画布，每帧在 JS 里画完（曲线见 `hitErrorLineCurves.ts`）。
  // 平均箭头：移到浮动平均所在位置，800 ms OutQuint；出现时延迟 450 ms，250 ms 淡入并由宽 0 展开（`:195-202`、`:431-432`）。
  // 标签：兔（早）在上方 10、龟（晚）在下方 10，14 × 14，不随镜像翻转（`UprightAspectMaintainingContainer`，`:137-150`、`:293-313`）；图标自绘。
  // 镜像：右边那份整体 scale(−1, 1)（由 `placementStyle` 给出），标签与箭头上的翻转在这里抵回。
  import { linearEasingCss, outElasticHalf } from '../../design/officialEasing.ts'
  import { judgementColourVar } from '../resultsBreakdown.ts'
  import { HitResult } from '../../scoring/hitResult.ts'
  import { colourBarSpecs, maxWindowMs, relativePosition, type MeterLine, type MeterWindow } from './hitErrorMeterModel.ts'
  import { HIT_ERROR, PLACEMENTS, placementStyle, type Placement } from './hudLayout.ts'
  import { registerHitErrorLinesReader } from './hitErrorLinesHook.ts'
  import { lineLookInto, type LineLook } from './hitErrorLineCurves.ts'
  import { bitmapSide, lineRect } from './hitErrorLineRect.ts'

  interface Props {
    /** `left` / `right`：Argon 的两份；`legacy`：旧版容器里唯一的一份（旋转 −90°，39i）；其余字符串（布局 JSON 的第 n 份）要同时给 `placement`。 */
    side: string
    windows: readonly MeterWindow[]
    lines: readonly MeterLine[]
    /** 浮动平均偏差（ms）。 */
    average: number
    /** 布局 JSON 给的位置；省略按 `side` 取官方默认位置。 */
    placement?: Placement | null
  }
  let { side, windows, lines, average, placement = null }: Props = $props()

  const resolved = $derived(placement ?? (side === 'right' ? PLACEMENTS.hitErrorRight : side === 'legacy' ? PLACEMENTS.hitErrorLegacy : PLACEMENTS.hitErrorLeft))
  /** 整体镜像 / 旋转之后，标签（官方 `UprightAspectMaintainingContainer`）要抵回去保持直立。 */
  const mirrored = $derived(resolved.scale.x < 0)
  const labelRotation = $derived(-(resolved.rotation ?? 0))

  const ELASTIC_HALF = linearEasingCss(outElasticHalf, 60)
  const bars = $derived(colourBarSpecs(windows))
  const markerColour = $derived(`var(${judgementColourVar(windows.at(-1)?.result ?? HitResult.Great)})`)
  const averageY = $derived(relativePosition(average, maxWindowMs(windows)))
  const u = (n: number): string => `calc(var(--hud-u) * ${n})`

  // 342：判定线画在每侧一张画布上（原来是每条线一个 DOM 元素 + CSS 动画）。每帧在 JS 里把所有线一起画完；没有线还没结束时不画。
  // 几何照原来的盒子：线宽 = 列宽（14 单位）、粗 4 单位、圆头；中心的纵坐标 = (2 + y × 200) 单位，画布比列高每边多 2 单位，列顶、列底的线画得全。
  // 画布 `mix-blend-mode: plus-lighter` 与原来每条线的 DOM 混合一致；画布内部用 `lighter` 把重叠的线相加。
  const LINE_WIDTH_U = HIT_ERROR.columnWidth
  const LINE_THICKNESS_U = 4
  const EDGE_U = LINE_THICKNESS_U / 2
  const COLUMN_U = HIT_ERROR.barHeight

  let canvas: HTMLCanvasElement | undefined
  let cssW = 0
  let cssH = 0
  // ResizeObserver 的 `devicePixelContentBoxSize`（显示盒实际占的设备像素）；不支持时为 undefined。位图尺寸怎么取见 `bitmapSide`。
  let devW: number | undefined
  let devH: number | undefined
  let frameId = 0
  let drawnAt = 0
  let hasInk = false
  const look: LineLook = { scaleX: 0, alpha: 0 }
  // 判定色是 app.css 的静态令牌（`--judgement-*`，运行中不变，与尺寸无关）：每个实例每个令牌读一次。读样式会在帧里触发样式计算，所以命中帧里不读：挂载后的第一次尺寸回调里把全部令牌预读一遍；之后的尺寸变化不清缓存、不重读（重读会在布局变化的那一帧里多一次样式计算）。
  // 令牌读不到（空串）时不缓存，回落到固定的白色：`fillStyle = ''` 是无效值，画布会沿用上一条线的颜色。
  const FALLBACK_COLOUR = '#ffffff'
  const colours = new Map<string, string>()
  // 判定档映射到的令牌名（去重）：挂载后第一次尺寸回调里一次读全，命中帧里就没有要读的令牌。
  const JUDGEMENT_TOKENS = [...new Set(Object.values(HitResult).map((r) => judgementColourVar(r)))]
  let warmed = false
  function warmColours(el: Element): void {
    for (const name of JUDGEMENT_TOKENS) colourOf(el, name)
  }
  function colourOf(el: Element, name: string): string {
    const cached = colours.get(name)
    if (cached !== undefined) return cached
    const v = getComputedStyle(el).getPropertyValue(name).trim()
    if (v === '') return FALLBACK_COLOUR
    colours.set(name, v)
    return v
  }

  /** 线的中心在画布上的纵坐标（CSS 像素，画布顶为 0）。 */
  function centreY(y: number, u: number): number {
    return (EDGE_U + y * COLUMN_U) * u
  }

  function kick(): void {
    if (frameId === 0) frameId = requestAnimationFrame(tick)
  }

  function tick(now: number): void {
    frameId = 0
    if (draw(now)) frameId = requestAnimationFrame(tick)
  }

  /** 画一帧；返回还有没有线没结束（还要接着画）。 */
  function draw(now: number): boolean {
    const c = canvas
    if (!c || cssW <= 0 || cssH <= 0) return false
    const dpr = window.devicePixelRatio || 1
    const bw = bitmapSide(cssW, dpr, devW)
    const bh = bitmapSide(cssH, dpr, devH)
    // 尺寸跟随容器、按设备像素比建：设 width / height 会清空画布，所以只在变了的时候设。
    if (c.width !== bw || c.height !== bh) {
      c.width = bw
      c.height = bh
      hasInk = false
    }
    const ctx = c.getContext('2d')
    if (!ctx) return false
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (hasInk) ctx.clearRect(0, 0, bw, bh)
    hasInk = false
    drawnAt = now
    const u = cssW / LINE_WIDTH_U
    // 按位图与显示盒的实际比例画，屏上的线宽才正好等于 CSS 宽（原来按 dpr 画、位图却是 ceil(CSS × dpr)，DPR 2 下线在屏上窄约 1.6%）。
    const kx = bw / cssW
    const ky = bh / cssH
    const cx = cssW / 2
    const half = EDGE_U * u
    ctx.globalCompositeOperation = 'lighter'
    let alive = false
    for (const line of lines) {
      if (now < line.endMs) alive = true
      lineLookInto(look, now, line.startMs, line.evictedMs)
      if (look.alpha <= 0 || look.scaleX <= 0) continue
      ctx.globalAlpha = look.alpha
      ctx.fillStyle = colourOf(c, judgementColourVar(line.result))
      // 形状照官方（两端半圆、按实际宽度画），由 `lineRect` 算出设备像素里的圆角矩形（单测：`hitErrorLineRect.test.mts`）。
      const rect = lineRect(look, cssW, 2 * half, kx, ky, cx, centreY(line.y, u))
      ctx.beginPath()
      ctx.roundRect(rect.x, rect.y, rect.w, rect.h, rect.r)
      ctx.fill()
      hasInk = true
    }
    ctx.globalAlpha = 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    return alive
  }

  // 依赖 lines：ArgonHud 每次换一个新数组，就接着画。
  $effect(() => {
    void lines
    kick()
  })

  // 尺寸取布局盒（ResizeObserver 的 contentRect，不含变换：legacy 的旋转、列的入场缩放都不影响它）。
  $effect(() => {
    const c = canvas
    if (!c) return
    const ro = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]!
      const box = entry.contentRect
      cssW = box.width
      cssH = box.height
      const dev = entry.devicePixelContentBoxSize?.[0]
      devW = dev?.inlineSize
      devH = dev?.blockSize
      if (!warmed) {
        warmed = true
        warmColours(c)
      }
      kick()
    })
    // 只观察 `device-pixel-content-box`：回调只在设备像素盒变了时到（含位置的亚像素变化让取整不同）。内容盒变化不足一个设备像素时不会来回调，
    // cssW / cssH 可能过期，误差小于 1 个设备像素，接受。不支持这个选项的浏览器退回观察默认的内容盒。
    try {
      ro.observe(c, { box: 'device-pixel-content-box' })
    } catch {
      ro.observe(c)
    }
    return () => {
      ro.disconnect()
      if (frameId !== 0) cancelAnimationFrame(frameId)
      frameId = 0
    }
  })

  // 342：测试钩子（只读）：读的是模型的线与画布上次画的时刻，不读 DOM；`window.__owHitErrorLines()` 汇总每份误差条的读数。
  $effect(() =>
    __OW_TEST_HOOKS__ ? registerHitErrorLinesReader(side, () => {
      const u = cssW / LINE_WIDTH_U
      return {
        lines: lines.map((line) => ({
          id: line.id,
          result: line.result,
          y: line.y,
          quick: line.evictedMs !== undefined,
          startMs: line.startMs,
          endMs: line.endMs,
          centreYPx: centreY(line.y, u),
        })),
        drawnAtMs: drawnAt,
        cssWidth: cssW,
        cssHeight: cssH,
      }
    }) : undefined,
  )
</script>

<div
  class="meter"
  data-testid={`hud-hit-error-${side}`}
  data-side={side}
  data-mirrored={mirrored}
  data-average={average.toFixed(2)}
  data-line-count={lines.length}
  style={`${placementStyle(resolved)};width:${u(HIT_ERROR.width)};height:${u(HIT_ERROR.height)};--hud-label-rotate:${labelRotation}deg`}
>
  <div class="inner" style:left={u(HIT_ERROR.margin)} style:top={u(HIT_ERROR.margin)} style:height={u(HIT_ERROR.barHeight)}>
    <!-- 色条列：x = 箭头列宽 8，宽 14。 -->
    <div class="column" style:left={u(HIT_ERROR.chevronWidth)} style:width={u(HIT_ERROR.columnWidth)}>
      <div class="bars early" data-testid={`hud-hit-error-${side}-bars-early`}>
        {#each bars as bar (bar.result)}
          <span class="bar" class:gradient={bar.gradient} style:height={`${bar.height * 100}%`} style:--hud-meter-colour={`var(${judgementColourVar(bar.result)})`}></span>
        {/each}
      </div>
      <div class="bars late">
        {#each bars as bar (bar.result)}
          <span class="bar" class:gradient={bar.gradient} style:height={`${bar.height * 100}%`} style:--hud-meter-colour={`var(${judgementColourVar(bar.result)})`}></span>
        {/each}
      </div>
      <div class="lines" data-testid={`hud-hit-error-${side}-lines`}>
        <canvas class="judgements" data-testid={`hud-hit-error-${side}-canvas`} aria-hidden="true" bind:this={canvas}></canvas>
      </div>
      <span class="marker behind" style:--hud-meter-colour={markerColour} style:--hud-elastic={ELASTIC_HALF}></span>
      <span class="marker front" style:--hud-meter-colour={markerColour} style:--hud-elastic={ELASTIC_HALF}></span>
      <span class="label early" aria-hidden="true">
        <svg viewBox="0 0 16 16"><ellipse cx="9" cy="10.6" rx="4.2" ry="3" /><circle cx="13" cy="10" r="1.5" /><ellipse cx="11.9" cy="5.7" rx="0.9" ry="3.2" transform="rotate(-12 11.9 5.7)" /><ellipse cx="14.1" cy="6" rx="0.9" ry="3" transform="rotate(10 14.1 6)" /><circle cx="4.6" cy="11.4" r="1.1" /></svg>
      </span>
      <span class="label late" aria-hidden="true">
        <svg viewBox="0 0 16 16"><ellipse cx="8" cy="9" rx="5" ry="3.4" /><circle cx="13" cy="9.2" r="1.3" /><circle cx="4.5" cy="11.6" r="1" /><circle cx="7" cy="12.2" r="1" /><circle cx="10" cy="12.2" r="1" /><circle cx="12.2" cy="11.4" r="1" /></svg>
      </span>
    </div>
    <!-- 平均箭头：箭头列，x 0–8；纵向位置是相对偏差。 -->
    <div class="chevron-column" style:width={u(HIT_ERROR.chevronWidth)}>
      <span class="chevron" data-testid={`hud-hit-error-${side}-average`} data-y={averageY.toFixed(4)} style:top={`${averageY * 100}%`}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2L12 8L5 14" /></svg>
      </span>
    </div>
  </div>
</div>

<style>
  .meter {
    position: absolute;
  }

  .inner {
    position: absolute;
    width: calc(var(--hud-u) * 22);
  }

  .column {
    position: absolute;
    top: 0;
    height: 100%;
    animation: meter-grow 800ms var(--ease-out-quint) both;
  }

  @keyframes meter-grow {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }

  /* 早、晚两半：各占列高的一半、宽 2、居中；色条从中心向两端长。 */
  .bars {
    position: absolute;
    left: calc(50% - var(--hud-u));
    width: calc(var(--hud-u) * 2);
    height: 50%;
  }

  .bars.early {
    bottom: 50%;
  }

  .bars.late {
    top: 50%;
  }

  .bar {
    position: absolute;
    left: 0;
    width: 100%;
    background: var(--hud-meter-colour);
  }

  .early .bar {
    bottom: 0;
  }

  .late .bar {
    top: 0;
  }

  /* 第一条（最大的窗）：头 80% 实色、末 20% 渐隐（`:362-386`）。 */
  .early .bar.gradient {
    background: linear-gradient(to top, var(--hud-meter-colour) 80%, transparent);
  }

  .late .bar.gradient {
    background: linear-gradient(to bottom, var(--hud-meter-colour) 80%, transparent);
  }

  .lines {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  /* 判定线画在这张画布上（342，`hitErrorLineCurves.ts` 算曲线）：比列高每边多 2 单位，线的中心可以落在列顶、列底。加法混合，同原来每条线的 `plus-lighter`。 */
  .judgements {
    position: absolute;
    left: 0;
    top: calc(var(--hud-u) * -2);
    width: 100%;
    height: calc(100% + var(--hud-u) * 4);
    pointer-events: none;
    mix-blend-mode: plus-lighter;
  }

  .marker {
    position: absolute;
    left: 50%;
    top: 50%;
    border-radius: 50%;
    translate: -50% -50%;
    animation:
      marker-in 500ms var(--ease-out-quint) both,
      marker-scale 1000ms var(--hud-elastic) both;
  }

  .marker.behind {
    width: calc(var(--hud-u) * 8);
    height: calc(var(--hud-u) * 8);
    background: var(--hud-meter-colour);
  }

  .marker.front {
    width: calc(var(--hud-u) * 4);
    height: calc(var(--hud-u) * 4);
    background: color-mix(in srgb, var(--hud-meter-colour) 70%, black);
  }

  @keyframes marker-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes marker-scale {
    from {
      scale: 0;
    }
    to {
      scale: 1;
    }
  }

  .label {
    position: absolute;
    left: 50%;
    width: calc(var(--hud-u) * 14);
    height: calc(var(--hud-u) * 14);
    translate: -50% -50%;
    color: #fff;
    animation: marker-in 500ms linear both;
  }

  .label.early {
    top: calc(var(--hud-u) * -10);
  }

  .label.late {
    top: calc(100% + var(--hud-u) * 10);
  }

  .label svg {
    display: block;
    width: 100%;
    height: 100%;
    fill: currentColor;
  }

  .meter[data-mirrored='true'] .label {
    scale: -1 1;
  }

  /* 旋转（旧版容器的 −90°）：标签转回来保持直立。 */
  .label {
    rotate: var(--hud-label-rotate, 0deg);
  }

  /* 箭头列（`:153-172`）：原点 CentreRight，出现时延迟 450 ms，250 ms 淡入、宽度由 0 绕右边展开（`:195-201`）。 */
  .chevron-column {
    position: absolute;
    left: 0;
    top: 0;
    height: 100%;
    transform-origin: 100% 50%;
    animation: chevron-in 250ms var(--ease-out-quint) 450ms both;
  }

  /* 箭头本身：纵向 translate(−50%)；位置变化 800 ms OutQuint（`:430-432`）。 */
  .chevron {
    position: absolute;
    left: 0;
    width: 100%;
    height: calc(var(--hud-u) * 8);
    translate: 0 -50%;
    color: #fff;
    transition: top 800ms var(--ease-out-quint);
  }

  @keyframes chevron-in {
    from {
      opacity: 0;
      transform: scaleX(0);
    }
    to {
      opacity: 1;
      transform: scaleX(1);
    }
  }

  .chevron svg {
    display: block;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
