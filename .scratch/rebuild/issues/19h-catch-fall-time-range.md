# 19h：catch 下落时长按 AR（TimeRange）与下落几何（追加票）

**Status:** done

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

## 19h-a 验收（2026-10-17，leader）

交付原文（证据都在同一目录 `19h-evidence/19h-a/`）：
- 第一段：[`delivery-report-stage1.md`](../lane-reports-2026-10-01/19h-evidence/19h-a/delivery-report-stage1.md)，内容是纯函数、接线、单测与单测变异、预测代码；
- 第二段：[`delivery-report-stage2.md`](../lane-reports-2026-10-01/19h-evidence/19h-a/delivery-report-stage2.md)，内容是浏览器验收。

**结论：接受，提交。D197 核销。19h 不关票，19h-b 接着放行。**

**leader 的复核**：
- **读 diff**：
  - `catchFall.ts`：`CatchFallModel` 由 AR 派生，是唯一出处；`model` 必填；T 不取整，夹在 [50, 20000]；P 复用 `arToPreemptMs`，先转 float32 再截断。
  - `CatchRuleset`：在 `loadBeatmap` 里用改后的 AR 算一次。
  - 渲染器：存活起点、位置、外层变换（以 `S − P` 为原点）、blob 层转速起点（`S − L`）、光晕（L）都接到 `fall`。
  - 产品代码里 600 只剩爆炸动画时长和注释，与下落无关。
- **独立复算**：HR 下 AR = 9.8000002，T = 479.9999713897705，P = 479，L = 589.09。S−240 时刻的位置，用 T 算是 119.99999，用 P 算是 119.5407，用 600 算是 164。与 spec 一致。
- **单测变异**：28 条，25 条被打红。存活的 3 条是代数上等价的写法，见第一段交付第 3 节。
- **端到端**：
  - 新 spec 7 条在基线上全红：AR9 只红在存活边界、早物件、光晕、blob 起点这几项，位置读数是绿的，符合预期。终稿 ×1 和 ×3 都全绿。
  - 拔线变异 m1–m7 各自打红的用例与预测一致，见第二段交付第 3 节。
- **质心容差 0.5 → 1.0 px**（`19f-hit-state` 漏接那条）：实现方给的解释是 blob 相位变了，但没验证。leader 做了 A/B：两份副本只差 blob 层转速的起点。
  - 改回 `S − P`（AR9 下就是旧的 `S − 600`）：质心偏差回到基线那组数：−0.187 / −0.212，−0.224 / −0.305 / −0.391 / −0.460。
  - 终稿：−0.292 / −0.312，−0.329 / −0.403 / −0.477 / −0.540。
  - 两组都与实现方报的数逐位相同。偏移全部来自 Q5 有意改动的 blob 相位，与位置无关（位置由钩子的 `canvasY` 钉到 3 位小数），所以接受新容差。
- **`19f-argon-pixels` 隐藏通知条**：「导入完成」通知是 DOM 元素，截图里有，画布读回里没有；新的光晕帧在页面顶部，正好被它挡住。只用 `visibility` 隐藏，不改布局，接受。
- **leader 复跑**：新构建（槽位 `19h-a-lead`，`--gpu --trace off`），27 个文件 152 条：151 通过，1 失败，用时 25.7 分钟。
  - 失败的是 `19b:488`，属于 D102 的第一种失败模式：Escape 落在 fruit2 判定之后，被当成退出。
  - 同一产物单跑 ×8：7 过 1 红，红在第二种模式，α 偏差 0.0329。实现方在基线副本上单跑 ×8 也是 7 过 1 红。两边比例相同，所以判为 D102 原有的不稳定。
  - 日志在 `19h-evidence/19h-a/leader/`。
- **看图**：8 张里 leader 看了 4 张。
  - AR3 果实雨：6 个，间距约 115 px，最下面那个漏接后越过接盘线继续落、变暗；
  - AR10 果实雨：1 个满亮，1 个漏接；
  - AR3 香蕉雨：17 根，上面几根有水平光晕线，往下逐根变淡；
  - AR10 香蕉：y≈105 的光晕线亮，y≈215 的很淡，与 AR3 同一纵坐标处的淡度一致。

  都和记录一致，没有要改的。

**裁定**：
1. **视觉循环登记为偏离：有效轮数 1。** 第 1 轮（AR3）和第 2 轮（AR10）之间没有改产品代码，按 19f-a 的口径合计 1 轮。第 3 轮放在 19h-b，锚点和遮罩会改画面，那一轮是真正的新一轮。补救是 leader 亲看 4 张。
2. **`19b:488` 是 D102 原有的不稳定，不是 19h 引入的**：
   - 实现方的基线回归红过一次，偏差 0.0306；leader 的终稿回归红在第一种模式；两边各单跑 ×8，都是 7 过 1 红。
   - 读数追加到 D102，由 02g 承接。
3. **留给 19h-b**：
   - AR3 最上面的果实（页面 y 约 27–37）与顶部进度条重叠，锚点改到 115.2 以后要重看；
   - 新 spec 的 `PLAYFIELD_ORIGIN_Y_UNITS`，以及三份 19f spec 的 `playfield()`，随锚点一起改；
   - `19f-argon-pixels` 的光晕帧在页面顶部，锚点下移后要重新选帧。

