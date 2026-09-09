<script lang="ts">
  // 结算页：展示这一局的评级与数字。热力图/回放驱动的详情属于 30/31 号票，本票只保证"结束后
  // 看到结算页的评级与数字"这条链路走通（票面原话）。
  import type { ModeRulesetScoreState } from '../modes/types.ts'
  import { ScoreRank } from '../scoring/rank.ts'

  interface Props {
    state: ModeRulesetScoreState
    onBack: () => void
  }
  let { state, onBack }: Props = $props()

  // F（失败）是结算呈现层的职责，不是 ScoreProcessor 自己的评级（见 src/scoring/rank.ts 头注释）：
  // `getRank()` 只在非失败态下有意义，失败时无条件显示 F，不看准确率算出的字母。
  const rankLabel = $derived(state.hasFailed ? 'F' : rankToLabel(state.rank))

  function rankToLabel(rank: ScoreRank): string {
    switch (rank) {
      case ScoreRank.X:
        return 'SS'
      case ScoreRank.SH:
        return 'SSH'
      case ScoreRank.S:
        return 'S'
      case ScoreRank.A:
        return 'A'
      case ScoreRank.B:
        return 'B'
      case ScoreRank.C:
        return 'C'
      case ScoreRank.D:
        return 'D'
      default:
        return 'F'
    }
  }
</script>

<main data-testid="results">
  <h1>结算</h1>
  <div class="rank" data-testid="results-rank">{rankLabel}</div>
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
  <button type="button" data-testid="results-back" onclick={onBack}>返回选歌</button>
</main>

<style>
  main {
    max-width: 480px;
    margin: 0 auto;
    padding: 3rem 2rem;
    text-align: center;
  }

  .rank {
    font-size: 4rem;
    font-weight: 800;
    margin: 1rem 0 2rem;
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

  button {
    padding: 0.6rem 1.5rem;
    border-radius: 6px;
    border: 1px solid var(--border-default, #444);
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
</style>
