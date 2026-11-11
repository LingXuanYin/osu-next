# 22f：难度变换类 mod：DA / Mirror / Random（四模式）（追加票）

**Status:** done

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

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记与官方源码副本入库在 [22f-evidence/seg1/](../lane-reports-2026-10-01/22f-evidence/seg1/)（`notes-01-DA.txt` 到 `notes-06-design.txt`）。

**leader 回源核过的**
- taiko 的 RD：顶层的 `Hit` 各抽一次 `rng.Next(2)`，0 为咚（`TaikoModRandom.cs:22-31`）；种子 `Seed.Value ??= RNG.Next()`，与 SW 互斥（`:18`）。
- mania 的 RD：`Enumerable.Range(0, n).OrderBy(_ => rng.Next())` 得到列的置换，物件的列 = `shuffledColumns[旧列]`（`ManiaModRandom.cs:20-28`）。
- osu 的 MR：设置 `Flipped axes`（水平、垂直、两者），与 HR 互斥（`OsuModMirror.cs:18-46`）；`Bindable<MirrorType>` 没给默认，取枚举的 0 值，即水平（笔记里的推断 I7 成立）。
- taiko 的 DA 多一项 Scroll Speed：精度 0.05、域 [0.25, 4]，是对 `SliderMultiplier` 的乘子，不是绝对值（`TaikoModDifficultyAdjust.cs:15-22`、`:56-58`）。
- 选中要配置的 mod 时，官方把它标成「待配置」，自动展开定制区（`Overlays/Mods/ModPanel.cs:79-83`），mod 本身照常生效。
- .NET 的期望值：leader 从 dotnet/runtime v8.0.0 取到微软自己的单测 `src/libraries/System.Runtime.Extensions/tests/System/Random.cs`，其中 `ExpectedValues`（:299-336）列了种子 0–19 各前 10 个 `Next()`。副本入库为 `seg1/dotnet-Random-tests-v8.0.0.cs.txt`。

**裁定**（编号对应实现方报告第 5 节）
1. **DA 的数值项默认为空**，空表示沿用谱面（照官方 `DifficultyBindable`）。22i 的规则表加可空默认，由本票段 B 在 22i 并入后做；22i 票面已记一笔。
2. **只选 DA、不改任何项，照官方**：它是一个生效的 mod（计分倍率、不计排名照算）；选中时自动展开定制区（`ModPanel.cs:81`）。这不是红线说的「可勾选但无效」：那条指没有实现的 mod。
3. **RD 的种子照官方**：设置项 `Seed` 为空时开局取一个随机数，写回 mod 设置，随成绩与回放存下，重放用同一个种子。spec 60 写的「按内容哈希」以本票为准（票 > spec）。
4. **随机数照 .NET 8 精确移植**（`Net5CompatSeedImpl` / `CompatPrng`）：
   - 核心序列用微软的 `ExpectedValues` 验，种子 0–19 共 200 个值逐个相等；`Next(max)`、`Next(a, b)`、`NextDouble()` 按源码由核心序列推出。不在本机另起 .NET 探针，也不用 Docker。
   - 变换的结果（RD、MR、DA 之后的可玩谱面）用 22c 的 `tools/ref/diffcalc-oracle/` 实跑官方取 golden：工具链写的东西都在 `.tmp/diffcalc-oracle/` 下，见它的 README。作业清单要加上 mod 设置（种子、反射轴、DA 各项），这一步在段 A2 做。
5. **面板露出的设置照官方**：RD 的 `Seed`（osu 另有 `AngleSharpness`），osu 的 MR 的 `Flipped axes`，DA 各模式的项与 `ExtendedLimits`，catch 的 `HardRockOffsets`。
6. **taiko 的 Scroll Speed 照官方是乘子**，spec 148 的「绝对值」以本票为准。
7. **票面更正**：
   - MR 只有 osu、catch、mania 三个模式（taiko 没有）；
   - RD 只有 osu、taiko、mania 三个模式（catch 没有）；
   - RD 的设置是 `Seed` 与 osu 的 `AngleSharpness`，没有「Shuffle」。
   - 上面「要建什么」「验收」里写「四个模式」的地方，都按这条读。
