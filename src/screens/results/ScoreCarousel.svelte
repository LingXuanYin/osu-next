<script lang="ts">
  // #17 PR-B：右上角的本地成绩卡（取代 PR-3 的评级阶梯 + 成绩列表 `ScoreContext.svelte`）。
  // 同一张谱面（同一 md5、同一模式）的本地成绩，按名次排前三张（`carouselCards`）：本局进了前三就插在它的名次上，没进就放前两名 + 本局。
  // 每张是一条斜切窄卡（背景层斜切、文字直立），左边一道评级色的竖条、一块小评级牌（`RankPlate` 的 compact 字重）、总分与「连击 · mods · 时间」、右边准确率与和本局的分差。
  // 卡的左缘逐张右移一点（越往下越靠右，像一叠往右下错开的斜切卡）；本局那张略高、底更亮、竖条更粗。
  // 官方 V1 在成绩面板两侧排同谱面的其他成绩（`ScorePanelList.cs:25-30`），V2 还没有这一层；这一块是本仓的排法。
  // 数据与规则在 `resultsContext.ts`；这里只画。入场的透明度与位移由宿主按结算页时钟算好传进来。
  import type { ScoreRank } from '../../scoring/rank.ts'
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import { formatAccuracy } from '../../scoring/formatUtils.ts'
  import { formatShortRelativeTime } from '../../scores/scoreTimeLabel.ts'
  import { carouselCards, type ScoreContext } from './resultsContext.ts'
  import { plateTokenOf } from './rankPlate.ts'
  import type { EntryState } from './resultsEntry.ts'
  import RankPlate from './RankPlate.svelte'

  interface CurrentPlay {
    readonly rank: ScoreRank
    readonly totalScore: number
    readonly accuracy: number
    readonly highestCombo: number
    readonly mods: readonly string[]
    readonly playedAt?: number
  }

  interface Props {
    /** 同谱面的本地成绩；还没读完时为 `null`。 */
    context: ScoreContext | null
    /** 读本地成绩失败：写一句说明。 */
    loadFailed?: boolean
    current: CurrentPlay
    entry: EntryState
    /** 数字的本地化（`toLocaleString` 的 locale）。 */
    locale: string
    /** 相对时间的「现在」（epoch 毫秒）。 */
    now: number
  }

  let { context, loadFailed = false, current, entry, locale, now }: Props = $props()

  const cards = $derived(context === null ? [] : carouselCards(context))
  const standingText = $derived.by((): string => {
    if (context === null) return ''
    if (context.standing === null) return t(ResultsStrings.standingUnranked)
    return t(ResultsStrings.standing, { rank: context.standing, total: context.total + 1 })
  })

  function subLine(combo: number, mods: readonly string[], playedAt: number | undefined): string {
    const parts = [`${combo.toLocaleString(locale)}x`, mods.length > 0 ? mods.join(' ') : t(ResultsStrings.noMods)]
    if (playedAt !== undefined) parts.push(formatShortRelativeTime(playedAt, now))
    return parts.join(' · ')
  }
  /** 别的成绩与本局的分差（那条 − 本局）：带符号，0 写「=」。 */
  function deltaText(delta: number): string {
    if (delta === 0) return '='
    return `${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString(locale)}`
  }
  /** 卡的左缘：第 i 张右移（单位：设计稿像素，`--k`）。本局那张不缩进得那么多，突出一点。 */
  const indent = (i: number, isCurrent: boolean): number => (isCurrent ? 14 : 24 + i * 10)
</script>

<section
  class="carousel"
  data-testid="results-context"
  aria-label={t(ResultsStrings.carouselHeading)}
  style:opacity={entry.opacity}
  style:transform={entry.offsetX === 0 ? undefined : `translateX(calc(var(--u) * ${-entry.offsetX}))`}
