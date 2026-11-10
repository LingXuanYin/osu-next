# 20b：mania 滚动设置、长条高光与时值染色开关（追加票）

**Status:** done

**阻塞于**：**32c**（设置项的 UI 入口）。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 114、115、131、506 从未开票，故事 133、314（mania 部分）部分交付。

## 现象

- **下落速度写死**：`src/modes/mania/scrollAlgorithm.ts:31` 的 `DEFAULT_TIME_RANGE_MS = 1500`，注释自陈是「没有设置面板前的固定默认滚动速度」。设置面板落地之后无人接。故事 114 要求 1.0–40.0 可调并持久化。
- **滚动方向固定**：`ManiaPlayfieldRenderer.ts` 固定下落，没有上行选项（故事 115）。故事 115 要求方向联动**判定线、爆点方向、贴图翻转**三处。
- **长条无呼吸高光**（故事 131、506）：`ManiaPlayfieldRenderer.ts` 无对应代码。官方是 80ms 一段、160ms 周期。
- **时值染色恒开**（故事 133）：`src/modes/mania/beatSnapColour.ts` 已实现，`ManiaPlayfieldRenderer.ts:317` 已消费，但没有任何开关。故事写的是「可选设置」。**真实缺陷是「恒开」——官方默认关**。
- **帧率上限没有设置键**（故事 314 的 mania 部分）：`schema.ts` 里没有；本票只负责 mania 侧的两项（滚动速度/方向），帧率上限归 **32d**。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Mania/Configuration/ManiaRulesetConfigManager.cs`：已核实 `:24-25` 一带定义了设置键。逐项抄下 `ScrollSpeed` 的域与精度、方向（`ScrollingDirection`？）、`TimingBasedNoteColouring` 的**默认值（plan.tsv 说官方默认 false，开工时逐行核实）**。
   - `osu.Game.Rulesets.Mania/UI/DrawableManiaRuleset.cs`：滚动速度到 `time_span` 的换算、方向怎么施加（判定线、爆点、贴图翻转三处各自在哪）。
   - 故事 114 的「1.0–40.0」与 `ScrollSpeed` 的域是不是同一件事——**核实**，别把两个数混起来。
   - `osu.Game.Rulesets.Mania/Skinning/Default/` 的长条 body 高光与 `Skinning/Argon/ArgonHoldNoteHittingLayer.cs`：80ms 栅格 / 160ms 周期、颜色循环（`AccentColour.Lighten(0.2f).Opacity(0.3f)` 与更暗之间）、Additive 叠加。**Q19 裁定照官方做**，归档的连续正弦呼吸（`R-MANIA-002`）常量与同步点都不同，**需按官方形状重做，不是原样保留**。
2. **实现**：
   - `scrollAlgorithm.ts` 的默认时间跨度改为从设置读；`DEFAULT_TIME_RANGE_MS` 降级成兜底值。
   - 方向：判定线、爆点方向、贴图翻转三处都联动（故事 115 原文）。
   - 长条呼吸高光：按官方 80/160ms 栅格与颜色。
   - 时值染色开关：默认关（照官方）。
3. **设置键与 UI**：进 `schema.ts`；UI 入口在 32c 之后（32c 明说不重排分区）。
4. **持久化**：设置值跨会话保留（既有设置持久化路径）。

## 验收条件

1. 规则表逐条带出处，含官方默认值（尤其时值染色的默认）。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩 mania）：
   - 把滚动速度改到两个不同值，读游玩中音符的下落时间跨度（`time_span` 换算后的实际值，不是只读设置）；拔线必须红。
   - 切方向，读判定线位置、爆点方向、贴图朝向三处都变（三处各自断言）；拔线必须红。
   - 长条按住时读高光按 160ms 周期循环（采样多个时刻的亮度）；拔线必须红。
   - 时值染色默认关；打开后音符按节拍分数着色；拔线必须红。
3. 持久化：改完刷新页面，值还在。
4. 回归：`tests/39c-mania-skin.spec.ts`、`tests/39d-mania-legacy-texture-sizes.spec.ts`、`tests/gameplay-four-modes.spec.ts`、`tests/32b-settings-reach-game.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：两个滚动速度、两个方向、长条高光的两个相位。

## 红线 / 约束

