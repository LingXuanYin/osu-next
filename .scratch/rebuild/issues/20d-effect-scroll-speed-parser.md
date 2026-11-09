# 20d：绿线 SV 写进 effect 点（mania 的滚动速度、taiko 难度的替代读法收口）（追加票）

**Status:** done

**阻塞**：18f（同改 `src/modes/taiko/convert.ts`，串行）。**性质**：功能 parity（mania 滚动速度 + taiko 难度的取值出处）。**起因**：18f 第一段实现方的「其他发现」第 1、2 条，leader 2026-10-19 回源核实，DEBTS **D243**。

## 现象

- **本仓**：`src/beatmap/parser.ts:635` 对**所有** ruleset 都写 `{ kind: 'effect', time, kiaiMode, scrollSpeed: 1 }`，全仓没有别处再写 `scrollSpeed`（`grep -rn scrollSpeed src` 只有读）。
  - **mania 的绿线 SV 因此在游玩里完全不生效**：`src/modes/mania/scrollAlgorithm.ts:98` 的倍率读 `effect.scrollSpeed`（照官方 `MultiplierControlPoint.cs:24`），拿到的恒是 1。`src/modes/mania/scrollAlgorithm.test.mts:7-15` 的头注释在 20 号票当时就写明了这个缺口，测试**绕开 parser** 手造控制点，所以单测绿、产品不生效。
  - **taiko 难度同样是替代读法**：`src/difficulty/taiko/preprocessing.ts:146-166` 的 `effectiveScrollSpeedAt` 读 `difficultyPointAt(...).sliderVelocity`，注释写明是「替代实现，非直接读取」（替代本身是对的：官方 taiko 难度读 `EffectPointAt(startTime).ScrollSpeed`，`TaikoDifficultyHitObject.cs:122-125`，与 `SliderVelocity` 是同一个 speedMultiplier）。但它读到的 SV **没有夹紧**，官方 `EffectControlPoint.ScrollSpeed` 的 bindable 上下限是 [0.01, 10]（`EffectControlPoint.cs:22-26`），difficulty 点的夹紧是 [0.1, 10]。只在 SV 越界（< 0.1）的谱面上影响星级。
- **官方**（leader 回源核过，`pinned-b11b274d`）：`LegacyBeatmapDecoder.cs:555-558`——「osu!taiko and osu!mania use effect points rather than difficulty points for scroll speed adjustments」，`onlineRulesetID == 1 || == 3` 时 `effectPoint.ScrollSpeed = speedMultiplier`。

## 要做的

1. `parser.ts` 的 effect 点照官方：`beatmap.general.mode` 是 taiko 或 mania 时写 `clamp(speedMultiplier, 0.01, 10)`，其余 ruleset 保持 1。先确认 `[General] Mode` 在 `[TimingPoints]` 之前解析（现文件在 `:285-287` 读 Mode，TimingPoints 在 `:600` 之后）；本项目的 `rulesetId` 只有这四个值，没有转谱路径。
2. `controlPoints.ts:76` 的 `isRedundant` 已经在比较 `scrollSpeed`（照官方 `EffectControlPoint.IsRedundant`），mode 判断加进去之后不必再改；要核的是：加了这条之后时间点行会不会重新产生多余的点。
3. 端到端 / 单测：
   - mania：一张带绿线 SV 的合成谱面，**经 `parseBeatmap`** 走完 `buildMultiplierControlPoints` → 屏上位置与官方公式一致；拔线（把 scrollSpeed 改回 1）必须红。
   - `scrollAlgorithm.test.mts` 的头注释更新：缺口已补，绕开 parser 的手造控制点保留（它测的是算法本身）。
   - taiko 难度：`effectiveScrollSpeedAt` 改成直接读 effect 点（19 号票起的注释同时删掉「替代实现」那段），跑 22c 与 taiko 难度的 golden，逐条比对；越界 SV 的用例补一条（夹紧到 0.01）。
4. 回归：`22c-mod-composition`、`22h2`、`18d`、mania 的 spec、`beatSync` / `jukebox` 的单测（它们引用 `scrollSpeed`，先核是不是只造夹具）。

