<script lang="ts">
  // #17 PR-B：总分下面的个人最佳增量条（V8「PB gain bar」）。一条 7 高的斜切细轨，尺子按满分（`personalBestBar.ts`）：
  //   刷新最佳：淡色底段到原最佳，评级色一段从原最佳到本局，白针标在原最佳处；没超过：淡色底段到本局，白针在原最佳处（在右边）；
  //   第一条成绩：整段评级色，没有针；失败、不知道：只画淡色的本局。
  // 下面一行：左边原最佳的分数，右边状态（评级色粗体）。个人最佳（刷新或第一条）时右边的字就是 `results-personal-best`（PR-3 的角标换成这一行）。
  import { t } from '../../i18n/index.ts'
  import { ResultsStrings } from '../../i18n/strings/results.ts'
  import type { PbBar } from './personalBestBar.ts'

  interface Props {
    bar: PbBar
    /** 评级色（CSS 颜色）。 */
    colour: string
    locale: string
  }

  let { bar, colour, locale }: Props = $props()

  const fmt = (n: number): string => n.toLocaleString(locale)
  const stateText = $derived.by((): string => {
    switch (bar.state) {
      case 'new-best':
        return t(ResultsStrings.pbGain, { delta: fmt(bar.delta ?? 0) })
      case 'equal':
        return t(ResultsStrings.pbEqual)
      case 'below':
        return t(ResultsStrings.pbBelow, { delta: `−${fmt(Math.abs(bar.delta ?? 0))}` })
      case 'first':
        return t(ResultsStrings.pbFirst)
      case 'failed':
        return t(ResultsStrings.pbFailed)
      default:
        return ''
    }
  })
  const isBest = $derived(bar.state === 'new-best' || bar.state === 'first')
  const pct = (x: number): string => `${x * 100}%`
  /** 淡色底段的终点、评级色段的起止。 */
  const baseTo = $derived(bar.state === 'new-best' ? (bar.bestAt ?? 0) : bar.state === 'first' ? 0 : bar.currentAt)
  const gain = $derived(bar.state === 'new-best' ? { from: bar.bestAt ?? 0, to: bar.currentAt } : bar.state === 'first' ? { from: 0, to: bar.currentAt } : null)
  const pinAt = $derived(bar.state === 'new-best' || bar.state === 'below' || bar.state === 'equal' ? bar.bestAt : null)
</script>

<div class="pb" data-testid="results-pb-bar" data-state={bar.state} style:--pb-colour={colour}>
  <div class="pb-track" aria-hidden="true">
    {#if baseTo > 0}<span class="pb-base" style:width={pct(baseTo)}></span>{/if}
    {#if gain !== null && gain.to > gain.from}<span class="pb-gain" style:left={pct(gain.from)} style:width={pct(gain.to - gain.from)}></span>{/if}
    {#if pinAt !== null}<span class="pb-pin" style:left={pct(pinAt)}></span>{/if}
  </div>
  <div class="pb-meta">
    <span>{#if bar.previousBest !== null}{t(ResultsStrings.pbPrevious, { score: fmt(bar.previousBest) })}{/if}</span>
    {#if stateText !== ''}
      <b class:is-best={isBest} data-testid={isBest ? 'results-personal-best' : undefined}>{stateText}</b>
    {/if}
  </div>
</div>

<style>
  .pb {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 5);
    max-width: calc(var(--k) * 470);
  }

  .pb-track {
    position: relative;
    height: calc(var(--k) * 7);
    border-radius: 2px;
    background: color-mix(in srgb, var(--ov-content2) 18%, transparent);
    transform: var(--shear-skew);
  }

  .pb-base,
  .pb-gain {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .pb-base {
    left: 0;
    border-radius: 2px 0 0 2px;
    background: color-mix(in srgb, var(--ov-content2) 50%, transparent);
  }

  .pb-gain {
    border-radius: 0 2px 2px 0;
    background: var(--pb-colour);
  }

  .pb-pin {
    position: absolute;
    top: calc(var(--k) * -4);
    bottom: calc(var(--k) * -4);
    width: 2px;
    margin-left: -1px;
    background: var(--ov-content1);
  }

  .pb-meta {
    display: flex;
    justify-content: space-between;
    gap: calc(var(--k) * 12);
    font-size: calc(var(--k) * 12);
    color: var(--ov-light1);
    font-variant-numeric: tabular-nums;
  }

  .pb-meta b {
    font-weight: var(--font-weight-bold);
    color: var(--ov-light2);
  }

  .pb-meta b.is-best {
    color: var(--pb-colour);
  }
</style>
