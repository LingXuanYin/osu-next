# 48m：结算页底栏「重试」仍走首次进场分支（无重开音效、闲置计时归零、工具栏不藏）

**Status:** needs-triage

**类别建议**：bug · **区域**：结算
**来源**：（16d）结算页底栏「重试」仍走首次进场分支（restart=null：无重开音效、闲置计时归零、工具栏不藏）；官方 RetryButton 调 player.Restart()；16d 关票评论（ae6506c6）也记为范围外 needs-triage；46e 票面写重试是 player.Restart()（RetryButton.cs:51）；收尾批量开票 2026-11-13，leader roster

## 现象

点结算页底栏「重试」时，回到游玩走的是首次进场分支：重试次数归零、闲置计时清空、工具栏不隐藏。按住 quickRetry 热键的路径带 restart 参数，走重开分支。

## 证据

- src/App.svelte:1227-1229：`retryFromResults` 调 `handleResultsRetry()`，不传参数，restart 取默认 `null`。
- src/App.svelte:1235：热键路径调 `handleResultsRetry('quick')`。
- src/App.svelte:829-840：`restart === null` 分支把 `playRestartCount = 0`、`idleCarryMs = null`、`restartToolbarHidden = false`；非空分支续数并隐藏工具栏。
- 官方：RetryButton.cs:51（46e 票面引）调 `player.Restart()`。

## 核实（2026-11-13，集成分支当前提交）

present。底栏按钮仍传 null。
