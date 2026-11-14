# 68：工具栏关浮层后欠一次 contextmenu 的标记在 Linux 顺序下悬置，可能吞掉键盘触发的菜单

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：收尾批次段 c-unit（2026-11-14，47p 核对时）实现方回报

## 现象（只读推断，没在浏览器复现）

右键关工具栏浮层时，`Toolbar.svelte` 在 pointerup 时记「欠一次 contextmenu 要吞」。Windows 上 contextmenu 在 pointerup 之后到达，正好被吞；Linux 上它先于 pointerup 到达，于是标记一直悬到下一次 pointerdown，这期间用键盘菜单键或 Shift+F10 触发的 contextmenu 会被吞掉。47p 已在选歌页右键绝对滚动上按「本次手势里吞过就不再欠」修了同类问题。

## 证据

- `src/shell/Toolbar.svelte:300`（抬起时置 `contextMenuOwed`）、`:113-117`（吞下一次 contextmenu）、`:121-125`（按下时清）；`:118-119` 注释自己写了 Linux 顺序。
- `src/screens/SongSelect.svelte:1213` 注释写「写法沿用 Toolbar.svelte 与 NotificationTray.svelte」，没写 47p 的新条件。
- `src/shell/NotificationTray.svelte:170` 在按下时置标记，两种顺序都不受影响。
- 官方 pinned-framework-2026.629.0 `osu.Framework/Graphics/Cursor/ContextMenuContainer.cs:68-91`：右键在 OnMouseDown 直接开菜单，没有按下后松开再吞一次的逻辑；这个标记是本仓为浏览器原生菜单加的补偿。
- 47p 的修法与报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-unit.md`。