8. spec 60、125 标的「已完整实现」与本仓不符：面板上没有这几个 mod，变换也没有。以本票为准，不另登记。
9. **串行**：22e 先并入（`catalogue.ts`），22k 段 A 再并入（目录按模式取），本票段 B 最后。taiko 改咚咔的那个函数由本票段 A1 新建并导出，22k 的 SW 复用它；22k 票面已记一笔。
10. **osu 的 RD 之后，堆叠偏移照官方**。笔记里的推断 I2（仍按 RD 之前的位置算）要在段 A2 回源核实，核实之前不写进实现。
- 另：`modScoreMultiplier.ts` 里 osu 的 DA 读驼峰键（`circleSize`），22i 的模型是下划线键。段 B 接线时统一成 22i 的键，并用单测锁住，否则 DA 的倍率会静默地走默认值。
- 笔记里的其余推断（I1、I3–I6、I8–I11）由用到它们的那一段回源核实：I1、I3、I4 在段 A1，I2、I6、I10 在段 A2，I5、I8、I9、I11 在段 B。

**分段**
- **段 A1**（不开浏览器，现在派，haiku max）：只新建文件——.NET 随机数的移植（微软向量验）、mania 的 RD 与 MR、taiko 的 RD（改咚咔的导出函数）、catch 的 MR，各带单测与拔线。[brief](../lane-reports-2026-10-01/22f-evidence/segA1-brief.md)，工作树 `lane/22f`。
- **段 A2**（不开浏览器，A1 之后，sonnet xhigh：要移植 `OsuHitObjectGenerationUtils` 的重定位，并扩展 C# 的 oracle）：osu 的 RD；diffcalc-oracle 的作业清单加 mod 设置，实跑官方，给 RD、MR、DA 出 golden，与本仓的纯函数逐项比。
- **段 B**（不开浏览器，等 22e 并入、22k 段 A、22i 第二阶段）：目录与互斥、规则表（可空默认）、`applyModsToBeatmap.ts` 接线（DA 走 HR/EZ 的同一条属性路径，osu 的 MR 与 HR 共用反射函数）、倍率的键、种子随回放存下。
- **段 C**（开浏览器，段 B 之后，再等 20c、20i、18b 并入）：验收 3 的端到端与拔线、视觉循环。

## 段 A1 审查（2026-10-29，leader）

**代码**：leader 按路径提交在 `lane/22f`（`9d1d8830`），只新建了 8 个文件，没有改已有文件。
- `src/mods/dotnetRandom.ts`：`DotNetRandom`。
- `src/modes/taiko/taikoRandom.ts`：`setTaikoHitType`、`applyTaikoRandom`。
- `src/modes/mania/columnTransforms.ts`：RD 的列置换与 MR。
- `src/modes/catch/catchMirror.ts`。
- 各带单测。证据入库在 [segA1/](../lane-reports-2026-10-01/22f-evidence/segA1/)。

**leader 核过的**
- 逐文件重跑单测：`dotnetRandom` 31/31，`taikoRandom` 11/11，`columnTransforms` 12/12，`catchMirror` 9/9。
- 微软 `ExpectedValues` 的 200 个值逐个相等。
- `setTaikoHitType` 对照官方 `Hit.cs:23-71`：
  - 类型没变时什么都不做；
  - 改成咚时去掉所有 clap、whistle；
  - 改成咔且没有咔的采样时，加一个 clap。
  - 三条与官方的 setter 和 `updateSamplesFromType` 一致。
- `catchMirror` 对照官方 `CatchModMirror.cs:40-89`：
  - 水果与嵌套物件：`OriginalX → 512 − OriginalX`，`XOffset` 取负；
  - 果汁流路径：控制点的 x 取负；
  - 香蕉雨里的香蕉：`XOffset → 512 − XOffset`。
  - 三条与官方一致。
- 实现方的拔线 M1–M6 都红在对应用例上；检查链退出 0，单测 4738 全过。

