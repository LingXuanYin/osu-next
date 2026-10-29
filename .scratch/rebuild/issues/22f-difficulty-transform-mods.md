# 22f：难度变换类 mod：DA / Mirror / Random（四模式）（追加票）

**阻塞于**：**22i**（DA 的设置项走 22i 的 `SettingSource` 数据模型与面板定制区；没有定制区，DA 只能固定在一个写死的值上，那不叫「难度调节」）。Mirror / Random 不依赖 22i，但同一份 `catalogue.ts` 与 `applyModsToBeatmap.ts` 归属，一并串行。
**性质**：功能 parity（数值 + 功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 148、153 与 125（mania 侧）从未开票；DEBTS **D117**。

## 现象

- **面板上没有 DA / MR / RD**：`src/mods/catalogue.ts:1-9` 把它们列在「尚未分票」；`src/mods/catalogue.ts:14` 的互斥组注释里写着「本目录没有 DA」，EZ↔HR↔DA 那一组只剩两个成员。
- **倍率表有痕迹、游玩里不生效**：`src/scoring/modScoreMultiplier.ts:140`（DA）、`:142`（RD 0.7）、`:303` 一带。倍率是计分侧的另一件事。
- **无谱面变换**：`src/mods/applyModsToBeatmap.ts` 只做 HR/EZ 的属性缩放与转谱，没有镜像/重排。
- 22 号票的 `22-mods-core.md:5` 只在「烤谱类」里点到 DA 的名字，验收条件只有 HR/EZ。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs` 及四个 ruleset 的 `*ModDifficultyAdjust`：可以设绝对值的是哪几项（osu! 是 CS/AR/OD/HP；taiko 是 Scroll Speed？开工时亲读）、各项的取值域与精度、`IncompatibleMods`（与 EZ/HR 互斥）、**设了值之后 `IApplicableToDifficulty` 的输出怎么算**。
   - `osu.Game/Rulesets/Mods/ModMirror.cs` 与四个 `*ModMirror`：**逐模式的反射轴是什么**（osu! 是 X 轴？catch 是 X？taiko 有没有？mania 是列镜像？）——不要从「Mirror = 水平翻转」推，逐 ruleset 读。
   - `osu.Game/Rulesets/Mods/ModRandom.cs` 与四个 `*ModRandom`：**种子从哪来**、`Random` 与 `Shuffle` 两个设置项各自的语义、mania 的 `ManiaModRandom` 是否还重排「咚咔」类属性、taiko 的 `TaikoModRandom` 重排什么。
   - 三者在官方组合顺序（`22c-mod-composition-order.md` 的那张表）里的相位。
2. **实现**：
   - DA 进 `applyModsToBeatmap.ts`，与 HR/EZ 的**同一套属性施加路径**（不要把 DA 写成第二份独立公式——`43i` 的收尾条目 D119 已经在清理这类重复）。
   - Mirror / Random 进四个 ruleset 的转谱/物件变换层，随机数用**可复现的种子**（回放要重放同一份变换，故事 259）。
3. **面板项与实效同期**：DA / MR / RD 三个 acronym 进 `catalogue.ts`；DA 的设置控件随 22i 一起落地。
4. **回放携带**：RD 的种子必须进回放序列化（与 22i 的回放携带同一条路；见 `25-replay-record-playback.md`）。

## 验收条件

1. 规则表逐条带出处，含四个模式各自的反射轴与重排对象。
2. 单测：DA 设绝对值后 `applyModsToBeatmap` 的输出等于官方公式现算的期望（不是抄一个常数）；MR 在四个模式上的物件坐标变换逐点断言；RD 同一种子两次输出逐字节相同、不同种子不同。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：开 MR 打一局 osu!，读游玩中物件的 x 坐标是原谱的镜像；开 RD 打一局并读回放第二次重放，物件顺序与第一次逐条相同（种子被携带）。两处各自拔线必须红。
4. 回归：`tests/22c-mod-composition.spec.ts`（组合顺序）、`tests/gameplay-four-modes.spec.ts`、回放相关 spec（开工时 `grep -rln "replay" tests/` 列全）；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮（MR / RD 改变物件位置，属观感面）。

## 红线 / 约束

- port 块：**42210**。
- `applyModsToBeatmap.ts` 与 22d（EZ 的 CS/AR）、22e（EZ 额外命）**同一文件**，必须串行。
- 面板不得出现可勾选但无效的 mod。

## 22k 第一阶段转来（2026-10-29，leader）

- 22k 第一阶段审查裁定 6：Random、Mirror 四个模式都归本票，含 taiko 的 RD（spec 故事 60）与 mania 的 RD、MR（故事 125）。
- 22k 实现方读到的事实（[22k-evidence/seg1/notes-02-mania-NR-CS-RD-MR.txt](../lane-reports-2026-10-01/22k-evidence/seg1/notes-02-mania-NR-CS-RD-MR.txt)、[notes-03-taiko.txt](../lane-reports-2026-10-01/22k-evidence/seg1/notes-03-taiko.txt)、[notes-06-findings.txt](../lane-reports-2026-10-01/22k-evidence/seg1/notes-06-findings.txt)，开工时回源再核）：
  - taiko 与 mania 的 Random 的 acronym 都是 `RD`（`ModRandom.cs:15`）；种子是 `Seed ?? RNG.Next()`（`TaikoModRandom.cs:24`、`ManiaModRandom.cs:22`），设置项 `Seed` 在 `ModRandom.cs:19-20`。spec 60 写的「按内容哈希」与官方不符。
  - 随机数用的是 .NET 的 `System.Random(int)`，算法不在参照树里。同种子要得到与官方相同的序列，得照 .NET 源码移植；开工时定。
  - taiko 的 SW 与 RD 互斥（`TaikoModSwap.cs:23`）。SW 归 22k，谁后上谁加互斥组。
  - 解析出来的种子要随回放存下（本票「要建什么」第 4 条），设置项走 22i 的模型。

## 第一阶段派发（2026-10-29，leader）

- 第一阶段只读、不开浏览器（haiku max），不等 22i：DA、MR、RD 四个模式的官方规则表（taiko 没有 MR、catch 没有 RD 要回源核实），RD 每个模式用随机数的调用序列，.NET 8 `System.Random(int)` 的算法与有没有现成的期望向量（从 dotnet/runtime v8.0.0 取源码，不在本机跑 `dotnet`），组合顺序里的相位，本仓现状与在制分支的重叠，分段建议。[brief](../lane-reports-2026-10-01/22f-evidence/seg1-brief.md)；借 leader 工作树只读，笔记写在它的 `.tmp/22f/`。
- 实现照票面「阻塞于」：DA 的设置项等 22i 并入；`applyModsToBeatmap.ts` 与 22e 串行。
