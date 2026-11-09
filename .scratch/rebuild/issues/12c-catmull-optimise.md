# 12c：osu 滑条的 Catmull 路径照官方做 OptimiseCatmull（追加票）

**Status:** done

**阻塞**：无。**文件**：`src/beatmap/sliderPath.ts`，加单测；要用 diffcalc-oracle 出 golden。
**性质**：数值 parity 缺陷。**起因**：DEBTS **D359**（2026-10-30 22f 段 A2 的实现方推断，leader 回源核实）。

## 现象

- 官方 osu 的滑条路径开了 `OptimiseCatmull`（`osu.Game.Rulesets.Osu/Objects/Slider.cs:45`：`new SliderPath { OptimiseCatmull = true }`）。全仓只有这一处打开它，catch 的果汁流等其他用法保持关闭。
- 打开后（`osu.Game/Rulesets/Objects/SliderPath.cs:371-418`），Catmull 段近似成折线之后再精简一遍：
  - 只留离上一个保留点超过 6 px 的顶点、每个结点的最后一个顶点（每 `catmull_detail × 2` = 100 个顶点）、路径终点；
  - 被删掉的那段长度从 `optimisedLength` 里扣掉，路径就不会被 `ExpectedDistance` 拉长。
  - 官方注释说明了这一步要处理的情况：结点重合时 Catmull 路径会鼓出一个「泡」。
- 本仓 `src/beatmap/sliderPath.ts` 的 Catmull 分支没有这一步。
- 22f 段 A2 对 oracle 比对时，Catmull 滑条的控制点最大差 2.43e-2 px，其余路径类型在 1.21e-3 以内（`22f-evidence/segA2/max-deviations.txt`）。实现方推断这个差出在这里，没有单独验证。
- 缺这一步本身是 leader 读源码核实的：官方开了，本仓没有。那个差是不是它造成的，还没有证据。

## 要做

1. `sliderPath.ts` 加上这一步，用一个选项控制：osu 的滑条打开，其余调用方保持关闭。
   - 精简后的长度照官方写法计算，扣掉被删的那段。
   - 6 px、100 的出处写进注释。
2. 用 Grep 工具查 `computeSliderGeometry` 的所有调用方，逐个定该开还是该关：osu 的游玩、难度、堆叠都开；catch 的转谱关。结果列进票面。

## 验收

- golden：diffcalc-oracle 加一份自写夹具，含结点重合的 Catmull 滑条（会鼓泡的那种）。用官方实跑出每个滑条的路径终点、长度与嵌套位置，本仓逐个比对，容差写明理由。
- 22f 段 A2 的 Catmull 滑条比对（`osuRandom.test.mts`）重跑一次，记下前后的最大差。
  - 段 A2 的读数：Catmull 滑条的物件位置差只有 6.1e-5 px，比其他路径类型还小；控制点差是 2.43e-2 px（`22f-evidence/segA2/max-deviations.txt`）。
  - 如果控制点差没有降到其他路径类型的量级（1.21e-3），说明那个差另有原因。查清楚，写进票面。
- 星级 golden 仍全过。如果 golden 夹具里有 Catmull 滑条、星级随之变了，逐条写出「原值 → 新值 + 理由」。
- 拔线：去掉精简这一步，鼓泡夹具那条要红。
- `npm run check` 退出 0。档位 haiku max，一段，不开浏览器（oracle 照 README 跑，NuGet 包目录复用主仓那份）。

## 范围追加（2026-10-30，leader 关 08d 时，DEBTS D361）

- `src/difficulty/osu/objectModel.ts:124` 的 `stackOffsetOf` 改成与官方 float32 相乘一致：常量取 `Math.fround(-6.4)`。官方是 `OsuHitObject.cs:92` 的 `StackHeight * Scale * -6.4f`。
- 08d 的扫描在 606 组乘积里找到 110 组差 1 ulp（`08d-evidence/seg1/fround-check.txt`）。
- 单测写在难度物件模型导出的接口上：选一组会差 1 ulp 的 CS 与堆叠高度（从那份扫描里挑），断言堆叠后的位置等于按官方 float32 算出的值。
- 拔线：常量改回 double 的 `-6.4`，这条要红。
- **阻塞解除**：08d 已并入（`3e5846b6`）。开工时以集成分支为起点。

## 第一段派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/12c`，起点是集成分支（含 08d）。[brief](../lane-reports-2026-10-01/12c-evidence/seg1-brief.md)。
- 验收第 2 条要重跑 22f 段 A2 的 Catmull 比对，但 `osuRandom.test.mts` 还在 `lane/22f` 上，没有并进集成分支。所以本票不跑，由 22f 段 B 并入时照这条重跑：记下 Catmull 控制点前后的最大差，再收紧容差。22f 票面已记一笔。
- 跑 oracle 要显式设 `OW_REF_ROOT='$OW_REF_ROOT'`（08d 实测），NuGet 包目录复用主仓那份。

## 审查与关票（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/12c`（`abca43d2`），并进集成分支 `b6183522`。证据入库在 [12c-evidence/seg1/](../lane-reports-2026-10-01/12c-evidence/seg1/)。官方产出的整份副本（`before-oracle/`、`prev-run-oracle/`）没有入库，它们就是 git 里的旧版。
- `src/beatmap/sliderPath.ts`：新增 `optimiseCatmullPath`；`computeSliderGeometry` 加选项 `optimiseCatmull`，默认关。
  - 精简规则：离上一个保留点超过 6 px、每 100 个顶点的结点末端、路径终点，三者之一就保留。删掉的长度累进 `optimisedLength`，作为长度的起点。
