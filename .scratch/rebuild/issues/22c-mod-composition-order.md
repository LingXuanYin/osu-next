# 22c：难度类 mod 的官方组合顺序；难度计算按 mods 求可玩谱面（附官方实跑 golden）（追加票）

**Status:** done

**状态**：✅ 2026-10-14 关票（[关票报告](../lane-reports-2026-10-01/22c-report.md)；A 段见 [22c-a-report](../lane-reports-2026-10-01/22c-a-report.md)）。
**阻塞**：无代码依赖（12、13、22、22b 已关）。排在 43i 之前：43i 显示的 mod 星级以本票的数值为准。
**性质**：数值 parity（游玩与难度两条路径）。**起因**：DEBTS **D111**、**D112**（2026-10-14 leader 为 43i 开工核对时查出）。

## 现象

1. **taiko 开 HR / EZ 时，转谱读的是烤过 mod 的难度**（D111）。
   - 接线：`src/screens/Gameplay.svelte:200` 先 `applyModsToBeatmap`；`TaikoRuleset.loadBeatmap` 再把烤过的谱面交给 `convertTaikoBeatmap`（`src/modes/taiko/TaikoRuleset.ts:215`）。
   - 于是鼓卷时长读的是改过的 `sliderMultiplier`（`src/modes/taiko/convert.ts:140`），swell 所需击打数读的是改过的 OD（`convert.ts:227`）。
   - 官方先转谱、后改难度，这两个值都按原谱算（出处见下）。
   - leader 用 ppy 的 MIT 夹具 `src/difficulty/taiko/fixtures/diffcalc-test.osu`（taiko 原生谱）实测了我们的转谱：

     | | 鼓卷总时长 | 鼓卷 tick 数 | swell 所需击打数合计 |
     | --- | --- | --- | --- |
     | nomod | 7500 ms | 90 | 29 |
     | HR | 3990 ms | 70 | 42 |
     | EZ | 9360 ms | 100 | 21 |

     按官方源码推理，HR、EZ 两行应与 nomod 相同。这只是推理，本票用官方实跑核实。
   - osu! 谱转 taiko 时，「滑条拆成连打还是保留为鼓卷」的判定也读 SV（`TaikoBeatmapConverter.cs:207-223`），同样受影响。
2. **难度计算器不应用 HR / EZ**（D112）。
   - `calculateXDifficulty(beatmap, mods)` 只拿 mods 算变速倍率（`src/difficulty/rateMods.ts`）和 HD / FL 等技能开关，不改 CS / AR / OD / HP。
   - catch 的难度对象模型（`src/difficulty/catch/objectModel.ts`）是另一份转谱，也没有 HR 偏移。
   - spec 449、450 的要求：星级随 HR / EZ 变化；难度计算与游玩读同一次 mod 变换。
   - 官方 `DifficultyCalculator.cs:183-186` 求的是应用了全部 mods 的可玩谱面。
   - ppy 的测试只覆盖 nomod 与 DT 这类变速（spec 452），HR / EZ 没有官方数值可对照。

## 官方（`pinned-b11b274d`；实现方开工时逐行亲验）

- 可玩谱面的组合顺序：`osu.Game/Beatmaps/WorkingBeatmap.cs:287-345`。
  1. 转谱（`:298`）；
  2. `IApplicableAfterBeatmapConversion`（`:301`）；
  3. 对转出谱面的 difficulty 应用 `IApplicableToDifficulty`（`:308-313`）；
  4. processor 的 PreProcess（`:321-324`）；
  5. 每个物件 ApplyDefaults（`:331`）；
  6. `IApplicableToHitObject`（`:334`）；
  7. PostProcess（`:343`）；
  8. `IApplicableToBeatmap`（`:345`）。
- 难度计算：`osu.Game/Rulesets/Difficulty/DifficultyCalculator.cs:65-90,183-186`；变速倍率 `ModUtils.CalculateRateWithMods`。
- taiko 转谱读原谱：
  - `osu.Game.Rulesets.Taiko/Beatmaps/TaikoBeatmapConverter.cs:136-157,185-223`；
  - `Objects/Swell.cs:25`：`RequiredHits` 只在转谱时设置；
  - `Objects/DrumRoll.cs:47-59`：ApplyDefaults 用改后的 SV 只算 Velocity，时长仍是转谱时的值。
