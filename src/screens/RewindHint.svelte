<script lang="ts">
  // #121：漫游实况局失败演出中、失败层上，顶部居中一条提示（「Backspace 回退 10 秒继续」）。游玩中不显示。
  // 与电台自动的提示条同一个样子（`RadioAutoHint.svelte`）；不接收指针、不抢焦点。官方失败是终局、没有回退，有意偏离官方，见 #121（`Player.cs:989-1025`）。
  import { fade } from 'svelte/transition'
  import { t } from '../i18n/index.ts'
  import { RoamStrings } from '../i18n/strings/roam.ts'

  let { shown }: { shown: boolean } = $props()
</script>

{#if shown}
  <div class="rewind-hint" data-testid="rewind-hint" role="status" transition:fade={{ duration: 200 }}>
    <kbd class="rewind-hint-key">Backspace</kbd>
    <span class="rewind-hint-text">{t(RoamStrings.rewindHint)}</span>
  </div>
{/if}

<style>
  /* 斜切的石墨小条（`::before` 斜底，文字直立），左缘 3 单位强调色条；尺寸用屏幕单位 `--s1`。压在失败层之上（失败层 z-index 20）。 */
  .rewind-hint {
    position: absolute;
    top: calc(var(--s1) * 14);
    left: 50%;
    z-index: 21;
    display: flex;
    align-items: baseline;
    gap: calc(var(--s1) * 8);
    transform: translateX(-50%);
    padding: calc(var(--s1) * 5) calc(var(--s1) * 16);
    pointer-events: none;
    isolation: isolate;
  }

  .rewind-hint::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--radius-xs);
    background: var(--surface-2);
    box-shadow:
      inset calc(var(--s1) * 3) 0 0 var(--accent),
      var(--shadow-sm);
    transform: var(--shear-skew);
  }

  .rewind-hint-key {
    color: var(--accent);
    font-family: inherit;
    font-size: calc(var(--s1) * 12);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.04em;
    line-height: var(--line-height-tight);
    text-transform: uppercase;
  }

  .rewind-hint-text {
    color: var(--text-primary);
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-tight);
    white-space: nowrap;
  }
</style>
