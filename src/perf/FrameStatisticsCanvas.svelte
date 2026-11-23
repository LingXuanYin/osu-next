<script lang="ts">
  // 帧统计的画布层（Ctrl+F11，见 `FrameStatisticsOverlay.svelte`）。Full 时上面一条文字条，下面一块柱图：
  //   · 文字条（Full）：第一行图例，第二行读数（官方 FrameTimeDisplay 口径）与最近 5 秒分位数，250 ms 重画一次。
  //     文字不叠在柱上；
  //   · 柱图区：参考线与周期线（只在周期变化时重画），叠一层柱图（每个新采样帧滚动一列，1 px / 帧，与官方 `WIDTH` 同宽）；
  //     量程标签（20ms / 0ms）是静态 DOM，只在 Full 显示。
  // 画布上的内容不产生每帧 DOM 变动。循环只在挂载期间跑，卸载时取消。
  // 官方按键（`PerformanceOverlay.cs`）：按住左 Ctrl 展开（Full 下不透明度 → 1），按住左 Shift 冻结（`Running = false`）。
  import { onMount } from 'svelte'
  import { frameStatistics, setOverlayFlags } from './frameStatisticsStore.ts'
  import {
    BUDGET_LINE_COLOR,
    CHART_HEIGHT,
    CHART_WIDTH,
    GC_COLOR,
    OVER_BUDGET_COLOR,
    PERCENTILE_WINDOW_MS,
    SEGMENT_LABEL,
    SEGMENT_ORDER,
    TEXT_INTERVAL_MS,
    VISIBLE_MS,
    budgetLineY,
    columnRects,
    formatReadout,
    formatSummary,
    segmentColors,
    windowSummary,
    type SegmentName,
  } from './frameStatisticsChart.ts'

  interface Props {
    /** Full 才画文字（图例、分位数、读数）；Minimal 只有柱与周期线。 */
    full: boolean
  }
  let { full }: Props = $props()

  let gridCanvas: HTMLCanvasElement | undefined = $state()
  let chartCanvas: HTMLCanvasElement | undefined = $state()
  let textCanvas: HTMLCanvasElement | undefined = $state()

  let expanded = $state(false)
  let paused = $state(false)

  const FONT = '11px ui-monospace, Consolas, "Cascadia Mono", monospace'
  const TEXT_COLOR = 'rgba(255,255,255,0.85)'
  /** 文字条高度（CSS px，与 `CHART_WIDTH` 同宽）：两行字。 */
  const STRIP_HEIGHT = 32

  let chart: CanvasRenderingContext2D | null = null
  let grid: CanvasRenderingContext2D | null = null
  let text: CanvasRenderingContext2D | null = null
  let rafHandle = 0
  let seen = 0
  let period: number | null = null
  let gridPeriod: number | null | undefined = undefined
  let lastTextMs = Number.NEGATIVE_INFINITY
  let costSumMs = 0
  let costFrames = 0
  const scratch = new Float64Array(1024)

  function drawGrid(): void {
    const g = grid
    if (!g) return
    g.clearRect(0, 0, CHART_WIDTH, CHART_HEIGHT)
    // 官方量程 20 ms 之内每 5 ms 一条参考线，最底下是 0 ms。
    g.fillStyle = 'rgba(255,255,255,0.10)'
    for (let ms = 5; ms < VISIBLE_MS; ms += 5) g.fillRect(0, CHART_HEIGHT - ms * (CHART_HEIGHT / VISIBLE_MS), CHART_WIDTH, 1)
    g.fillRect(0, CHART_HEIGHT - 1, CHART_WIDTH, 1)
    const y = budgetLineY(period)
    if (y !== null && y >= 0 && y < CHART_HEIGHT) {
      g.fillStyle = BUDGET_LINE_COLOR
      g.fillRect(0, Math.round(y), CHART_WIDTH, 1)
    }
    gridPeriod = period
  }

  /** 把记录器里新写的帧画进柱图：整张向左滚 n 列，最新一帧在最右。 */
  function pullFrames(): void {
    const c = chart
    if (!c) return
    const ring = frameStatistics.ring
    const written = ring.written
    let n = written - seen
    if (n <= 0) return
    if (n > CHART_WIDTH) n = CHART_WIDTH
    if (n > ring.length) n = ring.length
    if (n < CHART_WIDTH) {
      // 用 `copy` 把左移后的像素原样替换到画布上。默认的 `source-over` 会把透明处叠在旧像素上，
      // 矮柱上方残留的旧柱就留了下来，每一列都成了路过它的最高那根柱。
      c.globalCompositeOperation = 'copy'
      c.drawImage(c.canvas, -n, 0)
      c.globalCompositeOperation = 'source-over'
    }
    c.clearRect(CHART_WIDTH - n, 0, n, CHART_HEIGHT)
    for (let k = n - 1; k >= 0; k--) {
      const rec = ring.at(k)
      for (const r of columnRects(rec, period, CHART_WIDTH - 1 - k)) {
        c.fillStyle = r.color
        c.fillRect(r.x, r.y, r.w, r.h)
      }
    }
    seen = written
  }

  function drawText(): void {
    const t = text
    if (!t) return
    t.clearRect(0, 0, CHART_WIDTH, STRIP_HEIGHT)
    t.font = FONT
    t.textBaseline = 'top'
    t.textAlign = 'left'

    // 第一行：图例，左起，每项一个色块。
    const items: Array<{ color: string; label: string }> = SEGMENT_ORDER.map((seg: SegmentName) => ({ color: segmentColors(seg).full, label: SEGMENT_LABEL[seg] }))
    if (frameStatistics.gcAvailable) items.push({ color: GC_COLOR, label: 'GC (approx.: heap drop)' })
    items.push({ color: OVER_BUDGET_COLOR, label: 'over budget' })
    const gap = 10
    const square = 6
    let x = 6
    for (const item of items) {
      t.fillStyle = item.color
      t.fillRect(x, 4, square, square)
      t.fillStyle = TEXT_COLOR
      t.fillText(item.label, x + square + 3, 2)
      x += square + 3 + t.measureText(item.label).width + gap
    }

    // 第二行：左边是官方 FrameTimeDisplay 口径的读数（帧率、平均帧间隔、抖动），右边是最近 5 秒的分位数与超预算占比。
    const readout = formatReadout({ fps: frameStatistics.refresh.fps(), avgMs: frameStatistics.refresh.meanIntervalMs(), jitterMs: frameStatistics.refresh.jitterMs() })
    t.fillStyle = TEXT_COLOR
    t.textAlign = 'left'
    t.fillText(readout, 6, 18)
    const summary = windowSummary(frameStatistics.ring, PERCENTILE_WINDOW_MS, period, scratch)
    t.textAlign = 'right'
    t.fillText(formatSummary(summary), CHART_WIDTH - 6, 18)
  }

  function tick(): void {
    rafHandle = requestAnimationFrame(tick)
    const t0 = performance.now()
    if (!paused) {
      // 周期还没估出来时每帧问一次（没有样本时这一步几乎不花时间）。否则周期刚知道的头 250 ms 里画进去的柱
      // 没有预算分段、也没有超预算红帽，而且之后不会重画。
      if (period === null) {
        period = frameStatistics.refresh.periodMs()
        if (period !== null) drawGrid()
      }
      pullFrames()
      if (t0 - lastTextMs >= TEXT_INTERVAL_MS) {
        lastTextMs = t0
        period = frameStatistics.refresh.periodMs()
        if (period !== gridPeriod) drawGrid()
        if (full) drawText()
      }
    }
    // 叠层自身每帧成本：挂载以来的平均（含文字重画那几帧，不取指数平滑，免得重画的尖峰被平滑掉）。
    costSumMs += performance.now() - t0
    costFrames++
    setOverlayFlags({ costMs: costSumMs / costFrames })
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.code === 'ControlLeft') {
      expanded = true
      setOverlayFlags({ expanded: true })
    } else if (e.code === 'ShiftLeft') {
      paused = true
      setOverlayFlags({ paused: true })
    }
  }

  function onKeyUp(e: KeyboardEvent): void {
    if (e.code === 'ControlLeft') {
      expanded = false
      setOverlayFlags({ expanded: false })
    } else if (e.code === 'ShiftLeft') {
      paused = false
      setOverlayFlags({ paused: false })
    }
  }

  function onBlur(): void {
    expanded = false
    paused = false
    setOverlayFlags({ expanded: false, paused: false })
  }

  onMount(() => {
    chart = chartCanvas?.getContext('2d') ?? null
    grid = gridCanvas?.getContext('2d') ?? null
    text = textCanvas?.getContext('2d') ?? null
    // 从挂上这一刻起画：之前的帧不补。
    seen = frameStatistics.ring.written
    drawGrid()
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    rafHandle = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafHandle)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      setOverlayFlags({ expanded: false, paused: false, costMs: 0 })
    }
  })
