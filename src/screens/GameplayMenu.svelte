<script lang="ts">
  // 21b-1 号票：暂停层与失败层共用的游戏内菜单壳（官方 `GameplayMenuOverlay`，pinned-b11b274d）。
  // 只负责画：标题、按钮组、信息文字、遮罩，以及进出各 200 ms 的淡入淡出（缓动 `Easing.In`，即 t²，与 svelte/easing 的 `quadIn`
  // 相同；官方 `DefaultEasingFunction.cs:46-49`）。选中、键盘与返回键在 `Gameplay.svelte` 的 `onGlobalKeydown`，判定在 `gameplayMenu.ts`；
  // 这里不挂任何键盘监听，免得同一个键被两处各处理一次。
  //
  // 样式暂用现有暂停菜单的基线；具体视觉由第二阶段视觉循环（impeccable）定。
  import { fade } from 'svelte/transition'
  import { quadIn } from 'svelte/easing'
  import type { MenuButtonId, MenuButtonSpec } from './gameplayMenu.ts'

  interface Props {
    rootTestId: string
    infoTestPrefix: 'pause' | 'fail'
    title: string
    buttons: readonly MenuButtonSpec[]
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    onSelect: (index: number) => void
    onActivate: (id: MenuButtonId) => void
  }

  let { rootTestId, infoTestPrefix, title, buttons, selectedIndex, retryCount, songProgressPercent, accuracyText, onSelect, onActivate }: Props =
    $props()
</script>

<div class="game-menu" data-testid={rootTestId} transition:fade|global={{ duration: 200, easing: quadIn }}>
  <div class="panel">
    <h2>{title}</h2>
    <div class="buttons">
      {#each buttons as button, index (button.id)}
        <!-- tabindex=-1 与 mousedown 上取消默认：按钮不抢焦点，键盘只走 `Gameplay.svelte` 的窗口级监听（否则原生 Space/Enter 会再点一次）。 -->
        <button
          type="button"
          tabindex="-1"
          class="menu-button"
          class:selected={selectedIndex === index}
          class:quit={button.id === 'quit'}
          data-testid={button.testid}
          data-selected={selectedIndex === index ? 'true' : 'false'}
          onmousedown={(event) => event.preventDefault()}
          onmousemove={() => onSelect(index)}
          onclick={() => onActivate(button.id)}>{button.label}</button
        >
      {/each}
    </div>
    <div class="info">
      <p>重试次数 <strong data-testid="{infoTestPrefix}-retry-count">{retryCount}</strong></p>
      <p>歌曲进度 <strong data-testid="{infoTestPrefix}-song-progress">{songProgressPercent}%</strong></p>
      <p>准确率 <strong data-testid="{infoTestPrefix}-accuracy">{accuracyText}</strong></p>
    </div>
  </div>
</div>

<style>
  .game-menu {
    position: absolute;
    inset: 0;
    z-index: 20; /* 高于 .hud(5) 与 .stage(1)——露出时必须完全盖住游玩画面的交互层 */
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.75);
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 220px;
    padding: 2rem;
    border-radius: var(--radius-lg, 1.25rem);
    background: var(--surface-2, #1a1a1f);
    box-shadow: var(--shadow-lg, 0 0 20px rgba(0, 0, 0, 0.4));
    text-align: center;
  }

  h2 {
    margin: 0 0 0.5rem;
    color: var(--text-primary, #fff);
    font-family: var(--font-family-base, sans-serif);
  }

  .buttons {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .menu-button {
    padding: 0.7rem 1.5rem;
    border-radius: var(--radius-md, 0.625rem);
    border: 1px solid var(--surface-4, #444);
    background: var(--surface-3, #2a2a30);
    color: var(--text-primary, #fff);
    font-family: var(--font-family-base, sans-serif);
    font-size: 1rem;
    cursor: pointer;
  }

  .menu-button:hover,
  .menu-button.selected {
    background: var(--surface-4, #333);
  }

  .menu-button.selected {
    outline: 2px solid var(--text-primary, #fff);
    outline-offset: -2px;
  }

  .menu-button.quit {
    border-color: var(--danger, #e04b4b);
    color: var(--danger, #e04b4b);
  }

  .info {
    margin-top: 0.5rem;
    color: var(--text-secondary, #aaa);
    font-family: var(--font-family-base, sans-serif);
    font-size: 0.9rem;
  }

  .info p {
    margin: 0.25rem 0;
  }

  .info strong {
    color: var(--text-primary, #fff);
  }
</style>
