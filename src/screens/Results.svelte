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
  import type { RulesetId } from '../beatmap/types.ts'
  import type { ResultsScoreState } from './resultsTypes.ts'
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
    onBack: () => void
  }
  let { state, mode, circleSize, hasHiddenOrFlashlight = false, onBack }: Props = $props()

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
</script>

<main data-testid="results" class="enter">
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

  .rank.silver {
    text-shadow: 0 0 12px currentColor;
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
