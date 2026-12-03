<script lang="ts">
  // #17 PR-B：数据带左栏下半的全曲连击条。整首歌按谱面时间铺成一条斜切的轨：连击断开处切开、标一道红线（物件 miss）或细一点的红线（tick miss 等其余断连），
  // 最长的一段用评级色，其余段是淡灰；谱面的休息段压暗一截（休息不断连）；失败的局在失败时刻收住、标一道白线，后面没打的部分画成虚线空框。
  // 上面一行：左边最大连击（计数元素带 `data-stat-index = 1`，PR-1 的滚动揭晓），右边断连 / 失败的摘要；下面一行是轨两端的歌曲时间。
  // 模型在 `comboTimeline.ts`；这里只把 0..1 位置换成百分比。
  import FixedWidthText from '../../shell/FixedWidthText.svelte'
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import { formatSongTime, type ComboTimeline } from './comboTimeline.ts'

  interface ComboStat {
    readonly value: string
    readonly finalValue: string
    readonly max?: string
    readonly dataCount: number
    readonly dataMax?: number
    readonly opacity: number
    readonly perfect: boolean
    readonly perfectOpacity?: number
  }

  interface Props {
    timeline: ComboTimeline
    /** 评级色（CSS 颜色）。 */
    colour: string
    combo: ComboStat
    /** 物件 miss 的个数（判定明细里的 Miss），摘要写它。 */
    missCount: number
    /** 失败时刻（谱面时间，ms）；没失败为 `null`。 */
    failTimeMs: number | null
    /** 没有命中事件（没有回放的详情页）时不画轨，只留最大连击与摘要：空轨会被读成「全程没断」。 */
    showStrip?: boolean
  }

  let { timeline, colour, combo, missCount, failTimeMs, showStrip = true }: Props = $props()

  const missTimes = $derived(timeline.breaks.filter((b) => b.kind === 'miss' && b.timeMs !== null).map((b) => formatSongTime(b.timeMs!)))
  const summary = $derived.by((): { text: string; kind: 'clean' | 'breaks' } => {
    const parts: string[] = []
    if (missCount > 0) parts.push(t(ResultsStrings.statusMisses, { count: missCount }) + (missTimes.length > 0 && missTimes.length <= 2 ? ` @ ${missTimes.join(', ')}` : ''))
    else if (timeline.breaks.length > 0) parts.push(t(ResultsStrings.comboBreaks, { count: timeline.breaks.length }))
    if (failTimeMs !== null) parts.push(t(ResultsStrings.comboFailedAt, { time: formatSongTime(failTimeMs) }))
    if (parts.length === 0) return { text: t(ResultsStrings.comboNoBreaks), kind: 'clean' }
    return { text: parts.join(' · '), kind: 'breaks' }
  })
  const label = $derived(t(ResultsStrings.comboLabel, { parts: `${combo.finalValue}${combo.max ?? ''}, ${summary.text}` }))
  const pct = (x: number): string => `${x * 100}%`
  const last = $derived(timeline.runs.length - 1)
</script>

