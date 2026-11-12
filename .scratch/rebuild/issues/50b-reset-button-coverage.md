# 50b：设置页恢复默认钮：25d 回放分析组未挂；原生 button 可 Tab

**Status:** needs-triage

**类别建议**：bug · **区域**：设置
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （32f）25d 回放分析组（4 开关 + 显示长度）未挂恢复钮；…恢复钮是原生 button 可 Tab（官方 Clickable 不进 Tab 序）。

## 现象

(a) 25d 回放分析组（4 个开关 + 显示长度）没有挂恢复默认钮；(b) 恢复钮是原生 `<button>`，可以 Tab 到，官方 Clickable 不进 Tab 序。

## 证据

- `src/replay/WatchControls.svelte:21-32`、`:93-101`、`:314`：分析设置组的开关与滑块在回放面板里；`git grep -n "RevertToDefaultButton\|SettingItem" -- src/replay` 无命中，这一组没有恢复钮。
- `src/settings/RevertToDefaultButton.svelte:15`、`:201-205`：恢复钮是原生 `<button>`，注释自述「可以 Tab 到」。

## 核实（2026-11-13，集成分支当前提交）

仍存在：两点都与报告一致。
