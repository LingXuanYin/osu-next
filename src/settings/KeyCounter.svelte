<script lang="ts">
  // 32 号票：按键计数器 HUD——DOM 层元素，默认关闭，由 `SETTINGS_SCHEMA.keyCounterEnabled`
  // 驱动可见性。按游玩动作（action id）分别计数，见 `keyCounterStore.ts` 头注释"为什么不按物理键"。
  //
  // 写入方是游玩输入管线（`InputCapture.ts` 与各模式自己的输入监听）在识别出一次判定动作时调用
  // `store.press(actionId)`——接线点见最终报告，本组件只负责订阅渲染，不负责喂计数。

  import type { KeyCounterStore } from './keyCounterStore.ts'
  import { getSetting, subscribeSetting } from './store.ts'
  import { SETTINGS_SCHEMA } from './schema.ts'

  interface Props {
    /** 由挂载方持有并在输入管线里调用 `.press()`；组件只读它。`actionIds` 决定显示哪些动作、
     *  按什么顺序——不同 ruleset 的动作集合不同，挂载方按当前 ruleset 传对应的动作 id 列表。 */
    store: KeyCounterStore
    actionIds: readonly string[]
  }
  let { store, actionIds }: Props = $props()

  let visible = $state(getSetting(SETTINGS_SCHEMA.keyCounterEnabled))
  let counts = $state<ReadonlyMap<string, number>>(new Map())

  $effect(() => {
    const unsubVisible = subscribeSetting(SETTINGS_SCHEMA.keyCounterEnabled, (v) => (visible = v))
    counts = store.getCounts() // 挂载/`store` prop 换新实例时先同步一次当前快照，不等下一次 press()。
    const unsubCounts = store.subscribe((c) => (counts = c))
    return () => {
      unsubVisible()
      unsubCounts()
    }
  })
</script>

{#if visible}
  <div class="key-counter" data-testid="key-counter">
    {#each actionIds as actionId (actionId)}
      <div class="row" data-testid="key-counter-row" data-action={actionId}>
        <span class="label">{actionId}</span>
        <span class="count">{counts.get(actionId) ?? 0}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .key-counter {
    /* 修复轮 3（核实方 F4）：官方 `ArgonSkin.cs`（`pinned-b11b274d`，逐行核对）第 237-241 行
     * （修复轮 4 重新用 `git show` 核实，修复轮 3 写的 `236-241` 有 1 行漂移，236 是空行），
       `mainHUDComponents` 段把 `ArgonKeyCounterDisplay` 锚定 `Anchor.BottomRight`（靠近
       hit-error meter 与 song-progress，不在左上）；原来的 top/left 定位与官方相反，且会
       与 `.hud-health`（`Anchor.TopLeft`）挤在同一角。改为 BottomRight，避开左上角的血条/
       准确率/连击等 TopLeft 元素与左下角的 FPS 表。 */
    position: absolute;
    bottom: 0.5rem;
    right: 0.5rem;
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    padding: 0.4rem 0.6rem;
    border-radius: var(--radius-sm, 0.25rem);
    background: rgba(0, 0, 0, 0.6);
    color: var(--text-primary, #fff);
    font-family: var(--font-family-mono, monospace);
    font-size: 0.75rem;
    pointer-events: none;
  }

  .row {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .label {
    opacity: 0.75;
  }
</style>
