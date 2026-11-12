// 44 段 C（C6 右键菜单）：打开与关闭该响什么（纯函数，接线在 `ContextMenu.svelte`）。
// 官方：`OsuContextMenu.AnimateOpen`（`OsuContextMenu.cs:40-46`，`pinned-b11b274d`）：菜单从关到开时先播点击感的样本（`PlayClickSample`），
// 再经 `OsuMenu.AnimateOpen`（`OsuMenu.cs:68-75`）播打开样本——两个都播，各自是排进调度器的一次性任务（`OsuMenuSamples.cs:33-56`）；
// `OsuMenu.AnimateClose`（`OsuMenu.cs:77-86`）在开着的菜单关闭时播关闭样本。框架 `Menu.State` 的 setter 在值没变时直接返回（`Menu.cs:238-239`），
// 所以再次右键（菜单已开，只换位置）与重复关闭都不触发。本站的右键菜单没有子菜单，子菜单样本（`menu-sub-open`）不用。

export type ContextMenuSample = 'contextMenuClick' | 'contextMenuOpen' | 'contextMenuClose'

export function contextMenuSoundsOnChange(wasOpen: boolean, open: boolean): ContextMenuSample[] {
  if (open === wasOpen) return []
  return open ? ['contextMenuClick', 'contextMenuOpen'] : ['contextMenuClose']
}
