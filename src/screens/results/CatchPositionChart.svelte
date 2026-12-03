<script lang="ts">
  // #17 PR-3：catch 的接盘位置分布图（本仓补的，官方没有：官方 catch 的统计面板只有 pp 构成图；数据与规则在 `catchPosition.ts`）。
  // 横轴是 playfield 的 0..512，竖向每格一根柱：接住的（下，判定里 Great 的颜色）与漏接的（上，Miss 的颜色）叠在一起，柱高按最高的那一格。
  // 柱子长出来的动画只动 `transform`：整组柱子是同一个自成一层的元素，`scaleY` 从底边起，值读结算页已有的直方图增长曲线（`growth`，0..1）。
  import { HitResult } from '../../scoring/hitResult.ts'
  import { statisticColourVar } from '../resultsBreakdown.ts'
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import type { CatchPositionBins } from './catchPosition.ts'

  interface Props {
    data: CatchPositionBins
    /** 读屏摘要（容器 `role="img"`，里面的柱子是装饰）。 */
    label: string
    /** 柱子的生长进度 0..1。 */
    growth: number
    testid?: string
  }

  let { data, label, growth, testid = 'results-catch-chart' }: Props = $props()
  const caughtColour = `var(${statisticColourVar(HitResult.Great)})`
  const droppedColour = `var(${statisticColourVar(HitResult.Miss)})`
</script>

<div class="catch-chart" role="img" aria-label={label} data-testid={testid} data-caught={data.caught} data-dropped={data.missed}>
  <div class="catch-bars" style:transform={`scaleY(${growth})`}>
    {#each data.bins as bin, i (i)}
      <span class="catch-bar" data-caught={bin.caught} data-dropped={bin.missed}>
        {#if bin.missed > 0}<span class="catch-seg" style:flex-grow={bin.missed} style:background={droppedColour}></span>{/if}
        {#if bin.caught > 0}<span class="catch-seg" style:flex-grow={bin.caught} style:background={caughtColour}></span>{/if}
        <span class="catch-fill" style:flex-grow={data.peak - bin.caught - bin.missed}></span>
      </span>
    {/each}
  </div>
  <div class="catch-axis" aria-hidden="true">
    <span>{t(ResultsStrings.directionLeft)}</span>
    <span>{t(ResultsStrings.catchAxisCentre)}</span>
    <span>{t(ResultsStrings.directionRight)}</span>
  </div>
  <div class="catch-legend" aria-hidden="true">
    <span class="catch-key"><i style:background={caughtColour}></i>{t(ResultsStrings.catchCaught)} {data.caught}</span>
    <span class="catch-key"><i style:background={droppedColour}></i>{t(ResultsStrings.catchDropped)} {data.missed}</span>
  </div>
</div>

<style>
  /* 长度单位 `--k`：1 个设计稿像素（1280 × 720 下），宿主（结算页右面板）在滚动区上算好。 */
  .catch-chart {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 6);
  }

  .catch-bars {
    display: flex;
    /* 柱区高（设计稿像素）；宿主在窄屏下给 `--catch-bars` 压低它。 */
    height: calc(var(--k) * var(--catch-bars, 104));
    transform-origin: 50% 100%;
    will-change: transform;
  }

  .catch-bar {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: 0 calc(var(--k) * 0.75);
  }

  .catch-seg {
    flex-basis: 0;
    min-height: calc(var(--k) * 2);
    border-radius: calc(var(--k) * 1.5);
  }

  /* 把这一格撑到最高格的高度：空白。 */
  .catch-fill {
    flex-basis: 0;
    order: -1;
  }

  .catch-axis {
    display: flex;
    justify-content: space-between;
    font-size: calc(var(--k) * 10.5);
    color: var(--ov-light3);
  }

  .catch-legend {
    display: flex;
    gap: calc(var(--k) * 16);
    font-size: calc(var(--k) * 11);
    color: var(--ov-light2);
  }

  .catch-key {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--k) * 6);
  }

  .catch-key i {
    width: calc(var(--k) * 9);
    height: calc(var(--k) * 9);
    border-radius: calc(var(--k) * 2);
  }
</style>
