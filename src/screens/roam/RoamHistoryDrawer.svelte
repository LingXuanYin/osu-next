<script lang="ts">
  // #87 PR-C「巡航记录」抽屉（键 H）：漫游历史（最近 200 条，新的在前，`roam/history.ts`）。库里还有的「再玩一次」（同一条开局路径，直接进过渡屏），
  // 库里已经没有的「重新下载」（来源 `roam`）。官方没有漫游，有意偏离官方，见 #87。
  import { t } from '../../i18n/index.ts'
  import { RoamStrings } from '../../i18n/strings/roam.ts'
  import type { RoamHistoryEntry } from '../../roam/history.ts'
  import { formatStarRating } from '../songSelectStarRating.ts'
  import RoamDrawer from './RoamDrawer.svelte'

  interface Props {
    entries: readonly RoamHistoryEntry[]
    localIds: ReadonlySet<number>
    onReplay: (entry: RoamHistoryEntry) => void
    onRedownload: (entry: RoamHistoryEntry) => void
    onClose: () => void
  }
  let { entries, localIds, onReplay, onRedownload, onClose }: Props = $props()

  const outcomeText = (e: RoamHistoryEntry): string =>
    e.outcome === 'played' ? t(RoamStrings.historyPlayed) : e.outcome === 'skipped' ? t(RoamStrings.historySkipped) : t(RoamStrings.historyRecommended)
</script>

<RoamDrawer title={t(RoamStrings.tripLog)} testid="roam-history" {onClose}>
  {#if entries.length === 0}
    <p class="rh-empty">{t(RoamStrings.historyEmpty)}</p>
  {:else}
    <ol class="rh-list">
      {#each entries as e (e.id + e.at)}
        <li class="rh-row" data-testid="roam-history-row" data-outcome={e.outcome}>
          <span class="rh-outcome" data-outcome={e.outcome}>{outcomeText(e)}</span>
          <span class="rh-title" title="{e.artist} - {e.title} [{e.version}]">{e.title}</span>
          <span class="rh-meta">{e.version} · ★ {formatStarRating(e.stars)}{#if e.mods && e.mods.length > 0} · {e.mods.join(' ')}{/if}</span>
          {#if localIds.has(e.setId)}
            <button type="button" class="rh-action" onclick={() => onReplay(e)} data-testid="roam-history-replay">{t(RoamStrings.historyReplay)}</button>
          {:else}
            <button type="button" class="rh-action" onclick={() => onRedownload(e)} data-testid="roam-history-redownload">{t(RoamStrings.historyRedownload)}</button>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</RoamDrawer>

<style>
  .rh-empty {
    margin: calc(var(--ss-u) * 16) 0;
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 13);
  }

  .rh-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .rh-row {
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-areas:
      'outcome action'
      'title action'
      'meta action';
    column-gap: calc(var(--ss-u) * 10);
    padding: calc(var(--ss-u) * 10) 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  .rh-outcome {
    grid-area: outcome;
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 11);
    font-weight: var(--font-weight-semibold);
  }

  .rh-outcome[data-outcome='played'] {
    color: var(--accent-text);
  }

  .rh-title {
    grid-area: title;
    overflow: hidden;
    font-size: calc(var(--ss-u) * 14.5);
    font-weight: var(--font-weight-semibold);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rh-meta {
    grid-area: meta;
    overflow: hidden;
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 12);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rh-action {
    grid-area: action;
    align-self: center;
    padding: calc(var(--ss-u) * 4) 0;
    border: 0;
    border-bottom: 1px solid var(--border-default);
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: calc(var(--ss-u) * 12.5);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .rh-action:hover {
    color: var(--text-primary);
    border-bottom-color: var(--accent);
  }
</style>
