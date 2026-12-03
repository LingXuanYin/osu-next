<script lang="ts">
  // #17 PR-B：数据带里判定列下面的一条小统计（滑条 tick、滑条尾、转盘这一类「其余判定」）：名字、计数 / 满数、一道 3 单位高的细条（计数占满数的比例）。
  // 计数元素的契约同判定格（`data-stat-index` / `data-count` / `data-max`，文字是「计数 + /满数」，`aria-label` 写终值）；名字放不下时缩小字号（`headerFit.ts`）。
  import FixedWidthText from '../../shell/FixedWidthText.svelte'
  import { fitHeader } from './headerFit.ts'

  interface Props {
    header: string
    value: string
    finalValue: string
    /** 满数文字（`/148`）；没有满数时缺省。 */
    max?: string
    /** 细条的比例（0..1）。 */
    ratio: number
    opacity: number
    valueTestId: string
    rowTestId: string
    dataCount: number
    dataMax?: number
    statIndex: number
  }

  let { header, value, finalValue, max, ratio, opacity, valueTestId, rowTestId, dataCount, dataMax, statIndex }: Props = $props()
</script>

<div class="micro" data-testid={rowTestId}>
  <div class="micro-row">
    <div class="stat-header" use:fitHeader><span class="stat-header-text">{header}</span></div>
    <span class="stat-value" data-testid={valueTestId} data-count={dataCount} data-max={dataMax} data-stat-index={statIndex} role="img" aria-label={`${finalValue}${max ?? ''}`} style:opacity={opacity}
      ><span aria-hidden="true"><FixedWidthText text={value} reserve={finalValue} />{#if max !== undefined}<FixedWidthText text={max} />{/if}</span></span
    >
  </div>
  <div class="micro-bar" aria-hidden="true"><i style:transform={`scaleX(${Math.min(1, Math.max(0, ratio))})`}></i></div>
</div>

<style>
  .micro {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 3);
    min-width: 0;
  }

  .micro-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: calc(var(--k) * 4);
    min-width: 0;
  }

  .stat-header {
    box-sizing: border-box;
    display: flex;
    min-width: 0;
    padding-inline: calc(var(--k) * 1.5);
    white-space: nowrap;
  }

  .stat-header-text {
    flex: none;
    font-size: calc(var(--k) * 10);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.02em;
    /* 与判定列的表头一样全大写（官方统计格的表头 `ToUpper()`，PR-2 的 `StatisticDisplay` 同样转大写）。 */
    text-transform: uppercase;
    color: var(--ov-light3);
  }

  .stat-value {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--k) * 10.5);
    font-weight: var(--font-weight-semibold);
    color: var(--ov-light1);
    font-variant-numeric: tabular-nums;
  }

  .micro-bar {
    height: calc(var(--k) * 3);
    overflow: hidden;
    border-radius: 1px;
    background: color-mix(in srgb, var(--ov-content1) 10%, transparent);
  }

  .micro-bar i {
    display: block;
    height: 100%;
    background: var(--ov-light4);
    transform-origin: 0 50%;
  }
</style>
