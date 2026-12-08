<script lang="ts">
  // #87 PR-C「巡航记录」抽屉（键 H）：漫游历史（最近 200 条，新的在前，`roam/history.ts`）。库里或漫游缓存里还有的「再玩一次」（同一条开局路径，直接进过渡屏），
  // 在缓存里的另有「保存到曲库」，已在曲库的标「已在曲库」；两边都已经没有的「重新下载并保存」（来源 `roam`，进缓存后搬进库）。官方没有漫游，有意偏离官方，见 #87。
  import { roamSaveStateOf } from './roamStageModel.ts'
  import { t } from '../../i18n/index.ts'
  import { RoamStrings } from '../../i18n/strings/roam.ts'
  import type { RoamHistoryEntry } from '../../roam/history.ts'
  import { formatStarRating } from '../songSelectStarRating.ts'
  import { formatAccuracy } from '../../scoring/formatUtils.ts'
  import RoamDrawer from './RoamDrawer.svelte'

  interface Props {
    entries: readonly RoamHistoryEntry[]
    localIds: ReadonlySet<number>
    /** 漫游缓存里的在线集合号与在搬的集合（#87）。 */
    cacheIds: ReadonlySet<number>
    savingIds: ReadonlySet<number>
    onReplay: (entry: RoamHistoryEntry) => void
    onSave: (entry: RoamHistoryEntry) => void
    onRedownload: (entry: RoamHistoryEntry) => void
    onClose: () => void
    /** #192 U2：竖屏底部抽屉开没开（宿主关上之后还留着它一会儿，收起动画走完），见 `RoamDrawer.svelte`。缺省开。 */
    open?: boolean
  }
  let { entries, localIds, cacheIds, savingIds, onReplay, onSave, onRedownload, onClose, open = true }: Props = $props()

  const OUTCOME_TEXT: Record<RoamHistoryEntry['outcome'], () => string> = {
    played: () => t(RoamStrings.historyPlayed),
    skipped: () => t(RoamStrings.historySkipped),
    listened: () => t(RoamStrings.historyListened),
    recommended: () => t(RoamStrings.historyRecommended),
    // #87 D5：电台自动接过手的一局（不入库）：混合局后面跟着手打段。
    assisted: () => t(RoamStrings.historyAssisted),
    auto: () => t(RoamStrings.historyAuto),
  }
  const outcomeText = (e: RoamHistoryEntry): string => OUTCOME_TEXT[e.outcome]()
  const assistText = (e: RoamHistoryEntry): string | null =>
    e.outcome === 'assisted' && e.assist ? t(RoamStrings.historyAssist, { human: e.assist.humanJudged, total: e.assist.total, accuracy: formatAccuracy(e.assist.humanAccuracy) }) : null
</script>

<RoamDrawer title={t(RoamStrings.tripLog)} testid="roam-history" {onClose} {open}>
  {#if entries.length === 0}
    <p class="rh-empty">{t(RoamStrings.historyEmpty)}</p>
  {:else}
    <ol class="rh-list">
      {#each entries as e (e.id + e.at)}
        {@const save = roamSaveStateOf(e.setId, localIds, cacheIds, savingIds.has(e.setId))}
        {@const assist = assistText(e)}
        <li class="rh-row" data-testid="roam-history-row" data-outcome={e.outcome}>
          <span class="rh-outcome" data-outcome={e.outcome}>{outcomeText(e)}{#if assist !== null}<span class="rh-assist" data-testid="roam-history-assist">{assist}</span>{/if}</span>
          <span class="rh-title" title="{e.artist} - {e.title} [{e.version}]">{e.title}</span>
          <span class="rh-meta">{e.version} · ★ {formatStarRating(e.stars)}{#if e.mods && e.mods.length > 0} · {e.mods.join(' ')}{/if}</span>
          <span class="rh-actions">
            {#if save === 'none'}
              <button type="button" class="rh-action" onclick={() => onRedownload(e)} data-testid="roam-history-redownload">{t(RoamStrings.historyRedownloadSave)}</button>
            {:else}
              <button type="button" class="rh-action" onclick={() => onReplay(e)} data-testid="roam-history-replay">{t(RoamStrings.historyReplay)}</button>
              {#if save === 'already'}
                <span class="rh-state" data-testid="roam-history-in-library">{t(RoamStrings.inLibrary)}</span>
              {:else}
                <button type="button" class="rh-action" disabled={save === 'saving'} onclick={() => onSave(e)} data-testid="roam-history-save" data-state={save}>{save === 'saving' ? t(RoamStrings.saving) : t(RoamStrings.saveToLibrary)}</button>
              {/if}
            {/if}
          </span>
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

  /* #87 D5：混合局的手打段，跟在「电台辅助」后面，次一级的字色。 */
  .rh-assist {
    margin-left: calc(var(--ss-u) * 8);
    color: var(--text-secondary);
    font-weight: var(--font-weight-medium);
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

  .rh-actions {
    grid-area: action;
    align-self: center;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: calc(var(--ss-u) * 6);
  }

  .rh-state {
    padding: calc(var(--ss-u) * 4) 0;
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 12.5);
    font-weight: var(--font-weight-semibold);
  }

  .rh-action {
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

  .rh-action:hover:not(:disabled) {
    color: var(--text-primary);
    border-bottom-color: var(--accent);
  }

  .rh-action:disabled {
    color: var(--text-muted);
    cursor: default;
  }

  /* #192 U2：竖屏底部抽屉（`RoamDrawer.svelte` 的 `.rs-sheet`）里记录的动作是带下划线的文字钮：点击热区（`::after`）向外扩到 44 × 44，版面不变。 */
  :global(.rs-sheet) .rh-action {
    position: relative;
  }
  :global(.rs-sheet) .rh-action::after {
    content: '';
    position: absolute;
    top: min(0px, calc((100% - 44px) / 2));
    bottom: min(0px, calc((100% - 44px) / 2));
    left: min(0px, calc((100% - 44px) / 2));
    right: min(0px, calc((100% - 44px) / 2));
  }
</style>
