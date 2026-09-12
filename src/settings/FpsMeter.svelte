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
    <span data-testid="fps-meter-render">render {renderFps.toFixed(0)}fps</span>
    <span data-testid="fps-meter-raf">raf {rafFps.toFixed(0)}fps</span>
  </div>
{/if}

<style>
  .fps-meter {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    z-index: 30;
    display: flex;
    gap: 0.5rem;
    padding: 0.25rem 0.5rem;
    border-radius: var(--radius-sm, 0.25rem);
    background: rgba(0, 0, 0, 0.6);
    color: var(--text-primary, #fff);
    font-family: var(--font-family-mono, monospace);
    font-size: 0.75rem;
    pointer-events: none;
  }
</style>