<div class="combo" style:--combo-colour={colour}>
  <div class="combo-hd">
    <span class="combo-stat" data-perfect={combo.perfect ? 'true' : undefined}>
      <span class="combo-caption">{t(ResultsStrings.maxCombo)}</span>
      <span class="stat-value" data-testid="results-max-combo" data-count={combo.dataCount} data-max={combo.dataMax} data-stat-index={1} role="img" aria-label={`${combo.finalValue}${combo.max ?? ''}`} style:opacity={combo.opacity}
        ><span aria-hidden="true"><b><FixedWidthText text={combo.value} reserve={combo.finalValue} /></b>{#if combo.max !== undefined}<FixedWidthText text={combo.max} />{/if}</span></span
      >
      {#if combo.perfectOpacity !== undefined}<span class="combo-perfect" data-testid="results-max-combo-perfect" style:opacity={combo.perfectOpacity}>PERFECT</span>{/if}
    </span>
    <span class="combo-summary" class:is-clean={summary.kind === 'clean'} data-testid="results-combo-summary">{summary.text}</span>
  </div>
  {#if showStrip}
  <div class="strip" role="img" aria-label={label} data-testid="results-combo-strip" data-time-based={timeline.timeBased} data-fail-at={timeline.failAt ?? undefined}>
    {#each timeline.pauses as pause, i (i)}
      <span class="pause" style:left={pct(pause.from)} style:width={pct(pause.to - pause.from)}></span>
    {/each}
    {#if timeline.failAt !== null && timeline.failAt < 1}
      <span class="rest" style:left={`calc(${pct(timeline.failAt)} + var(--k) * 4)`}></span>
    {/if}
    {#each timeline.runs as run, i (i)}
      <span
        class="run"
        class:is-best={run.best}
        data-combo={run.combo}
        style:left={i > 0 ? `calc(${pct(run.from)} + var(--k) * 3.5)` : pct(run.from)}
        style:right={i < last || timeline.failAt !== null ? `calc(${pct(1 - run.to)} + var(--k) * 3.5)` : pct(1 - run.to)}
      ></span>
    {/each}
    {#each timeline.breaks as mark, i (i)}
      <span class="mark" class:is-tick={mark.kind === 'tick'} style:left={pct(mark.at)}></span>
    {/each}
    {#if timeline.failAt !== null}<span class="mark is-fail" style:left={pct(timeline.failAt)}></span>{/if}
  </div>
  {#if timeline.timeBased && timeline.startMs !== null && timeline.endMs !== null}
    <div class="combo-ft" aria-hidden="true"><span>{formatSongTime(timeline.startMs)}</span><span>{formatSongTime(timeline.endMs)}</span></div>
  {/if}
  {/if}
</div>

<style>
  .combo {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 5);
    min-width: 0;
  }

  .combo-hd {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: calc(var(--k) * 10);
    font-size: calc(var(--k) * 10.5);
    color: var(--ov-light3);
    font-variant-numeric: tabular-nums;
  }

  .combo-stat {
    display: inline-flex;
    align-items: baseline;
    gap: calc(var(--k) * 6);
  }

  .stat-value {
    font-family: var(--font-family-numeric);
    color: var(--ov-light2);
  }

  .stat-value b {
    font-weight: var(--font-weight-bold);
    color: var(--combo-colour);
  }

  .combo-perfect {
    font-size: calc(var(--k) * 10);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.06em;
    color: var(--perfect-gradient-top);
  }

  .combo-summary {
    font-weight: var(--font-weight-bold);
    color: var(--judgement-miss);
    white-space: nowrap;
  }

  .combo-summary.is-clean {
    color: var(--combo-colour);
  }

  .strip {
    position: relative;
    height: calc(var(--k) * 7);
    margin-right: calc(var(--k) * 2);
  }

  .run,
  .pause,
  .rest,
  .mark {
    position: absolute;
    top: 0;
    bottom: 0;
    transform: var(--shear-skew);
  }

  .run {
    background: color-mix(in srgb, var(--ov-content2) 34%, transparent);
  }

  .run.is-best {
    background: var(--combo-colour);
  }

  /* 休息段：比底更暗一截，衬在段的后面。 */
  .pause {
    top: calc(var(--k) * -2);
    bottom: calc(var(--k) * -2);
    background: color-mix(in srgb, var(--ov-background6) 60%, transparent);
  }

  /* 失败之后没打的部分：虚线空框。 */
  .rest {
    right: 0;
    border: 1px dashed color-mix(in srgb, var(--ov-content2) 22%, transparent);
  }

  .mark {
    top: calc(var(--k) * -3);
    bottom: calc(var(--k) * -3);
    width: calc(var(--k) * 2);
    margin-left: calc(var(--k) * -1);
    background: var(--judgement-miss);
  }

  .mark.is-tick {
    top: calc(var(--k) * -1);
    bottom: calc(var(--k) * -1);
    width: 1px;
    margin-left: -0.5px;
  }

  .mark.is-fail {
    background: var(--ov-content1);
  }

  .combo-ft {
    display: flex;
    justify-content: space-between;
    font-size: calc(var(--k) * 9.5);
    color: var(--ov-light4);
    font-variant-numeric: tabular-nums;
  }
</style>
