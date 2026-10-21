<script lang="ts" module>
  import type { RulesetId } from '../beatmap/types.ts'

  /** 46a：四个模式给人读的名字（读屏用；图标本身 `aria-hidden`，只是装饰）。与改键面板 `KeybindsPanel.svelte` 的规则集下拉选项同一套写法。 */
  export const RULESET_LABEL: Readonly<Record<RulesetId, string>> = {
    osu: 'osu!',
    taiko: 'taiko',
    catch: 'catch',
    mania: 'mania',
  }
</script>

<script lang="ts">
  // 43o：四个 ruleset 的小图标（难度面板的 9 / 12 单位图标、色块条每段开头的 14 单位图标）。自绘的无彩色形状，颜色继承 `currentColor`
  // （难度面板里给星级文字色，`PanelBeatmap.cs:280-283`）。官方图标来自 `ppy.osu.Game.Resources` 的字体/贴图，不抄。

  let { mode }: { mode: RulesetId } = $props()
</script>

<svg class="ruleset-icon" data-testid="ruleset-icon" data-mode={mode} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
  {#if mode === 'osu'}
    <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.8" />
    <circle cx="8" cy="8" r="2.2" fill="currentColor" />
  {:else if mode === 'taiko'}
    <path fill="currentColor" fill-rule="evenodd" d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 3.6a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8z" />
  {:else if mode === 'catch'}
    <path fill="currentColor" d="M8 1.6c2.9 3.2 4.6 5.4 4.6 7.7a4.6 4.6 0 0 1-9.2 0C3.4 7 5.1 4.8 8 1.6z" />
  {:else}
    <path fill="currentColor" d="M2 5h2.4v8H2zM5.6 2h2.4v11H5.6zM9.2 6.5h2.4V13H9.2zM12.8 3.5h1.8V13h-1.8z" />
  {/if}
</svg>

<style>
  .ruleset-icon {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
