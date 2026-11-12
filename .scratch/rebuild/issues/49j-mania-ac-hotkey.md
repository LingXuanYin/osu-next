# 49j：mania 的 AC 在 Mods 浮层里没有顺序热键

**Status:** needs-triage

**类别建议**：enhancement · **区域**：mods
**来源**：22e 视觉发现：…mania AC 无顺序热键。；收尾批量开票 2026-11-13，leader roster

## 现象

Mods 浮层 Sequential 热键风格下，mania 的 Accuracy Challenge 没有对应的热键。条目只有这一句。

## 证据

- src/screens/SongSelect.svelte:2921-2925：DifficultyIncrease 只有 9 个键（A S D F G H J K L）；:2927-2933 sequentialHotkeyFor 按同类型内的位置取键，超出返回 null
- src/mods/catalogue.ts:75-83：核心集 DifficultyIncrease 九项（HR SD PF DT NC FI HD CO FL，mania 全部在列，FI、CO 只进 mania）；src/mods/challengeCatalogue.ts:65：AC 为 DifficultyIncrease，拼在核心集之后（SongSelect.svelte:2844-2846），排第 10 位，键表无第 10 个键
- 官方：pinned-b11b274d osu.Game/Overlays/Mods/Input/SequentialModHotkeyHandler.cs:28 的 DifficultyIncrease 键表同样只有 9 个键

## 核实（2026-11-13，集成分支当前提交）

仍存在：mania 下 AC 的顺序热键为 null（依据代码的排序与键表推得；没有跑浏览器逐键核对）。官方键表同为 9 个键，官方 mania 的该栏顺序与本仓是否一致没有逐项核。