## 验收

1. mania 绿线 SV 在真实游玩里生效（端到端读屏上位置），拔线红。
2. taiko 难度的 `effectiveScrollSpeedAt` 直接读 effect 点；golden 星级逐位不变（除越界 SK 的用例按官方夹紧后改变，逐条写「原值 → 新值 + 理由」）。
3. `npm run check` 退出 0；相关 spec 逐文件记通过数。
4. 视觉循环：mania 两段不同 SV 的同一屏截图，预测先落盘。

档位 sonnet xhigh；浏览器段排进通道。关票时核销 D243。

## 与 18f 的接口（2026-10-19，leader 审 18f 第一段时记下）

- 18f 让 taiko 的 `scrollPxPerMsAt` 读 difficulty 点的 SV 并按 [0.01, 10] 夹紧。~~本仓 parser 写进 difficulty 点的 SV 与官方一样**不夹紧**（官方 `DifficultyControlPoint` 的 bindable 是 `Disabled = true`）~~（**2026-10-29 更正**，见「第一段中途裁定」1：官方 difficulty 点按 [0.1, 10] 夹紧，`Disabled = true` 只在 `DEFAULT` 实例上；本仓不夹紧，与官方不一致）。18f 的结论仍然成立，理由是：本仓 difficulty 点存的是原始 SV，18f 把它夹到 [0.01, 10]，与官方 effect 点的 `ScrollSpeed`（同一个原始 SV、同样夹到 [0.01, 10]，`EffectControlPoint.cs:22-26`）逐值相同。
- 本票把 effect 点补上之后，`scrollPxPerMsAt` 顺手改成读 `effectPointAt(...).scrollSpeed`——不是修缺陷，是让「读哪个控制点」与官方同源，免得以后两条路径再分叉。18f 的单测保留。

## 第一段派发（2026-10-29，leader）

- 档位改成 haiku max（票面原写 sonnet xhigh）：要做的 1–4 条与验收已经逐条写清，第一段是照规格写代码与单测，不需要判断；第二段的端到端与视觉另派。
- 第一段写代码、不开浏览器：解析器、taiko 两处改读 effect 点、经解析器的 mania 单测、golden 逐条比对、spec 只写。[brief](../lane-reports-2026-10-01/20d-evidence/seg1-brief.md)，工作树 `.claude/worktrees/20d`，起点 `lane/20d` = `<pruned>`。
- 冲突面（leader 核过各道对集成分支的三点 diff）：在制的道都不改 `parser.ts`、`controlPoints.ts`、`difficulty/taiko/preprocessing.ts`、`modes/taiko/convert.ts`、`modes/mania/scrollAlgorithm.ts`。
- 端口块 **42610–42619**。

## 第一段中途裁定（2026-10-29，leader）

实现方读官方时查出票面一处前提错误，按 brief 停下报告（笔记在 `lane/20d` 工作树的 `.tmp/20d/evidence/seg1/`：`notes-01-rules.txt`、`notes-02-discrepancy-and-consumers.txt`，改前的 golden 输出在 `golden-before/`，16 个文件 314 条全过）。leader 回源核过（`pinned-b11b274d`）：

