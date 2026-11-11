<script lang="ts">
  // 32 号票：按键计数器 HUD——DOM 层元素，默认关闭，由 `SETTINGS_SCHEMA.keyCounterEnabled`
  // 驱动可见性。按游玩动作（action id）分别计数，见 `keyCounterStore.ts` 头注释"为什么不按物理键"。
  //
  // 写入方是游玩输入管线（`InputCapture.ts` 与各模式自己的输入监听）在识别出一次判定动作时调用
  // `store.press(actionId)` / `store.release(actionId)`——接线点见最终报告，本组件只负责订阅渲染，不负责喂计数。
  //
  // 07b：Argon 形态（官方 `ArgonKeyCounter.cs` / `ArgonKeyCounterDisplay.cs`，`pinned-b11b274d`）：
  //   - 一排键，间距 2（`ArgonKeyCounterDisplay.cs:21`），整排贴右下、位置 (−(误差条宽 26 + 10), −(10 × 2 + (36 + 10)))（`ArgonSkin.cs:239-241`，`hudLayout.ts` 的 `PLACEMENTS.keyCounter`）。
  //   - 每键 52.5 × 45（`ArgonKeyCounter.cs:88-89`：30 × 1.5、35 × 1.5）；顶上一条指示条：宽满、高 4.5（`line_height × scale_factor`）、半透明 0.5（`:46-51`）。
  //   - 键名在内容区左上、Torus 粗体 15，淡强调色（官方 Blue0；本仓不抄官方蓝，取 HUD 的 `--hud-accent-subtle`）；计数在左下、粗体 21、白，千分位（`#,0`，`:96`）。内容区顶边距 = 4.5 + 4（`:56`）。
  //   - 按下：键名 10 ms 变白、指示条 10 ms 变满不透明并下移 4（60 ms OutQuint）；松开：键名 200 ms OutQuart 回原色、指示条 250 ms OutQuart 回位并变回 0.5（`:114-139`）。
  //   键名本仓用 K1…Kn（官方用触发器的名字，随键位设置变；本仓计数按动作，不绑物理键）。

  import type { KeyCounterStore } from './keyCounterStore.ts'
  import { getSetting, subscribeSetting } from './store.ts'
  import { SETTINGS_SCHEMA } from './schema.ts'
  import { PLACEMENTS, placementStyle } from '../screens/hud/hudLayout.ts'

  interface Props {
    /** 由挂载方持有并在输入管线里调用 `.press()` / `.release()`；组件只读它。`actionIds` 决定显示哪些动作、
     *  按什么顺序——不同 ruleset 的动作集合不同，挂载方按当前 ruleset 传对应的动作 id 列表。 */
    store: KeyCounterStore
    actionIds: readonly string[]
  }
  let { store, actionIds }: Props = $props()

  let visible = $state(getSetting(SETTINGS_SCHEMA.keyCounterEnabled))
  let counts = $state<ReadonlyMap<string, number>>(new Map())
  let held = $state<ReadonlySet<string>>(new Set())

  $effect(() => {
    const unsubVisible = subscribeSetting(SETTINGS_SCHEMA.keyCounterEnabled, (v) => (visible = v))
    counts = store.getCounts() // 挂载/`store` prop 换新实例时先同步一次当前快照，不等下一次 press()。
    held = store.getHeld()
    const unsubCounts = store.subscribe((c, h) => {
      counts = c
      held = h
    })
    return () => {
      unsubVisible()
      unsubCounts()
    }
  })
</script>

{#if visible}
  <div class="key-counter" data-testid="key-counter" style={placementStyle(PLACEMENTS.keyCounter)}>
    {#each actionIds as actionId, i (actionId)}
      <div class="key" class:pressed={held.has(actionId)} data-testid="key-counter-row" data-action={actionId} data-held={held.has(actionId)}>
        <span class="indicator"></span>
        <span class="label">K{i + 1}</span>
        <span class="count">{(counts.get(actionId) ?? 0).toLocaleString('en-US')}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .key-counter {
    position: absolute;
    display: flex;
    gap: calc(var(--hud-u) * 2);
    pointer-events: none;
  }

  .key {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    box-sizing: border-box;
    width: calc(var(--hud-u) * 52.5);
    height: calc(var(--hud-u) * 45);
    padding-top: calc(var(--hud-u) * 8.5);
    font-family: var(--font-family-base);
    font-weight: 700;
    line-height: 1;
    color: #fff;
  }

  .indicator {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: calc(var(--hud-u) * 4.5);
    border-radius: 999px;
    background: #fff;
    opacity: 0.5;
    transition:
      transform 250ms var(--ease-out-quart),
      opacity 250ms var(--ease-out-quart);
  }

  .pressed .indicator {
    opacity: 1;
    transform: translateY(calc(var(--hud-u) * 4));
    transition:
      transform 60ms var(--ease-out-quint),
      opacity 10ms var(--ease-out-quint);
  }

  .label {
    font-size: calc(var(--hud-u) * 15);
    color: var(--hud-accent-subtle);
    transition: color 200ms var(--ease-out-quart);
  }

  .pressed .label {
    color: #fff;
    transition: color 10ms var(--ease-out-quint);
  }

  .count {
    font-size: calc(var(--hud-u) * 21);
  }
</style>
