# 22l：Synesthesia：osu! 与 catch 的时值染色（与 mania 共用色板）（追加票）

**Status:** done

**阻塞于**：**22h**（可见性类 mod 落地 `catalogue.ts` 的挂载点与分桶；同一批 mods 目录文件）。
**性质**：功能 parity（观感）。**起因**：45 号对账（2026-10-14）查出 spec 故事 177、499 从未开票。Q20 裁定。

## 现象

- **mania 的时值染色已做，SY mod 本身没有**：`src/modes/mania/beatSnapColour.ts:1` 与 `src/modes/mania/ManiaPlayfieldRenderer.ts:317` 是 mania 的 Timing-based note colouring（20 号票），但 osu!/catch 的 Synesthesia 面板项与渲染都没有。
- **色板**：Q20 裁定「Synesthesia 与 mania 的 Timing-based Note Colouring 共用同一套色板」（`spec.md` 故事 177、499 原文）。色板本身**由设计系统交付**（`spec.md` 故事 133 的括注），不是本票自己选。
- **mania 侧缺一个开关**：故事 133 要求时值染色是「可选设置」，现在恒开（→ **20b**，不归本票）。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：`osu.Game/Rulesets/Mods/ModSynesthesia.cs`、`osu.Game.Rulesets.Osu/Mods/OsuModSynesthesia.cs`、`osu.Game.Rulesets.Catch/Mods/CatchModSynesthesia.cs`。覆盖：
   - 时值分数怎么算出来（1/1、1/2、1/3、1/4……的判定用的是哪个时间点——物件的 start time 与前一个物件的间隔？与 timing point 的关系？逐行读）；
   - 色板怎么取（是否有共享的色表类——开工时 `git ls-files | grep -i colour` 找，若官方是硬编码色值则**色值可抄**（在 `.cs` 里字面出现），若是指向 `ppy.osu.Game.Resources` 的名字则不可抄）；
   - 覆盖的物件类型（圆圈 / 滑条头尾 / 转盘？catch 的果实？）。
2. **色板单一出处**：与 mania 的 `beatSnapColour.ts` **共用同一份色板定义**，不新写第二份（`CLAUDE.md`「同一契约的几份实现保持逐行一致」）。
3. **渲染**：osu! 与 catch 的渲染器读时值分数给物件上色。tz 池化与「稳态零分配」不变量必须保持（`src/modes/osu/OsuPlayfieldRenderer.ts` 的资源池注释）。
4. **面板项与实效同期**：`SY` 进两个模式桶。

## 验收条件

