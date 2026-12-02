<script lang="ts">
  // #17 PR-3：成绩卡下面的上下文：评级阶梯，和同一张谱面的其他本地成绩。
  //
  // 官方 V1 的结算页在成绩面板两侧排同一谱面的其他成绩，是收起状态的小面板（`ScorePanelList.cs:25-30`、`ScorePanel.cs:31-36`，`pinned-b11b274d`）；
  // V2（`latest-20261126`）还没接入游戏，没有这一层。V2 的版式是左列自上而下排斜切面板，所以这里不照 130 × 385 的竖卡，而是排成与统计格同一语言的斜切窄条：
  // 左缘沿同一条斜线（`OsuGame.SHEAR` 0.2，每一条比上一条左移 0.2 × 条距），底色取本页统计格同一个令牌，只在背景层斜切，文字不斜。
  // 阶梯是本仓补的（官方没有；方案 2.6）：六格 D C B A S SS，够到的亮（评级色描边与淡底）、更高的暗，当前这一级加辉光，右边一行字写离下一级还差多少。
  // 数据与规则在 `resultsContext.ts`；这里只画。入场的透明度与位移由宿主按结算页时钟算好传进来（只动 `opacity` / `transform`）。
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import { formatAccuracy } from '../../scoring/formatUtils.ts'
  import { formatShortRelativeTime } from '../../scores/scoreTimeLabel.ts'
  import { onMount } from 'svelte'
  import { historyRowsFit, type RankLadder, type ScoreContext } from './resultsContext.ts'
  import type { EntryState } from './resultsEntry.ts'

  interface Props {
    ladder: RankLadder
    /** 同谱面的本地成绩；还没读完时为 `null`。 */
    context: ScoreContext | null
    /** 读本地成绩失败：列表处写一句说明，阶梯照常。 */
    loadFailed?: boolean
    /** 画不画「同谱面的其他成绩」：autoplay 的局不存档，写「第一条本地成绩」不对，整块隐藏（阶梯照常）。 */
    showHistory?: boolean
    entry: EntryState
    /** 数字的本地化（`toLocaleString` 的 locale）。 */
    locale: string
    /** 相对时间的「现在」（epoch 毫秒）。 */
    now: number
  }

  let { ladder, context, loadFailed = false, showHistory = true, entry, locale, now }: Props = $props()

  /** 一级都没够到（失败的局，评级 F）：阶梯整个暗着，下一级处写说明。 */
  const failed = $derived(!ladder.steps.some((s) => s.reached))

  const ladderLabel = $derived(
    t(ResultsStrings.ladderLabel, {
      parts: ladder.steps.map((s) => t(s.reached ? ResultsStrings.ladderReached : ResultsStrings.ladderNotReached, { grade: s.letter })).join(t(ResultsStrings.listSeparator)),
    }),
  )
  const nextText = $derived.by((): string => {
    if (failed) return t(ResultsStrings.ladderFailed)
    const next = ladder.next
    if (next === null) return t(ResultsStrings.ladderTop)
    if (next.reason === 'misses') return t(ResultsStrings.ladderNextMisses, { grade: next.letter })
    return t(ResultsStrings.ladderNextAccuracy, { grade: next.letter, percent: (next.needPercent ?? 0).toFixed(2) })
  })

  // 放得下几条：滚动区里这一块下面还剩多少高，就放几条（`historyRowsFit`）。结算页的滚动区不该因为这一块出滚动条：
  // 统计格行数多的模式（mania 有两行基础判定）占去大半，放不下就只留阶梯。尺寸变了、字体到了、卡片变高了都重量。
  let rootEl = $state<HTMLElement | undefined>()
  let roomUnits = $state(Number.POSITIVE_INFINITY)
  const shown = $derived(context === null ? [] : context.rows.slice(0, historyRowsFit(roomUnits, context.total)))
  function measure(): void {
    const el = rootEl
    const scroll = el?.parentElement
    if (!el || !scroll) return
    const unit = parseFloat(getComputedStyle(el).getPropertyValue('--u')) || 1
    const pad = parseFloat(getComputedStyle(scroll).paddingBottom) || 0
    roomUnits = (scroll.clientHeight - el.offsetTop - pad) / unit
  }
  onMount(() => {
    measure()
    const observer = new ResizeObserver(measure)
    if (rootEl?.parentElement) observer.observe(rootEl.parentElement)
    if (rootEl?.previousElementSibling) observer.observe(rootEl.previousElementSibling)
    void document.fonts?.ready.then(measure)
    return () => observer.disconnect()
  })

  /** 与本局的分差：带符号的整数，0 不写。 */
  function deltaText(delta: number): string {
    if (delta === 0) return '='
    return `${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString(locale)}`
  }
  /** 条的左移：每往下一条（条距 34 单位）左移 0.2 × 条距，左缘落在同一条斜线上。 */
  const rowShift = (i: number): string => `translateX(calc(var(--u) * ${-6.8 * i}))`
</script>

<section
  class="context"
  data-testid="results-context"
  bind:this={rootEl}
  style:opacity={entry.opacity}
  style:transform={entry.offsetX === 0 ? undefined : `translateX(calc(var(--u) * ${entry.offsetX}))`}