- catch 的 HR 偏移：`osu.Game.Rulesets.Catch/Mods/CatchModHardRock.cs:11-16`（`IApplicableToBeatmapProcessor`）→ `Beatmaps/CatchBeatmapProcessor.cs:41-45,62-76`（PostProcess 里的 `HardRockOffsets`）。

## 要建什么

分两段，两个执行方，按顺序做。

### A. 官方实跑 oracle（先做）

1. **编译与工具**：用本机 .NET SDK（2026-10-14 `dotnet --list-sdks` 为 10.0.401）编译钉住版本的官方代码，写一个最小控制台程序：
   - 读 `.osu`，按给定 ruleset 与 mods 跑 `ruleset.CreateDifficultyCalculator(working).Calculate(mods)`；
   - 导出 `GetPlayableBeatmap(ruleset, mods)` 的物件摘要。taiko：每个物件的类型、起止时间、swell 所需击打数、鼓卷 tick 数；catch：水果的 X 坐标；其余模式按 B 的需要。
2. **构建位置**：
   - 源码用 `git -C $OW_REF_ROOT/osu archive pinned-b11b274d` 导出到 `.tmp/` 下再编译，不在共享参照树里生成 `bin/` / `obj/`；
   - framework 由 NuGet 还原 `osu.Game.csproj` 锁定的 `2026.629.0`；
   - 生成器源码与说明放 `tools/ref/diffcalc-oracle/`：只放我们自己写的代码，不 vendor 官方源码；构建产物与 NuGet 缓存不进仓库。
3. **许可证**：报告里列出还原到的 NuGet 包及其许可证。这些包只在本机开发时使用，不得进入 `vite build` 产物。
4. **输入**：只用可提交的 MIT 夹具，即 ppy 自造的 diffcalc / 转谱夹具（`CLAUDE.md`「素材版权边界」）。四模式各至少一份原生谱，再取 osu! 谱分别转 taiko / catch / mania。
5. **mods**：
   - nomod；
   - 本仓 mod 面板上的每个 mod 单独一次（`src/mods/catalogue.ts`、`challengeCatalogue.ts`；只取该模式可用的）；
   - 组合至少 HR+DT、EZ+HT（HD 不在本仓 mod 面板上，产品不会传它，不列）。
6. **产出**：JSON 夹具进仓库（例如 `src/difficulty/fixtures/oracle/`）。每条记 ruleset、mods、星级、最大连击、官方 `DifficultyCalculator.Version`、生成时的官方 commit。
7. **先校准**：用同一工具复算 ppy 测试里已有的向量（nomod、DT，spec 452），必须在 ppy 的 `CHECK_PRECISION = 0.00001` 内一致。不一致说明 oracle 不可信，停下报告。

### B. 修复（用 A 的夹具验收，夹具只读）

1. **taiko 游玩**：转谱读原谱的难度；转谱之后的消费方（判定窗、HP、滚动速度等）读应用 mods 之后的值。逐项对照官方出处列成表。`loadBeatmap` 已经收到 `rawDifficulty`（`Gameplay.svelte:1054,1260`）。
2. **其余三模式普查同一顺序**：逐个列出转谱、processor、ApplyDefaults 各读了哪些难度字段，我们读的是原值还是烤后值。与官方不一致的一并修。
3. **难度计算器按 mods 求可玩谱面**：
   - `calculate(rawBeatmap, mods)` 在计算器内部按官方顺序应用 mods：HR / EZ 的标量、osu! 的 HR 翻转、catch 的 HR 偏移、变速；
   - HR / EZ 的公式复用 `src/mods/applyModsToBeatmap.ts`，不新造（spec 450：两条消费路径读同一次 mod 变换）；
   - 调用方传原谱（选歌页导入时算星级已经是这样）。
4. worker 消息体的形状不变，`src/difficulty/workerClient.test.mts` 的结构化克隆单测照常通过。

## 验收条件

