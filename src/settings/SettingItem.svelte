<script lang="ts">
  // 32f：设置页的一个条目 = 控件（slot 里的行）+ 它右缘的「恢复默认」按钮（官方 `SettingsItemV2`：按钮叠在控件右上角，`SettingsItemV2.cs:55-60`，
  // 显示条件 `!IsDefault && 没禁用`，`:92`）。按钮的判定与点击由调用方给（`atDefault`、`onRevert`），本组件只负责摆位：
  // 容器 `position: relative`，按钮高度随条目，挂在右缘外（见 `RevertToDefaultButton.svelte`）。
  // `hidden` 是设置搜索的过滤（整条目隐藏，控件状态保留）；`revertVisible` 让一个容器里有多个可搜索项时（偏移调整）单独控制按钮。
  import type { Snippet } from 'svelte'
  import RevertToDefaultButton from './RevertToDefaultButton.svelte'

  interface Props {
    id: string
    hidden?: boolean
    revertVisible?: boolean
    atDefault: boolean
    disabled?: boolean
    onRevert: () => void
    /** 按钮高度（CSS 长度）；缺省随整个条目。 */
    revertHeight?: string
    children: Snippet
  }
  let { id, hidden = false, revertVisible = true, atDefault, disabled = false, onRevert, revertHeight, children }: Props = $props()
</script>

<div class="setting-item" {hidden}>
  {@render children()}
  {#if revertVisible}
    <RevertToDefaultButton variant="settings" {atDefault} {disabled} {onRevert} slotHeight={revertHeight} testid="settings-revert-{id}" />
  {/if}
</div>

<style>
  .setting-item {
    position: relative;
  }
</style>
