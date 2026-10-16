<script lang="ts">
  // 43o：难度面板上的星级计数器（官方 `StarCounter`，缩放 0.4）。10 颗星，第 i 颗的不透明度与缩放同为 `starCounterDisplay(i, value)`；
  // 终态，不带逐颗延迟的弹性动画（时序层归 43n）。星形是自绘的多边形，颜色继承 `currentColor`（调用方给星级色）。
  import { STAR_COUNTER_SCALE, STAR_COUNTER_SPACING_UNITS, STAR_COUNTER_STAR_SIZE_UNITS, starCounterDisplays } from './songSelectStarCounter.ts'

  let { value }: { value: number } = $props()
  const displays = $derived(starCounterDisplays(value))
  const size = STAR_COUNTER_STAR_SIZE_UNITS * STAR_COUNTER_SCALE
  const gap = STAR_COUNTER_SPACING_UNITS * STAR_COUNTER_SCALE
</script>

<span class="star-counter" data-testid="star-counter" aria-hidden="true" style="--sc-size: calc(var(--ss-u) * {size}); --sc-gap: calc(var(--ss-u) * {gap});">
  {#each displays as display, i (i)}
    <svg class="star-counter-star" data-testid="star-counter-star" data-display={display.toFixed(4)} viewBox="0 0 20 20" focusable="false" style="opacity: {display}; transform: scale({display});">
      <path d="M10 1.6l2.5 5.6 6.1.6-4.6 4.1 1.3 6-5.3-3.1-5.3 3.1 1.3-6L1.4 7.8l6.1-.6z" />
    </svg>
  {/each}
</span>

<style>
  .star-counter {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-gap);
    flex: none;
  }

  .star-counter-star {
    width: var(--sc-size);
    height: var(--sc-size);
    flex: none;
    fill: currentColor;
  }
</style>