1. **A**：校准通过；夹具 JSON 与生成器入库；生成步骤写在 `tools/ref/diffcalc-oracle/README.md`，换一台装了 .NET SDK 的机器能复现。
2. **B**：
   - 四模式 × 全部 mods 组合的星级与最大连击都与 oracle 一致，容差沿用现有 golden 单测（`src/difficulty/*/calculator.test.mts`）；taiko / catch 的物件摘要逐条一致。
   - 每类修复都有拔线对照，必须红：去掉 taiko 的原谱转谱；去掉计算器里的 HR / EZ；去掉 catch 的 HR 偏移。
   - 游玩端到端：从真实入口进 taiko 游玩、开 HR，鼓卷时长与 swell 所需击打数等于 nomod；拔线必须红。
   - 回归：taiko / catch 游玩与 mods 相关的 spec（`tests/mods-bake-once.spec.ts`、`tests/mods-score-multiplier-e2e.spec.ts`、`tests/24b-challenge-mods.spec.ts`，开工时 grep 列全）。`npm run check` 退出 0。
3. 关票核销 D111、D112。

## A 段完成与 B 段裁定（2026-10-14，leader）

A 段交付并经 leader 复核，见 [`22c-a-report.md`](../lane-reports-2026-10-01/22c-a-report.md)。
- 工具在 `tools/ref/diffcalc-oracle/`，产出在 `src/difficulty/fixtures/oracle/`。
- 校准全部通过。实现方删掉构建产物后重跑、leader 再跑一次，产出都逐字节一致。

1. **B 段验收只看产品会走的路径**：四模式的原生夹具，以及 catch（catch 原生谱本来就走 osu! 格式物件的转谱路径）。`difficulty.json` 里 osu! 谱转 taiko / mania 的行只作参考，不进验收：所有者 Q4 裁定不做转谱（spec 1471 行），我们的难度代码也没有这两条路径。
2. **D113、D114 并入 B 段**。验收第 2 条要求「全部 mods 组合与 oracle 一致」「taiko 物件摘要逐条一致」，修好这两条才能满足：
   - D113 是 nomod 下 taiko 鼓卷长 1 ms，`VELOCITY_MULTIPLIER` 应为 float；
   - D114 是 AP 改变 osu! 星级。
3. **oracle 夹具在 B 段只读**。B 段若认为某个 oracle 值不对，停下报告，由 leader 重跑工具核对，不得手改 JSON。
4. **oracle 工具的传递依赖含 LGPL，允许**。
   - 涉及的包：`TagLibSharp` 2.3.0（LGPL-2.1-only）、`OpenTabletDriver*` 0.6.7（LGPL-3.0-or-later），清单见报告。
   - 它们只在开发机的 NuGet 缓存里（`.tmp/diffcalc-oracle/nuget`，gitignored），不进仓库，不进 `vite build` 产物，不随站点分发；工具源码里也没有这些库的代码。
   - `CLAUDE.md` 的 copyleft 禁令针对的是产品依赖。它给的理由是 GPL 系的再分发要求与 PolyForm Strict 冲突，这个工具不触发这种冲突。
   - 所有者若认为开发工具也在禁令之内，就把 `tools/ref/diffcalc-oracle/` 移出仓库，只留生成的 JSON 和一份生成说明。

## 关票（2026-10-14，leader）

验收逐条满足，数字与证据见 [`22c-report.md`](../lane-reports-2026-10-01/22c-report.md)。

1. **A**：oracle 入库，校准全部通过；生成步骤写在 `tools/ref/diffcalc-oracle/README.md`。实现方与 leader 各重跑一次，产出逐字节一致。
2. **B**：
   - 验收内 138 条星级全部在 `1e-5` 内、最大连击一致；taiko / catch / mania / osu! 的可玩谱面摘要逐物件一致（catch 的 X 在 1e-4 osu!px 内，理由见报告）。
   - 拔线：实现方 m1 / m4 / m6 端到端红，m1–m6 单测红；leader 的 LM2、LM3 单测红。
   - LM1（taiko 难度计算的判定窗）在这些夹具上没有数值判别力，靠读官方源码核实，见报告。
   - 端到端：从真实入口开 HR 的 taiko，转谱等于官方 nomod，判定窗按改后 OD。
   - 回归 43 个 spec，逐用例与基线相同。`npm run check` 退出 0（2317/2317）。
3. D111–D114 核销。

新登记：

- D115 → 22d（新开）：mania 变速 mod 不缩放判定窗；
- D116 → 45：Flashlight 缺官方 OD 系数；
- D117 → 45（新开）：核心集里 DA、HD、FL、NF、RX、SO、MR、RD、SD、PF 没有承接票；
- D118 → 22d：EZ 的 CS / AR 在 taiko / mania 上没有照官方减半；
- D119 → 43i：选歌页显示的 HR / EZ 公式是第二份。
