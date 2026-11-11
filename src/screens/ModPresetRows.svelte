<script lang="ts">
  // 22j：预设里的 mod 行，照官方 `ModPresetRow.cs:184-261`（`pinned-b11b274d`）：一行 = 缩写小开关（0.6 倍）+ mod 名（16 号半粗），间距 7；
  // 有非默认设置的 mod 再下面一块：左边设置名（12 号半粗，次要色）、右边值（12 号半粗，主色，右对齐），左右内边距 10；行间距 5。
  // 编辑弹层的滚动区与悬停提示共用（官方也是同一个 `ModPresetRow`）。挂在 body 下的父级读不到浮层上的 `--ss-mod-u`，所以单位由父级的 `--mp-u` 给。
  import type { PresetRow } from '../mods/modPresets.ts'

  interface Props {
    rows: readonly PresetRow[]
  }
  let { rows }: Props = $props()
</script>

{#each rows as row (row.acronym)}
  <div class="mp-row" data-testid={`mod-preset-row-${row.acronym.toLowerCase()}`}>
    <div class="mp-row-head"><span class="mp-row-acronym">{row.acronym}</span><span class="mp-row-name">{row.name}</span></div>
    {#if row.settings.length > 0}
      <div class="mp-row-settings">
        <span class="mp-row-labels">{#each row.settings as s (s.label)}<span>{s.label}</span>{/each}</span>
        <span class="mp-row-values">{#each row.settings as s (s.label)}<span data-testid={`mod-preset-row-${row.acronym.toLowerCase()}-value`}>{s.value}</span>{/each}</span>
      </div>
    {/if}
  </div>
{/each}

<style>
  .mp-row {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: calc(var(--mp-u) * 5);
  }

  .mp-row-head {
    display: flex;
    align-items: center;
    gap: calc(var(--mp-u) * 7);
  }

  /* 官方 `ModSwitchTiny` 缩放 0.6；图标属 `ppy.osu.Game.Resources` 不可抄，这里放缩写（同 `.ss-mod-chip-switch`）。 */
  .mp-row-acronym {
    padding: 0 calc(var(--mp-u) * 6);
    border-radius: calc(var(--mp-u) * 4);
    background: var(--warning);
    color: var(--surface-1);
    font-size: calc(var(--mp-u) * 11);
    font-weight: 700;
    text-shadow: none;
  }

  .mp-row-name {
    font-size: calc(var(--mp-u) * 16);
    font-weight: 600;
  }

  .mp-row-settings {
    display: flex;
    justify-content: space-between;
    gap: calc(var(--mp-u) * 10);
    padding: 0 calc(var(--mp-u) * 10);
    font-size: calc(var(--mp-u) * 12);
    font-weight: 600;
  }

  .mp-row-labels,
  .mp-row-values {
    display: flex;
    flex-direction: column;
  }

  .mp-row-labels { color: var(--text-secondary); }
  .mp-row-values { color: var(--text-primary); text-align: right; }
</style>
