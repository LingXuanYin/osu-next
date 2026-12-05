<script lang="ts">
  // #87 PR-C 漫游台右侧的 360 单位抽屉外壳（调谐、巡航记录、Mods 共用）：停在页脚之上，`--surface-1` 实底、左缘 1px `--border-default`，
  // 标题行左边是斜切色条 + 标题，右边是动作（恢复默认等）与 Esc。官方没有漫游，有意偏离官方，见 #87。
  // 度量读宿主（`RoamStage.svelte` 根节点）写的 `--ss-u` / `--ss-footer-h`（`songSelectLayout.ts` 的 `songSelectCssVars`）。
  import type { Snippet } from 'svelte'
  import { t } from '../../i18n/index.ts'
  import { RoamStrings } from '../../i18n/strings/roam.ts'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'

  interface Props {
    title: string
    testid: string
    onClose: () => void
    actions?: Snippet
    children: Snippet
    footer?: Snippet
  }
  let { title, testid, onClose, actions, children, footer }: Props = $props()
</script>

<aside class="rs-drawer" data-testid={testid} data-roam-drawer aria-label={title}>
  <header class="rs-drawer-head">
    <span class="rs-drawer-bar" aria-hidden="true"></span>
    <h2 class="rs-drawer-title">{title}</h2>
    <div class="rs-drawer-actions">
      {@render actions?.()}
      <button type="button" class="rs-drawer-close" onclick={onClose} aria-keyshortcuts="Escape" data-testid="{testid}-close" use:hoverClickSounds={{ tag: `${testid}-close` }}>{t(RoamStrings.closeDrawer)}</button>
    </div>
  </header>
  <div class="rs-drawer-body">
    {@render children()}
    <!-- 底部小字放在滚动区的末尾（不是固定栏）：固定栏会把窄高度下（1024 × 768 的 mania 调谐）的控件挤到滚动区外面去。内容不满一屏时 `margin-top: auto` 把它压到底。 -->
    {#if footer}
      <footer class="rs-drawer-foot">{@render footer()}</footer>
    {/if}
  </div>
</aside>

<style>
  .rs-drawer {
    position: absolute;
    top: var(--toolbar-height, 2.5rem);
    right: 0;
    bottom: var(--ss-footer-h);
    width: calc(var(--ss-u) * 360);
    display: flex;
    flex-direction: column;
    background: var(--surface-1);
    border-left: 1px solid var(--border-default);
    color: var(--text-primary);
    animation: rs-drawer-in 300ms var(--ease-out-quint) backwards;
  }

  @keyframes rs-drawer-in {
    from {
      translate: calc(var(--ss-u) * 40) 0;
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .rs-drawer {
      animation: none;
    }
  }

  .rs-drawer-head {
    flex: none;
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 10);
    margin: 0 calc(var(--ss-u) * 24);
    padding: calc(var(--ss-u) * 20) 0 calc(var(--ss-u) * 14);
    border-bottom: 1px solid var(--border-subtle);
  }

  .rs-drawer-bar {
    flex: none;
    width: calc(var(--ss-u) * 3.5);
    height: calc(var(--ss-u) * 18);
    background: var(--accent);
    transform: var(--shear-skew);
  }

  .rs-drawer-title {
    margin: 0;
    font-size: calc(var(--ss-u) * 21);
    font-weight: var(--font-weight-bold);
    line-height: var(--line-height-tight);
  }

  .rs-drawer-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 14);
  }

  .rs-drawer-actions :global(button),
  .rs-drawer-close {
    padding: calc(var(--ss-u) * 4) 0;
    border: 0;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: calc(var(--ss-u) * 14);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .rs-drawer-actions :global(button:hover),
  .rs-drawer-close:hover {
    color: var(--text-primary);
  }

  .rs-drawer-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    /* 底部留 28 单位：滚到底时最后一行不贴着抽屉底边。
     * #136：右下角的共享 logo 从页脚伸进抽屉底部（球顶离屏幕底 `--ss-logo-bottom + --ss-logo-d`，抽屉底离屏幕底 `--ss-footer-h`；1280 × 720 实测球顶 611、抽屉底 676，伸进 65 px ≈ 73 单位），
     * 滚到底时最后几行说明原先被球压住。底部安全留白取「伸进抽屉的那一截 + 12 单位」，至少仍是 28 单位；logo 不挪。量都来自宿主写的 `songSelectCssVars`。 */
    padding: calc(var(--ss-u) * 6) calc(var(--ss-u) * 24)
      max(calc(var(--ss-u) * 28), calc(var(--ss-logo-bottom) + var(--ss-logo-d) - var(--ss-footer-h) + var(--ss-u) * 12));
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  /* 底部小字：左对齐，右边留 150 单位（加上抽屉自身 24 单位的边距，离右缘 174 单位，在右下角 logo 的 128 单位避让区之外）。 */
  .rs-drawer-foot {
    flex: none;
    margin-top: auto;
    padding: calc(var(--ss-u) * 10) calc(var(--ss-u) * 150) 0 0;
    border-top: 1px solid var(--border-subtle);
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 12);
    line-height: var(--line-height-normal);
  }
</style>
