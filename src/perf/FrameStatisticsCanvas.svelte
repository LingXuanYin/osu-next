<script lang="ts">
  // 帧统计的画布层（Ctrl+F11，见 `FrameStatisticsOverlay.svelte`）。Full 时上面是静态的图例（DOM，会换行），然后一条两行的文字条，
  // 下面一块柱图：
  //   · 文字条（Full）：第一行是官方 FrameTimeDisplay 口径的读数，第二行是最近 5 秒的分位数与两个占比，250 ms 重画一次；
  //   · 柱图区：参考线与周期线（只在周期变化时重画），每个新采样帧滚动一列（1 px / 帧）。列数取显示宽度（不超过官方的 800），
  //     画布不做 CSS 缩放，所以 1 px 的尖峰列不会被丢掉；窗口宽度变了就重画最近的几帧；
  //   · 量程标签（20ms / 0ms）是静态 DOM，只在 Full 显示。
  // 每帧的路径不分配对象、不写 Svelte 状态；画布上的内容不产生每帧 DOM 变动。循环只在挂载期间跑，卸载时取消。
  // 官方按键（`PerformanceOverlay.cs`）：按住左 Ctrl 展开（Full 下不透明度 → 1），按住左 Shift 冻结（`Running = false`）。
  import { onMount, tick } from 'svelte'
  import { frameStatistics, setOverlayFlags } from './frameStatisticsStore.ts'
  import {
    BUDGET_LINE_COLOR,
    CHART_HEIGHT,
    CHART_SCALE,
    CHART_WIDTH,
    ColumnRects,
    LEGEND_GC,
    LEGEND_SEGMENTS,
    LEGEND_TAIL,
    PALETTE,
    PERCENTILE_WINDOW_MS,
    TEXT_INTERVAL_MS,
    VISIBLE_MS,
    budgetLineY,
    columnRects,
    formatReadout,
    formatSummary,
  } from './frameStatisticsChart.ts'
  import { WindowSummarizer, newFrameRecord, type MutableFrameRecord } from './frameStatistics.ts'

  interface Props {
    /** Full 才画图例与文字（读数、分位数与两个占比）；Minimal 只有柱与周期线。 */
    full: boolean
  }
  let { full }: Props = $props()

  let wrap: HTMLDivElement | undefined = $state()
  let gridCanvas: HTMLCanvasElement | undefined = $state()
  let chartCanvas: HTMLCanvasElement | undefined = $state()
  let textCanvas: HTMLCanvasElement | undefined = $state()

  /** 列数 = 显示宽度（整数 CSS 像素，不超过 `CHART_WIDTH`）。它同时是画布的宽度属性，所以画布不缩放。 */
  let cols = $state(CHART_WIDTH)
  /** 读到过堆读数才显示 GC 一项（只在变化时写）。 */
  let gcShown = $state(false)
  let expanded = $state(false)
  let paused = $state(false)

  const legend = $derived(gcShown ? [...LEGEND_SEGMENTS, LEGEND_GC, ...LEGEND_TAIL] : [...LEGEND_SEGMENTS, ...LEGEND_TAIL])

  const FONT = '11px ui-monospace, Consolas, "Cascadia Mono", monospace'
  const TEXT_COLOR = 'rgba(255,255,255,0.85)'
  /** 文字条高度（CSS px）：两行字，读数一行，分位数与占比一行。 */
  const STRIP_HEIGHT = 32

  let chart: CanvasRenderingContext2D | null = null
  let grid: CanvasRenderingContext2D | null = null
  let text: CanvasRenderingContext2D | null = null
  let rafHandle = 0
  let seen = 0
  let period: number | null = null
  let gridPeriod: number | null | undefined = undefined
  let lastTextMs = Number.NEGATIVE_INFINITY
  // 每帧复用的缓冲：一帧的记录、一列的矩形、窗口统计的排序缓冲。
  const rec: MutableFrameRecord = newFrameRecord()
  const rects = new ColumnRects()
  const summarizer = new WindowSummarizer(1024)

  function drawGrid(): void {
    const g = grid
    if (!g) return
    g.clearRect(0, 0, cols, CHART_HEIGHT)
    // 官方量程 20 ms 之内每 5 ms 一条参考线，最底下是 0 ms。
    g.fillStyle = 'rgba(255,255,255,0.10)'
    for (let ms = 5; ms < VISIBLE_MS; ms += 5) g.fillRect(0, CHART_HEIGHT - ms * CHART_SCALE, cols, 1)
    g.fillRect(0, CHART_HEIGHT - 1, cols, 1)
    const y = budgetLineY(period)
    if (y !== null && y >= 0 && y < CHART_HEIGHT) {
      g.fillStyle = BUDGET_LINE_COLOR
      g.fillRect(0, Math.round(y), cols, 1)
    }
    gridPeriod = period
  }

  /** 把第 `age` 帧（0 为最新）画在第 `x` 列。 */
  function drawColumn(age: number, x: number): void {
    const c = chart
    if (!c) return
    frameStatistics.ring.readInto(age, rec)
    columnRects(rec, period, x, rects)
    for (let i = 0; i < rects.count; i++) {
      c.fillStyle = PALETTE[rects.color[i]!]!
      c.fillRect(rects.x[i]!, rects.y[i]!, rects.w[i]!, rects.h[i]!)
    }
  }

  /** 把记录器里新写的帧画进柱图：整张向左滚 n 列，最新一帧在最右。 */
  function pullFrames(): void {
    const c = chart
    if (!c) return
    const ring = frameStatistics.ring
    let n = ring.written - seen
    if (n <= 0) return
    if (n > cols) n = cols
    if (n > ring.length) n = ring.length
    if (n < cols) {
      // 用 `copy` 把左移后的像素原样替换到画布上。默认的 `source-over` 会把透明处叠在旧像素上，
      // 矮柱上方残留的旧柱就留了下来，每一列都成了路过它的最高那根柱。
      c.globalCompositeOperation = 'copy'
      c.drawImage(c.canvas, -n, 0)
      c.globalCompositeOperation = 'source-over'
    }
    c.clearRect(cols - n, 0, n, CHART_HEIGHT)
    for (let k = n - 1; k >= 0; k--) drawColumn(k, cols - 1 - k)
    seen = ring.written
  }

  /** 列数变了（画布宽度属性一改就被清空）：重画参考线，再把最近的几帧补回来。 */
  function repaint(): void {
    if (!chart) return
    drawGrid()
    const ring = frameStatistics.ring
    const m = Math.min(cols, ring.length)
    for (let k = m - 1; k >= 0; k--) drawColumn(k, cols - 1 - k)
    seen = ring.written
    lastTextMs = Number.NEGATIVE_INFINITY
  }

  function drawText(): void {
    const t = text
    if (!t) return
    t.clearRect(0, 0, cols, STRIP_HEIGHT)
    t.font = FONT
    t.textBaseline = 'top'
    t.textAlign = 'left'
    t.fillStyle = TEXT_COLOR
    // 第一行：官方 FrameTimeDisplay 口径的读数（帧率、平均帧间隔、抖动）。
    t.fillText(
      formatReadout({ fps: frameStatistics.refresh.fps(), avgMs: frameStatistics.refresh.meanIntervalMs(), jitterMs: frameStatistics.refresh.jitterMs() }),
      6,
      2,
    )
    // 第二行：最近 5 秒的分位数，以及两个占比（掉帧看 rAF 时长，脚本超周期看脚本耗时）。
    t.fillText(formatSummary(summarizer.summarize(frameStatistics.ring, PERCENTILE_WINDOW_MS, period)), 6, 17)
  }

  function frame(): void {
    rafHandle = requestAnimationFrame(frame)
    const t0 = performance.now()
    if (!paused) {
      // 周期还没估出来时每帧问一次（没有样本时这一步几乎不花时间）。否则周期刚知道的头 250 ms 里画进去的柱
      // 没有周期分段、也没有超周期红线，而且之后不会重画。
      if (period === null) {
        period = frameStatistics.refresh.periodMs()
        if (period !== null) drawGrid()
      }
      pullFrames()
      if (t0 - lastTextMs >= TEXT_INTERVAL_MS) {
        lastTextMs = t0
        period = frameStatistics.refresh.periodMs()
        if (period !== gridPeriod) drawGrid()
        gcShown = frameStatistics.gcAvailable
        if (full) drawText()
      }
    }
    // 叠层自身的脚本侧成本：这一次回调的耗时，计入挂载以来的平均（与记录器各入口的耗时一起）。
    frameStatistics.noteOverlayTick(performance.now() - t0)
  }

  /** 显示宽度变了：列数取整数，改了才重画（重画放在 DOM 更新之后）。 */
  function fit(width: number): void {
    const next = Math.max(1, Math.min(CHART_WIDTH, Math.floor(width)))
    if (next === cols) return
    cols = next
    void tick().then(repaint)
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
    const observer = new ResizeObserver((entries) => {
      const width = entries[entries.length - 1]?.contentRect.width
      if (width !== undefined) fit(width)
    })
    if (wrap) observer.observe(wrap)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    rafHandle = requestAnimationFrame(frame)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(rafHandle)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      setOverlayFlags({ expanded: false, paused: false })
    }
  })
