# 22l：Synesthesia：osu! 与 catch 的时值染色（与 mania 共用色板）（追加票）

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
