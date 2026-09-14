<script lang="ts">
  // 结算页：评级/分数/准确率/最大连击/判定分档计数/命中误差分布/（osu!）命中位置热力图。
  // 票 31。pp 完全不做（19 号票 Q5=ii 裁定）——本文件不引用任何 pp 相关概念，catch 的额外统计区
  // 因此明确留白（官方 `CatchRuleset.CreateStatisticsForScore` 唯一内容就是 pp 分项图，已用
  // pinned-b11b274d 源码核实；taiko/mania 官方还各自带 Timing Distribution + AverageHitError/
  // UnstableRate，这两项与 pp 无关，裁掉 pp 不连带裁掉它们——draft 07-scoring-hp-results.md §2.8
  // 的表格与这次核实结果一致，spec.md 故事 68 说"taiko 结算面板本来就只有 pp 一项"是不准确的，
  // 已用官方源码原文推翻，见本票报告）。
  //
  // **冻结契约**：结算页文本从第一帧起就是终值，不做总分/准确率从 0 滚动到终值的揭晓动画
  // （spec 2.9）——本文件里唯一允许动的是透明度/位移/模糊/缩放（下面 `.enter` 系列纯 CSS
  // animation，不用任何 tween/interval 驱动数字），所有数字/文本都来自 `$derived` 的同步计算。
  //
  // **数据契约缺口（票面允许："确实需要扩接口就在报告里说明理由，不要动手"）**：
  // `ModeRulesetScoreState`（`src/modes/types.ts`）目前不带判定分布/命中事件/mods 信息，
  // 本文件用 `ResultsScoreState = ModeRulesetScoreState & Partial<ResultsExtraState>` 接（见
  // `./resultsTypes.ts`），三个新字段全部可选——今天不改 `src/modes/`/`Gameplay.svelte`/
  // `App.svelte` 也能编译通过、正常显示核心数字，接线代码在本票最终报告里给 leader。
  import { onMount } from 'svelte'
  import type { RulesetId } from '../beatmap/types.ts'
  import type { ControlPointInfo } from '../beatmap/controlPoints.ts'
  import type { ResultsScoreState } from './resultsTypes.ts'
  import { jukebox } from '../shell/jukebox.ts'
  import { attachBeatSync, type BeatSyncHandle } from '../shell/beatSync.ts'
  import { computeRankDisplay } from './resultsRank.ts'
  import { computeBreakdown, judgementLabel, judgementSlug, judgementColourVar } from './resultsBreakdown.ts'
  import { computeHistogramBins, histogramPeak, HISTOGRAM_CENTRE_BIN_INDEX } from './resultsHistogram.ts'
  import {
    HEATMAP_GRID_SIZE,
    isHeatmapCellInHitZone,
    buildHeatmapGrid,
    heatmapPeak,
    extractHeatmapSourcePoints,
  } from './resultsHeatmap.ts'
  import { computeUnstableRate, calculateAverageHitError } from '../scoring/unstableRate.ts'
  import { csToRadius } from '../difficulty/difficultyRanges.ts'

  interface Props {
    state: ResultsScoreState
    /** 本局模式——决定统计面板展示哪几项（draft 07 §2.8 表格）。缺省时只显示核心数字，
     *  不渲染任何模式相关统计面板（早期接线阶段的兼容路径）。 */
    mode?: RulesetId
    /** osu! 热力图需要的 CS（换算成物件半径）；非 osu! 模式忽略。 */
    circleSize?: number
    /** 本局是否开启 Hidden 或 Flashlight——评级银色化用（22 号票"核心 mod"落地前恒 false）。 */
    hasHiddenOrFlashlight?: boolean
    /** 38 号票核实方证伪 #7：draft `12-shell-navigation.md` §2.8 说结算页的节拍源是"刚打完的那张
     *  谱面"，不是点唱机当前在播的曲目——这两者可能是完全不同的两首歌（点唱机自选歌页起就可能在
     *  放别的预览曲）。`App.svelte` 是路由方，从 `handleFinish` 拿到的 `screen.beatmap.controlPoints`
     *  原样传下来。
     *
     *  **刻意不通过 `jukebox.setQueue()/play()` 把这首刚打完的谱面接进点唱机再读
     *  `jukebox.beatSyncSource()`**：draft §2.3「退出游玩回到壳层屏幕后点唱机从暂停处恢复或换下
     *  一首……不得产生两条同时播放的音轨」是"恢复此前在选歌页选的那份点唱机队列"，不是"把刚打完
     *  的谱面塞进去顶替它"；结算页也不需要真的放这首歌的音频（`Gameplay.svelte` 卸载时已经
     *  `clock.dispose()`），只需要它的节拍数据用于视觉呼吸。这里没有播放任何音频，只用一个从挂载
     *  时刻起算的合成时钟（见下面 `onMount`）配这份 `controlPoints` 算相位——不产生第二路音轨，
     *  也不打断点唱机原有的队列/播放状态。
     *
     *  缺省时（例如未来有调用方还没升级）回退到 `jukebox.beatSyncSource()`，与旧行为一致，
     *  不是破坏性变更。 */
    controlPoints?: ControlPointInfo
    onBack: () => void
  }
  let { state, mode, circleSize, hasHiddenOrFlashlight = false, controlPoints, onBack }: Props = $props()

  const rankDisplay = $derived(computeRankDisplay(state.rank, state.hasFailed, hasHiddenOrFlashlight))

  const breakdown = $derived(
    state.scoreResultCounts ? computeBreakdown(state.scoreResultCounts, state.maximumResultCounts) : [],
  )
  const breakdownTotal = $derived(breakdown.reduce((sum, row) => sum + row.count, 0))

  const hitEvents = $derived(state.hitEvents ?? [])

  // draft 07 §2.8（已用 pinned-b11b274d 的四份 `{Osu,Taiko,Catch,Mania}Ruleset.
  // CreateStatisticsForScore` 源码核实，spec.md 故事 68 对 taiko 的描述有误，不采用）：
  // 时间分布直方图 / UR / 平均偏差三项 osu!/taiko/mania 都有，只有 catch 没有（无时间判定窗）；
  // 热力图只有 osu! 有。
  const showTimingStats = $derived(mode === 'osu' || mode === 'taiko' || mode === 'mania')
  const showHeatmap = $derived(mode === 'osu')
  const showEmptyStatsNotice = $derived(mode === 'catch')

  const histogramBins = $derived(showTimingStats ? computeHistogramBins(hitEvents) : [])
  const histogramMax = $derived(histogramPeak(histogramBins))
  const unstableRate = $derived(showTimingStats ? computeUnstableRate(hitEvents) : null)
  const averageError = $derived(showTimingStats ? calculateAverageHitError(hitEvents) : null)

  const heatmapGrid = $derived.by(() => {
    if (!showHeatmap || circleSize === undefined) return null
    const radius = csToRadius(circleSize)
    const points = extractHeatmapSourcePoints(hitEvents)
    return buildHeatmapGrid(points, radius)
  })
  const heatmapMax = $derived(heatmapGrid ? heatmapPeak(heatmapGrid) : 0)

  interface HeatmapCellView {
    readonly key: number
    readonly row: number
    readonly col: number
    readonly count: number
    readonly isHitZone: boolean
    readonly opacity: number
  }

  /** 拍平成一维供模板 `{#each}` 消费——避免在模板表达式里做二维数组下标 + 非空断言。 */
  const heatmapCells = $derived.by((): HeatmapCellView[] => {
    const grid = heatmapGrid
    if (!grid) return []
    const cells: HeatmapCellView[] = []
    for (let row = 0; row < HEATMAP_GRID_SIZE; row++) {
      const gridRow = grid[row]
      if (!gridRow) continue
      for (let col = 0; col < HEATMAP_GRID_SIZE; col++) {
        const count = gridRow[col] ?? 0
        const opacity = heatmapMax > 0 ? Math.min(1, (count / heatmapMax) * 0.8 + (count > 0 ? 0.2 : 0)) : 0
        cells.push({ key: row * HEATMAP_GRID_SIZE + col, row, col, count, isHitZone: isHeatmapCellInHitZone(row, col), opacity })
      }
    }
    return cells
  })

  function formatOffset(ms: number): string {
    const rounded = Math.abs(ms).toFixed(2)
    if (ms < 0) return `提前 ${rounded}ms`
    if (ms > 0) return `落后 ${rounded}ms`
    return `0.00ms`
  }

  // 38 号票：结算页是 draft `12-shell-navigation.md` §2.8 要求 beatSync 挂载的五个壳层屏之一。
  // **核实方证伪 #7 修复**：节拍源现在是 `controlPoints` prop（"刚打完的这份谱面"，见其头注释），
  // 不是点唱机当前在播的曲目——之前 `App.svelte` 从未传过这个 prop，本文件读 `jukebox`，导致
  // 结算页恒为静息态（点唱机默认没在任何东西上播放）。没有传 `controlPoints` 时回退到
  // `jukebox.beatSyncSource()`，保持向后兼容。
  //
  // 相位需要一个"此刻播放到谱面的第几毫秒"——结算页没有真的在放这份谱面的音频（游玩已经结束，
  // `Gameplay.svelte` 卸载时已经 `clock.dispose()`），这里用一个从组件挂载时刻起算的合成时钟
  // （`performance.now() - mountedAtMs`），配合 `controlPoints` 的真实 timing points 算出节拍相位
  // ——效果是"这份谱面的鼓点节奏"，不要求与游玩时具体停在哪个时间点对齐（结算页本来就没有一个
  // 有意义的"当前播放位置"可言）。
  // 注意：这里不能用 `$state(null)`——本文件的 props 里已经有一个叫 `state` 的变量
  // （`ResultsScoreState`），Svelte 5 编译器一旦在同一个 `<script>` 里同时看到局部变量 `state`
  // 与任何 `$state(...)` 调用，会把后者的 `$state` 误判成"对名为 state 的 store 做自动订阅"
  // （`store_rune_conflict`），导致全文件所有 `state.xxx` 属性访问都编译失败。`rootEl` 只在
  // `onMount` 里通过 `bind:this` 赋值一次、只读一次，不需要经过 `$state` 也能正常工作。
  let rootEl: HTMLElement | null = null
  let beatHandle: BeatSyncHandle | null = null

  onMount(() => {
    const mountedAtMs = performance.now()
    if (rootEl) {
      beatHandle = attachBeatSync(rootEl, () => {
        if (controlPoints) return { controlPoints, trackTimeMs: performance.now() - mountedAtMs }
        return jukebox.beatSyncSource()
      })
    }
    return () => beatHandle?.detach()
  })
