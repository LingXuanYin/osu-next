<script lang="ts">
  // 05b 号票：主菜单目的地按钮（官方 `osu.Game/Screens/Menu/MainMenuButton.cs` + `ButtonArea.cs`
  // 的结构等价物）——斜切楔形，闲置态宽度收到 0，展开态撑到 `ButtonSystem.BUTTON_WIDTH`。
  // 版式取自 `design/screen-main-menu.html` 的 `.mm-button` 一节（该稿已把官方常量与像素/色值
  // 自绘边界梳理清楚，这里按它落地成真实组件）。本项目只剩两个目的地按钮（设置/开始游玩），
  // 见 05 号票面末尾"按钮只有 2 个"的记录与 `.scratch/rebuild/issues/05b-main-menu-screen.md`。
  interface Props {
    role: 'settings' | 'play'
    label: string
    /** 展开态才可交互；闲置态宽度收到 0、`tabindex=-1`（键盘导航只在展开态的两个按钮之间移动，
     *  见 `MainMenu.svelte` 的 `nextButtonIndex`）。 */
    expanded: boolean
    onActivate: () => void
    /** 用回调而不是 `bind:this` 转发 DOM 节点——父组件需要把两个按钮的引用收进一个数组做方向键
     *  导航，`null` 代表组件即将卸载（清理引用）。 */
    bindEl?: (el: HTMLButtonElement | null) => void
  }
  let { role, label, expanded, onActivate, bindEl }: Props = $props()

  function refAction(node: HTMLButtonElement): { destroy(): void } {
    bindEl?.(node)
    return {
      destroy(): void {
        bindEl?.(null)
      },
    }
  }
</script>

<button
  type="button"
  class="mm-button"
  class:is-expanded={expanded}
  data-role={role}
  data-testid="menu-button-{role}"
  tabindex={expanded ? 0 : -1}
  onclick={onActivate}
  aria-label={label}
  use:refAction
>
  <span class="mm-button-fill" aria-hidden="true"></span>
  <span class="mm-button-label">
    <span class="mm-button-icon" aria-hidden="true">{role === 'play' ? '▶' : '⚙'}</span>
    <span class="mm-button-text">{label}</span>
  </span>
</button>

<style>
  /* 官方 `ButtonArea.BUTTON_AREA_HEIGHT`（高）与 `ButtonSystem.BUTTON_WIDTH`（展开宽），逐字。 */
  .mm-button {
    flex: none;
    position: relative;
    isolation: isolate;
    overflow: hidden;
    height: 100px;
    width: 0;
    z-index: 1;
    cursor: pointer;
    border: none;
    padding: 0;
    transition:
      width var(--duration-menu-expand) var(--ease-out-expo),
      margin var(--duration-menu-expand) var(--ease-out-expo);
  }
  .mm-button.is-expanded {
    width: 140px;
  }
  /* 官方 `WEDGE_WIDTH=20` 的负向重叠（`Flow.Spacing=(-WEDGE_WIDTH,0)`），让相邻楔形互相咬合。 */
  .mm-button.is-expanded[data-role='settings'] {
    margin-right: -20px;
  }
  .mm-button.is-expanded[data-role='play'] {
    margin-left: -20px;
  }

  .mm-button-fill {
    position: absolute;
    inset: 0;
    z-index: -1;
    transform: skewX(calc(var(--shear-angle) * -1));
    transform-origin: center;
  }
  .mm-button[data-role='play'] .mm-button-fill {
    background: linear-gradient(180deg, hsl(var(--accent-h) 78% 72%), var(--accent) 45%, var(--accent-strong));
    box-shadow: var(--shadow-inset-highlight), 0 8px 24px hsl(var(--accent-h) 70% 50% / 0.28);
  }
  .mm-button[data-role='settings'] .mm-button-fill {
    background: linear-gradient(180deg, var(--surface-5), var(--surface-3) 55%, var(--surface-2));
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-inset-highlight), 0 8px 24px hsl(245 20% 75% / 0.16);
  }
  .mm-button:hover .mm-button-fill {
    filter: brightness(1.12);
  }
  .mm-button:active .mm-button-fill {
    filter: brightness(0.92);
  }

  .mm-button-label {
    position: relative;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3xs);
    white-space: nowrap;
    opacity: 0;
    transition: opacity calc(var(--duration-menu-expand) * 0.6) linear;
    pointer-events: none;
  }
  .mm-button.is-expanded .mm-button-label {
    opacity: 1;
    transition-delay: calc(var(--duration-menu-expand) * 0.3);
  }

  .mm-button-icon {
    font-size: 1.5rem;
    line-height: 1;
  }
  .mm-button-text {
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-semibold);
    color: var(--surface-1);
  }
  .mm-button[data-role='settings'] .mm-button-text {
    color: var(--text-primary);
  }
</style>
