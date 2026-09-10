<script lang="ts">
  // 21 号票：暂停菜单——继续 / 重开 / 退出三个按钮，镜像官方 `GameplayMenuOverlay`/`PauseOverlay`
  // 的按钮集合（pinned-b11b274d `osu.Game/Screens/Play/GameplayMenuOverlay.cs`）。
  //
  // 本组件是 `Gameplay.svelte` 的**兄弟节点**，不是 `.stage` 的子节点——这是刻意的 DOM 结构：
  // `InputCapture` 只在 `stageEl`（`.stage` 内部）这一棵子树上挂了捕获阶段的 pointerdown 监听，
  // 只要本组件的按钮不在那棵子树里，点击「继续」这类动作产生的 pointerdown 就永远不会被
  // InputCapture 误判成一次判定输入——不需要像官方 `OsuResumeOverlayInputBlocker` 那样另开一个
  // "吃掉下一次按键"的补丁组件。

  interface Props {
    onResume: () => void
    onRestart: () => void
    onQuit: () => void
  }
  let { onResume, onRestart, onQuit }: Props = $props()
</script>

<div class="pause-menu" data-testid="pause-menu">
  <div class="panel">
    <h2>已暂停</h2>
    <button type="button" data-testid="pause-resume" onclick={onResume}>继续</button>
    <button type="button" data-testid="pause-restart" onclick={onRestart}>重开</button>
    <button type="button" class="quit" data-testid="pause-quit" onclick={onQuit}>退出</button>
  </div>
</div>

<style>
  .pause-menu {
    position: absolute;
    inset: 0;
    z-index: 20; /* 高于 .hud(5) 与 .stage(1)——暂停时必须完全盖住游玩画面的交互层 */
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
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

  button {
    padding: 0.7rem 1.5rem;
    border-radius: var(--radius-md, 0.625rem);
    border: 1px solid var(--surface-4, #444);
    background: var(--surface-3, #2a2a30);
    color: var(--text-primary, #fff);
    font-family: var(--font-family-base, sans-serif);
    font-size: 1rem;
    cursor: pointer;
  }

  button:hover {
    background: var(--surface-4, #333);
  }

  button.quit {
    border-color: var(--danger, #e04b4b);
    color: var(--danger, #e04b4b);
  }
</style>
