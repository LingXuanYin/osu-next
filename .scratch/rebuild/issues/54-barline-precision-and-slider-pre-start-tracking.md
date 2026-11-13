# 54：共享小节线生成器的容差与取整、滑条开始前的跟随态

**Status:** needs-triage

**类别建议**：bug · **区域**：taiko / mania 小节线，osu! 滑条判定
**来源**：51 号票 R1 实现方交回的范围外发现（2026-11-13，报告 `../lane-reports-2026-10-01/code-review-2026-11-13/R1.md`）。

## 现象

1. `src/modes/shared/barLines.ts`（51 R1 从 mania 挪来、taiko 与 mania 共用）的比较容差是 1e-3，取整用 JS `Math.round`；官方 `BarLineGenerator.cs` 用 `Precision.AlmostBigger` 的默认容差（1e-7）与 `Math.Round(..., MidpointRounding.AwayFromZero)`。这是 mania 原有移植带过来的差异，改了会动 mania 现有行为。
2. 本仓 osu! 滑条在开始时刻之前从不进入跟随态；官方 `SliderInputManager` 是否会在开始前就更新 `Tracking`，实现方说「可能会」，没有核实。

## 证据

- 第 1 条：`git -C ../ppy-osu-ref/osu show pinned-b11b274d:osu.Game/Rulesets/Objects/BarLineGenerator.cs` 对照 `src/modes/shared/barLines.ts`。
- 第 2 条：`src/modes/osu/OsuRuleset.ts` 的 `isTrackingAt`（`timeMs < slider.startTime` 直接返回 false）对照官方 `SliderInputManager.cs:75` 的 `Update` 与 `DrawableSlider` 的生命周期。

## 核实

两条都只是实现方读代码时的提示，leader 没有复核；第 2 条要先确认官方行为再定。

## Comments