## 19h-b 验收（2026-10-18，leader）

实现方交付原文：[`19h-evidence/19h-b/delivery-report.md`](../lane-reports-2026-10-01/19h-evidence/19h-b/delivery-report.md)，证据在同一目录。

**结论：接受，提交。**

**leader 复核**：
- **读 diff**：
  - `catchTransform.ts`：锚点照官方 `:55` 写成 `768·((1−0.8)/4·3)`，等于 115.2。新增的 `computeVisibleArea` 顶边是 `gameOffsetY`，底边是 `gameOffsetY + 968·gameScale`，横向不裁。
  - 渲染器：新增 `visible-area` 容器，装下 6 个 `catch-*` 层和 atlas 探针。遮罩只在真的会裁到时才挂，4:3 及更宽的窗口上不进渲染树。
  - 新增的写入型钩子 `__owCatchVisibleAreaMode` 只供测试调用，与 `__owCatchLayerVisible` 是同一类先例，接受。
- **测试侧的改动**：
  - `19e` 的探针点改为相对接盘线取，偏移 0、8、182 与原来逐个相同。另外隐藏 `hud-progress`：那行 DOM 文字压在截图区下沿，截图里有、画布读回里没有。
  - `19f-hit-state` 漏接那条：圆盘下缘出了舞台时不量质心，因为被舞台裁掉一截的圆盘，质心会偏向舞台内。位置仍由钩子的 `canvasY` 钉到 3 位小数。
  - 三份 19f spec 的 `playfield()`、19h 两份 spec 的锚点常量同步改成 115.2；`catchHyperTint.test.mts` 的手算值同步更新。
  - 以上都有几何上的理由，没有放宽被测的量。
- **实现方的验证**：
  - 新 spec 7 条：基线 0 过 7 红；终稿 ×3 共 21 条全绿。
  - 接盘线实测等于官方公式的预测：1280×720 下 618，1024×768 下 659.2，1600×600 下 515，1000×1000 下 768.75，600×1200 下 761.25。
  - 拔线 m8–m13 全红：锚点改回、去掉遮罩、只铺 playfield 宽、顶边取 0、一律挂、底边少 200。
  - 16:9 下强制挂遮罩与不挂逐像素相同。跨构建比较：终稿与 m9 0 像素不同，draw call 逐帧相同。
- **`gameplay-four-modes:30`（catch）的不稳定**：实现方在机器忙时终稿 ×10 红了 8 次，但没在同样负载下跑基线。leader 补了对照，记录在 `19h-evidence/19h-b/leader/load-ab-README.txt`：
  - 28 线程 CPU 加压下，基线与终稿交替各跑 6 次，都是 6/6 过，单次用时 14–18 s，两边没有差别。
  - 机制：舞台出现后要等加载期结束、时钟开始走，HUD 才挂上；忙时这段间隔达到 6.9 s，而用例只等 5 s。19h-b 没有加任何异步加载。
  - 所以判为用例阈值脆弱，登记 D203 → 02g。
- **leader 复跑**：新构建（槽位 `19h-b-lf`），28 个文件 159 条全部通过，用时 26.1 分钟。其中包括 `gameplay-four-modes` 和 `19b:488`。日志在 `19h-evidence/19h-b/leader/`。
- **看图**：leader 看了 4 张。
  - 16:9 HR：接盘线在 618。
  - 1000×1000：最上面的果实在 y=125 处被一条直边切掉，那就是遮罩顶边，等于 (1000 − 750)/2；接盘线在 768.75。
  - 同一视口左缘：果实在 y=125 被切，伸出 playfield 左边界的部分照常画出。
  - 进度条与果实交叠的放大图：层序由 CSS 定，舞台画布 `z-index: 1`，HUD `z-index: 5`，HUD 在上，与官方 HUD 叠在玩法层之上一致，不是缺陷。

**裁定**：
1. **视觉循环登记为偏离**。19h 合计 2 个有效轮：19h-a 的 AR3、AR10 算 1 轮；19h-b 的第 3、4 轮之间没有改动，也算 1 轮。没到 3 轮，不为凑轮数造改动。补救是 leader 在两次交付里共看了 8 张。
2. **遮罩底边没有像素级证据**：画面里没有物件能落到底边（底边在画布之外），只靠钩子给出的矩形断言（m13）钉住。照实记录，不另登记。

## 关票（2026-10-18，leader）

- **DEBTS**：D197 已在 19h-a 核销。承接方是本票的行，没有别的未闭环。本票登记出去两条：
  - D202：起播时刻 → 16c；
  - D203：`gameplay-four-modes` 等 HUD 的阈值 → 02g。
- **阻塞**：16c、22h 阻塞栏里的本票已划掉。
- **证据**：
  - [`19h-evidence/phase1-design.md`](../lane-reports-2026-10-01/19h-evidence/phase1-design.md)
  - [`19h-evidence/19h-a/`](../lane-reports-2026-10-01/19h-evidence/19h-a/)
  - [`19h-evidence/19h-b/`](../lane-reports-2026-10-01/19h-evidence/19h-b/)
