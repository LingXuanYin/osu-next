<script lang="ts">
  // 帧统计叠层（Ctrl+F11）的挂载开关：模式不是 off 时挂上画布层（它才起自己的循环），off 时整层卸掉，不留任何循环或监听。
  // 数据来自游玩屏帧循环里的检查点（`frameStatistics`）；菜单里没有这样的帧循环，浮层只显示空的柱图。
  // 测试钩子 `window.__owFrameStats` 挂在这里（见 `frameStatisticsStore.ts`）。
  import FrameStatisticsCanvas from './FrameStatisticsCanvas.svelte'
  import { frameStatisticsMode, installFrameStatisticsHook, subscribeFrameStatisticsMode } from './frameStatisticsStore.ts'
  import type { FrameStatisticsMode } from './frameStatistics.ts'

  let mode = $state<FrameStatisticsMode>(frameStatisticsMode())

  $effect(() => subscribeFrameStatisticsMode((next) => (mode = next)))
  $effect(() => (__OW_TEST_HOOKS__ ? installFrameStatisticsHook() : undefined))
</script>

{#if mode !== 'off'}
  <FrameStatisticsCanvas full={mode === 'full'} />
{/if}
