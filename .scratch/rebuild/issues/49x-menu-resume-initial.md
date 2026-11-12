# 49x：从选歌页回主菜单落在 Initial，官方 resuming 是 TopLevel

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：（05e 发现）从选歌页回主菜单落在 Initial，官方 resuming 是 TopLevel（05b 既有行为）；05e 关票评论同记；收尾批量开票 2026-11-13，leader roster

## 现象

从选歌页返回主菜单时，主菜单状态机从 `initial`（仅 logo）开始；官方在 resuming 时把按钮系统设为 `TopLevel`（展开）。

## 证据

- src/App.svelte:1535-1545：`{#key menuInstance}` 每次重建 `MainMenu`。
- src/screens/menu/MainMenu.svelte:127 `let menuState = $state(INITIAL_MENU_STATE)`，src/screens/menu/mainMenuState.ts:40 `INITIAL_MENU_STATE = { stage: 'initial', ... }`；:505-506 的 `mainMenuEntry.arrive()` 只用来决定是否响重现音，不改状态。
- 官方：MainMenu.cs:281-291（pinned-b11b274d）`LogoArriving(logo, resuming)` 里 `if (resuming) Buttons.State = ButtonSystemState.TopLevel`。

## 核实（2026-11-13，集成分支当前提交）

present：回到主菜单仍从 `initial` 起，没有 resuming 分支。