- port 块：**42420**。
- `src/settings/schema.ts` 与 `SettingsScreen.svelte` 归 32c / 32d 串行链。
- **素材边界**：长条高光的颜色值若在 `.cs` 里字面出现则可抄；贴图名不可抄。
- `ManiaPlayfieldRenderer.ts` 与 39c / 39d / 39h 可能重叠，开工前确认。

## 范围追加（2026-10-18，leader 验收 22h-2 时）

- **D220**：`renderBarLines`（`src/modes/mania/ManiaPlayfieldRenderer.ts:356-393`）每帧新建 `stillVisible` 数组，可见小节线的视觉每帧重新借还，再用 `includes` 判断哪些要归还。
  - 改成复用的成员数组，按小节线的身份保留视觉，只归还真正离屏的。
  - 稳态每帧零新分配（16、20 号票的验收条件）。
  - 用 `gameplay-osu-pooling` 同类的池化 spec 回归 mania。
  - 这是本票改 mania 渲染器时顺带的范围；D208 只改了 `new Set`。

## 设置条目的位置（2026-10-29，leader，32d 第一阶段审查第 2 条）

- 设置抽屉的分区与小节由 32d 照官方重排（D345）。本票的 mania 三项（滚动速度、滚动方向、时值染色）放进「规则集 → osu!mania」，与官方 `osu.Game.Rulesets.Mania/ManiaSettingsSubsection.cs:34-53` 一致；官方分区顺序见 `osu.Game/Overlays/SettingsOverlay.cs:37-47`。
- 开工时先看 32d 是否已并进集成分支，分区的写法照它的。

## 第一阶段派发（2026-10-29，leader）

- 32c 已关票，设置的分区结构由 32d 照官方重排（D345）。第一阶段做只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/20b-evidence/seg1-brief.md)。
- D 盘紧，这一段不新开工作树，借 leader 工作树只读，笔记写在它的 `.tmp/20b/`（第一阶段审查时入库）。
- 范围：三个设置项、游玩中改滚动速度的热键、方向的三处联动、长条高光、时值染色默认关、D220；与开着的 mania 分支（39h、21e 1b-B2）怎么排。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里。笔记与官方源码副本入库在 [`20b-evidence/seg1/`](../lane-reports-2026-10-01/20b-evidence/seg1/)：`notes-01` 设置与换算，`notes-02` 方向，`notes-03` 本仓现状，`notes-04` 设计。

**leader 回源核过**
- `osu.Game.Rulesets.Mania/UI/DrawableManiaRuleset.cs`：
  - `:43` `MAX_TIME_RANGE = 11485`，`:74-75` TimeRange 夹在 [1, 11485]；
  - `:105-115` 设置改值即重算目标跨度；
  - `:139` F3、F4 写回设置，步长 ±1；
  - `:168-176` 按判定线位置缩放，注释原话是「判定线挪了，滚动速度保持不变」；
  - `:183` `ComputeScrollTime = 11485 / 速度`。
- `osu.Game/Skinning/LegacyManiaSkinConfiguration.cs:24` `DEFAULT_HIT_POSITION = (480 − 402) × 1.6`；`osu.Game.Rulesets.Mania/UI/Stage.cs:38` `HIT_TARGET_POSITION = 110`。
- `osu.Game/Rulesets/UI/Scrolling/DrawableScrollingRuleset.cs:69`、`:75`、`:215-222`：只有 mania 允许玩家改滚动速度（`DrawableTaikoRuleset.cs:44`、`DrawableCatchRuleset.cs:26` 都关掉了）。
- `osu.Game.Rulesets.Mania/Skinning/Argon/ArgonHoldNoteHittingLayer.cs:20-53`：
  - 颜色固定为 accent `Lighten(0.2)`、透明度 0.3，Additive；
  - 透明度在 1 与 0.5 之间循环（OutSine、InSine 各 80 ms）；
  - 按住后等到游玩时间的下一个 160 倍数才开始，松手 80 ms 线性淡出。
- `osu.Game.Rulesets.Mania/Skinning/Argon/ManiaArgonSkinTransformer.cs:142-160`：舞台上下各留 30，不定判定线位置（回落到 110）。
- `osu.Game.Rulesets.Mania/Objects/HoldNote.cs:37`、`:52`：长条尾的时刻等于长条结束时刻。
- `osu.Game/Screens/Edit/BindableBeatDivisor.cs:104-136`：6 是 YellowDark，12 是 YellowDarker，两者不同组。

