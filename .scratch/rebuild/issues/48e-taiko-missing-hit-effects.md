# 48e：taiko 缺 Argon 鼓卷 / 摇铃 kiai 闪，旧版爆炸只有第 0 帧

**Status:** needs-triage

**类别建议**：enhancement · **区域**：游玩
**来源**：18b：Argon 鼓卷与摇铃 kiai 闪未做；旧版爆炸只有第 0 帧；收尾批量开票 2026-11-13，leader roster

## 现象

18b 范围外的两项缺失效果：Argon 皮肤下鼓卷与摇铃没有 kiai 拍上的闪；导入的旧版皮肤命中爆炸只用第 0 帧（单张贴图，没有帧序列）。

## 证据

- src/modes/taiko/TaikoPlayfieldRenderer.ts:1675 `kiaiFlashAlpha(...)` 是全文件唯一的调用点，作用于音符圆（`visual.flash`，:1676），鼓卷 / 摇铃的绘制路径没有对应的 kiai 闪。
- src/modes/taiko/TaikoPlayfieldRenderer.ts:279-280、:742-752 旧版爆炸每档只取一张 `taiko-hit300 / 100 / 0`（及 `k` 强击图）的单张贴图，没有取 `-0`、`-1` 等动画帧。
- src/modes/taiko/TaikoPlayfieldRenderer.ts:297 注释：白闪层只给 Argon 音符圆。

## 核实（2026-11-13，集成分支当前提交）

present：两项都仍缺。
