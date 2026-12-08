<script lang="ts">
  // #17 PR-B：命中时序刻度条（G1「gauge」），在结算页右面板里。上面一行是大号 UR 与平均偏差，下面一条斜切的横轨：
  //   淡底是整个刻度（±domain），稍亮一截是 300 判定窗，±2σ 是评级色的淡带，±1σ 是评级色的实心块（更高），白色细针是平均偏差，针上写平均偏差的毫秒数；
  //   再下面一排刻度：两端写「早 / 晚」，判定窗两侧、零点各一个。超出刻度的部分钉在轨端，那一端画一个小缺口。
  // 模型在 `deviationGauge.ts`（UR、平均偏差与官方 `HitEventExtensions` 同一个函数）；这里只把 0..1 位置换成百分比。轨上的块都是斜切平行四边形（`--shear-skew`）。
  // UR 与平均偏差只在这里出一份（原先「更多统计」抽屉里还有一份同样的读数，抽屉拿掉后以这里为准）；平均偏差读数是带早 / 晚字样的两位小数（`formatOffset`）。
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import type { GaugeModel } from './deviationGauge.ts'
  // #160: arcade runs name the window after their Great judgement (official runs: the official text, unchanged).
  import { gaugeLabelText, gaugeWindowText } from '../../arcade/shell/resultsArcade.ts'
  import type { PlayModeId } from '../../modes/playMode.ts'

  interface Props {
    model: GaugeModel
    /** 评级色（CSS 颜色）。 */
    colour: string
    /** #160: the play mode of the run (picks the window caption). */
    mode?: PlayModeId
  }

  let { model, colour, mode }: Props = $props()

  const signed = (ms: number, digits: number): string => `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${Math.abs(ms).toFixed(digits)}`
  /** 平均偏差的读数：负 = 早、正 = 晚，两位小数（`results-average-error`）。 */
  function formatOffset(ms: number): string {
    const rounded = Math.abs(ms).toFixed(2)
    if (ms < 0) return t(ResultsStrings.offsetEarly, { offset: rounded })
    if (ms > 0) return t(ResultsStrings.offsetLate, { offset: rounded })
    return `0.00ms`
  }
  const meanText = $derived(model.meanMs === null ? '—' : `${signed(model.meanMs, 1)}ms`)
  const meanReadout = $derived(model.meanMs === null ? '—' : formatOffset(model.meanMs))
  const urText = $derived(model.ur === null ? '—' : model.ur.toFixed(2))
  const windowText = $derived(model.windowMs === null ? null : gaugeWindowText(mode, Math.round(model.windowMs)))
  const label = $derived(
    model.hits === 0
      ? t(ResultsStrings.gaugeEmpty)
      : gaugeLabelText(mode, { ur: urText, mean: meanText, window: model.windowMs === null ? '—' : Math.round(model.windowMs) }),
  )
  function tickText(ms: number, kind: 'edge' | 'window' | 'zero'): string {
    if (kind === 'zero') return '0'
    const v = signed(ms, 0)
    if (kind === 'edge') return ms < 0 ? t(ResultsStrings.gaugeEdgeEarly, { value: v }) : t(ResultsStrings.gaugeEdgeLate, { value: v })
    return v
  }
  const pct = (x: number): string => `${x * 100}%`
</script>