</script>

<div bind:this={wrap} class="frame-statistics" class:expanded={expanded && full} class:paused data-testid="frame-statistics" data-mode={full ? 'full' : 'minimal'}>
  {#if full}
    <div class="legend" style:width="{cols}px" data-testid="frame-statistics-legend">
      {#each legend as item (item.label)}
        <span class="key"><i style:background={item.color}></i>{item.label}</span>
      {/each}
    </div>
  {/if}
  <canvas bind:this={textCanvas} class="strip" class:hidden={!full} width={cols} height={STRIP_HEIGHT} aria-hidden="true" data-testid="frame-statistics-text"></canvas>
  <div class="plot" style:width="{cols}px">
    <canvas bind:this={gridCanvas} class="layer" width={cols} height={CHART_HEIGHT} aria-hidden="true"></canvas>
    <canvas bind:this={chartCanvas} class="layer chart" width={cols} height={CHART_HEIGHT} aria-hidden="true" data-testid="frame-statistics-chart"></canvas>
    {#if full}
      <span class="scale top">{VISIBLE_MS}ms</span>
      <span class="scale bottom">0ms</span>
    {/if}
  </div>
</div>

<style>
  /* 右上角，`pointer-events: none`：悬停与点击照常落到底下的游玩舞台（`gameplayCursorVisible` 读的是舞台悬停）。
   * z-index 69：高于工具栏（50）与通知（60），低于 FPS 表（70，它在右下角，不相交）。
   * 画布的显示尺寸就是它的宽度属性（整数像素，无 CSS 缩放）：窄视口时列数跟着减少，而不是把 800 列压进更窄的盒子里。 */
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

  .legend {
    display: flex;
    flex-wrap: wrap;
    column-gap: 10px;
    row-gap: 2px;
    box-sizing: border-box;
    padding: 3px 6px 0;
    font: 11px/14px ui-monospace, Consolas, 'Cascadia Mono', monospace;
    color: rgba(255, 255, 255, 0.85);
  }

  .key {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }

  .key i {
    display: inline-block;
    width: 6px;
    height: 6px;
  }

  .strip {
    display: block;
  }

  .plot {
    position: relative;
    height: 100px;
  }

  .layer {
    position: absolute;
    left: 0;
    top: 0;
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
