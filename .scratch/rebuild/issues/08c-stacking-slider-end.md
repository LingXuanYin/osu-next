# 08c：osu 的堆叠里，滑条末端的位置漏加了滑条头（追加票）

**阻塞**：无。**文件**：`src/beatmap/stacking.ts`，加单测。
**性质**：数值 parity 缺陷，游玩与难度计算都受影响。**起因**：DEBTS **D358**（2026-10-30 22f 段 A2 的实现方查出，leader 回源核实并复现）。

## 现象

- `src/beatmap/stacking.ts:45` 用 `positionAtProgress(geometry, …)` 取滑条走完以后停在哪。这个函数返回的是相对滑条头的路径坐标。本仓其余调用方都会再加上滑条头的位置（`OsuPlayfieldRenderer.ts:1030-1031`、`difficulty/osu/objectModel.ts:182-184`），只有这里没加。
- 官方的 `Slider.EndPosition` 是 `Position + this.CurvePositionAt(1)`（`osu.Game.Rulesets.Osu/Objects/Slider.cs:41`），也就是滑条头加上路径终点。堆叠里有三处拿它和别的物件比距离：`OsuBeatmapProcessor.cs:101`、`:173-181`、`:214`。
- 后果：「圆叠在滑条末端」的布局，堆叠高度算错。
  - leader 复现：22f 的自写夹具 `src/mods/fixtures/oracle-22f/ow-rd-stack.osu` 不带 mod 时，官方第 5、6 个物件的高度是 −1、−2，本仓算出 1、0。
  - leader 在副本里给 `endPos` 加上滑条头之后，`ow-rd-stack.osu`、`diffcalc-test.osu`、`ow-hidden-stack.osu` 三份夹具的高度与官方逐个相同。脚本与输出在 [08c-evidence/leader-repro/](../lane-reports-2026-10-01/08c-evidence/leader-repro/)。
- 已有的 golden 夹具里没有这种布局，所以星级 golden 一直是全绿的。

## 要做

1. `stacking.ts` 里滑条的 `endPos` 加上滑条头的位置。新旧两种堆叠算法都用这个 `endPos`，改一处，两处都生效。
2. 查 `src/` 里还有没有别处拿相对路径坐标当绝对位置用。用 Grep 工具查 `positionAtProgress(` 与 `calculatedPath` 的调用方，逐个看有没有加上滑条头，结果列进票面。

## 验收

- 单测写在 `computeStacking` 上，对照 oracle（`src/mods/fixtures/oracle-22f/playable-osu.json`，22f 段 A2 用官方实跑产出）：
  - 不带 mod 的三份夹具，每个物件的 `stackHeight` 与官方相等；
  - 带 HR 的那份也相等（HR 在堆叠之前施加）。
- 难度的物件模型如果有导出的接口能取到堆叠后的位置，在它上面对 oracle 的 `stackedX/Y` 比一次，容差写明理由。
- 拔线：去掉这次的修复，`ow-rd-stack.osu` 那条要红。
- 星级 golden 仍全过，`npm run check` 退出 0。
- 档位 haiku max，一段，不开浏览器。