</script>

<div class="frame-statistics" class:expanded={expanded && full} class:paused data-testid="frame-statistics" data-mode={full ? 'full' : 'minimal'}>
  <canvas bind:this={textCanvas} class="strip" class:hidden={!full} width={CHART_WIDTH} height={STRIP_HEIGHT} aria-hidden="true" data-testid="frame-statistics-text"></canvas>
  <div class="plot">
    <canvas bind:this={gridCanvas} class="layer" width={CHART_WIDTH} height={CHART_HEIGHT} aria-hidden="true"></canvas>
    <canvas bind:this={chartCanvas} class="layer chart" width={CHART_WIDTH} height={CHART_HEIGHT} aria-hidden="true" data-testid="frame-statistics-chart"></canvas>
    {#if full}
      <span class="scale top">{VISIBLE_MS}ms</span>
      <span class="scale bottom">0ms</span>
    {/if}
  </div>
</div>

<style>
  /* 右上角，`pointer-events: none`：悬停与点击照常落到底下的游玩舞台（`gameplayCursorVisible` 读的是舞台悬停）。
   * z-index 69：高于工具栏（50）与通知（60），低于 FPS 表（70，它在右下角，不相交）。 */
  .frame-statistics {
    position: fixed;
    top: calc(var(--s1) * 5);
    right: calc(var(--s1) * 5);
    z-index: 69;
    width: min(800px, 60vw);
    pointer-events: none;
    opacity: 0.75;
    transition: opacity 100ms;
    background: rgba(0, 0, 0, 0.25);
    border-radius: var(--radius-sm, 0.25rem);
    overflow: hidden;
  }

  .frame-statistics.expanded {
    opacity: 1;
  }

  .strip {
    display: block;
    width: 100%;
    height: auto;
  }

  .plot {
    position: relative;
    width: 100%;
    aspect-ratio: 8 / 1;
  }

  .layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .layer.chart {
    image-rendering: pixelated;
  }

  .scale {
    position: absolute;
    left: 4px;
    padding: 0 3px;
    border-radius: 2px;
    font: 11px/14px ui-monospace, Consolas, 'Cascadia Mono', monospace;
    color: rgba(255, 255, 255, 0.85);
    background: rgba(0, 0, 0, 0.6);
  }

  .scale.top {
    top: 2px;
  }

  .scale.bottom {
    bottom: 2px;
  }

  .hidden {
    display: none;
  }
</style>
