// 32c 第一阶段（leader 裁定第 4 条）：Ctrl+O（`toggleSettings`）开关设置抽屉。
//
// 出处（pinned 树）：`ToolbarSettingsButton.cs:14` `Hotkey = GlobalAction.ToggleSettings`；`ToolbarButton.cs:195-204`
// `OnPressed`：`e.Action == Hotkey && !e.Repeat` 时调 `TriggerClick()`。也就是说，快捷键等于点了一下工具栏的设置按钮：
// 开着就关，关着就开。`!e.Repeat` 一条是官方的：按住不放不会反复开关。
//
// 本函数只管「这一次按键要不要切换抽屉」。两条门在调用方（`App.svelte` 的 `handleGlobalKeydown`）：
//   · 游玩中（`inGameplay`）整个壳层分发已先行 return，所以这里不用再判；
//   · 抽屉开着时照样生效（用来关抽屉），所以这里不经浮层判断（官方 `GlobalActionContainer` 是 Prioritised，全局动作不被浮层挡）。

/**
 * @param hit 本次按键是否命中 `toggleSettings` 的绑定（`matchActions` 的结果里有它）。
 * @param repeat 是否为浏览器发的自动重复键（`KeyboardEvent.repeat`）。
 * @returns 为真则切换抽屉。
 */
export function shouldToggleSettingsFromHotkey(hit: boolean, repeat: boolean): boolean {
  return hit && !repeat
}