1. **官方 difficulty 点夹紧到 [0.1, 10]**：`DifficultyControlPoint.cs:24-28` 的 `SliderVelocityBindable` 是 `MinValue = 0.1, MaxValue = 10`，`Disabled = true` 只在 `:16-19` 的 `DEFAULT` 上；`LegacyBeatmapDecoder.cs:545-549` 经 `SliderVelocity` 的 setter 写入，写的时候就夹住了。本仓 `parser.ts:634` 写原始值。「与 18f 的接口」第 1 条已就地更正。
2. **difficulty 点的夹紧并进本票**：和 effect 点是同一个函数的相邻一行、同一个来源（绿线的 `speedMultiplier`），本票本来就要跑全部 golden。
   - 受影响的消费点（实现方普查，leader 读过其中三处）：
     - `parser.ts:846`、`stacking.ts:23` 的 `scoringDistance` 直接乘 SV，越界时与官方不同；
     - `difficulty/taiko/objectModel.ts:59-61, 83` 的 precision-adjusted 拍长按 [10, 10000] 夹，等于 SV 的 [0.01, 10]，原始 SV 落在 [0.01, 0.1) 时与官方（先夹到 0.1）不同；
     - `difficulty/osu/objectModel.ts:132-134, 283`、`catch/objectModel.ts:60-62` 的拍长按 [10, 1000] 夹，等于 SV 的 [0.1, 10]，夹不夹结果都一样。
   - 做法：`parser.ts:634` 写 `clamp(speedMultiplier, 0.1, 10)`，照官方在写入处夹，消费点不改。
   - golden：夹具里原始 SV 落在 [0.1, 10] 之外的行，逐条列出来；有变化的写「原值 → 新值 + 理由」。
3. **影响范围更正**：`effectiveScrollSpeedAt` 改读 effect 点之后，只在原始 SV 落在 [0.01, 10] 之外时结果才变（不是票面「现象」第 2 条写的 < 0.1）。
4. Mode 写在 `[TimingPoints]` 之后的非标准文件：本仓与官方都是逐行处理，行为一致，不登记。

## 第一段审查（2026-10-29，leader）

实现方的报告写在返回文本里，要点与笔记入库在 [20d-evidence/seg1/](../lane-reports-2026-10-01/20d-evidence/seg1/)（`notes-01-rules.txt` 规则表；`notes-02-discrepancy-and-consumers.txt` 普查；`golden-table.txt` 改前改后；`mut-summary.txt`、`mutants-diff.txt` 拔线）。代码由 leader 按路径提交在 `lane/20d`（`7851507`）。接受。

**改了什么**
- `parser.ts` 时间点那段：
  - difficulty 点写 `clamp(SV, 0.1, 10)`；
  - effect 点：taiko、mania 写 `clamp(SV, 0.01, 10)`，其余写 1。
- `difficulty/taiko/preprocessing.ts` 的 `effectiveScrollSpeedAt` 改读 effect 点，「替代实现」那段注释删掉，改写成出处。
- `modes/taiko/convert.ts` 的 `scrollPxPerMsAt` 改读 effect 点，常量与二次夹紧删掉。leader 另外删掉了一段留下的孤立注释。
- 新增单测：
  - `beatmap/greenLineSv.test.mts`（11 条，经 `parseBeatmap`，含 Mode 缺省、NaN、越界）；
  - `modes/mania/greenLineSv.test.mts`（2 条，经解析器 → 倍率 → 屏上位置，手算 1 / 0.5 / 2 与 4 : 1）；
  - `difficulty/taiko/greenLineSv.test.mts`（5 条）；
  - `controlPoints.test.mts` 加 3 条去重用例。
- spec 只写：`tests/20d-mania-green-line-sv.spec.ts`。

**leader 复核**
- 直接：
  - 在 `lane/20d` 工作树里整链跑一遍，退出 0，单测 4224 条全过；
  - 逐文件重跑：`greenLineSv`（beatmap）11/11、mania 2/2、taiko 5/5、`convert.scrollSpeed` 6/6、`controlPoints` 23/23、`parser` 47/47；
  - 自己做了一根拔线（mania 不写 effect 点），mania 的两条都红。
- 读 diff：两处夹紧照官方的 setter 上下限；osu、catch 与 Mode 缺省的谱面上 effect 点仍是 1。
- 实现方的数（没逐条重跑）：
  - golden 16 个文件改前改后都是 314/314；oracle 206 行逐行比，星级、连击 0 处变化；
  - 仓内 60 个 `.osu` 夹具扫过，原始 SV 越界的只有 `src/beatmap/fixtures/legacy-decoder/custom-slider-length.osu:16`（osu 模式，0.01 → 0.1），没有测试引用它；
  - 拔线 u1–u5 全红。

