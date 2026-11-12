# 50h：设置缺官方「用户界面 → 通用」的菜单视差开关

**Status:** needs-triage

**类别建议**：enhancement · **区域**：设置
**来源**：（17e）官方「用户界面 → 通用」的视差项（GeneralSettings.cs:38-42）未做、无票；收尾批量开票 2026-11-13，leader roster

## 现象

设置里没有官方「用户界面 → 通用」的菜单视差（MenuParallax）开关；官方默认开。

## 证据

- `git grep -n -i parallax -- src` 无命中。
- .out-of-scope/reduced-motion.md 把 MenuParallax 列为官方逐项开关之一。
- .scratch/restart-2026-09/inventory/14-inventory-settings.json 里 MenuParallax 默认开。
- 官方：GeneralSettings.cs:38-42（pinned-b11b274d）。

## 核实（2026-11-13，集成分支当前提交）

present：src 中仍没有该设置，也没有视差效果。
