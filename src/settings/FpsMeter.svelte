<script lang="ts">
  // 32 号票：FPS 表——DOM 层元素（不进 canvas），默认关闭，由 `SETTINGS_SCHEMA.fpsMeterEnabled`
  // 驱动可见性。draft §2.8：双读数——`renderFps`（渲染主循环真正画完一帧的频率）与 `rafFps`
  // （浏览器给出的 `requestAnimationFrame` 回调频率本身）。
  //
  // 本组件自己起一个 rAF 循环喂 `counter.markRaf()` 与画面刷新；`counter.markRender()` 由渲染
  // 主循环（`Gameplay.svelte`/`PixiApp.ts`，不属于本票所有权）调用——接线点见最终报告。
  // **挂载位置必须在渲染宿主（放 `<canvas>` 的容器）之外的兄弟节点**，这样"渲染宿主下仍只有一个
  // 画布"这条验收条天然成立：本组件全程不创建任何 `<canvas>`/WebGL 上下文。

  import { FpsCounter } from './fpsCounter.ts'
  import { getSetting, subscribeSetting } from './store.ts'
  import { SETTINGS_SCHEMA } from './schema.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'

  interface Props {
    /** 由挂载方（渲染主循环）持有并调用 `.markRender()`；组件只读它、不创建它，
     *  这样"渲染帧"与"rAF 帧"两条计数线在同一个计数器实例上汇合。 */
    counter?: FpsCounter
  }
  let { counter = new FpsCounter() }: Props = $props()

  let visible = $state(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled))
  let renderFps = $state(0)
  let rafFps = $state(0)
  let rafHandle = 0

  function loop(nowMs: number): void {
    counter.markRaf(nowMs)
    const sample = counter.sample(nowMs)
    renderFps = sample.renderFps
    rafFps = sample.rafFps
    rafHandle = requestAnimationFrame(loop)
  }

  $effect(() => {
    const unsub = subscribeSetting(SETTINGS_SCHEMA.fpsMeterEnabled, (v) => (visible = v))
    return unsub
  })

  $effect(() => {
    if (visible) {
      rafHandle = requestAnimationFrame(loop)
    } else if (rafHandle) {
      cancelAnimationFrame(rafHandle)
      rafHandle = 0
    }
    return () => {
      if (rafHandle) cancelAnimationFrame(rafHandle)
    }
  })
</script>

{#if visible}
  <div class="fps-meter" data-testid="fps-meter">
    <span data-testid="fps-meter-render">render <FixedWidthText text={renderFps.toFixed(0)} />fps</span>
    <span data-testid="fps-meter-raf">raf <FixedWidthText text={rafFps.toFixed(0)} />fps</span>
  </div>
{/if}

<style>
  .fps-meter {
  /* 32b 修复轮 5：官方 `osu.Game/OsuGame.cs` 的 `FPSCounter` 用 `Anchor.BottomRight` /
   * `Origin.BottomRight` / `Margin(5)`，且挂进 `topMostOverlayContent`（整个应用最顶层，
   * 盖过设置浮层/暂停菜单/通知托盘）。本组件同样改成右下角；`bottom: 4rem` 是特意抬高，
   * 垂直避开同样贴右下角、`z-index: 30` 的 `KeyCounter.svelte`（`bottom: 0.5rem; right: 0.5rem`），
   * 两者叠加显示时不重叠。`z-index: 70` 高于 `.settings-overlay` 的 40 与 `NotificationTray`
   * 的 60，保证设置面板打开时 FPS 表仍然可见、可读数字仍在跳动。 */
    position: fixed;
    bottom: 4rem;
    right: 0.5rem;
    z-index: 70;
    display: flex;
    gap: 0.5rem;
    padding: 0.25rem 0.5rem;
    border-radius: var(--radius-sm, 0.25rem);
    background: rgba(0, 0, 0, 0.6);
    color: var(--text-primary, #fff);
    font-family: var(--font-family-mono, monospace);
    pointer-events: none;
  }

  /* 32c（D273）：字号与字距照官方 `FPSCounter.cs`（`pinned-b11b274d`）：帧时间行 `counterUpdateFrameTime` 16 px、字距 −1
   * （`:106-107`）；绘制帧率行 `counterDrawFPS` 13 px、字距 −2（`:115-116`）。我方两行都是帧率：`render`（渲染循环）对应绘制
   * 帧率行，`raf`（浏览器 rAF）对应帧时间行——这是近似对应，不是逐项等价（官方的帧时间是 update 线程的，我方没有这一项）。 */
  .fps-meter [data-testid='fps-meter-render'] {
    font-size: 13px;
    letter-spacing: -2px;
  }
  .fps-meter [data-testid='fps-meter-raf'] {
    font-size: 16px;
    letter-spacing: -1px;
  }
</style>
