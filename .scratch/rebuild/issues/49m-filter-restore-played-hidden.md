# 49m：恢复筛选后刚打的难度可能被筛掉，轮播无高亮无展开

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （43y）恢复筛选后刚打的难度可能被筛掉（played=false）：全局选中与详情仍是它、轮播无高亮无展开（43m-c 恢复 effect 在 sortedRows 找不到目标就一直等，补位不跑）。

## 现象

从游玩 / 结算退回选歌页并恢复筛选后，刚打的难度可能被筛掉（例如 played=false）：全局选中与详情仍是它，轮播却没有高亮也没有展开；恢复 effect 在 `sortedRows` 里找不到目标就一直等，补位不跑。43y 关票（e9eeb5e0）后发现。

## 证据

- `src/screens/SongSelect.svelte:1572-1574`：`const row = rows.find(...)`（rows = `sortedRows`，已过筛选）；`if (!row) return`，不标记 `restoredInitialSelection`，也不走 `:1581` 的 `runEmptySelectionFallback()`。

## 核实（2026-11-13，集成分支当前提交）

仍存在（读码）：目标被筛掉时恢复 effect 一直早退。
