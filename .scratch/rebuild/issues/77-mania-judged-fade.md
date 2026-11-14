# 77：mania 物件判定后的淡出与官方不同（命中应即刻消失，Miss 150 ms Easing.In）

**Status:** needs-triage

**类别建议**：bug · **区域**：mania 游玩
**来源**：收尾批次段 c-mania（2026-11-15）实现方回报；leader 已核对官方

## 现象

本仓 mania 物件判定后，命中和 Miss 都线性淡出 200 ms。官方命中是当即消失，Miss 是 `FadeOut(150, Easing.In)`。catch 的同类问题 19f 已经照官方改了，mania 没有对应的票。

## 证据

- 本仓 `src/modes/mania/ManiaPlayfieldRenderer.ts:83-84`（0cb2a5b3 上的行号）：`FADE_OUT_MS = 200`，注释写「纯观感缓冲」。
- 官方 pinned-b11b274d `osu.Game.Rulesets.Mania/Objects/Drawables/DrawableManiaHitObject.cs:73-85`：`ArmedState.Miss` → `FadeOut(150, Easing.In)`；`ArmedState.Hit` → `FadeOut()`（时长 0）。
- 长条（DrawableHoldNote）及其头尾是否另有覆盖，分诊时要查官方子类。