1. 规则表逐条带出处，含色值来源的版权判定（`.cs` 字面值 → 可抄；资源名 → 不可抄）。
2. 单测：时值分数的计算在若干拍号/间隔夹具上等于官方算法；色板的每个档位映射到同一个色值（与 mania 调用同一个函数）。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：开 SY 打一局 osu!，读游玩中不同时值物件的实际填色不同；拔线（不读时值）必须红。
4. 回归：mania 的时值染色 spec（20 号票）、`tests/gameplay-four-modes.spec.ts`、`tests/gameplay-osu-pooling.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮：一屏里同时出现 1/1 与 1/2 物件的配色对照。

## 红线 / 约束

- port 块：**42270**。
- 色板与设计系统的交付物对齐；**不得引入官方位图或资源名**。
- 渲染器池化不变量：不新增每帧分配。

## 第一阶段派发（2026-10-29，leader）

- 阻塞复核：22h 已关。
- 第一阶段只读、只写笔记，haiku max，借 leader 的工作树（D 盘空间紧，不另开工作树）：官方规则表（时值分数的算法、色板出处与版权判定、覆盖的物件）、本仓现状（mania 的 `beatSnapColour.ts`，osu!/catch 渲染器的上色与资源池）、设计与分段、与 `lane/20b`、`lane/17b`、`lane/22e`、`lane/22i` 的文件重叠。[brief](../lane-reports-2026-10-01/22l-evidence/seg1-brief.md)。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记、官方源码副本、对比脚本与输出入库在 [22l-evidence/seg1/](../lane-reports-2026-10-01/22l-evidence/seg1/)（`notes-01-official-rules.txt`、`notes-02-local-status.txt`、`notes-03-design.txt`）。

**leader 回源核过的**
- `osu.Game/Beatmaps/ControlPoints/ControlPointInfo.cs:193-222` 用 `Precision.DefinitelyBigger(closestTime, distanceFromSnap)` 更新最近的除数（framework `Precision.cs:23`、`:41`：`a − 1e-7 > b`）；本仓 `src/modes/mania/beatSnapColour.ts:45` 是严格的 `>`。实现方的扫描：148800 个时刻里 3860 个与官方不一致，加容差后 0 个。登记 **D354** → 20b（它正在改这个文件），修复轮 2 派出。
- 本仓倍率表已有 SY：osu 0.99（`src/scoring/modScoreMultiplier.ts:163`），catch 0.8（`:249`），与官方 V2、catch 的值一致。

**裁定**
1. 规则表接受。spec 177 的「判定时值」照官方读成物件起始时刻所在的节拍分数（osu 的滑条尾取结束时刻）；转盘与香蕉不受 SY 影响；catch 的水滴与小水滴固定一色。
2. **色板与 mania 同一出处**：用 mania 时值染色现有的色值（本仓自选，SPEC §0 的设计规则；分组照官方 `BindableBeatDivisor.GetColourFor`，6 与 12 分开，`lane/20b` 已改）。设计系统里没有节拍色板，mania 这份就是交付物；以后设计系统给出新色板时两边一起换。水滴的固定色用 osuTK 的 `Color4.LightGreen`（X11 标准色 #90EE90；osuTK 是 MIT，不是 ppy 资源名，也不是蓝色系；色值是标准值，没有在参照树里核过）。
3. **共享模块**：时值函数与色板挪到 `src/modes/shared/beatDivisorColour.ts`，mania、osu、catch 都调它，`beatSnapColour.ts` 删掉。挪动在本票段 1 做，排在 20b 并入之后（D354 的容差先在 `lane/20b` 修好）。
4. **滑条 tick、反向箭头、滑条身体**：照本仓用的皮肤在官方的那条路径。没导入皮肤时是 Argon（spec 309、473），导入旧版皮肤时走 Legacy。段 2 的实现方逐个部件回源读 Argon 与 Legacy 的可绘制物件，写进票面再接线。
5. **面板图标**：与面板上别的 mod 同一做法（46f 的图标字形），不用资源名。

**分段与先后**
- 段 1（不开浏览器）：共享模块（从 mania 挪过来，带容差）、每个物件在载入谱面时算好的除数、面板项（osu 与 catch 的桶）。等 20b、22e 并入（同改面板文件）。
- 段 2（开浏览器）：渲染接线（零分配，只改 `tint`）、真实入口的端到端（1/1、1/2、1/3 三种颜色）、拔线（恒为 1、用错 timing 点、滑条尾不取结束时刻、水滴不固定色、比较改回严格）、视觉循环 ≥ 3 轮。排在 17b S2 之后（同改 `OsuPlayfieldRenderer.ts`）。

## 第二阶段（2026-11-11，实现方）

- osu! 各部件在 Argon / Legacy 下取哪个颜色、取哪个时刻、本仓怎么接、版权判定：[22l-evidence/seg2-parts.md](../lane-reports-2026-10-01/22l-evidence/seg2-parts.md)（验收 1 的规则表，逐条带官方 `file:line`）。
- 单测接缝：`src/modes/shared/beatDivisorColour.test.mts`、`synesthesia.test.mts`、`OsuRuleset.synesthesia.test.mts`、`CatchRuleset.synesthesia.test.mts`、`OsuPlayfieldRenderer.synesthesia.test.mts`、`CatchPlayfieldRenderer.synesthesia.test.mts`；端到端：`tests/22l-synesthesia.spec.ts`。
- SY 入了 mod 目录，跨票测试跟着改：`scoreMaxCombo.test.mts` 的目录清单 29 → 30；`src/difficulty/fixtures/oracle/difficulty.json` 用官方 oracle 生成器（校准全过）重生成，只多 19 行 SY。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `08398a68`。实现方 impl/22l <pruned>：单测 7716/7716（check 各步逐条跑）；22l spec 11/11（--gpu，E1–E4 + V1–V7）；视觉三轮记录 22l-evidence/visual-rounds.md；没改 .svelte / CSS 不跑 impeccable。leader 并入后 npm run check 7871/7871。oracle 难度夹具用官方生成器重生成只多 19 行 SY。范围外记 needs-triage：旧版 SliderTrackOverride 缺（滑条身着色简化）；osu 命中光按强调色着色缺；catch 连击数字强调色接线无独立测试。
