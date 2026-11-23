<script lang="ts">
  // 帧统计的画布层（Ctrl+F11，见 `FrameStatisticsOverlay.svelte`）。三张画布叠在一起：
  //   · 参考线与周期线：只在周期变化时重画；
  //   · 柱图：每个新采样帧滚动一列（1 px / 帧，与官方 `WIDTH` 同宽），不逐帧重画整张；
  //   · 文字（Full）：读数、分位数、图例，250 ms 重画一次。
  // 全部在画布上画，不产生每帧 DOM 变动。循环只在挂载期间跑，卸载时取消。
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
    if (n < CHART_WIDTH) c.drawImage(c.canvas, -n, 0)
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
    t.clearRect(0, 0, CHART_WIDTH, CHART_HEIGHT)
    t.font = FONT
    t.textBaseline = 'top'
    t.textAlign = 'left'
    t.fillStyle = TEXT_COLOR
    t.fillText(`${VISIBLE_MS}ms`, 4, 2)
    t.textBaseline = 'bottom'
    t.fillText('0ms', 4, CHART_HEIGHT - 2)

    // 图例：一行，靠右，每项一个色块。
    const items: Array<{ color: string; label: string }> = SEGMENT_ORDER.map((seg: SegmentName) => ({ color: segmentColors(seg).full, label: SEGMENT_LABEL[seg] }))
    if (frameStatistics.gcAvailable) items.push({ color: GC_COLOR, label: 'GC（近似：堆回落）' })
    items.push({ color: OVER_BUDGET_COLOR, label: '超预算' })
    t.textBaseline = 'top'
    t.textAlign = 'left'
    const gap = 10
    const square = 6
    const widths = items.map((item) => t.measureText(item.label).width)
    const total = items.reduce((sum, _item, i) => sum + square + 3 + widths[i]! + gap, -gap)
    let x = CHART_WIDTH - 6 - total
    items.forEach((item, i) => {
      t.fillStyle = item.color
      t.fillRect(x, 3, square, square)
      t.fillStyle = TEXT_COLOR
      t.fillText(item.label, x + square + 3, 2)
      x += square + 3 + widths[i]! + gap
    })

    // 分位数（最近 5 秒）。
    const summary = windowSummary(frameStatistics.ring, PERCENTILE_WINDOW_MS, period, scratch)
    t.textAlign = 'right'
    t.fillStyle = TEXT_COLOR
    t.fillText(formatSummary(summary), CHART_WIDTH - 6, 18)

    // 读数（官方 FrameTimeDisplay 的位置：右下，黑底）。
    const oneSecond = windowSummary(frameStatistics.ring, 1000, period, scratch)
    const readout = formatReadout({ fps: frameStatistics.refresh.fps(), avgMs: oneSecond.count > 0 ? oneSecond.averageMs : null, jitterMs: frameStatistics.refresh.jitterMs() })
    t.font = FONT
    t.textBaseline = 'bottom'
    const w = t.measureText(readout).width + 10
    t.fillStyle = 'rgba(0,0,0,0.75)'
    t.fillRect(CHART_WIDTH - w - 4, CHART_HEIGHT - 18, w, 14)
    t.fillStyle = TEXT_COLOR
    t.textAlign = 'right'
    t.fillText(readout, CHART_WIDTH - 9, CHART_HEIGHT - 5)
  }

  function tick(): void {
    rafHandle = requestAnimationFrame(tick)
    const t0 = performance.now()
    if (!paused) {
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
  <canvas bind:this={gridCanvas} class="layer" width={CHART_WIDTH} height={CHART_HEIGHT} aria-hidden="true"></canvas>
  <canvas bind:this={chartCanvas} class="layer chart" width={CHART_WIDTH} height={CHART_HEIGHT} aria-hidden="true" data-testid="frame-statistics-chart"></canvas>
  <canvas bind:this={textCanvas} class="layer text" class:hidden={!full} width={CHART_WIDTH} height={CHART_HEIGHT} aria-hidden="true" data-testid="frame-statistics-text"></canvas>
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
    aspect-ratio: 8 / 1;
    pointer-events: none;
    opacity: 0.75;
    transition: opacity 100ms;
    background: rgba(0, 0, 0, 0.25);
    border-radius: var(--radius-sm, 0.25rem);
  }

  .frame-statistics.expanded {
    opacity: 1;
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

  .layer.hidden {
    display: none;
  }
</style>