</script>

<main data-testid="results" class="enter" bind:this={rootEl}>
  <h1>结算</h1>

  <div class="rank" class:silver={rankDisplay.silver} style:color={`var(${rankDisplay.cssVar})`} data-testid="results-rank">
    {rankDisplay.text}
  </div>

  <dl class="stats">
    <dt>分数</dt>
    <dd data-testid="results-score">{Math.round(state.totalScore).toLocaleString()}</dd>
    <dt>准确率</dt>
    <dd data-testid="results-accuracy">{(state.accuracy * 100).toFixed(2)}%</dd>
    <dt>最大连击</dt>
    <dd data-testid="results-max-combo">{state.highestCombo}x</dd>
    <dt>判定物件</dt>
    <dd data-testid="results-judged">{state.judgedCount} / {state.totalCount}</dd>
  </dl>

  {#if breakdown.length > 0}
    <section class="panel" data-testid="results-breakdown">
      <h2>判定明细</h2>
      <ul class="breakdown-list">
        {#each breakdown as row (row.result)}
          <li class="breakdown-row" data-testid={`results-breakdown-row-${judgementSlug(row.result)}`}>
            <span class="breakdown-label" style:color={`var(${judgementColourVar(row.result)})`}>
              {judgementLabel(row.result)}
            </span>
            <span class="breakdown-bar-track">
              <span
                class="breakdown-bar-fill"
                style:width={`${(row.percentage * 100).toFixed(2)}%`}
                style:background={`var(${judgementColourVar(row.result)})`}
              ></span>
            </span>
            <span class="breakdown-count" data-testid={`results-breakdown-count-${judgementSlug(row.result)}`}
              >{row.count}</span
            >
            <span class="breakdown-percent" data-testid={`results-breakdown-percent-${judgementSlug(row.result)}`}
              >{(row.percentage * 100).toFixed(0)}%</span
            >
          </li>
        {/each}
      </ul>
      <p class="breakdown-total">共 {breakdownTotal} 次判定</p>
    </section>
  {/if}

  {#if showTimingStats}
    <section class="panel" data-testid="results-timing-stats">
      <h2>判定分布</h2>
      {#if histogramMax > 0}
        <div class="histogram" data-testid="results-histogram">
          {#each histogramBins as bin, i (i)}
            <span
              class="histogram-bar"
              class:histogram-bar-centre={i === HISTOGRAM_CENTRE_BIN_INDEX}
              style:height={`${histogramMax > 0 ? (bin.total / histogramMax) * 100 : 0}%`}
              data-count={bin.total}
            ></span>
          {/each}
        </div>
        <div class="timing-numbers">
          <span data-testid="results-unstable-rate">
            {unstableRate === null ? '—' : unstableRate.toFixed(2)}
            <small>UR</small>
          </span>
          <span data-testid="results-average-error">
            {averageError === null ? '—' : formatOffset(averageError)}
            <small>平均偏差</small>
          </span>
        </div>
      {:else}
        <p class="empty-note" data-testid="results-timing-empty">本局没有可统计的计时判定。</p>
      {/if}
    </section>
  {/if}

  {#if showHeatmap && heatmapGrid}
    <section class="panel" data-testid="results-heatmap-panel">
      <h2>命中位置热力图</h2>
      {#if heatmapMax > 0}
        <div
          class="heatmap"
          data-testid="results-heatmap"
          style:grid-template-columns={`repeat(${HEATMAP_GRID_SIZE}, 1fr)`}
        >
          {#each heatmapCells as cell (cell.key)}
            <span
              class="heatmap-cell"
              class:heatmap-cell-hit-zone={cell.isHitZone}
              style:opacity={cell.opacity}
              data-row={cell.row}
              data-col={cell.col}
              data-count={cell.count}
            ></span>
          {/each}
        </div>
      {:else}
        <p class="empty-note" data-testid="results-heatmap-empty">本局没有可统计的圆圈命中坐标。</p>
      {/if}
    </section>
  {/if}

  {#if showEmptyStatsNotice}
    <section class="panel" data-testid="results-stats-empty">
      <h2>统计</h2>
      <p class="empty-note">
        catch 没有额外的结算统计图表——官方 catch 结算统计面板本来就只有 pp 分项对比图这一项内容，
        本项目不做 pp（见项目说明），所以这里没有替代内容可放。判定明细（果实/水滴/miss 计数）见上方。
      </p>
    </section>
  {/if}

  <button type="button" data-testid="results-back" onclick={onBack}>返回选歌</button>
</main>

<style>
  main {
    max-width: 640px;
    margin: 0 auto;
    padding: 3rem 2rem;
    text-align: center;
  }

  /* 冻结契约：文本本身从第一帧起就是终值，这里只用透明度/位移/缩放做入场，不碰任何文字节点。
     `--duration-panel`/`--ease-out-quint` 复用已有令牌，不新开档。 */
  .enter {
    animation: results-enter var(--duration-panel, 600ms) var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1));
  }

  @keyframes results-enter {
    from {
      opacity: 0;
      transform: translateY(12px) scale(0.98);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  .rank {
    font-size: 4rem;
    font-weight: 800;
    margin: 1rem 0 2rem;
  }

  /* 核实方证伪 #7a 修复：`--rank-glow` 是静态基线，`.silver` 把它抬到官方等价的 12px，非银色
   * 评级恒为 0——这一条**永远生效**，不会被下面的节拍效果盖掉。旧版本用一条独立的
   * `animation: ... infinite` 直接动 `text-shadow`，`animation` 的优先级高于普通声明，
   * 于是拍子的"暗处"（`0 0 0 transparent`）会整体覆盖掉 `.rank.silver` 的静态光晕——
   * SH/XH 的银色光晕在每次动画谷底都会消失。现在两者合并成同一条 `text-shadow` 声明，
   * 节拍强度（`--beat-pulse`）只是在这个静态基线上**叠加**，谷底=只剩基线，不会归零。 */
  .rank {
    --rank-glow: 0px;
    text-shadow: 0 0 var(--rank-glow) currentColor;
  }

  .rank.silver {
    --rank-glow: 12px;
  }

  /* beatSync 挂载（38 号票）：`beat-live`/`idle`/`kiai` 由 `attachBeatSync` 写入 `<main>`，模板里
   * 永远不会字面出现这几个类名——`:global()` 告诉编译器这是故意的动态选择器（同
   * `Toolbar.svelte`/`SettingsScreen.svelte` 的注释）。`--beat-pulse` 见 `beatSync.ts` 头注释，
   * 每帧由 JS 算出真实相位强度，不再靠一条独立的 CSS `animation` 自起时钟（核实方证伪 #3）。
   * `prefers-reduced-motion: no-preference` 反选：默认只有静态的 `--rank-glow` 基线。 */
  @media (prefers-reduced-motion: no-preference) {
    main:global(.beat-live) .rank {
      text-shadow: 0 0 calc(var(--rank-glow) + 10px * var(--beat-pulse, 0)) currentColor;
    }
    main:global(.idle) .rank {
      text-shadow: 0 0 calc(var(--rank-glow) + 4px * var(--beat-pulse, 0)) currentColor;
    }
  }

  .stats {
    display: grid;
    grid-template-columns: auto auto;
    justify-content: center;
    column-gap: 1.5rem;
    row-gap: 0.5rem;
    margin: 0 0 2rem;
  }

  .stats dt {
    text-align: right;
    color: var(--text-secondary, #999);
  }

  .stats dd {
    text-align: left;
    margin: 0;
    font-variant-numeric: tabular-nums;
  }

  .panel {
    text-align: left;
    margin: 0 0 1.5rem;
    padding: 1rem 1.25rem;
    border: 1px solid var(--border-default, #333);
    border-radius: 0.75rem;
  }

  .panel h2 {
    margin: 0 0 0.75rem;
    font-size: 1rem;
    color: var(--text-secondary, #ccc);
  }

  .breakdown-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }

  .breakdown-row {
    display: grid;
    grid-template-columns: 4.5rem 1fr 2.5rem 3rem;
    align-items: center;
    gap: 0.6rem;
  }

  .breakdown-label {
    font-weight: 700;
    font-size: 0.8rem;
  }

  .breakdown-bar-track {
    height: 8px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .breakdown-bar-fill {
    display: block;
    height: 100%;
  }

  .breakdown-count {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .breakdown-percent {
    text-align: right;
    color: var(--text-secondary, #999);
    font-variant-numeric: tabular-nums;
  }

  .breakdown-total {
    margin: 0.75rem 0 0;
    text-align: right;
    font-size: 0.8rem;
    color: var(--text-secondary, #999);
  }

  .histogram {
    display: flex;
    align-items: flex-end;
    height: 80px;
    gap: 1px;
  }

  .histogram-bar {
    flex: 1;
    min-height: 1px;
    background: var(--hud-accent, #4dd0c4);
  }

  .histogram-bar-centre {
    background: var(--text-primary, #fff);
  }

  .timing-numbers {
    display: flex;
    justify-content: space-around;
    margin-top: 0.75rem;
    font-size: 1.1rem;
    font-variant-numeric: tabular-nums;
  }

  .timing-numbers small {
    display: block;
    font-size: 0.7rem;
    color: var(--text-secondary, #999);
  }

  .heatmap {
    display: grid;
    aspect-ratio: 1;
    max-width: 300px;
    margin: 0 auto;
    border: 1px solid var(--border-default, #333);
  }

  .heatmap-cell {
    aspect-ratio: 1;
    background: #66ccaa;
  }

  .heatmap-cell:not(.heatmap-cell-hit-zone) {
    background: #ff6666;
  }

  .empty-note {
    margin: 0;
    color: var(--text-secondary, #999);
    font-size: 0.85rem;
  }

  button {
    padding: 0.6rem 1.5rem;
    border-radius: 6px;
    border: 1px solid var(--border-default, #444);
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
</style>