<div class="gauge" data-testid="results-deviation-gauge" data-hits={model.hits} data-domain={model.domainMs} style:--gauge-colour={colour}>
  <div class="db-hd">
    <strong>{t(ResultsStrings.gaugeHeading)}</strong>
    {#if windowText !== null}<span>{windowText}</span>{/if}
  </div>
  <div class="readout">
    <span class="ur-line"><span class="ur-label">UR</span><span class="ur-value" data-testid="results-unstable-rate">{urText}</span></span>
    <span class="mean-line">{t(ResultsStrings.averageErrorAbbr)} <b data-testid="results-average-error">{meanReadout}</b></span>
  </div>
  <div class="track-wrap" role="img" aria-label={label}>
    <div class="track">
      <span class="bar bar-domain"></span>
      {#if model.windowBand}<span class="bar bar-window" style:left={pct(model.windowBand.from)} style:width={pct(model.windowBand.to - model.windowBand.from)}></span>{/if}
      {#if model.sigma2}<span class="bar bar-sigma2" style:left={pct(model.sigma2.from)} style:width={pct(model.sigma2.to - model.sigma2.from)}></span>{/if}
      {#if model.sigma}
        <span class="bar bar-sigma" data-testid="results-gauge-sigma" style:left={pct(model.sigma.from)} style:width={`max(${pct(model.sigma.to - model.sigma.from)}, 2px)`}></span>
        {#if model.sigma.clampedFrom}<span class="clamp clamp-l"></span>{/if}
        {#if model.sigma.clampedTo}<span class="clamp clamp-r"></span>{/if}
      {/if}
      {#if model.needle}
        <span class="needle" data-testid="results-gauge-needle" style:left={pct(model.needle.at)}></span>
        <span class="needle-label" class:at-start={model.needle.at < 0.08} class:at-end={model.needle.at > 0.92} style:left={pct(model.needle.at)}>{meanText}</span>
      {/if}
    </div>
    <div class="ticks" aria-hidden="true">
      {#each model.ticks as tick, i (i)}
        <span class="tick" class:tick-zero={tick.kind === 'zero'} class:tick-start={tick.at === 0} class:tick-end={tick.at === 1} style:left={pct(tick.at)}>{tickText(tick.ms, tick.kind)}</span>
      {/each}
    </div>
  </div>
</div>

<style>
  /* 长度单位 `--k`：1 个设计稿像素（1280 × 720 下）。 */
  .gauge {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 6);
    min-width: 0;
  }

  .db-hd {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: calc(var(--k) * 11);
    color: var(--ov-light2);
    font-variant-numeric: tabular-nums;
  }

  .db-hd strong {
    font-size: calc(var(--k) * 12);
    font-weight: var(--font-weight-bold);
    color: var(--ov-content1);
  }

  .readout {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: calc(var(--k) * 2) calc(var(--k) * 12);
    min-width: 0;
    /* 窄的时候（5:4 窗口里英文「Mean error 3.27 ms late」）平均偏差折到 UR 下面一行，不往外溢。 */
    flex-wrap: wrap;
  }

  .ur-line {
    display: flex;
    align-items: baseline;
    gap: calc(var(--k) * 6);
  }

  .ur-label {
    font-size: calc(var(--k) * 11);
    font-weight: var(--font-weight-semibold);
    color: var(--ov-light2);
  }

  .ur-value {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--k) * 30);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    letter-spacing: -0.02em;
    color: var(--ov-content1);
    font-variant-numeric: tabular-nums;
  }

  .mean-line {
    font-size: calc(var(--k) * 11);
    color: var(--ov-light2);
    white-space: nowrap;
  }

  .mean-line b {
    color: var(--ov-content1);
    font-weight: var(--font-weight-bold);
    font-variant-numeric: tabular-nums;
  }

  .track-wrap {
    position: relative;
    height: calc(var(--k) * 58);
    margin-inline: calc(var(--k) * 14);
  }

  /* 轨：中线在 34（设计稿 30 + 8 / 2），整条 8 高。 */
  .track {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(var(--k) * 30);
    height: calc(var(--k) * 8);
  }

  .bar {
    position: absolute;
    top: 0;
    bottom: 0;
    transform: var(--shear-skew);
  }

  .bar-domain {
    left: 0;
    right: 0;
    background: color-mix(in srgb, var(--ov-content1) 7%, transparent);
  }

  .bar-window {
    background: color-mix(in srgb, var(--ov-content1) 13%, transparent);
  }

  .bar-sigma2 {
    background: color-mix(in srgb, var(--gauge-colour) 38%, transparent);
  }

  /* ±1σ：评级色的实心块，比轨高（上下各出 5）。 */
  .bar-sigma {
    top: calc(var(--k) * -5);
    bottom: calc(var(--k) * -5);
    background: var(--gauge-colour);
  }

  /* 钉在轨端的那一端：一个评级色的小三角，朝外。 */
  .clamp {
    position: absolute;
    top: calc(var(--k) * -5);
    width: 0;
    height: 0;
    border-block: calc(var(--k) * 9) solid transparent;
  }

  .clamp-l {
    left: calc(var(--k) * -8);
    border-right: calc(var(--k) * 6) solid var(--gauge-colour);
  }

  .clamp-r {
    right: calc(var(--k) * -8);
    border-left: calc(var(--k) * 6) solid var(--gauge-colour);
  }

  .needle {
    position: absolute;
    top: calc(var(--k) * -11);
    bottom: calc(var(--k) * -11);
    width: 2px;
    margin-left: -1px;
    background: var(--ov-content1);
    transform: var(--shear-skew);
  }

  .needle-label {
    position: absolute;
    bottom: calc(100% + var(--k) * 13);
    transform: translateX(-50%);
    font-size: calc(var(--k) * 11);
    font-weight: var(--font-weight-bold);
    color: var(--ov-content1);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .needle-label.at-start {
    transform: none;
  }

  .needle-label.at-end {
    transform: translateX(-100%);
  }

  .ticks {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: calc(var(--k) * 12);
    font-size: calc(var(--k) * 9.5);
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .tick {
    position: absolute;
    bottom: 0;
    transform: translateX(-50%);
    white-space: nowrap;
  }

  .tick-start {
    transform: none;
  }

  .tick-end {
    transform: translateX(-100%);
  }

  .tick-zero {
    color: var(--ov-light2);
  }
</style>
