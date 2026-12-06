<script lang="ts">
  // #160: icon of any play mode. Official ids go to `RulesetIcon` unchanged; arcade ids are original 16x16 inline SVGs
  // (pure ASCII, `currentColor`, no binary assets). Anything that can receive an arcade id (toolbar, results header,
  // mode banner) uses this instead of `RulesetIcon`, whose last branch would draw an unknown mode as mania.
  import RulesetIcon from '../../screens/RulesetIcon.svelte'
  import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'

  let { mode }: { mode: PlayModeId } = $props()
</script>

{#if isArcadeMode(mode)}
  <svg class="play-mode-icon" data-testid="ruleset-icon" data-mode={mode} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    {#if mode === 'trace'}
      <!-- a rising and falling trace line with one beat dot on it -->
      <path d="M1.5 11.5C4 4 6.5 4 8 8s4 4 6.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <circle cx="8" cy="8" r="2" fill="currentColor" />
    {:else if mode === 'dash'}
      <!-- two lanes converging into the distance and a forward chevron -->
      <path d="M2 14.5L6 1.5M14 14.5L10 1.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      <path d="M5.5 11L8 8.5 10.5 11" fill="none" stroke="currentColor" stroke-width="1.6" />
    {:else if mode === 'scanline'}
      <!-- a scan line with arrows both ways -->
      <rect x="7" y="1.5" width="2" height="13" rx="1" fill="currentColor" />
      <path d="M4.5 5L2 8l2.5 3M11.5 5L14 8l-2.5 3" fill="none" stroke="currentColor" stroke-width="1.6" />
    {:else}
      <!-- a row of bricks, a ball and a paddle -->
      <path d="M2 2h3.5v2H2zM6.25 2h3.5v2h-3.5zM10.5 2H14v2h-3.5z" fill="currentColor" />
      <circle cx="8" cy="8.5" r="1.6" fill="currentColor" />
      <rect x="4" y="12.5" width="8" height="2" rx="1" fill="currentColor" />
    {/if}
  </svg>
{:else}
  <RulesetIcon {mode} />
{/if}

<style>
  .play-mode-icon {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