**票面更正**
1. 方向的设置类型是 `ManiaScrollingDirection`，默认 Down。
2. 1500 是滚动规则集基类的缺省（`DrawableScrollingRuleset.cs:37`），不是 mania 的；`scrollAlgorithm.ts:30` 的注释跟着改。
3. Argon 的长条高光动的是透明度，颜色不循环；80/160 ms 只对 Argon 成立。默认皮肤是 50/100 ms，旧版皮肤是 lightingL 动画。
4. 时值染色只作用于单键、长条头、长条尾，长条身不上色；长条尾按自己的时刻（长条结束时刻）查色。

**裁定**
1. **内置外观照 Argon，登记 D348 → 新开 20j。**
   - spec 故事 309、473（Q8/Q24）定了内置外观对齐 Argon。本仓 mania 的内置几何是 39d 自定的（判定线 150、顶部留 60、0.9/0.8 系数），也没有 Argon 的键区、判定条、打击爆点、长条身、舞台背景，这处偏离没登记过。
   - 20j 照 `osu.Game.Rulesets.Mania/Skinning/Argon/` 下的部件与 `ManiaArgonSkinTransformer.cs` 做。判定字归 20h。
   - 本票不改内置几何，方向、高光、时值染色都做在现有几何上；20j 改几何时照本票的写法接方向与高光。
2. **时间跨度照官方的意图：每毫秒下落的像素与官方相同。**
   - TimeRange = 11485 / 速度 × 倍速 × 实际滚动长度 / (768 − 124.8)，再夹到 [1, 11485]。
   - 实际滚动长度取渲染器当前几何的值（现在是 558）。不用 768 − 判定线位置，因为本仓舞台顶上留了 60，滚动长度不等于 768 − 判定线位置。20j 改几何后公式不变，跟着实际长度走。
3. **F3、F4 只给 mania**：写回设置，步长 1，夹到 [1, 40]，立即生效，没有过渡。官方 `AllowCriticalSettingsAdjustment` 什么时候为假，B 段回源读 `Player` 再照做。滚动速度是 tracked 设置（`ManiaRulesetConfigManager.cs` 的 `CreateTrackedSettings`），提示条走 38f。
4. **方向**：本票做现有的部件：音符、长条、小节线的纵向位置，判定线的位置，旧版皮肤贴图的翻转（`LegacyNotePiece.cs:68-78`、`LegacyHoldNoteTailPiece.cs:47-53`、`LegacyBodyPiece.cs:189-216`）。本仓 mania 没有打击爆点：Argon 的爆点归 20j，旧版皮肤的 lightingN 归 39k（**D349**），两者的方向由各自的票照官方做。
5. **长条高光**：照 Argon 做纯函数，B 段把它叠在内置路径现有的长条身上，20j 重做长条身时复用。默认皮肤的 50/100 ms 不做，内置外观照 Argon。旧版皮肤的 lightingL 归 39k（D349）。
6. **时值染色**：
   - 默认关，作用对象照更正 4；本仓现在给长条身上色（`ManiaPlayfieldRenderer.ts:492-494`），整条长条按长条头的时刻查色（`:515-517`），两处都改。
   - 色板保留本仓自选的色值：SPEC §0 的设计规则与 `CLAUDE.md` 观感 parity「具体像素自绘」。分组照官方改：12 单独一组，不再与 6 同色。
   - `beatSnapColour.ts` 文件头的「需要 leader 复核」由这条裁定关掉；版权那句改成按设计规则自选。
7. **D220** 在 B 段改渲染器时做。
8. **分段**：
   - **A（不开浏览器，现在做）**：纯模块与单测：滚动时间换算、方向的坐标变换、Argon 长条高光、时值染色的作用对象与色板分组。不碰渲染器、`scrollAlgorithm.ts` 及其单测（`lane/20d` 在改那个单测）、`schema.ts`。
   - **B（开浏览器）**：等 39h 第二阶段与 32d 并进集成分支。内容：设置键与「规则集 → osu!mania」的条目、渲染器接线、F3/F4、D220、端到端、视觉循环 ≥ 3 轮。

## A 段派发（2026-10-29，leader）

