# 48h：mania 未命中的长条头停在判定线上；双舞台间距 60 为本仓常量

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：39k：未命中的长条头停在判定线上（官方滚走，ManiaPlayfieldRenderer.ts 约 1773）；双舞台间距 60 本仓常量；收尾批量开票 2026-11-13，leader roster

## 现象

mania 长条头的位置对 relativeHead 取 `Math.max(0, …)`，头越过判定线后一律停在判定线上，包括从未被命中的头；官方未命中的长条头会继续滚走。双舞台间距 60 是本仓自己的常量。

## 证据

- src/modes/mania/ManiaPlayfieldRenderer.ts:2020：旧版路径 `scrollYLogical(this.layout, Math.max(0, relativeHead))`。
- src/modes/mania/ManiaPlayfieldRenderer.ts:2199：Argon 路径同样 `Math.max(0, relativeHead)`。
- src/modes/mania/ManiaPlayfieldRenderer.ts:70、:311、:331：`STAGE_GAP = 60`，双舞台宽度与第二舞台左缘都用它。
- 报告里的 :1773 已随提交移动，现在该处是 `renderColumnBackgrounds`。

## 核实（2026-11-13，集成分支当前提交）

present。头位置的钳位不区分命中与否，STAGE_GAP 仍是本仓常量。
