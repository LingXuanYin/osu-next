# 22k：taiko 与 mania 的专属 mod：SW / CS / Random；HO / IN / NR / CS（追加票）

**Status:** done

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

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记、官方源码副本、本仓副本入库在 [22k-evidence/seg1/](../lane-reports-2026-10-01/22k-evidence/seg1/)（`notes-01`–`notes-06`，`notes-06-findings.txt` 是给 leader 的清单）。

**leader 回源核过的**（`pinned-b11b274d`）
- `osu.Game.Rulesets.Mania/Mods/ManiaModInvert.cs:31-76`：每列把单点与长条头的时刻排序，相邻两个时刻之间生成一个长条，时长 `max(间隔/2, 间隔 − 拍长/4)`，拍长取后一个时刻的 timing 点；每列最后一个时刻不生成物件；长条不放滑行音（`:66` 的注释）；最后清空 Breaks。**只出长条，不出单点。**
- `ManiaModNoRelease.cs:31-87`：类型是 DifficultyReduction；尾判定在按住且到达尾时刻时给 `GetCappedResult(Perfect)`，头没打中或身体断过会被封顶；换出来的长条保留 `PlaySlidingSamples`。
- `osu.Game.Rulesets.Taiko/Mods/TaikoModRelax.cs:12-36`：任何一个键都能打咚咔，摇铃不用交替；不自动击打。

**票面更正**
1. 「现象」第 1 条的名单是九个，不是八个；第 2 条「taiko 侧一条都没有」不对，`src/scoring/modScoreMultiplier.ts:209`（taiko CS 0.9）、`:211`（RX 0.1）都有。
2. 验收第 2 条「NR 的尾判定放宽倍率」不对：官方 NR 不放宽窗口，是到尾即给最高判定（有封顶）。

**裁定**（官方与 spec 不一致的，照官方，按三层 parity 的功能 parity）
1. **IN 照官方**（L1）：只出长条，每列最后一个时刻丢掉，清空 Breaks，不放滑行音。spec 120 写的「原长条变打点」不采用。
2. **HO 照官方**：长条换成单点，头采样取第 0 个节点（`ManiaModHoldOff.cs:47`）；所有 effect 点的滚动速度乘 `换前最常见拍长 / 换后最常见拍长`（`:58-61`）。
3. **NR 照官方**（L4）：到尾且按住给 Perfect，经 `GetCappedResult` 封顶（头没中、身体断过）。spec 171 的「直接给最高判定」与验收第 2 条照此改读。
4. **SW 照官方**（L3）：咚咔互换时采样跟着改（`Hit.cs:55-71`：中心变边缘加 clap，边缘变中心去掉 clap 与 whistle）；颜色跟着类型走，用本仓自己的色值。
5. **两个 CS 照官方**（L7）：mania 在 `scrollAlgorithm.ts` 加恒速分支；taiko 的时间范围按最常见拍长（`DrawableTaikoRuleset.cs:89-92`）。taiko 那处改的是 `convert.ts`，排在 20d 并入之后。
6. **Random、Mirror 四个模式都归 22f**（L5）：照 22h 票面 2026-10-14 的裁定与 22f 自己的「四模式」。本票不做 taiko 与 mania 的 RD、MR；spec 故事 60（taiko RD）转给 22f。种子（L2、L9、L10）一并归 22f，22k 读到的事实写进 22f 票面。
7. **taiko 的 HD、FL**（L6）：22h 已做（`catalogue.ts:65`、`:67` 四个模式都有），本票第 3 条作废。
8. **taiko RX 归 22g**（L8）：22g 第 6 条「四个模式的自动点击」不对，那张票面加了更正。
9. **目录改成按 (模式, acronym) 取**：两个 CS 撞名，本票改 `catalogue.ts` 的取法（MOD_RANKED 等按 acronym 作键的表一起改）。`lane/22e` 也改这个文件，排在 22e 并入之后。
10. **倍率照官方**：NR、HO、mania CS 0.9（`ManiaScoreMultiplierCalculator.cs:23`、`:50`、`:51`），taiko CS 0.9，IN、SW 为 1。实现时与本仓的表逐项对。

**范围**：SW、taiko CS、mania CS、HO、IN、NR 六个。必须一起上的组：{HO, IN, NR}（三者互斥，面板项与实效同期）；每个 CS 与它的渲染。

**分段与先后**
- A（不开浏览器）：纯函数与单测（HO、IN、NR 的判定规则、SW、两个 CS），目录改成 (模式, acronym)，面板项、倍率、互斥组。等 22e、20c、20i、20d 并进集成分支：HO、IN、NR 落在 20c/20i 新建的 `columnObjects.ts` 上，SW、taiko CS 改 20d 改过的 `convert.ts`。
- B（开浏览器）：真实入口的端到端（HO 开局后没有长条、SW 开局后咚咔互换，各带拔线），回归（22c、gameplay-four-modes、mania 与 taiko 的 spec），视觉循环 ≥ 3 轮（HO、IN 的谱面形状，CS 恒速，SW 的音效与颜色）。
- 与 22f 同改 `applyModsToBeatmap.ts`，两票串行，谁先开工谁先做，另一张开工前并入集成分支。

## 22f 转来（2026-10-29，leader 审 22f 第一阶段时）

- taiko 改咚咔（照官方 `Hit.Type` 的 setter 同步改采样）的函数由 22f 段 A1 新建并导出；SW 复用它，不另写一份。谁先并入，另一方就改成调用它。
- 串行：22e 先并入，本票段 A 再并入（目录按模式取），22f 段 B 最后。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `c49046a8`。验收过：规则表带出处、两个 CS 互不干扰、HO / IN / NR / SW 单测（mania 难度对官方 oracle 逐行）、端到端 M1–M4 与 T1–T2 共 9/9（并入 18b 后）、与 22c 组合相位对齐、视觉三轮（第 2 轮改取 SV×2 区才显出 CS 差别）；npm run check 6157/6157。拔线由先红后绿满足（单测层）。本票未改 .svelte / CSS。Random 四模式归 22f、taiko Relax 归 22g（票面第 5、6 条）。