- 工作树 `.claude/worktrees/20b`（分支 `lane/20b`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/20b-evidence/segA-brief.md)。档位 haiku max，不开浏览器，只做纯模块与单测，外加 `beatSnapColour.ts` 的分组与文件头。

## A 段审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据在 `lane/20b` 工作树的 `.tmp/20b/evidence/segA/`（拔线 m1–m6 的 diff 与输出、检查链终检），关票时入库。代码由 leader 按路径提交在 `lane/20b`（`6fc09785`）。

**leader 复核**
- 直接：四个单测文件逐个重跑，`scrollSpeed` 20/20、`scrollDirection` 8/8、`argonHoldHighlight` 12/12、`beatSnapColour` 12/12。
- 实现方的数：检查链退出 0，单测 4440 条全过；拔线 m1–m6 都红。
- 回源：`ArgonHoldNoteHittingLayer.cs:28-54`（等下一个 160 倍数、OutSine 升到 1 再 InSine 降到 0.5 循环、松手 `FadeOut(80)`）；`Color4Extensions.cs` 的 `Lighten` = RGB 乘 1 + amount、截到 1、alpha 不动；`BindableNumber.cs:75-86` 在 `decimal` 上先夹再 `Math.Round(值 / 精度) × 精度`；`DrawableManiaRuleset.cs:168-176`；`Stage.cs:176-183`。

**裁定**
1. **接受**：方向的坐标变换（下行与现有公式逐值相同，上行在 768 内镜像）、旧版贴图的纵向翻转符号（长条尾与音符相反）、Argon 长条高光与 `Lighten`、速度落值（先夹到 [1, 40]，再在十进制上四舍五入到 0.1，中点取偶）、热键步长、时值染色的作用对象与 12 单独一组。
2. **更正第一阶段审查裁定 2：时间跨度的缩放照官方原式。**
   - TimeRange = 11485 / 速度 × 倍速 × (768 − 判定线位置) / (768 − 124.8)，再夹到 [1, 11485]。判定线位置是皮肤给的值（距 768 画布底边，本仓 `ManiaPlayfieldRenderer.ts:120` 的 `hitPositionLogical`），没有皮肤值时官方是 `Stage.HIT_TARGET_POSITION` = 110。
   - 原裁定用「实际滚动长度」，是想替本仓舞台顶上那 60 补偿每毫秒的像素。但官方自己也不补偿留白：Argon 上下各留 30 时仍用 768 − 110（`ManiaArgonSkinTransformer.cs:146-148`）。照原裁定，20j 把内置几何改成 Argon 之后，本仓的时间跨度会比官方短约 9%。
   - 留白的偏离由几何的票改：内置路径归 20j（D348），导入旧版皮肤的路径登记 **D351 → 39k**（官方旧版皮肤留白是 0）。几何对齐之后，原式与官方逐值相同。
   - 修复轮 1：`actualTimeRangeMs` 的参数改成判定线位置；单测钉住 124.8 → 正好 1435.625、150、110 三个值；拔线 m2 反过来做（分子用滚动长度，要红）。
3. **票面引文更正**：第一阶段审查「leader 回源核过」第 4 条写的「注释原话是『判定线挪了，滚动速度保持不变』」不是原文，是转述。原文是 `:172` 的 "This scaling factor preserves the scroll speed as the scroll length varies from changes to the hit position."
4. 实现方报告的其余几处：`MIN_TIME_RANGE = 290`（`:38`）在参照树里没有读者，不用；颜色固定、循环的是层的透明度，照官方做了。

## A 段修复轮 1 审查（2026-10-29，leader）

- 代码由 leader 按路径提交在 `lane/20b`（`e4eb681d`）。`actualTimeRangeMs` 的参数改成判定线位置，分子 `768 − 判定线位置`，注释引官方 `:172` 原句。leader 读了 diff，重跑 `scrollSpeed.test.mts` 24/24。
- 实现方的数：检查链退出 0，单测 4444 条全过；拔线 m2 反做（分子用滚动长度）红 8 条，两条夹取用例在副本下仍绿，是因为两边都夹到上下界，预期之内。
- 证据入库在 [20b-evidence/segA/](../lane-reports-2026-10-01/20b-evidence/segA/)（A 段与修复轮 1；三份检查链输出按头尾节选入库）。
- **B 段接线时要记的**：本仓无皮肤时判定线位置是 150（`ManiaPlayfieldRenderer.ts:120`），官方是 110，速度 8 时跨度 1379 ms 对官方 1469 ms。这是 D348（内置几何 → 20j）的一部分，B 段照渲染器的实际值传，不在公式里改。
- **A 段完成**。B 段等 39h 第二阶段与 32d 并进集成分支。

