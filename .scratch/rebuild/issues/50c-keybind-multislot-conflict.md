# 50c：改键：一行多个槽位冲突只有第一个进对话框

**Status:** needs-triage

**类别建议**：bug · **区域**：设置
**来源**：（32f）一行多个槽位冲突只有第一个进对话框；收尾批量开票 2026-11-13，leader roster

## 现象

给某个动作的槽位录入新键时，若新键同时与多个已有槽位冲突，只有找到的第一个冲突进确认对话框。

## 证据

- src/settings/keybinds.ts:449-463 `findConflict`：双层循环，命中第一个就 `return { action, slotIndex }`，返回单个 `Conflict | null`。
- src/settings/keybindEditorLogic.ts:75-76：`const conflict = findConflict(...)`，`if (conflict) return { kind: 'conflict', conflict }`，类型 `{ kind: 'conflict'; conflict: Conflict }`（:53）只携带一个冲突。

## 核实（2026-11-13，集成分支当前提交）

present：冲突检测与对话框入口都只承载单个冲突。