**裁定**
1. 实现方的欠账候选 1（difficulty SV 的消费点在越界谱面上的行为变了、没有端到端覆盖）不登记。消费点一行没改，读到的值在写入处就和官方一样了，由 `greenLineSv.test.mts` 的夹紧用例钉住。
2. 冗余点：taiko、mania 上 kiai 相同、SV 不同的绿线现在各自留一个 effect 点，和官方 `EffectControlPoint.IsRedundant` 一致。读 effect 点 kiai 的地方（`beatSync`、主菜单、logo、catch）只看 kiai，不受影响。第二段的回归带上 `shell-toolbar-jukebox`。
3. spec 的 3% 容差是推断，第二段照实测重定。

### 第二段

浏览器：跑 spec（逐次把比值写进 annotations，`--repeat-each 5`）、拔线 e1、视觉循环、taiko 与 mania 回归。[brief](../lane-reports-2026-10-01/20d-evidence/seg2-brief.md)，排进浏览器通道；开工前 leader 把集成分支并进 `lane/20d`。

## 第二段审查与关票（2026-10-30，leader）

**代码**：第二段只改了 spec `tests/20d-mania-green-line-sv.spec.ts`。leader 按路径提交在 `lane/20d`（`f54a2829`），并进集成分支 `3d95c57f`。
- 比值与两段的 Δy、Δt 在断言之前写进 annotations。
- 容差由 3% 收到 1%，理由写在断言旁。

证据入库在 [20d-evidence/seg2/](../lane-reports-2026-10-01/20d-evidence/seg2/)。

**leader 核过的**
- 读了 spec 的 diff。
- 从 `spec-final-repeat5.json` 逐次读 annotations：5 次都通过，每次 dyA = 174.375、dyB = 348.75、dtA = dtB = 500，比值 1.9999999999999998。
- 拔线 e1（解析器给 mania 写回 1）：比值 1，偏差 0.5，红在容差那条断言上（`e1-red-message.txt`）。
- 回归表 `reg/regression-table.txt`：18 份，17 份全绿，都在独显上跑。`shell-toolbar-jukebox` 29/30，红的是 `:964`，从它的 JSON 读出。这条在集成分支上本来就时红时绿（D315、D355）。
- 看了两张截图：
  - `round-1/r1-t15000.png`（1280×720，段 2）：4 行，行距约 174 px；
  - `round-3/r3-1080-t3000.png`（1920×1080，段 1）：7 行，y 约 84、215、346、477、607、738、869，与预测逐行一致。
- 合并态（`3d95c57f`）：检查链退出 0，单测 4696 全过（[close/check.txt](../lane-reports-2026-10-01/20d-evidence/close/check.txt)）。

**裁定**
1. 容差 1% 接受。读数是暂停态 seek 后的纯函数，5 次没有抖动。留到 1% 是给将来按整像素摆放留的余量：每段位移最坏差 1 px，两段合计约 0.86%。
2. 视觉第 2 轮那处不一致：T = 9500 时，顶边那一行（10500）的相对位置按浮点算是 1.0000000000000009，被 `relative > 1` 剔掉，没画出来。原因见 `round-2/edge-check.txt`。
   - 这一行恰好落在可见范围的边上，只差一帧，本身不是 20d 的缺陷。
   - 它暴露的问题更大：mania 的物件到达滚动长度的顶端（舞台顶上留 60 的那条边）时才整块出现，不是从上方滑进来。官方按保守包围盒外扩 100 算出场时刻（`osu.Game/Rulesets/UI/Scrolling/ScrollingHitObjectContainer.cs:208-235`），taiko 的同类问题是 D225。
   - 登记 **D357**，承接方 **20j**：20j 本来就要重做这块内置几何（D348：舞台顶上留 60 → Argon 的 30）。
3. 1920 下 y 有 −0.125 px 的偏差，实现方推断来自换算取整，没有核实。这个量小于一个像素，不登记。

**DEBTS**：承接方是本票的只有 D243（绿线 SV 没有写进 effect 点），核销。证据：
- 第一段：解析器、taiko 难度、taiko 转谱，三处单测，golden 逐位不变；
- 第二段：mania 端到端比值 2、拔线 e1 红。
