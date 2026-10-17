# 19h：catch 下落时长按 AR（TimeRange）与下落几何（追加票）

**阻塞**：~~**19f**~~（同一文件 `src/modes/catch/CatchPlayfieldRenderer.ts`；✅ 2026-10-17 已关，见 19f 票面「关票」）。**22h** 的 catch 一段排在本票之后：Hidden 的淡出以 preempt 为基准。
**性质**：数值 parity，以及功能 parity（改 AR 的 mod 在 catch 里的可见效果）。**起因**：DEBTS **D197**（2026-10-16 leader 审 19f 第一阶段时登记；报告 [`19f-evidence/phase1-design.md`](../lane-reports-2026-10-01/19f-evidence/phase1-design.md) 列为未登记项）。

## 现象

- **本仓**：`fallPositionY`（`src/modes/catch/CatchPlayfieldRenderer.ts:108-113`）和 `render()`（`:1354`）把下落时长写死为 600 ms，相当于 AR 9。
- **官方**：
  - `osu.Game.Rulesets.Catch/UI/DrawableCatchRuleset.cs:32,44`：`TimeRange = DifficultyRange(AR, 1800, 1200, 450)`；
  - 物件的 `TimePreempt` 用同一个区间（`osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs:153,194-206`）。
- **后果**：
  - AR 不是 9 的谱面，下落速度都不对；
  - HR、EZ、DA 对 AR 的改动在 catch 里看不出来；
  - 以在屏时长为基准的视觉跟着偏：Argon 香蕉光晕的时间窗（`ArgonBananaPiece.cs:103-104,112-120`）、水滴自旋（`DrawableDroplet.cs:47-48`）、香蕉的缩放与旋转（`DrawableBanana.cs:68-75`）。
- **本仓已有的部分**：`src/modes/catch/CatchRuleset.ts:97,174` 已经按 AR 算出 `preemptMs`，但只用在起播前的留白（`:243-249`）。

## 要建什么

1. **官方规则表**，逐行带 `file:line`：
   - `TimeRange` 与 `TimePreempt` 的来源与取整（`DifficultyRange` 和 `DifficultyRangeInt`）；
   - mod 改了 AR 以后的取值；
   - 滚动几何：物件从哪里出现、接盘线在哪里、`ConstantScrollAlgorithm` 的滚动长度。
2. **下落时长只有一个出处**，从 ruleset 取。`fallPositionY` 的签名随之改，测试里的预测函数也用同一个出处。
3. **几何对照**：出现位置与接盘线位置照官方核对。与本仓 `SPAWN_Y = -100`、`CATCHER_LINE_Y = 340` 不同的，照官方改，写明原值和新值。
4. **19f 的视觉**：所有以在屏时长为基准的部分，都改用这个出处。19f 的裁定第 10 条已经要求它们共用一个出处。

## 验收条件

1. 规则表逐行带出处。
2. **新 spec**：
   - AR 3、5、9、10 各一张合成谱面，在固定的几个谱面时刻读物件的纵坐标（钩子或像素），与按官方公式算出的预测比较；
   - HR、EZ 各一条；
   - 每条都有拔线对照（恢复 600 ms），必须红。
3. **回归**：catch 的全部 spec，以及所有调用 `fallPositionY` 的测试。catch 的 spec 包括 `19b-*`、`19d-*`、`19e-*`、`19f-*`、`39c-catch-gameplay`、`gameplay-four-modes`、`gameplay-real-input`、`gameplay-pause-fail`。改动的断言写「原值 → 新值 + 理由」。
4. **视觉循环**至少 3 轮，预测先落盘，低 AR 与高 AR 各截一轮。
5. `npm run check` 退出 0。
