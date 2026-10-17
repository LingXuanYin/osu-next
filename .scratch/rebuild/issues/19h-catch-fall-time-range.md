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

## 裁定（2026-10-17，leader，审第一阶段后）

第一阶段报告：[`19h-evidence/phase1-design.md`](../lane-reports-2026-10-01/19h-evidence/phase1-design.md)。报告里本仓的行号对应 `<pruned>`。

**leader 回源核过的承重链**（`pinned-b11b274d`，读源码，没有跑官方）：
- **T 和 P 是两个量**：`DrawableCatchRuleset.cs:32,44` 的 `TimeRange` 不取整；`CatchHitObject.cs:153` 的 `TimePreempt` 用 `DifficultyRangeInt`。
- **存活起点是 `S − T·(1 + 100/440)`**：
  - 包围盒外扩 100：`ScrollingHitObjectContainer.cs:208-235`；
  - 取 `Math.Min(S − MaximumJudgementOffset, …)`：同文件 `:237-242`；
  - 显示起点的算法：`ConstantScrollAlgorithm.cs:8-12`；
  - catch 用 `HitWindows.Empty`（`CatchHitObject.cs:184`），偏移为 0；
  - catch 注册了对象池（`CatchPlayfield.cs:86-91`），而 `DrawableHitObject.cs:255-258` 的 `InitialLifetimeOffset` 覆盖只对非池化的物件生效。
- **香蕉光晕以存活起点为基准**：`DrawablePalpableCatchHitObject.cs:20`（`DisplayStartTime => LifetimeStart`）、`ArgonBananaPiece.cs:112-120`。
- **垂直锚点**：官方 `CatchPlayfieldAdjustmentContainer.cs:55` 是 `768·((1−0.8)/4·3) = 115.2`；本仓 `catchTransform.ts:25` 是居中算出的 76.8。

**裁定**：
1. **出处**：采用报告 §3.1。
   - AR 先变成 `CatchFallModel { timeRangeMs, timePreemptMs, lifetimeLeadMs }`。ruleset 在 `loadBeatmap` 里算一次，渲染器每帧读。
   - `model` 必填，不给默认值（Q6）。
   - `timePreemptMs` 复用 `arToPreemptMs`。
   - T 夹在 [50, 20000]，只用单测钉住（Q9）。
2. **位置纯线性、不钳位**：开头不足一个下落时长的物件，与其它物件同速（报告 §3.2）。19f 裁定 8 留给本票的那一条，在这里兑现。
3. **19f 视觉的基准**照报告 §3.3：
   - 光晕用 L（Q4）；
   - 香蕉缩放旋转、水滴自旋用 P，原点 `S − P`；
   - blob 层转速的起点用存活起点 `S − L`（Q5）。

   读数 5 的「AR 无关」断言，检查的是我们的实现与我们的预测一致，不证明官方行为；官方一侧的依据是上面核过的源码链。
4. **垂直锚点改成 115.2（Q1），同时加官方的「Visible area」纵向遮罩（Q2，leader 改判：报告建议不做）**：
   - 两者出自同一个容器。4:3 及更宽的窗口上，遮罩顶边就是画布顶边，换算是 playfield Y −72；只有更高的窗口才会被裁。
   - 遮罩只裁纵向，横向不裁：官方注释写明两侧的打击爆炸不能被裁。
   - 桌面的目标尺寸是 1024×768（`OsuGame.cs:940`），所以 `CatchPlayfieldAdjustmentContainer.cs:63-75` 里移动端的缩小不适用。
   - 锚点与遮罩放在 19h-b，单独交付，可以单独回退。
5. **起播留白（Q3）不在本票**：
   - 官方 catch、mania、taiko 用 `DrawableRuleset.cs:64` 的「第一个物件 − 2000」；osu! 自己覆盖（`DrawableOsuRuleset.cs:82-91`）；再在 `MasterGameplayClockContainer.cs:79-100` 里与故事板最早事件、`AudioLeadIn` 取最小。
   - 本仓四个模式各用一个提前量，`AudioLeadIn` 解析了但没用上。
   - 这是四个模式共同的偏离，登记 D202，开新票 16c 承接。
   - 本票里 `getRecommendedStartTimeMs` 只把 `preemptMs` 换成 `fall.timePreemptMs`，行为不变。
6. **DA 只在 Node 层验（Q7）；加一条 DT 对照用例（Q8）。**
7. **拆分**：先做 19h-a（报告 §6），19h-a 提交后再放行 19h-b（锚点、遮罩、视觉第 3 轮）。19h-a 分两段：
   - 第一段不开浏览器：纯函数、单测与单测变异、接线、spec 与 helper 的预测代码改动、离线重选像素帧。
   - 交回后，等浏览器空闲，leader 放行第二段：新 spec 基线红终稿绿、变异 m1–m7、回归、视觉第 1、2 轮、`npm run check`。