>
  <div class="ladder" data-testid="results-ladder">
    <div class="ladder-steps" role="img" aria-label={ladderLabel}>
      {#each ladder.steps as step (step.letter)}
        <span
          class="step"
          class:is-reached={step.reached}
          class:is-current={step.current}
          data-step={step.letter}
          data-reached={step.reached}
          style:--step-colour={`var(${step.cssVar})`}
        >
          <span class="step-bg" aria-hidden="true"></span>
          <span class="step-letter" aria-hidden="true">{step.letter}</span>
        </span>
      {/each}
    </div>
    <p class="ladder-next" data-testid="results-ladder-next" data-reason={failed ? 'failed' : (ladder.next?.reason ?? 'top')}>{nextText}</p>
  </div>

  {#if showHistory && (loadFailed || context === null || shown.length > 0 || context.rows.length === 0)}
  <div class="history" data-testid="results-history">
    <h2 class="history-heading">{t(ResultsStrings.historyHeading)}</h2>
    {#if loadFailed}
      <p class="history-note" data-testid="results-history-failed">{t(ResultsStrings.historyFailed)}</p>
    {:else if context !== null}
      {#if context.rows.length === 0}
        <p class="history-note" data-testid="results-history-first">{t(ResultsStrings.historyFirst)}</p>
      {:else}
        <ol class="history-rows">
          {#each shown as row, i (row.id)}
            <li class="row" data-testid="results-history-row" data-score-id={row.id} data-total-score={row.totalScore} style:transform={rowShift(i)}>
              <span class="row-bg" aria-hidden="true"></span>
              <span class="row-rank" data-rank-letter={row.letter} style:--row-colour={`var(${row.cssVar})`}>{row.letter}</span>
              <span class="row-score">{row.totalScore.toLocaleString(locale)}</span>
              <span class="row-accuracy">{formatAccuracy(row.accuracy)}</span>
              <span class="row-delta" class:is-higher={row.delta > 0} class:is-lower={row.delta < 0}>{deltaText(row.delta)}</span>
              <span class="row-date">{formatShortRelativeTime(row.playedAt, now)}</span>
            </li>
          {/each}
        </ol>
        {#if context.total > shown.length}
          <p class="history-more">{t(ResultsStrings.historyMore, { count: context.total - shown.length })}</p>
        {/if}
      {/if}
    {/if}
  </div>
  {/if}
</section>

<style>
  /* 在成绩卡（统计格）下面，同一条左内距（20）、同一个宽（600）；入场时逐帧改不透明度与位移，自成一层。 */
  .context {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    width: calc(var(--u) * 600);
    margin: calc(var(--u) * 14) 0 0 calc(var(--u) * 20);
    text-align: left;
    color: var(--ov-content1);
    will-change: opacity, transform;
  }

  /* ---- 评级阶梯 ---- */
  .ladder {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 14);
    margin-left: calc(var(--u) * -4);
  }

  .ladder-steps {
    display: flex;
    flex: none;
    gap: calc(var(--u) * 5);
  }

  .step {
    position: relative;
    z-index: 0;
    display: grid;
    place-items: center;
    width: calc(var(--u) * 42);
    height: calc(var(--u) * 32);
  }

  /* 只有背景层斜切（同统计格，`OsuGame.SHEAR` 0.2，圆角 5）；文字不斜。 */
  .step-bg,
  .row-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: calc(var(--u) * 5);
    background: color-mix(in srgb, var(--ov-background5) 70%, transparent);
    transform: skewX(-11.3099deg);
    transform-origin: 0 100%;
  }

  .step-letter {
    font-family: var(--font-family-display);
    font-size: calc(var(--u) * 18);
    font-weight: var(--font-weight-bold);
    line-height: 1;
    color: var(--ov-content2);
    opacity: 0.45;
  }

  .step.is-reached .step-bg {
    background: color-mix(in srgb, var(--step-colour) 24%, var(--ov-background5));
    box-shadow: inset 0 0 0 calc(var(--u) * 1.5) color-mix(in srgb, var(--step-colour) 75%, transparent);
  }

  .step.is-reached .step-letter {
    color: var(--step-colour);
    opacity: 1;
  }

  /* 当前这一级：描边更亮，外面一圈评级色的光。 */
  .step.is-current .step-bg {
    background: color-mix(in srgb, var(--step-colour) 38%, var(--ov-background5));
    box-shadow:
      inset 0 0 0 calc(var(--u) * 2) var(--step-colour),
      0 0 calc(var(--u) * 10) color-mix(in srgb, var(--step-colour) 55%, transparent);
  }

  .ladder-next {
    margin: 0;
    min-width: 0;
    font-size: calc(var(--u) * 15);
    line-height: 1.2;
    color: var(--ov-content2);
  }

  /* ---- 同谱面的其他成绩 ---- */
  .history {
    margin-top: calc(var(--u) * 12);
  }

  .history-heading {
    margin: 0 0 calc(var(--u) * 6);
    font-size: calc(var(--u) * 13);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ov-content2);
  }

  .history-rows {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    position: relative;
    z-index: 0;
    display: grid;
    grid-template-columns: calc(var(--u) * 44) minmax(0, 1fr) calc(var(--u) * 78) calc(var(--u) * 92) calc(var(--u) * 58);
    align-items: center;
    height: calc(var(--u) * 30);
    padding: 0 calc(var(--u) * 12) 0 calc(var(--u) * 14);
    font-size: calc(var(--u) * 14);
    white-space: nowrap;
  }

  .row-rank {
    font-family: var(--font-family-display);
    font-size: calc(var(--u) * 18);
    font-weight: var(--font-weight-bold);
    color: var(--row-colour);
  }

  .row-score {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--u) * 20);
    font-weight: var(--font-weight-display);
    color: var(--ov-content1);
  }

  .row-accuracy {
    color: var(--ov-content2);
  }

  .row-delta {
    color: var(--ov-content2);
    text-align: right;
  }

  .row-delta.is-higher {
    color: var(--danger);
  }

  .row-date {
    text-align: right;
    font-size: calc(var(--u) * 12);
    color: var(--ov-content2);
  }

  .history-note,
  .history-more {
    margin: calc(var(--u) * 4) 0 0;
    font-size: calc(var(--u) * 13);
    color: var(--ov-content2);
  }
</style>