- 调用方普查（`callers.txt`，每行带官方依据）：
  - 开：osu 的四处，即堆叠（`stacking.ts` 两处）、难度（`difficulty/osu/objectModel.ts`）、判定模型（`sliderObjects.ts`）、游玩时长（`Gameplay.svelte`）。
  - 关：catch 两处（`JuiceStream.cs:152` 的 path 没开）、taiko 两处、解析层（legacy 的 `ConvertSlider` 没开）。
- D361：`stackOffsetOf` 的常数改成 `Math.fround(-6.4)`。
- 夹具 `src/difficulty/osu/fixtures/ow-catmull-bulb.osu`，5 根 Catmull 滑条：3 根有重合结点（鼓泡），2 根是对照。进了 oracle 默认作业；README「自造夹具」下加了一节。
- 新单测：`catmullOptimise.test.mts`（5 条）、`stackOffsetF32.test.mts`（2 条）。

**leader 核过的**
- 读了 `optimiseCatmullPath`，与官方 `SliderPath.cs:371-420` 逐行对：保留条件、`lengthRemovedSinceStart − distFromStart` 的累加、`calculateLength` 从 `optimisedLength` 起算（`:428`）。
- 读了五处调用方的 diff，都只加了选项。逐个核对了 `Slider.cs:45` 的 `OptimiseCatmull = true`，以及 `Path` 的 setter 只复制控制点与 `ExpectedDistance`（`:47-55`）。
- oracle 重跑后已有作业逐个不变（同 08d 的配对深比较）：
  - `difficulty.json` 290/290 相同，新增 22 行；
  - `playable-osu.json` 21/21 相同，新增 3 行；
  - 新增的行只来自鼓泡夹具。
- 逐文件重跑：
  - `catmullOptimise` 5/5、`stackOffsetF32` 2/2；
  - `difficulty/oracle` 279/279、`modes/oraclePlayable` 52/52；
  - 08c、08d 的四份 oracle 比对 17/17；`stacking` 7/7、`sliderPath` 8/8。
- 合并态（`b6183522`）的检查链结果见 [close/check.txt](../lane-reports-2026-10-01/12c-evidence/close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 改之前，鼓泡夹具的 21 行星级全红。改之后与官方的差 ≤ 5e-9。例如不带 mod：0.5929095805 → 0.5886498409，官方 0.5886498448。逐行见 `star-compare.txt`。已有夹具的星级一行没变。
- 路径终点与官方的差：改前最大 8.9 px（鼓泡 2），改后最大 9.45e-5 px。
- 拔线 M1–M4 都红：精简恒关；精简但不扣长度；去掉结点边界条件；D361 常数改回 double。

**验收没做全的一处**：鼓泡夹具的滑条长度与嵌套位置，没有与官方直接比对。
- 原因：默认产出不含这两项。要拿到它们，得把这份夹具加进 `--profile 22f` 的作业清单，而那会碰 22f 的断言（`stackJobs.length === 4`）。
- 间接证据：21 个作业的星级与官方相差不到 5e-9，而难度计算要走滑条的路径、长度与嵌套物件。
- 登记 **D365**，交给 22f 段 B：它本来就要用 22f 的产出重跑 Catmull 比对。

**22f 的 2.4e-2 控制点差**（票面验收第 2 条的后半句）
- 实现方查了不带 mod 的 3 个作业：解析层 47 根滑条、127 个控制点逐点一致。所以差不出在解析层。
- 精简改的是折线化之后的路径，不改控制点（官方 `SliderPath.cs:371-420`，leader 读过）。
- 但 Random 推算物件位置时会读滑条终点，所以精简可能间接改到后面物件的控制点。这一步是推断。
- 是不是精简造成的，本段定不下来，照原计划由 22f 段 B 重跑定论。

**实现方查出、本票范围外的一处**：taiko 的鼓棒时长用的长度和官方不同。
- 官方：转谱时用 `.osu` 里写的原始长度 `ExpectedDistance ?? 0`（`TaikoBeatmapConverter.cs:186`）。
- 本仓：`modes/taiko/convert.ts:181`、`difficulty/taiko/objectModel.ts:71` 用的是算出来的路径长度 `geometry.distance`。
- leader 读官方 `calculateLength`（`SliderPath.cs:426-475`）：两者至少在三种情况下不同。
  - 原始长度缺省；
  - 路径最后两点重合、且原始长度比算出的长；
  - 原始长度不大于 0。
- 登记 **D364**，开 [18i](18i-taiko-drumroll-raw-length.md)。

**两处小出入，不影响结论**
- 08d 的扫描说 606 组乘积里有 110 组差 1 ulp。本段自扫得到 120 组，没有追。结论「存在 1 ulp 的差」不变。
- D361 的单测用的是自选的一组（CS 1、堆叠高度 2），不是 08d 扫描里的样本。改之前它红，差 1 ulp。

**DEBTS**：承接方是本票的 D359、D361 核销。
