<script lang="ts">
  // #87：电台自动在打的时候，游玩区顶部居中一条很轻的提示（「AUTO · 按击打键接手」）。出现时全亮，两秒后退到 40 %，交回真人时淡出。
  // 不接收指针（`pointer-events: none`），不挡游玩区；官方没有电台，有意偏离官方，见 #87。
  import { fade } from 'svelte/transition'
  import { t } from '../i18n/index.ts'
  import { RoamStrings } from '../i18n/strings/roam.ts'

  let { shown }: { shown: boolean } = $props()
</script>

{#if shown}
  <div class="radio-auto-hint" data-testid="radio-auto-hint" role="status" transition:fade={{ duration: 200 }}>
    <span class="radio-auto-hint-text">{t(RoamStrings.radioAutoHint)}</span>
  </div>
{/if}

<style>
  /* 斜切的石墨小条（`::before` 斜底，文字直立），左缘 3 单位强调色条；尺寸用屏幕单位 `--s1`，与暂停菜单页脚同一个量。 */
  .radio-auto-hint {
    position: absolute;
    top: calc(var(--s1) * 14);
    left: 50%;
    z-index: 9;
    transform: translateX(-50%);
    padding: calc(var(--s1) * 5) calc(var(--s1) * 16);
    pointer-events: none;
    isolation: isolate;
    animation: radio-auto-hint-settle 1000ms var(--ease-out-quint) 2000ms forwards;
  }

  .radio-auto-hint::before {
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

  .radio-auto-hint-text {
    color: var(--text-primary);
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-tight);
    white-space: nowrap;
  }

  @keyframes radio-auto-hint-settle {
    to {
      opacity: 0.4;
    }
  }
</style>