**实现方核实的推断**
- I1 成立：`OrderBy` 先按源顺序取键（`OrderedEnumerable.cs:364-372`），并列按下标，是稳定排序（`:389-399`），出自 dotnet/runtime v8.0.0。
- I3 成立：香蕉与香蕉雨不给 X 赋值，`OriginalX` 是 0。
- I4 成立：镜像之后的有效位置 = 512 − 镜像之前的有效位置。官方是 float32 两步舍入，本端口是 double，最大差 6.1e-5 px，不处理。

**记下的偏离**
- `taikoRandom.ts` 是先写实现、后写单测的，没有先看红。拔线 M5 补证了单测能抓住那一处，接受。
- 列号越界时，本端口的 RD 与 MR 抛 `RangeError`；官方不检查。只在越界输入上不同。
- mania 的列数应取官方的 `ManiaBeatmap.TotalColumns`（几个舞台的列数之和）。它对应本仓哪个值，在段 B 接线时核。

**段 A2 派发**：现在派，sonnet xhigh。[brief](../lane-reports-2026-10-01/22f-evidence/segA2-brief.md)。
- osu 的 RD 照官方逐行移植，推断 I2、I6、I10 在这一段回源核实。
- oracle 的作业清单加上 mod 设置，可玩谱面摘要补上位置、咚咔、有效 x、列；新产出写进 `src/mods/fixtures/oracle-22f/`，已有的产出不动。
- 用 oracle 的产出比对 osu 的 RD 和段 A1 的四个模块；osu 的 MR 与 DA 只出 golden，比对放到段 B。
- 磁盘只剩约 5 GB，oracle 的 NuGet 包缓存复用主仓那份（加一个环境变量覆盖，不设时行为不变）。

## 段 A2 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/22f`（`b055da32`）。证据入库在 [segA2/](../lane-reports-2026-10-01/22f-evidence/segA2/)。
- `src/modes/osu/osuRandom.ts`：`applyOsuRandom(beatmap, stacked, { seed, angleSharpness })`，照 `OsuModRandom` 与 `OsuHitObjectGenerationUtils` 移植。
  - float32 的地方套 `Math.fround`。
  - 场地对角线照官方取 `LengthFast`，值是 640.99506，不是 640。
- oracle 加 `--profile 22f`：
  - mod 经官方 `APIMod.ToMod` 构造，再逐项读回 bindable 核对；
  - 46 个作业，加一份自写夹具 `src/mods/fixtures/oracle-22f/ow-rd-stack.osu`（堆叠、圆叠在滑条末端、3/4 拍、过长的滑条）；
  - 产出写进 `src/mods/fixtures/oracle-22f/`。
  - NuGet 包目录可以用 `OW_ORACLE_NUGET_DIR` 指到别处；不设时行为不变。
- 段 A1 四个模块的单测加了 oracle 比对。

**leader 核过的**
- 逐文件重跑单测：`osuRandom` 20/20，`taikoRandom` 16/16，`columnTransforms` 18/18，`catchMirror` 14/14。
- 默认行为不变：`.tmp/diffcalc-oracle/out/` 下不带新选项跑出的六份产出，与 `src/difficulty/fixtures/oracle/` 逐个 `cmp` 相同；工作树里已有的产出没有改动。
- 读了 `run.mjs` 的 diff：新选项与环境变量不设时，路径与目录都和原来一样。
- 抽了 `max-deviations.txt` 的读数：
  - osu RD 1121 个物件，919 个位置精确相等；
  - 非 Catmull 滑条的位置最大差 7.5e-4、控制点 1.2e-3；
  - Catmull 滑条的位置差 6.1e-5，控制点差 2.4e-2；
  - catch MR 的位置差 3.3e-5。
- 实现方报告的检查链退出 0、单测 4774 全过（`segA2/check.txt`），拔线 M1–M8 都红在对应用例上。

**实现方核实的推断**（出处见实现方报告，leader 抽读了 `OsuHitObject.cs:77-98`、`Slider.cs:41`、`:45`）
- I2 成立：RD 只改位置与路径，不改堆叠高度。堆叠后的位置在读的时候才用当时的高度算。
- I6 成立：滑条的嵌套物件随路径同步。
- I10：官方的次序是 HR、堆叠、RD。本仓的堆叠在 `OsuRuleset.ts:491` 与 `difficulty/osu/objectModel.ts:333` 两处，都在拿到谱面之后才算。所以 RD 不能放进 `applyModsToBeatmap`，要接在这两处堆叠的结果后面。

