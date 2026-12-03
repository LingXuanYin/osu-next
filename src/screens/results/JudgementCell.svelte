<script lang="ts">
  // #17 PR-B：数据带中间的一格判定（竖排：判定名、占比、计数），V8 的「竖向判定列」。
  // 顶边一道判定色的条（`.cell-bg` 的上边框，2 单位），判定名用同一个判定色；不描整圈边。底是很淡的一层。
  // 计数照 PR-1 的滚动揭晓：`value` 是此刻显示的文字，`finalValue` 是终值（`aria-label` 与占宽用），计数元素带 `data-stat-index` / `data-count` / `data-max`（46g、46e 的读法不变）。
  // 判定名放不下时缩小字号（`headerFit.ts`），不截断。
  import FixedWidthText from '../../shell/FixedWidthText.svelte'
  import { fitHeader } from './headerFit.ts'

  interface Props {
    header: string
    /** 判定色（CSS 颜色）。 */
    accent: string
    value: string
    finalValue: string
    /** 占这一局基础判定的百分比文字（`95.1%`）。 */
    share: string
    opacity: number
    valueTestId: string
    rowTestId: string
    dataCount: number
    dataMax?: number
    statIndex: number
    entryOpacity?: number
    entryOffset?: number
  }

  let { header, accent, value, finalValue, share, opacity, valueTestId, rowTestId, dataCount, dataMax, statIndex, entryOpacity = 1, entryOffset = 0 }: Props = $props()
</script>

<div
  class="j-cell"
  data-testid={rowTestId}
  style:--cell-accent={accent}
  style:opacity={entryOpacity}
  style:transform={entryOffset === 0 ? undefined : `translateY(calc(var(--u) * ${-entryOffset / 3}))`}
>
  <div class="cell-bg" aria-hidden="true"></div>
  <div class="stat-header" use:fitHeader><span class="stat-header-text">{header.toUpperCase()}</span></div>
  <span class="j-share">{share}</span>
  <span class="stat-value" data-testid={valueTestId} data-count={dataCount} data-max={dataMax} data-stat-index={statIndex} role="img" aria-label={finalValue} style:opacity={opacity}
    ><span aria-hidden="true"><FixedWidthText text={value} reserve={finalValue} /></span></span
  >
</div>

<style>
  .j-cell {
    position: relative;
    z-index: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: calc(var(--k) * 12) calc(var(--k) * 2) calc(var(--k) * 12);
    text-align: center;
    /* 计数的字号跟着格宽走（容器查询单位 cqi）：4 列时大、mania 的 6 列时小一点，5 位数也放得下。 */
    container-type: inline-size;
    will-change: opacity, transform;
  }

  /* 底：很淡的一层；顶边一道判定色的条（2 单位）。 */
  .cell-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-top: calc(var(--u) * 2) solid var(--cell-accent);
    border-radius: var(--radius-badge);
    background: color-mix(in srgb, var(--ov-content1) 4%, transparent);
  }

  .stat-header {
    box-sizing: border-box;
    display: flex;
    justify-content: center;
    width: 100%;
    padding-inline: calc(var(--k) * 3);
    white-space: nowrap;
  }

  .stat-header-text {
    flex: none;
    font-size: calc(var(--k) * 11);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.04em;
    line-height: 1.1;
    color: var(--cell-accent);
  }

  .j-share {
    margin-top: calc(var(--k) * 3);
    font-size: calc(var(--k) * 11);
    color: var(--ov-light3);
    font-variant-numeric: tabular-nums;
  }

  .stat-value {
    margin-top: calc(var(--k) * 6);
    font-family: var(--font-family-numeric);
    font-size: min(calc(var(--k) * 36), 27cqi);
    font-weight: var(--font-weight-bold);
    line-height: 1.15;
    color: var(--ov-content1);
  }
</style>
