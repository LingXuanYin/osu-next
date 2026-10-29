# 22k：taiko 与 mania 的专属 mod：SW / CS / Random；HO / IN / NR / CS（追加票）

**阻塞于**：**22d**（mania 变速判定窗先与官方一致）、**22c**（组合顺序）。**22i**（mania Cover 的设置值）。
**性质**：功能 parity（功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 58、59、60、119、120、121、122、170、171、172、175、176 从未开票；DEBTS **D117** 的组 A。

## 现象

- **面板上没有任何 taiko / mania 专属 mod**：`src/mods/catalogue.ts:1-9` 的「尚未分票」名单里**完全没有提**这些（只有 HD/FL/NF/RX/SO/MR/RD/SD/PF 八个），所以这 13 条连「已知欠账」都不是。
- **倍率表有零星痕迹**：`src/scoring/modScoreMultiplier.ts:293`（mania NR）、`:303`（mania HO）。taiko 侧一条都没有。
- **共享 acronym 没有二级查找**：mania 与 taiko 的 Constant Speed 都叫 `CS`，`catalogue.ts` 的「按 ruleset 分桶、acronym 只在桶内唯一」原则（`src/mods/catalogue.ts:10-11` 注释）已写明，但还没有实际的两条 CS 记录。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Taiko/Mods/TaikoModSwap.cs`：咚咔互换的实现层（`IApplicableToBeatmapConverter`？还是判定层？开工时亲读）。
   - `TaikoModConstantSpeed.cs`、`TaikoModRandom.cs`、`TaikoModRelax.cs`（taiko 的 Relax 在故事 61，与 **22g** 的 RX 同一份语义——**归属说明见第 5 条**）、`TaikoModHidden.cs`、`TaikoModFlashlight.cs`（后两个的常量归 **22h**）。
   - `osu.Game.Rulesets.Mania/Mods/ManiaModHoldOff.cs`：长条→普通音符的变换 + **按最常见拍长反向缩放绿线滚动速度**（故事 119 原文点名）。
   - `ManiaModInvert.cs`：在空档补长条，`duration` 的公式（故事 120 写 `max(gap/2, gap - beatLength/4)`，**开工时回参照树核实这条公式**）。
   - `ManiaModNoRelease.cs`：尾判定的改动位置（判定代码层，不是谱面变换）。
   - `ManiaModConstantSpeed.cs`、`ManiaModRandom.cs`、`ManiaModMirror.cs`。
   - `osu.Game/Rulesets/Mods/ModRandom.cs` 与 mania 侧：重排对象与种子来源。
2. **两张票的分工**：本票**不**做 mania 的 Cover/FadeIn/HD/FL（→ 22h），**不**做 Mirror/Random 的 osu!/catch 侧（→ 22f）。本票只做 taiko 与 mania 的专属差异与专属 mod。
   - ⚠️ 与 22f 的 `applyModsToBeatmap.ts` 变换**必须串行**（同一份谱面变换，官方在 `AfterConversion` 相位施加）。plan.tsv 特意把本票与 22f 分开、文件不重叠，开工时确认那是真的不重叠。
3. **手感常量**：taiko 的 Hidden 淡出、Flashlight 半径 200 归 22h；本票只做行为。
4. **引擎内常量**：`osu.Game.Rulesets.Mania` 的滚动速度缩放（HO）、`TaikoHitWindows` 的 RateAdjustedHitAnimation（故事 52，归 **18b**）。
5. **故事 61（taiko Relax）不归本票**：它与 **22g** 的 RX 是同一份自动点击语义。**2026-10-14 leader 裁定归 22g**（`TaikoModRelax` 与 `ModRelax` 基类同源，拆两票会把同一份语义写两遍）。原文留档：plan.tsv 曾把它列在本票。开工差异，并进 22g；否则在本票做，且两边都不重复实现。**票面待实现方核实后二选一，不要两票都做。**
6. **面板项与实效同期**：SW / CS（taiko）/ CS（mania）/ HO / IN / NR / RD（mania）等 acronym 进 `catalogue.ts` 的对应模式桶。

## 验收条件

1. 规则表逐条带出处；两个 `CS` 在面板里按模式互不干扰（故事 172 原文要求）。
2. 单测：HO 把长条换成普通音符后，谱面物件类型与绿线速度逐项等于官方公式现算；IN 补出的长条时长按官方公式；NR 的尾判定放宽倍率；SW 的咚咔互换逐物件。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：开 HO 打一局 mania，读游玩中不存在长条物件；开 SW 打一局 taiko，读咚咔分类互换。两处各自拔线必须红。
4. 组合顺序：与 22c 的表逐条对齐，新 mod 加进正确的相位。
5. 回归：`tests/22c-mod-composition.spec.ts`、`tests/gameplay-four-modes.spec.ts`、mania/taiko 各自 spec；`npm run check` 退出 0。
6. 视觉循环 ≥3 轮：mania 的 HO/IN 改变谱面形状，属观感面。

## 红线 / 约束

- port 块：**42260**。
- `applyModsToBeatmap.ts` 与 22d/22e/22f 同一文件，串行。
- 面板不得出现可勾选但无效的 mod。

## 补充（2026-10-29，leader，20c 第一段审查裁定 6）

- NR 换出来的长条要保留原长条的 `PlaySlidingSamples`（`ManiaModNoRelease.cs:87`）。这个属性由 20c 加在 mania 的列物件上。
- HO、IN 换出或补出的物件同样照官方带不带这个属性，开工时一并核。

## 第一阶段派发（2026-10-29，leader）

- 阻塞复核：22c、22d 已关；22i 只管 mania Cover 的设置值，本票不做 Cover，不挡第一阶段。
- 第一阶段只读、只写笔记，haiku max，借 leader 的工作树（D 盘空间紧，不另开工作树）：官方规则表（每个 mod 的实现层与公式，HO 的绿线缩放、IN 的时长公式回源核）、本仓现状、设计与分段、与 `lane/22e`、`lane/22i`、`lane/20c`、`lane/20i`、`lane/20d` 的文件重叠。[brief](../lane-reports-2026-10-01/22k-evidence/seg1-brief.md)。
