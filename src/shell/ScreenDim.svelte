<script lang="ts">
  // 修复轮 6 item 1（核实第 5 轮一·4/二·1）：官方浮层打开时把 `ScreenContainer`（主内容）压暗——
  // `OsuGame.cs:275-276` `updateBlockingOverlayFade()`：
  // `ScreenContainer.FadeColour(visibleBlockingOverlays.Any() ? OsuColour.Gray(0.5f) : Color4.White, 500, Easing.OutQuint)`——开合都是 500 ms OutQuint，不是只有出现没有消失。
  // DOM 场景下用一层半透明黑色覆盖在屏幕内容之上（不能用 `filter` 包一层——`src/screens/menu/`、`SongSelect.svelte` 内部有 `position: fixed` 的子元素，
  // 套一层 `filter` 会新建包含块，把它们的定位基准从视口错误地改成这层容器）近似官方对 `Colour` 做乘色调暗的视觉效果；
  // `z-index` 在屏幕内容之上、工具栏（50）之下——只压暗屏幕本身，不压暗工具栏与浮层自己。
  //
  // 208：原来用 `transition:fade`。Svelte 的过渡先建一条时长为 0 的占位动画、等它的 `finish` 事件（下一帧之后）才建真正的淡入淡出，
  // 动画本身又是 pending，所以创建之后第 3 帧才起步（`close-2026-11-14/c-start.md`）；官方在调度那次 `Update` 里就起步。
  // 现在淡入淡出走 `tweenTo`（`overlayMotion.ts`，创建即定起点），时长缓动不变（500 ms OutQuint）。
  // 节点在显示时挂上（起点不透明度 0），淡出走完且这期间没有重新显示才卸载；淡出中重新显示时新轨从此刻的值接着走。
  import { outQuint } from '../design/officialEasing.ts'
  import { tweenTo } from './overlayMotion.ts'

  let { shown }: { shown: boolean } = $props()

  let present = $state(false)
  let el: HTMLElement | undefined = $state()

  $effect.pre(() => {
    if (shown) present = true
  })

  $effect(() => {
    const node = el
    if (!node) return
    if (shown) void tweenTo(node, 'opacity', '1', 500, outQuint)
    else
      void tweenTo(node, 'opacity', '0', 500, outQuint).then((done) => {
        if (done && !shown) present = false
      })
  })
</script>

{#if present}
  <div class="screen-dim" style="opacity: 0" aria-hidden="true" data-testid="screen-dim" bind:this={el}></div>
{/if}

<style>
  /* `pointer-events: none`——真正拦截点击的是 `Toolbar.svelte` 的捕获阶段监听器，这一层只负责视觉，不重复实现输入拦截
   * （官方也是拦截逻辑在 `OverlayContainer`、压暗逻辑在 `OsuGame`，两个不同的地方）。`z-index: 45`——在屏幕内容（隐式 auto，在这层之下）与工具栏（50）之间。 */
  .screen-dim {
    position: fixed;
    inset: 0;
    z-index: 45;
    background: rgb(0 0 0 / 50%);
    pointer-events: none;
  }
</style>
