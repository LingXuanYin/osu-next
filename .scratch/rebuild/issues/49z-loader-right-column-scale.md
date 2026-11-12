# 49z：过渡屏右栏不随 --loader-u 缩放，小视口压住 logo 与标题

**Status:** needs-triage

**类别建议**：bug · **区域**：过渡屏
**来源**：（46c 门禁修发现）过渡屏右栏的开关 / 滑条 nub 用设置页共用令牌固定 50×15 px。／（46c 合并 32f）右栏恢复默认钮固定 14 px 圆、20 px 槽，不随 --loader-u；小视口下恢复钮裁剪窗封顶 22·s1 后按钮弹性过冲最远端约裁 1 px（未截图确认）。／（46c）过渡屏大视口背景只铺左上 1280×720；360×640 下 16e 右栏压住 logo 与标题；右栏 nub 固定 50 px。（收尾批量开票 2026-11-13，leader roster）

## 现象

右栏 nub 固定 50×15、恢复钮固定 14 px 圆 / 20 px 槽；大视口背景只铺左上 1280×720；360×640 右栏压住 logo 与标题。

## 证据

- src/screens/loader/LoaderSettingsGroups.svelte:144、:166、:180-183、:218、:236：nub 用 `--settings-nub-width/height/border`（src/app.css:1343-1345，50 × 15、3，px），注释写明不缩放；同文件其余尺寸乘 `--loader-u`。
- src/settings/RevertToDefaultButton.svelte:232-237：窗宽 `min(24px, calc(var(--s1, 1px) * 22))`；:324 settings 变体的图标 / 边距为固定像素。
- src/screens/loader/PlayerLoader.svelte:745、:759、:1087-1092：`--loader-u` 取 `var(--u)` / `var(--s1)`，≤720 宽钉成 1px。

## 核实（2026-11-13，集成分支当前提交）

仍存在（nub 与恢复钮不随 --loader-u）。大视口背景只铺 1280×720、360×640 压住 logo 与标题、恢复钮裁 1 px 这几条没有运行或截图验证，只读代码判断不了。
