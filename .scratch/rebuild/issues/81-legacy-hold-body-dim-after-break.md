# 81：旧版皮肤 mania 长条断开后身体不变暗

**Status:** needs-triage

**类别建议**：bug · **区域**：mania 皮肤
**来源**：77 号票分诊（2026-11-15）的附带发现

## 现象

官方旧版皮肤的 mania 长条，按住途中松开（断开）之后，长条身体变暗；本仓没做这一支。

## 证据

- 官方 pinned-b11b274d `osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyBodyPiece.cs:173-179`。
- 本仓旧版长条身体的绘制在 `src/modes/mania/` 的旧版舞台 / 长条相关文件里，分诊时定位。