## A 段修复轮 2 派发（2026-10-29，leader，D354）

- 22l 第一阶段查出：`closestBeatDivisor` 用严格比较，官方带 1e-7 容差，约 2.6% 的时刻给出不同的除数（例：拍长 500、时刻 10670，官方 3，本仓 9）。本票正在改 `beatSnapColour.ts`，所以在这里修。
- haiku max，不开浏览器；官方测试向量、22l 的夹具与扫描都进单测，带拔线。[brief](../lane-reports-2026-10-01/20b-evidence/segA2-brief.md)。工作树重建，起点是集成分支并进 `lane/20b` 之后。

## A 段修复轮 2 审查（2026-10-29，leader）

- 代码由 leader 按路径提交在 `lane/20b`（`bf2a970e`）。leader 读了 `beatSnapColour.ts` 的 diff（容差常量、`MAX_VALUE` 初值、比较式各带官方出处），重跑 `beatSnapColour.test.mts` 19/19。
- 实现方的数：官方 `ClosestBeatDivisorTest.cs` 五组向量、22l 的 11 条夹具、约 8.7k 点的扫描都进了单测；拔线（改回严格比较）红 3 条：官方近似除数那组的 t=7337.84、夹具的 t=167、扫描的 t=166.67，都是官方 3、严格比较 9。检查链退出 0，单测 4611 条全过。证据在工作树的 `.tmp/20b/evidence/segA2/`，关票时入库。
- **A 段与修复轮提前并入集成分支**（不等 B 段）：A 段的模块大多还没有调用方，只有 `beatSnapColour.ts` 被 mania 渲染器用着，改动是色板分组（6 与 12 分开）和这次的容差，都是向官方靠。并入前在浏览器通道里跑一次用到它的 spec（`39d-mania-legacy-texture-sizes`）与 mania 的游玩 spec，排在 10b 修复轮 2c 之后。并入后 22l 段 1 就可以从集成分支取它。

## A 段提前并入（2026-10-29，leader）

- 并入前在 `lane/20b`（`bf2a970e`）上跑浏览器检查：`39d-mania-legacy-texture-sizes`、`39c-mania-skin`、`20f-mania-note-lock`、`22d-mania-rate-hit-windows`、两份 `22h4-mania`、`39b-imported-skin-gameplay`，31/31（[a-premerge/run.txt](../lane-reports-2026-10-01/20b-evidence/a-premerge/run.txt)）。
- 并进集成分支 `e84c0077`：A 段只改了 mania 的四个纯函数模块与单测，与集成分支在合并基 `b4903c36` 之后的改动没有重叠。合并态检查链退出 0，单测 4675 全过（[a-merge/](../lane-reports-2026-10-01/20b-evidence/a-merge/)）。
- B 段仍等 39h、32d；`lane/20b` 留着，B 段从它接着做。

## 范围追加（2026-10-30，leader，DEBTS D410）

B 段接上方向设置时，顺手接 mania 判定字：渲染器的 `setJudgementDirection`（20h 段 3 留的口子）接上设置项，并补 20h 的 E2E-2（设计笔记 [notes-03-design.txt](../lane-reports-2026-10-01/20h-evidence/seg1/notes-03-design.txt) 第 132 行）：切到上行，读判定字的 y 与 alpha；Miss 的竖直漂移不随方向翻转（官方不翻），拔线翻转它必须红。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `33999229`。B 段交付：mania 滚动速度 / 方向 / 时值染色设置、长条按住高光、F3/F4 调速（回放暂停中可调，ReplayPlayer 不重写 AllowCriticalSettingsAdjustment，Player.cs:123）、判定字方向；check 6508/6508，20b-mania-scroll-settings 11/11。搁置：Argon 爆点与几何 → 20j（D348），旧版 lightingN/L → 39k（D349），OSD 文案 → 38f。D396（失败掉落向上滚动的枢轴）不在本票 brief，转 39k B2（方向翻转）。