>
  <header class="car-header">
    <h2 class="car-title">{t(ResultsStrings.carouselHeading)}</h2>
    {#if context !== null}<span class="car-standing" data-testid="results-standing">{standingText}</span>{/if}
  </header>
  {#if loadFailed}
    <p class="car-note" data-testid="results-history-failed">{t(ResultsStrings.historyFailed)}</p>
  {:else if context !== null}
    <ol class="cards">
      {#each cards as card, i (card.kind === 'current' ? 'current' : card.row.id)}
        {#if card.kind === 'current'}
          <li class="card is-current" data-testid="results-history-current" style:--ind={indent(i, true)} style:--card-colour={`var(${plateTokenOf(current.rank)})`}>
            <span class="card-bg" aria-hidden="true"></span>
            <span class="card-plate"><RankPlate rank={current.rank} size="compact" /></span>
            <span class="card-main">
              <span class="card-score">{current.totalScore.toLocaleString(locale)}</span>
              <span class="card-sub">{subLine(current.highestCombo, current.mods, current.playedAt)}</span>
            </span>
            <span class="card-side">
              <span class="card-acc">{formatAccuracy(current.accuracy)}</span>
              <span class="card-delta is-current">{context.personalBest && context.total > 0 ? t(ResultsStrings.newRecord) : t(ResultsStrings.thisPlay)}</span>
            </span>
          </li>
        {:else}
          <li class="card" data-testid="results-history-row" data-score-id={card.row.id} data-total-score={card.row.totalScore} style:--ind={indent(i, false)} style:--card-colour={`var(${plateTokenOf(card.row.rank)})`}>
            <span class="card-bg" aria-hidden="true"></span>
            <span class="card-plate"><RankPlate rank={card.row.rank} size="compact" /></span>
            <span class="card-main">
              <span class="card-score">{card.row.totalScore.toLocaleString(locale)}</span>
              <span class="card-sub">{subLine(card.row.highestCombo, card.row.mods, card.row.playedAt)}</span>
            </span>
            <span class="card-side">
              <span class="card-acc">{formatAccuracy(card.row.accuracy)}</span>
              <span class="card-delta">{deltaText(card.row.delta)}</span>
            </span>
          </li>
        {/if}
      {/each}
    </ol>
    {#if context.total === 0}
      <p class="car-note" data-testid="results-history-first">{t(ResultsStrings.historyFirst)}</p>
    {/if}
  {/if}
</section>

<style>
  /* 长度单位：`--k` = 1 个设计稿像素（1280 × 720 下），宿主在结算页根上算好（`Results.svelte`）。 */
  .carousel {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 6);
    text-align: left;
    will-change: opacity, transform;
  }

  .car-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 0 calc(var(--k) * 24) calc(var(--k) * 2) calc(var(--k) * 46);
    font-size: calc(var(--k) * 11.5);
    color: var(--ov-light1);
  }

  .car-title {
    margin: 0;
    font-size: inherit;
    font-weight: var(--font-weight-bold);
    color: var(--ov-content1);
  }

  .car-standing {
    font-variant-numeric: tabular-nums;
  }

  .car-note {
    margin: 0;
    padding: 0 calc(var(--k) * 24) 0 calc(var(--k) * 46);
    font-size: calc(var(--k) * 11);
    color: var(--ov-light2);
  }

  .cards {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 6);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .card {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    height: calc(var(--k) * 52);
    margin-left: calc(var(--k) * var(--ind));
    padding: 0 calc(var(--k) * 24) 0 calc(var(--k) * 22);
    display: grid;
    grid-template-columns: calc(var(--k) * 46) minmax(0, 1fr) auto;
    gap: calc(var(--k) * 10);
    align-items: center;
    font-variant-numeric: tabular-nums;
  }

  .card.is-current {
    height: calc(var(--k) * 58);
  }

  /* 斜切的底：只斜背景层，右边伸出屏幕外（卡贴右缘）。左边一道评级色竖条（不描整圈边）。 */
  .card-bg {
    position: absolute;
    inset: 0 calc(var(--k) * -36) 0 0;
    z-index: -1;
    border-radius: var(--radius-sm) 0 0 var(--radius-sm);
    border-left: calc(var(--k) * 4) solid var(--card-colour);
    background: color-mix(in srgb, var(--ov-background6) 86%, transparent);
    box-shadow: var(--shadow-md);
    transform: var(--shear-skew);
  }

  .card.is-current .card-bg {
    border-left-width: calc(var(--k) * 5);
    background: color-mix(in srgb, var(--ov-background5) 94%, transparent);
  }

  .card-plate {
    display: block;
    height: calc(var(--k) * 24);
  }

  .card-main,
  .card-side {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.15;
  }

  .card-side {
    align-items: flex-end;
  }

  .card-score {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--k) * 16);
    font-weight: var(--font-weight-bold);
    color: var(--ov-content1);
  }

  .card-sub {
    margin-top: calc(var(--k) * 1);
    font-size: calc(var(--k) * 10.5);
    color: var(--ov-light2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .card-acc {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--k) * 13);
    font-weight: var(--font-weight-bold);
    color: var(--ov-content1);
  }

  .card-delta {
    font-size: calc(var(--k) * 10.5);
    font-weight: var(--font-weight-semibold);
    color: var(--ov-light4);
    white-space: nowrap;
  }

  .card-delta.is-current {
    color: var(--card-colour);
  }
</style>
