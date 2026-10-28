# 20d：绿线 SV 写进 effect 点（mania 的滚动速度、taiko 难度的替代读法收口）（追加票）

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

- 18f 让 taiko 的 `scrollPxPerMsAt` 读 difficulty 点的 SV 并按 [0.01, 10] 夹紧。本仓 parser 写进 difficulty 点的 SV 与官方一样**不夹紧**（官方 `DifficultyControlPoint` 的 bindable 是 `Disabled = true`），所以这组数值与官方 effect 点的 `ScrollSpeed`（同样来自绿线、同样按 [0.01, 10] 夹紧，`EffectControlPoint.cs:22-26`）在全部取值上一致。
- 本票把 effect 点补上之后，`scrollPxPerMsAt` 顺手改成读 `effectPointAt(...).scrollSpeed`——不是修缺陷，是让「读哪个控制点」与官方同源，免得以后两条路径再分叉。18f 的单测保留。

## 第一段派发（2026-10-29，leader）

- 档位改成 haiku max（票面原写 sonnet xhigh）：要做的 1–4 条与验收已经逐条写清，第一段是照规格写代码与单测，不需要判断；第二段的端到端与视觉另派。
- 第一段写代码、不开浏览器：解析器、taiko 两处改读 effect 点、经解析器的 mania 单测、golden 逐条比对、spec 只写。[brief](../lane-reports-2026-10-01/20d-evidence/seg1-brief.md)，工作树 `.claude/worktrees/20d`，起点 `lane/20d` = `<pruned>`。
- 冲突面（leader 核过各道对集成分支的三点 diff）：在制的道都不改 `parser.ts`、`controlPoints.ts`、`difficulty/taiko/preprocessing.ts`、`modes/taiko/convert.ts`、`modes/mania/scrollAlgorithm.ts`。
- 端口块 **42610–42619**。