**实现方查出、leader 核实的两处缺陷**
1. **堆叠里滑条末端的位置漏加了滑条头**（`src/beatmap/stacking.ts:45`），「圆叠在滑条末端」的布局高度算错。
   - leader 直接复现：`ow-rd-stack.osu` 不带 mod 时，官方第 5、6 个物件是 −1、−2，本仓是 1、0。
   - 副本里补上滑条头之后，三份夹具都与官方逐个相同。
   - 新开 **08c**（D358），现在派。
2. **osu 滑条没有做 `OptimiseCatmull`**：官方在 `Slider.cs:45` 打开它，本仓 `sliderPath.ts` 没有这一步。
   - 新开 **12c**（D359）。
   - Catmull 控制点那 2.4e-2 的差是不是它造成的，实现方没有单独验证，由 12c 重测。

**裁定**
1. 接受。容差 3e-3（Catmull 滑条 5e-2）按实测偏差加余量定，接受。12c 并入之后，Catmull 的容差按重测结果收紧。
2. 段 B 接线：
   - RD 接在 `OsuRuleset.ts` 与难度物件模型两处的 `computeStacking` 之后；
   - 08c 先并入，段 B 的单测改用 `computeStacking` 的结果，不再借 oracle 的堆叠高度。
3. 段 B 的阻塞加上 08c。

## 12c 转来（2026-10-30，leader）

- 段 B 并入时，`osuRandom.test.mts` 的 Catmull 滑条比对要在含 12c（OptimiseCatmull）的集成分支上重跑。记下控制点差改前、改后的最大值，Catmull 的容差照重跑结果收紧。
- 控制点差如果没有降到其他路径类型的量级（1.2e-3），说明那 2.4e-2 的差另有原因。查清楚，写进票面。

## 12c 关票后补（2026-10-30，leader）

- 12c 已并入。实现方查了不带 mod 的 3 个作业：解析层 47 根滑条、127 个控制点逐点一致。精简本身不改控制点，但 Random 推算位置时读滑条终点，可能间接影响后面的物件。上面「12c 转来」两条照做，由段 B 定论。
- **D365**：把 `src/difficulty/osu/fixtures/ow-catmull-bulb.osu` 加进 `--profile 22f` 的作业清单（`stackedPositionOracle22f.test.mts` 里 `stackJobs.length === 4` 之类的断言跟着改），比对每根滑条的长度与嵌套位置。

## 工作树已删、分支保留（2026-10-30，leader）

D: 盘只剩 1.3 GB，闲置的工作树 `.claude/worktrees/22f` 已删。删之前按规程列过链接与 reparse point。证据此前已入库。

分支 `lane/22f` 保留在 `b055da32`。下一段开工前，leader 用 `git worktree add .claude/worktrees/22f lane/22f` 重建，再把集成分支并进来。

## 19i 并入之后（2026-10-30，leader）

19i 已并进集成分支（`378d7c26`）。它改了以下几处：
- 堆叠阈值与 0.7f；
- 滑条路径的 float 步：路径近似、延长段的单位化；
- osu 难度的 LazyEndPosition 结合顺序。

osu 堆叠后的坐标与滑条终点都会变，官方值不变，本仓应当更接近官方。下一段开工前，leader 把集成分支并进 `lane/22f`，在合并后的树上重跑 `osuRandom.test.mts` 与 22f 的 oracle 比对（[19i 票面「与 22f 的关系」](19i-float-arithmetic-in-judgement.md)）。逐位相等的条数只许升不许降；降了先停下来报。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `95110c40`。实现方 impl/22f da2fb998：npm run check 7663/7663；22f spec 6/6（--gpu，fff1c0e0，其后只并入文档与 39d spec）；视觉四轮（定制区、MR/RD/DA 游玩帧、种子框键盘、Extended Limits 与重置）；impeccable detect 两文件零发现。leader 并入后 check 7663/7663。已知偏离记 needs-triage：面板里 RD 与 DA 的顺序按平铺顺序、与官方不同；RD 种子未设时难度与星级显示用回退种子 0。
