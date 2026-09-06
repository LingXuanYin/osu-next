# 官方自带 golden 测试向量的全貌

Type: research
Status: 完成
对应票据: [issues/02-official-golden-vectors.md](../issues/02-official-golden-vectors.md)

## 方法论说明

本文没有走 `mattpocock-skills:research` 的"派后台 agent"分支——本会话本身就是为这张票单独派出的
后台调研 agent，再嵌套一层子 agent 只会增加等待与上下文传递成本。取而代之的是同等严格的纪律：
只读 `$OW_REF_ROOT/osu`（`pinned-b11b274d` = `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`，
2026-07-17，与 map.md 记录的钉一致）里的一手源码与测试文件，每条结论都标出文件路径（必要时含行号），
不引用任何二手转述。搜索面覆盖 1191 个 `*Tests*.cs` 文件里与"判定窗/计分/HP/mod/slider/stacking/
解析/回放/皮肤/timing/pp"相关的全部命中，并对每个候选文件实读内容以区分"有字面期望值的 golden
数据"与"只是跑一遍代码不断言具体数字"的普通测试。

## 摘要表

| 验收面 | 官方路径 | gold 形式 | 向量数(约) | 容差 | 夹具版权 | 移植风险 |
|---|---|---|---|---|---|---|
| 难度计算（四模式 + DT + Timed 逐时刻）| `osu.Game.Rulesets.*.Tests/*DifficultyCalculatorTest.cs` | inline `[TestCase]` 字面量 | 4 模式基础用例 ×2~5 + DT 变体 + osu! `TestTimedExtended` 13 个时刻点 | `CHECK_PRECISION=0.00001` | 见下方细分：`diffcalc-test`/`zero-length-sliders`/`very-fast-slider`/`nan-slider`/`diffcalc-test-strong` 是 ppy 合成夹具（MIT）；osu! 用例里的 `801165`（"// real world test" 官方原文标注）是真实社区谱面 | 低（纯数值公式 + 平台浮点误差，JS 同样受益于 1e-5 容差）|
| 跨模式转谱（catch/mania/taiko/osu 四个方向）| `osu.Game.Rulesets.*.Tests/*BeatmapConversionTest.cs` + `Resources/Testing/Beatmaps/*-expected-conversion.json`（taiko 的实际落在 `osu.Game.Rulesets.Taiko/Resources/...`，不在 `.Tests` 目录）| 一对一 `.osu` 源 + JSON 期望输出文件 | 88 个 JSON（catch 37 / mania 30 / osu 14 / taiko 7）| 逐字段相等 + `conversion_lenience`（taiko 用 2ms 类整数容忍）| 混合：taiko 全部 7 个纯合成；osu! 14 个中 4 个为真实谱面（`801165`/`1124896`/`1341554`/`2593923`）；catch 37 个中约 23 个是纯数字 beatmapset ID（真实谱面）；mania 30 个中约 5 个数字 ID 真实谱面，其余含 `1K`~`18K`/`7K+1` 键位合成谱 | 中：JSON 期望值本身可搬，但对应的真实 `.osu` 源不可提交 |
| 判定语义（`HitResult` 的 combo/accuracy/bonus/hit/scorable 布尔矩阵）| `osu.Game.Tests/Rulesets/Scoring/ScoreProcessorTest.cs`（`TestMinResults`/`TestAffectsCombo`/`TestAffectsAccuracy`/`TestIsBonus`/`TestIsHit`/`TestIsScorable`）| inline `[TestCase]` 枚举对布尔值 | 16 枚举值 × 6 张真值表 ≈ 96 条 | 精确布尔匹配 | 纯代码，无夹具，MIT | 低——但这是"语义表"不是"数值"，port 时要照抄枚举→布尔的映射关系而非公式 |
| 判定窗字面 ms 值（OD→窗口的具体数字）| 无对应 golden 测试 | 无 | 0 | 无 | — | 不适用（没有） |
| 计分 Standardised + Classic（单物件/多物件/mod 加成/连击/精度/rank）| `osu.Game.Tests/Rulesets/Scoring/ScoreProcessorTest.cs` | inline `[TestCase]` 字面量整数分数 | `TestSingleOsuHit` 6 条 + `TestFourVariousResultsOneMiss` 22 条 + `TestScoreMultiplier`/`TestNormalGrades`/`TestSilverGrades`/`TestComboAccounting` 等结构测试 | `.Within(0.5d)`（分数取整误差）| 纯代码，MIT | 低 |
| 计分：每 mod 分数倍率（四模式全量）| `osu.Game.Rulesets.*.Tests/*ScoreMultiplierTest.cs` + `osu.Game.Tests/Rulesets/Scoring/ScoreMultiplierCalculatorTest.cs` + `osu.Game/Tests/Rulesets/RulesetScoreMultiplierTest.cs` | inline `object[][]` 字面量 | osu! ~100 条 + taiko ~35 条 + mania ~40 条 + catch ~35 条 ≈ 210+ 条（另有版本号分支的 Classic 倍率表）| `Precision.DOUBLE_EPSILON` | 纯代码，MIT | 低——这是目前找到的**单块最大**的可直接移植数值验收面 |
| 计分：mania/taiko 特化（rank 边界表 / 具体总分）| `ManiaScoreProcessorTest.cs`（`TestRanks`）/ `TaikoScoreProcessorTest.cs`（`TestInaccurateHitScore`）| inline `[TestCase]` | mania 12 条 rank 边界 + taiko 1 条精确总分（453745）| 精确匹配 / `.Within(0.0001)` | 纯代码，MIT | 低 |
| HP / 掉血率拟合搜索（`DrainingHealthProcessor`）| `osu.Game.Tests/Gameplay/TestSceneDrainingHealthProcessor.cs`（`TestNoBreakDrainRate`/`TestSingleBreakDrainRate`/`TestOverlappingBreakDrainRate`/`TestSequentialBreakDrainRate`）| inline 字面量（`4.5E-5`/`9.1E-5`）| 4 条 | `.Within(0.1E-5)` | 纯代码（合成 HitObject 数组），MIT | 低——直接对应 CLAUDE.md 提到的"drain rate 由每谱面的拟合搜索得出" |
| HP：各模式失败阈值布尔矩阵 | `Osu/Taiko/Catch/ManiaHealthProcessorTest.cs` | inline `TestCaseSource`/字面量 | osu! 12 条 + catch 5 条 + mania 5 条 + taiko 7 条 + taiko 独立 6 个 Test | 布尔精确匹配（taiko 部分用 `GreaterThan(0.5)` 等区间）| 纯代码，MIT | 低——语义表而非连续数值 |
| mod 对谱面属性变换（HR/EZ/DA 的 CS/AR/OD/HP 标量公式）| 无直接单测；`ModDifficultyAdjustTest.cs` 测的是 DA 设置覆盖逻辑，不是公式本身 | 部分：DA 的"改了就覆盖/没改就跟随"语义有字面量 | DA 语义 ~10 条；HR/EZ 标量公式 0 条 | `Is.EqualTo` 精确 | 纯代码，MIT | 中——公式本身要去读 `ModHardRock.cs`/`ModEasy.cs` 源码而非测试 |
| mod 对谱面属性变换（HR 对 catch 转换后坐标的镜像效果）| `CatchBeatmapConversionTest.cs` 的 `hardrock-stream`/`hardrock-repeat-slider`/`hardrock-spinner`/`right-bound-hr-offset` 用例 | `.osu` + expected-conversion.json | 4 个专门夹具（另有约 15 个真实谱面搭配 HR/DT/HD 的组合用例）| 同上转谱容差 | 4 个专用夹具全部合成，MIT | 低 |
| slider 路径几何：`PathApproximator`（bezier/catmull/圆弧/直线细分数值）| 无 | 无 | 0 | — | — | 不适用（没有）——`TestSceneSliderPath.cs` 只做自洽性回归（算出来的点再拿去反查同一路径），不是外部字面期望坐标 |
| slider 路径几何：控制点/分段解析（`LegacyBeatmapDecoder` 层）| `LegacyBeatmapDecoderTest.cs` 的 `TestMultiSegmentSliders`/`TestSliderLengthExtensionEdgeCase` | inline 字面坐标/类型 | ~40 个字面 `ControlPoints[i].Position/Type` 断言 + 2 条长度断言 | 精确匹配（`Vector2`/枚举）| 合成 `.osu`，MIT | 低——但这只验证"解析出多少段/什么类型的控制点"，不验证曲线上任意点的插值坐标 |
| hit object stacking | `osu.Game.Rulesets.Osu.Tests/StackingTest.cs` | inline 内嵌 `.osu` 文本字符串（不是外部文件）+ 字面 `StackHeight` 断言 | 2 个用例 | 精确整数匹配 | **`TestStackingEdgeCaseTwo` 明确注释"extracted from https://osu.ppy.sh/beatmapsets/365006#osu/801165"**——真实社区谱面片段，尽管只有 3 个物件、直接嵌在 MIT 许可的 `.cs` 源码里 | 中——数值本身可抄，但嵌入的谱面片段版权状态与 map.md 明确点名的 `801165` 一致，应按"可本地验证、不进仓库"处理，或用等价的合成谱面重新构造 |
| `.osu` 解析（`LegacyBeatmapDecoder`）| `osu.Game.Tests/Beatmaps/Formats/LegacyBeatmapDecoderTest.cs` | `TestResources.OpenResource` 读取 53 个独立 `.osu` 文件 + inline 字面断言 | 53 个夹具、覆盖版本号/事件/控制点冗余/HitSample/滑条长度/坐标系/难度越界等约 50 个测试方法 | 精确匹配（数值/颜色/枚举/字符串）| 49 个描述性命名的合成夹具（MIT）+ **4 个真实社区谱面**：`Soleily - Renatus (Gamu) [Insane].osu`（beatmapset 241526，同时被大量其他测试当作标准夹具复用）、`Himeringo - Yotsuya-san ni Yoroshiku (RLC) [Winber1's Extreme].osu`、`Kozato snow - Rengetsu Ouka (_Kiva) [Yuki YukI].osu`、`Within Temptation - The Unforgiving (Armin) [Marathon].osu` | 低（合成部分）/ 不可提交（4 个真实谱面部分，但其余 49 个已经覆盖了绝大多数解析分支）|
| `.osr` 回放编解码 | `osu.Game.Tests/Beatmaps/Formats/LegacyScoreDecoderTest.cs`（732 行）+ `LegacyScoreEncoderTest.cs`（122 行）| 4 个二进制 `.osr` 夹具（`Replays/*.osr`）+ inline 编解码往返断言 | decode 测试 ~10 条字面断言；encode/decode 往返测试 ~15 个方法 | 精确匹配 | 4 个 `.osr` 都是极短的合成回放（3~4 个物件、combo 3~4），推断为 ppy 自建测试夹具，MIT | 中——二进制格式本身（LZMA 压缩、ULEB128 字符串、`osu!` 遗留数值编码）与 C# `BinaryReader` 强耦合，需要独立验证 TS 侧的字节级兼容，而不只是数值 |
| `.osr` mods 位标志 ↔ 新 Mod 映射 | `Osu/Taiko/Catch/ManiaLegacyModConversionTest.cs` | inline `object[][]` 位标志→类型映射 | osu! 18 条 + taiko/catch 各 ~14 条 + mania 26 条 | 类型相等 | 纯代码，MIT | 低，但和 CLAUDE.md 记录的"`.osr` 只是框架、`mods` 头恒为 0"矛盾——若未来要做真正的 `.osr` 导入才用得上 |
| `skin.ini` / mania 皮肤配置解析 | `osu.Game.Tests/Skins/LegacySkinDecoderTest.cs` + `LegacyManiaSkinDecoderTest.cs` | 6+2 个小型 `.ini` 夹具 + inline 字面断言 | 8 个测试方法 | 精确匹配（颜色/版本号/键位数/列宽/命中线位置）| 全部为几行到十几行的合成 `.ini`，MIT | 低 |
| timing / 控制点查找与冗余判定语义 | `osu.Game.Tests/NonVisual/ControlPointInfoTest.cs`（348 行）| 纯代码构造 `ControlPointInfo`，inline 字面断言 | ~15 个测试方法，每个 3~6 条断言 | 精确整数匹配 | 无夹具，纯代码，MIT | 低——完全自包含，是本次搜索里"性价比最高"的一类（零夹具、零版权问题、直接验证核心语义）|
| pp / `PerformanceCalculator` | 无 | 无 | 0 | — | — | 不适用（没有）——仓库内没有任何断言字面 pp 值的自动化测试；唯二命中是可视化 `TestScenePerformancePointsCounter`/`TestSceneBeatmapAttributeText`，均不断言具体数字 |
| 附加发现：不稳定率 `UnstableRate` | `osu.Game.Tests/NonVisual/Ranking/UnstableRateTest.cs`（128 行）| 纯代码构造 `HitEvent[]`，inline 字面断言（含 `10*Math.Sqrt(10)`）| 6 个测试方法 | `Precision.DOUBLE_EPSILON` | 无夹具，纯代码，MIT | 低——公式简单、自包含，可直接照搬 |

## 详细分区

### 1. 难度计算（已知基线的补充细节）

- `osu.Game/Tests/Beatmaps/DifficultyCalculatorTest.cs`（71 行，抽象基类）第 30 行确认
  `CHECK_PRECISION = 0.00001`，理由字面注释为"Platform-dependent math functions (Pow, Cbrt, Exp, etc)
  may result in minute differences"。**容易漏掉的一点**：`Test()` 方法（35-42 行）里每一次
  `[TestCase]` 都**隐式**再断言一次 `CalculateTimed(mods).Last().Attributes` 与整体 `Calculate(mods)`
  的属性相等（`UsingPropertiesComparer()`）——也就是说官方的"逐时刻星级要与总星级一致"不是一个独立的
  可选测试，而是每条基础用例都顺带验收的不变量。移植时若只搬 `Test()` 对应的单一期望值、不同时验证
  `CalculateTimed` 的收尾值，等于漏掉了一半的验收范围。
- `OsuDifficultyCalculatorTest.cs`（`osu.Game.Rulesets.Osu.Tests/`）额外还有：
  - `TestClassicMod`（29-32 行）：`OsuModClassic` 对 `diffcalc-test`/`zero-length-sliders`/
    `very-fast-slider` 三个夹具的星级/连击期望值，与 map.md 提到的"另有 Classic mod 变体"完全对应。
  - `TestTimedExtended`（39-63 行）：对 `diffcalc-test` 单个夹具在 13 个具体时间戳
    （500/1000/.../74600ms）上给出星级 + 连击的字面期望值，容差同样 `CHECK_PRECISION`。这是
    "逐时刻星级"能拿到的**唯一**一组细粒度中间值黄金数据（其余三个模式没有对应的 `TestTimedExtended`）。
  - `TestOffsetChanges`（68-89 行）：把所有物件整体平移 1~400ms、反复验证结果不变——这是一致性回归
    （expected 由运行时算出，不是字面量），port 时可以作为"移植正确性"的补充自检，但不构成独立的
    golden 数据点。
- Taiko/Catch/Mania 的 `TestClockRateAdjusted`（DT 变体）字面值：
  taiko `4.4551414906554987d`/200，catch `5.1527173897800873d`/127，
  mania `2.797245912537965d`/242（均取自各自 `*DifficultyCalculatorTest.cs` 第 21-24 行左右），
  补全了 map.md 里"另有 DT … 变体"未列出的具体数字。
- **版权**：`diffcalc-test`（四模式共用同名但内容不同的夹具）、`diffcalc-test-strong`（taiko 专属）、
  `zero-length-sliders`、`very-fast-slider`、`nan-slider` 全部是描述性命名的合成谱面，
  随 `osu.Game.Rulesets.*.Tests` 项目内嵌资源分发，MIT。osu! 用例里的 `801165`
  在源码注释里**原文写着** `// real world test`（`OsuDifficultyCalculatorTest.cs:24`），
  与 map.md/ticket 点名的真实社区谱面示例完全一致——数字本身（`6.3059767387139756`/2359）
  不受版权保护、可以抄进验收线，但驱动它的 `.osu` 文件不可提交，需要玩家本地提供或找等价 CC0 替代谱。

### 2. 跨模式转谱（`*BeatmapConversionTest.cs` + `*-expected-conversion.json`）

- 机制定义在 `osu.Game/Tests/Beatmaps/BeatmapConversionTest.cs`（280 行左右）：
  `Test(name, mods)` 用真实转换器把 `.osu` 转成本模式物件序列，与同名 `-expected-conversion.json`
  逐帧比较（`PostProcess()` 后再 `Assert.Multiple` 展开到每个物件的每个字段）。
- 一个此前容易被忽略的实现细节：**taiko 的夹具不在 `osu.Game.Rulesets.Taiko.Tests` 里**，
  而在 `osu.Game.Rulesets.Taiko/Resources/Testing/Beatmaps/`（主项目而非测试项目），因为
  `TaikoBeatmapConversionTest.ResourceAssembly => "osu.Game.Rulesets.Taiko"`
  （`TaikoBeatmapConversionTest.cs:16`）。如果只在 `.Tests` 目录下搜索 `-expected-conversion.json`
  会**漏掉全部 7 个 taiko 向量**——这正是我在本次搜索中第一次落空、第二次改变搜索范围后才找到的坑，
  值得记录以免下一个 agent 重蹈。
- 逐模式版权盘点（按目录内 `.osu` 文件名分类，数字命名 = 真实社区谱面 beatmapset/beatmap ID）：
  - **taiko**（7 个）：`basic`/`slider-generating-drumroll`/`slider-generating-drumroll-2`/
    `sample-to-type-conversions`/`slider-conversion-v6`/`slider-conversion-v14`/`file-hitsamples`——
    全部描述性命名，**零真实谱面**，MIT。
  - **osu!**（14 个）：`basic`/`colinear-perfect-curve`/`slider-ticks`/`slider-ticks-edge-case`/
    `slider-paths-edge-case`/`repeat-slider`/`uneven-repeat-slider`/`old-stacking`/
    `multi-segment-slider`/`nan-slider` 共 10 个合成；
    `1124896`/`1341554`/`2593923`/`801165` 共 4 个真实谱面（`OsuBeatmapConversionTest.cs`，14 个 `[TestCase]`）。
    **订正**：本文初稿把 `diffcalc-test`/`very-fast-slider`/`zero-length-sliders` 列进了这里并算成 17/13——
    那三个是**难度**测试夹具，没有对应的 `-expected-conversion.json`，不属于转谱验收面。已独立复核。
  - **catch**（37 个）：`basic`/`basic-hyperdash`/`spinner`/`spinner-and-circles`/`slider`/
    `hardrock-stream`/`hardrock-repeat-slider`/`hardrock-spinner`/`right-bound-hr-offset`/
    `pixel-jump`/`tiny-ticks`/`v8-tick-distance`/`spinner-precision`/`diffcalc-test`/
    `high-speed-multiplier-precision` 共 14 个合成；其余 23 个（`37902`/`39206`/`42587`/`50859`/
    `75858`/`103019`/`104973`/`871815`/`112643`/`1041052`/`1284935`/`1431386`/`1597806`/
    `2190499`/`2571731`/`2768615`/`2781126`/`3152510`/`3227428`/`3524302`/`3644427`/`3689906`/
    `3949367`）为纯数字命名的真实社区谱面（`CatchBeatmapConversionTest.cs:21-57`）。
  - **mania**（30 个）：`basic`/`convert-samples`/`mania-samples`/`mania-slider`/
    `mania-specific-spinner`/`slider-convert-samples`/`spinner-convert-samples`/`diffcalc-test`/
    `zero-length-slider`/`1K`~`18K`（键位数合成谱，对应 map.md 点名的"NK"/"10K" 命名族）共约 23 个
    合成；`100374`/`1450162`/`20544`/`4869637` 等数字命名为真实谱面。
- **移植价值**：JSON 期望输出文件本身是纯数据（位置/时间/HyperDash 布尔等），可以随意复制——
  但只要驱动它的输入是真实谱面 `.osu`，整条向量在没有该谱面文件的情况下就无法在 CI 里重跑。
  实操建议：taiko 全量、osu!/catch/mania 里的合成子集（约 13+14+23=50 个）可以直接连 `.osu`
  带 JSON 一起搬；真实谱面子集只能搬 JSON 期望值本身作为"以后如果本地有这个谱面就能验"的参考，
  或者对着同一个 JSON 结构自建等价的 CC0 替代夹具重新生成期望值（那就不再是"官方 golden"而是
  "自建但公式对齐官方"）。

### 3. 判定语义与 hit windows

- `FirstAvailableHitWindowsTest.cs`（`osu.Game.Tests/NonVisual/`）验证的是"父子物件谁的 HitWindows
  生效"的对象图遍历逻辑，用 `ClassicAssert.AreSame`/`Null` 做引用比较，**没有任何字面数字**——
  不算 golden 数据，但确认了一条语义规则："若父物件的 `HitWindows` 为 `Empty`，则查找第一个非空的
  嵌套物件的窗口；若从上到下没有非 Empty 物件继续查找下一个顶层物件"。
- 没有找到任何测试给出 OD→ms 的具体数值映射（例如"OD5 的 Great 窗口应为多少毫秒"）。这类公式在
  官方仓库里只以生产代码形式存在（`osu.Game.Rulesets.Osu.Objects.OsuHitWindows` 等），没有配套的
  `[TestCase(od, expectedMs)]` 断言——**没有**可直接当验收线的官方字面值。
- `HitResultTest.cs`（`osu.Game.Tests/Rulesets/Scoring/`）验证的是"哪些 `HitResult` 组合合法"
  （`ValidateHitResultPair`），同样是布尔/异常断言而非数值。
- `ScoreProcessorTest.cs` 里的 6 张真值表（`TestMinResults`/`TestAffectsCombo`/`TestAffectsAccuracy`/
  `TestIsBonus`/`TestIsHit`/`TestIsScorable`，165-284 行）才是真正可以逐条搬进 TS 测试的判定语义
  golden 数据：给定 16 个 `HitResult` 枚举值，逐一断言 `AffectsCombo()`/`AffectsAccuracy()`/
  `IsBonus()`/`IsHit()`/`IsScorable()`/对应的 `MinResult`。这是一张纯粹的真值表，无公式、无夹具、
  无平台相关性，是本次搜索里**移植成本最低**的一类。

### 4. 计分：Standardised + Classic

- `ScoreProcessorTest.cs`：
  - `TestSingleOsuHit`（49-66 行）：单物件在 Standardised/Classic 两种模式下、Meh/Ok/Great 三种
    结果的字面期望分数（6 条），容差 `.Within(0.5d)`（分数取整）。
  - `TestFourVariousResultsOneMiss`（78-124 行）：四物件（含 tick/bonus/slider tail 等 12 种
    `HitResult`）在两种计分模式下的期望分数，共 22 条字面 `[TestCase]`，是目前找到的
    **对"combo portion / accuracy portion / bonus portion 三段式计分公式"覆盖最全**的官方验收表。
  - `TestScoreMultiplier`（485-505 行）：`OsuModHardRock` 使 `MaximumTotalScore` 变为
    `1_000_000 * 1.1`，验证 mod 倍率与 `GetDisplayScore` 的乘法关系。
  - `TestNormalGrades`/`TestSilverGrades`/`TestSilverGradesModsAppliedFirst`（389-423 行）：
    rank 边界（accuracy 0.99 → S/SH，HD 存在时 X→XH）。
  - `TestComboAccounting`（426-482 行）：40 物件、25 连击后 miss、combo 归零再累积到 14，
    附带乱序 `RevertResult` 幂等性验证——是 combo/highest-combo 记账逻辑最完整的官方回归。
  - `TestBeatmapWithALotOfObjectsDoesNotOverflowClassicScore`（130-153 行）：999999 物件下
    Classic 分数不溢出（只断言 `> 0`，不是字面值，但是四模式共用的一条边界回归）。
- **每 mod 分数倍率表**（`osu.Game.Rulesets.*.Tests/*ScoreMultiplierTest.cs` +
  `osu.Game/Tests/Rulesets/RulesetScoreMultiplierTest.cs`）是本次搜索里**体量最大**的一类：
  - osu!（`OsuScoreMultiplierTest.cs`）：约 100 条 `[new Mod[]{...}, 倍率]`，覆盖 EZ 的 retries
    分级（0.8/0.7/0.5/0.4）、HT/DT/NC 按 `SpeedChange` 分段的倍率表（每 0.05 一档，`.99` 封顶）、
    HD/FL/Blinds/Random/Magnetised/WindUp/WindDown 等全部 mod，以及组合叠乘（如
    `HD+HR=1.04*1.09`）。另有 `TestDifficultyAdjust`（14 条，覆盖 CS/AR/OD/HP 各自越界时的 0.95
    单项衰减与全部拉满时的 0.1 下限）与 `TestClassicMultiplierVersioning`（5 条，`OsuModClassic`
    倍率随 `TotalScoreVersion` 从 0.96 切换到 0.985 的版本边界，边界值精确到
    `30000016`→0.96、`30000017`→0.985）。
  - taiko/catch/mania 三个 `*ScoreMultiplierTest.cs` 结构完全一致（继承同一个
    `RulesetScoreMultiplierTest` 基类），各自再给出约 35/35/40 条本模式专属倍率
    （例如 taiko `TaikoModConstantSpeed=0.9`、taiko 的 HT/DT 分段是每 0.1 一档且封顶 0.5/1.2，
    与 osu! 的分段粒度和数值都不同，不能跨模式复用）。
  - `ScoreMultiplierCalculatorTest.cs`（`osu.Game.Tests/Rulesets/Scoring/`）测的是**计算器基类
    机制本身**（flat/setting-dependent/combination 三种倍率注册方式），用的是测试专属的假 mod，
    不是生产 mod 的真实倍率——移植时用于验证"倍率组合规则"（乘法结合律等），不能直接当作某个真实
    mod 的期望值来源。
- `ManiaScoreProcessorTest.cs`：12 条 rank 边界字面用例（`TestRanks`），例如
  `(S, 0.99, Perfect, Good)` vs `(X, 0.99, Perfect, Great)`——验证的是"一次 Good/Ok/Meh/Miss
  即可把 X 拉到 S"的 mania 专属 rank 降级规则。
- `TaikoScoreProcessorTest.cs`：仅 1 个测试方法 `TestInaccurateHitScore`，但给出了一个完整的
  端到端字面值——2 物件（1 Great + 1 Ok）后 `TotalScore=453745`、`Accuracy=0.75`——可以直接当作
  taiko 计分管线的一个"冒烟级"端到端校验点。

### 5. HP / 血量处理

- **`DrainingHealthProcessor` 的掉血率拟合搜索**（`osu.Game.Tests/Gameplay/TestSceneDrainingHealthProcessor.cs`，
  237-312 行）是本次搜索里**与 CLAUDE.md 描述最贴合**的一块：CLAUDE.md 写"drain rate 由每谱面的
  拟合搜索得出"，这四个测试直接给出了搜索结果的字面数值：
  - `TestNoBreakDrainRate`：`DrainRate ≈ 4.5E-5`（容差 `0.1E-5`），2 个物件、无 break。
  - `TestSingleBreakDrainRate`/`TestOverlappingBreakDrainRate`/`TestSequentialBreakDrainRate`：
    三种不同的 break 重叠方式（不重叠/部分重叠/首尾相接）全部收敛到同一个 `DrainRate ≈ 9.1E-5`，
    验证"break 区间无论怎么分段重叠，只要总的非 drain 时长相同，拟合出的速率就相同"这条不变量。
  - 这四个测试完全自包含（`Beatmap<JudgeableHitObject>` 是测试类内联定义，没有任何外部 `.osu`
    文件），是**零版权成本**的移植对象。
  - 同一文件里另有 `TestHealthDrainBetweenBreakAndObjects`/`TestHealthDrainDuringMaximalBreak`
    等基于"设时刻→断言健康值等于/不等于 1"的行为化测试，虽然没有连续数值黄金值，但用具体时间点
    （285/295/305/315/365/395/425ms）划出了"break 前后哪一段不掉血"的精确边界，port 时可以当作
    时间轴断言用例直接照抄。
- **各模式失败阈值布尔矩阵**（`Osu/Taiko/Catch/ManiaHealthProcessorTest.cs`）：给定每种
  `HitObject` 子类型 + 起始血量，命中 `MinResult`（miss 类）是否触发 `HasFailed`。例如 osu! 的
  `SliderTailCircle` 在 `ClassicSliderBehaviour=true` 时起始血量需 `0.01` 才会失败、
  `ClassicSliderBehaviour=false` 时 `0` 血量本身就会失败——这类"经典滑条尾判定 vs lazer 新判定"
  的失败条件差异，是容易在移植时被忽略的边界，官方测试把它精确固定了下来。
  taiko 版本额外有 6 个基于具体物件序列（Hit×5、DrumRoll、Swell、Hit+Swell 混合）的端到端血量/
  是否失败断言，其中 `TestHitsBelowThreshold`（89-105 行）断言 `Health < 0.5 且 HasFailed == True`，
  `TestMissHitAndHitSwell`（201-224 行）断言最终 `Health == 0 且 HasFailed == True`——taiko 是
  "只在最后检查一次"的累积式模型，这两条测试直接验证了这一点。
- mania 独立确认 `DrainRate` 恒为 `0`（`ManiaHealthProcessorTest.cs` 第 15-24 行 `TestNoDrain`），
  与 CLAUDE.md"mania 永远没有被动掉血"的描述完全一致。

### 6. mod 对谱面属性的改写（HR/EZ/DA）

- **没有找到**任何测试直接断言"HR 把 CS 变成多少、AR 变成多少"这类标量公式的输出（`ModHardRock.cs`/
  `ModEasy.cs` 本身没有配套的 `[TestCase(输入难度, 期望难度)]` 单测）。`ModDifficultyAdjustTest.cs`
  测的是 `ModDifficultyAdjust`（对应 osu!web 的 DA mod）的**设置覆盖语义**：未修改的设置跟随谱面
  原始难度、已修改的设置固定不变、且"设成与谱面当前值相同"仍会被记为"已修改"（`TestChangedSettings
  RetainedWhenSameValueIsApplied`，78-86 行）——这是行为规则而不是数值公式，可以照抄规则但抄不到
  HR/EZ 具体系数。
- **catch 转换层的 HR 效果**倒是有专门夹具：`hardrock-stream.osu`/`hardrock-repeat-slider.osu`/
  `hardrock-spinner.osu`/`right-bound-hr-offset.osu`（`CatchBeatmapConversionTest.cs:25-28`）
  搭配各自的 `-expected-conversion.json`，验证 HR 在 osu!→catch 转换阶段对物件横坐标的镜像
  （`X → 512 - X`）与随之而来的临界值处理（`right-bound-hr-offset` 专门测边界溢出）。这是
  "mod 对谱面（转换后）坐标的改写"这一子问题下**唯一**能找到的官方字面数值验收点，四个夹具全部合成、
  MIT，可直接搬。
- 结论：这个方向"有但不完整"——语义规则（DA 覆盖逻辑、HR 镜像效果）有官方测试兜底，但
  "HR 使 CS 变为 `min(CS*1.3, 10)`"这一类具体标量公式，只能去读生产代码源码本身，测试里没有
  对应的黑盒数值验收。

### 7. slider 路径几何：`SliderPath` / `PathApproximator`

- 直接搜索 `PathApproximator` 在测试树里的引用，只有一处非测试的 `TestSliderScaling.cs`（编辑器
  相关，osu!web 已明确编辑器 out of scope）与一处纯视觉的 `TestSceneSliderPath.cs`。后者虽然叫
  "Test"，但断言的是"用 `GetSegmentEnds()` 算出的分段点，再喂回 `PositionAt()` 能不能拿回同一个
  坐标"——这是自洽性回归（往返一致），expected 值本身来自同一份代码的另一次调用，**不是**外部
  给定的字面期望坐标，因此不构成"黄金向量"意义上的验收数据。
- 换言之：**bezier/catmull/圆弧/直线的具体细分算法（每一步产出的像素坐标）在官方仓库里没有配套的
  黑盒数值测试**——这与 CLAUDE.md 里 osu!web 现状"`'centripetalCatmullRom'` 是继承自上游的误名"、
  "圆弧用弦长启发式"这类"近似而非精确"的现状形成呼应：因为连官方自己都没有把这套几何锁进可断言的
  测试里，第三方移植也就没有可比对的官方数字，只能对着 `osu.Game/Rulesets/Objects/PathApproximator.cs`
  源码本身去抄算法、用视觉/物理一致性（比如"滑条末端落在预期长度处"）做间接验证。
- **退而求其次的间接验收面**是 `LegacyBeatmapDecoderTest.cs` 的 `TestMultiSegmentSliders`
  （872-985 行）与 `TestSliderLengthExtensionEdgeCase`（987-1010 行）：前者验证"一份 `.osu`
  里内联/显式的多段贝塞尔/圆弧标记会被解析成几个控制点、每个控制点是什么类型"（约 40 条字面
  `ControlPoints[i].Position`/`Type` 断言，覆盖 7 种滑条写法：多段、单段、隐式多段、末点重复、
  段内末点重复、隐式圆弧转贝塞尔、显式圆弧不转），后者验证"当滑条显式长度大于实际路径长度时，
  `ExpectedDistance` 与 `Distance` 的具体数值关系"（`ExpectedDistance=2, Distance=1`）。
  这一层验证的是"控制点解析"而不是"曲线求值"，但对 osu!web 而言仍然有意义——如果 TS 版的
  `.osu` 滑条字符串解析在控制点切分上就出错，后续无论 `PathApproximator` 写得多精确都是白搭。

### 8. hit object stacking

- `StackingTest.cs`（`osu.Game.Rulesets.Osu.Tests/`）只有 2 个测试方法，且**都不依赖外部 `.osu`
  文件**——测试数据以 C# 原始字符串字面量（`"..."u8.ToArray()`）直接嵌在源码里：
  - `TestStackingEdgeCaseOne`：6 个物件的合成谱面，验证除最后一个物件外全部 `StackHeight == 0`。
  - `TestStackingEdgeCaseTwo`：**源码注释原文** "extracted from
    https://osu.ppy.sh/beatmapsets/365006#osu/801165"，3 个物件（同一坐标、极短间隔），
    验证全部转换出的物件数为 3 且除最后一个外 `StackHeight == 0`。
- 这一条与 map.md/ticket 文本里点名的"`801165` 等真实社区谱面"精确对上，但形态和别处不同：
  它不是"引用一个外部真实 `.osu` 文件"，而是把从真实谱面里摘出的**3 行 `[HitObjects]` 数据**
  直接拷贝进了 MIT 许可的测试源码文件本身。这是一个值得特别提醒的版权边界案例：
  - 数值断言（`StackHeight == 0`）本身不受版权保护，可以放心抄。
  - 但驱动断言的输入——那 3 行物件坐标/时间——来自一张真实社区谱面的实际编排，即使只有 3 行、
    即使已经被 ppy 转手放进了 MIT 仓库，仍然不满足 map.md 定义的"ppy 自造的合成夹具"标准
    （不是 ppy 凭空设计的边界用例，是从真实作品里摘录的）。稳妥做法是把它归入"可本地用于验证、
    不进 osu!web 仓库"一类，若要在 CI 里跑等价用例，应该拿这 3 个物件的**几何关系**（同一位置、
    间隔 111/121/243ms 的极端堆叠）重新设计一份自己的合成谱面，而不是直接照抄这几行坐标。

### 9. `.osu` 解析（`LegacyBeatmapDecoderTest.cs`）

- 全文件 1295 行、53 个独立 `.osu` 资源文件、约 50 个测试方法，是本次搜索里**单文件体量最大**的
  一类，覆盖：版本号探测（v4/v6/损坏头/缺失头/空行边界）、事件解析（video 大小写扩展名、图片被
  误标成 video）、控制点冗余与重叠（含 3-way 重叠时间点的 `DifficultyPointAt`/`EffectPointAt`/
  `SamplePointAt`/`TimingPointAt` 精确查值）、combo 颜色数量上限（8 个截断）、mania 特殊物件、
  hitobject 的 combo offset 位标志、新旧坐标系（`hitobject-coordinates-legacy.osu` vs
  `-lazer.osu`）、控制点驱动的难度倍率、自定义采样音色（含逐滑条节点的采样设置）、无效数据的
  容错行为（`invalid-events.osu`/`invalid-bank.osu` 应该警告而不是抛异常）、多段滑条控制点解析
  （见上一节）、`undefined-approach-rate.osu` 等 AR/OD 声明顺序边界、catmull 相邻/重复控制点、
  NaN 控制点、越界难度值裁剪（含 mania 专属的越界规则）。
- 版权分类（按目录内 53 个 `.osu` 逐一核对文件名）：
  - **49 个描述性命名的合成夹具**（如 `overlapping-control-points.osu`、
    `hitobject-combo-offset.osu`、`nan-control-points.osu`），MIT，可提交。
  - **4 个真实社区谱面**：`Soleily - Renatus (Gamu) [Insane].osu`（beatmapset 241526，
    是官方测试树里复用率最高的"标准夹具"，`TestResources.cs:43` 显示同一首歌还有对应的
    `.osz` 归档在 `Archives/241526 Soleily - Renatus*.osz`，被除本文件外的大量其他测试复用）、
    `Himeringo - Yotsuya-san ni Yoroshiku (RLC) [Winber1's Extreme].osu`、
    `Kozato snow - Rengetsu Ouka (_Kiva) [Yuki YukI].osu`、
    `Within Temptation - The Unforgiving (Armin) [Marathon].osu`——四首都是有署名的真实曲绘/图/
    音乐/谱面作者，不可提交进 osu!web 仓库。
  - 结论：即使拿掉 4 个真实谱面，剩下 49 个合成夹具仍然覆盖了绝大多数分支（真实谱面主要用在
    "标准场景下的常规解析回归"，边界情形全部是合成夹具专职覆盖），所以这一块"打折后"依然是
    高价值验收面。

### 10. `.osr` 回放编解码

- `LegacyScoreDecoderTest.cs`（732 行）+ `LegacyScoreEncoderTest.cs`（122 行）搭配
  `osu.Game.Tests/Resources/Replays/` 下 4 个二进制 `.osr`：`mania-replay.osr`、
  `taiko-replay.osr`、`taiko-replay-with-legacy-online-id.osr`、
  `taiko-replay-with-new-online-id.osr`。从断言内容反推（3~4 个 `HitResult`、最大连击 3~4、
  分数 829,931 这类"干净整数"）判断这些是 ppy 专为测试构造的极短回放，不是真实玩家的实际游玩
  记录，版权上应视为随仓库 MIT 分发的合成夹具。
  - `TestDecodeManiaReplay`（56-83 行）给出一整套字面期望：`Ruleset.OnlineID=3`、
    `Statistics[Great]=2`/`[Good]=1`、`LegacyTotalScore=829931`、`MaxCombo=3`、
    `APIMods` 精确等于 `{CL, 9K, DS}`、`Accuracy` 精确到 `(2*300+1*200)/(3*305)`（容差 0.0001）、
    `Rank=B`，外加对第一帧 `ManiaReplayFrame` 具体按键状态的模式匹配——是四个 `.osr` 夹具里
    信息量最大的一条。
  - `TestOffsetTimeConversion`/`TestOffsetTimeConversionOnEncodeAndDecode` 系列（126-267 行）
    验证不同 `LegacyBeatmapDecoder.LATEST_VERSION` 分支下的时间偏移常量（`first_frame_time`/
    `second_frame_time`/`third_frame_time` 类具体毫秒数，因版本而异），这是 `.osr` 格式里
    "旧版本回放需要额外加时间偏移量"这条隐藏规则的唯一字面数值来源。
  - `TestCultureInvariance`（270-304 行）验证"se"（Northern Sami，用 U+2212 而非 ASCII 连字符
    表示负号）区域设置下编解码往返不受影响——**这是一个纯 C# 陷阱**（`CultureInfo.CurrentCulture`
    影响 `double.ToString()`/`Parse()` 的默认行为），JS/TS 的 `Number.prototype.toString()`/
    `parseFloat()` 从不读取系统区域设置，这条测试本身没有移植必要，但提醒了一个真实存在过的
    C# 解析 bug 类别——值得在 osu!web 自己的 `.osu`/`.osr` 数值解析器测试里额外确认"不依赖
    `Intl`/本地化 API 解析数字"这条，哪怕官方没有对应的 TS 版风险。
  - `LegacyScoreEncoderTest.cs` 主要做编码→解码往返自洽性验证（`decodedAfterEncode` 与原始
    `scoreInfo` 比较），expected 值多数来自测试内构造的 `scoreInfo` 本身而非外部黄金文件，
    但仍有 2 处字面值（`Rank=F`、`GetCountMiss()=missCount+largeTickMissCount`）可以当作
    "miss 统计口径"的验收点。
- **mods 位标志映射表**（`Osu/Taiko/Catch/ManiaLegacyModConversionTest.cs`）：四个模式各自的
  `LegacyMods` 枚举位 ↔ 新 `Mod` 类型双向映射表（`TestFromLegacy`/`TestToLegacy`），
  osu! 18 条 + taiko/catch 各约 14 条 + mania 26 条（含全部 9 档键位 mod）。这与 CLAUDE.md
  记录的"回放只是 `.osr` 的框架，`mods` 头恒为 0，全仓没有任何 `.osr` 导入/导出 UI"直接相关——
  这批映射表**目前对 osu!web 没有立即用武之地**，但如果将来要做真正的 `.osr` 导入/导出
  （读取/写出旧版 osu!stable 录像的 mods 位），这就是唯一的官方权威映射来源。

### 11. `skin.ini` 解析

- `LegacySkinDecoderTest.cs`（124 行）+ `LegacyManiaSkinDecoderTest.cs`（138 行），共 8 个测试
  方法、8 个小型 `.ini` 夹具（`skin.ini`/`skin-empty.ini`/`skin-20.ini`/`skin-with-space.ini`/
  `skin-latest.ini`/`mania-skin-single.ini`/`mania-skin-multiple.ini` 等，每个几行到十几行）。
  覆盖：combo 颜色解析（含"alpha 声明了但应被忽略"这条容易漏掉的规则）、颜色数量为空时回退到
  `SkinConfiguration.DefaultComboColours`、`AllowDefaultComboColoursFallback=false` 时改为
  `null`、版本号解析（含末尾空格、无版本号时默认 `1.0m`、`LATEST_VERSION` 探测）、mania 皮肤的
  多 `[Mania]` 分节解析（键位数/列宽数组/命中线位置）。
  全部夹具都是纯手写的最小复现片段，无艺术/音乐内容，MIT，可以直接照搬。
  这与 map.md 提到的"皮肤导入作为原味出口（玩家自备 `.osk`）"直接相关——如果 osu!web 真的要解析
  导入皮肤的 `skin.ini`，这批测试就是现成的验收线。

### 12. timing / 控制点查找语义

- `ControlPointInfoTest.cs`（348 行）是本次搜索里**唯一一个完全零外部依赖、覆盖面却相当完整**
  的文件：`TestAdd`/`TestAddRedundantTiming`/`TestAddRedundantDifficulty`/`TestAddRedundantSample`/
  `TestAddRedundantEffect`/`TestAddGroup` 等，用纯代码构造 `ControlPointInfo`/`LegacyControlPointInfo`，
  逐步 `Add()` 不同类型的控制点，断言 `Groups.Count`/`TimingPoints.Count`/`AllControlPoints.Count()`
  的具体整数。核心验证的是"冗余判定"规则——这条规则在四种控制点类型上并不对称：
  - `TimingControlPoint`：**没有**冗余豁免（每个都是"结构性"的，第一个特殊处理是因为它总是首个）。
  - `DifficultyControlPoint`/`EffectControlPoint`：与前一个值相同即被判定为冗余、不产生新分组。
  - `SampleControlPoint`：第一个不冗余（哪怕值相同），之后与前一个相同才算冗余。
  这种"每种控制点类型的冗余判定规则不一样"，是容易在移植时被简化掉的细节，而这个文件用纯字面断言
  把规则钉死了，且完全不需要任何夹具文件，是移植性价比最高的一类。

### 13. pp / `PerformanceCalculator`

- 全仓搜索 `PerformanceCalculator` 在测试代码里的引用，只命中两个纯可视化 `TestScene`
  （`TestSceneResultsScreen.cs`/`TestSceneBeatmapAttributeText.cs`），且两处都用
  `CreatePerformanceCalculator() => null!` 或返回一个不做真实计算的替身对象，**没有任何一处
  断言字面 pp 数值**。这与 map.md/CLAUDE.md 里反复强调的"pp 计算走 `PerformanceCalculator.calculate`
  同步返回 number"形成对照——官方虽然有生产级 `PerformanceCalculator` 实现（分散在
  `osu.Game.Rulesets.*/Difficulty/PerformanceCalculator.cs`），但**没有在自己的测试仓库里留下
  可比对的黑盒数值**。可能的原因（无法从这个仓库验证，仅作合理推测标注）：pp 计算依赖分数明细
  （accuracy/combo/miss 分布）而非单纯谱面属性，组合空间过大、且 pp 数值本身经常随算法版本调整，
  官方更可能用外部工具链（如与 osu!web CLAUDE.md 提到的 `oppai-ng`/`rosu-pp` 类第三方实现）做
  交叉校验，而不是把具体数字钉进自己的单元测试。**结论：pp 面完全没有可移植的官方 golden 数据**，
  osu!web 若要建立 pp 数值验收线，只能依赖 map.md 已经点名的第三方交叉校验路径
  （`docs/SPEC.md`/CLAUDE.md 提到的 classic 用于与 rosu-pp/oppai-ng 交叉校验），而不是 ppy 自己的
  测试仓库。

### 14. 附加发现：`UnstableRate`（结算页 UR 统计）

- `UnstableRateTest.cs`（128 行，`osu.Game.Tests/NonVisual/Ranking/`）不在票据给出的清单里，
  但完全符合"黄金向量"的形状：`TestDistributedHits` 用 11 个均匀分布在 `[-10,0]` 的命中时刻
  （`Enumerable.Range(-5, 11)`）算出 `UnstableRate.Value` 应精确等于 `10 * Math.Sqrt(10)`
  （容差 `Precision.DOUBLE_EPSILON`，即 IEEE 754 double 的机器精度）；`TestStaticRateChange`/
  `TestDynamicRateChange` 验证"命中时刻要按当时的播放速率换算回基准时间"（`1000 * 100` 这个
  期望值背后是 `(offset * rate)` 的标准差公式）；`TestMissesAndEmptyWindows` 验证 miss 与
  `HitWindows.Empty` 的物件被排除在 UR 统计之外（结果精确为 0）。
  全部测试零夹具、公式简单、可直接照抄，是"结算页统计类"验收面里质量最高的一块，建议纳入验收线。

## 结论

回答票据的核心问题——**除了已知的难度计算与转谱黄金数据之外，还有什么能变成 osu!web 的验收线**——
按可操作性分三档：

**可以立刻搬、零版权顾虑（建议优先级最高）**：
- `ScoreProcessorTest.cs` 的判定语义真值表（`AffectsCombo`/`AffectsAccuracy`/`IsBonus`/`IsHit`/
  `IsScorable`/`MinResult`）与计分公式表（`TestSingleOsuHit`/`TestFourVariousResultsOneMiss`/
  `TestComboAccounting`/rank 边界）。
- 四模式的每 mod 分数倍率全表（`*ScoreMultiplierTest.cs`，200+ 条），这是体量最大、结构最规整、
  最容易写成数据驱动测试的一块。
- `DrainingHealthProcessor` 的掉血率拟合搜索黄金值（4 条）与各模式失败阈值真值表。
- `ControlPointInfoTest.cs` 的控制点冗余判定规则、`UnstableRateTest.cs` 的 UR 公式——两个都是
  零夹具、纯代码构造，性价比最高。
- `skin.ini`/`LegacyManiaSkinDecoder` 解析的 8 个小夹具全套。
- taiko 的跨模式转谱黄金数据（7 个 JSON，全部合成）、osu!/catch/mania 转谱数据里的合成子集
  （约 13+14+23=50 个）。
- `LegacyBeatmapDecoderTest.cs` 里 49 个描述性命名的合成 `.osu` 夹具及其全部字面断言。

**有价值但需要额外处理**：
- osu!/catch/mania 转谱数据里驱动自真实谱面的部分（`801165`/`1124896` 等，约 30+ 个）——JSON
  期望值可以先搬进仓库当参考，但要等有人本地放好对应的真实 `.osu`（走 `test_map/` 同款
  gitignore 路径）才能跑；或者对着期望 JSON 的结构自建等价 CC0 谱面重新生成一份"自建但对齐官方
  公式"的替代版本。
- `StackingTest.cs` 里那个直接嵌在 MIT 源码里的 `801165` 片段——建议不直接照抄这 3 行坐标，
  改用同构的自建合成谱面复现"极短间隔、同一位置连续多个物件触发堆叠"这个场景。
- `.osr` 二进制编解码（4 个合成回放 + mods 位标志映射表）——数值本身可搬，但需要独立验证 TS 侧
  LZMA/二进制格式实现的字节级兼容性，这是格式实现风险而非版权风险；且这条验收线目前对 osu!web
  没有直接用户可见的功能挂钩（CLAUDE.md 记录"全仓没有任何 `.osr` 导入导出 UI"），要先有导入/导出
  需求才用得上。
- LegacyBeatmapDecoderTest 里 4 个真实社区谱面（Soleily/Himeringo/Kozato snow/Within
  Temptation）——它们主要覆盖"常规场景"，边界情形已被合成夹具覆盖，可以直接跳过不影响整体
  验收覆盖率。

**确认没有、不必再找**：
- 判定窗 OD→ms 的具体数值官方黄金测试——没有，只能依赖公开的公式文档（ALGORITHMS.md 一类）。
- `PathApproximator`（bezier/catmull/圆弧/直线细分算法）的黑盒数值测试——没有，只有解析层的
  控制点/类型验收，曲线求值本身要直接对源码算法。
- HR/EZ 对 CS/AR/OD/HP 的标量变换公式——没有黑盒数值单测，只有 DA 的设置覆盖语义测试和 catch
  转换层的 HR 镜像效果测试；标量公式本身要去读 `ModHardRock.cs`/`ModEasy.cs` 源码。
- pp / `PerformanceCalculator`——完全没有，ppy 自己的测试仓库里不存在任何字面 pp 期望值。

一句话总结：**难度计算与转谱之外，"计分（含每 mod 倍率）"与"HP 掉血率拟合"是两块被完全低估的
高质量、零版权成本验收面**，体量（尤其是 mod 倍率表）甚至超过已知的难度计算基线；而
"slider 路径几何求值"与"pp"这两块官方自己都没有把数字钉进测试里，重建时这两处的数值 parity
只能靠对齐源码算法本身、或依赖 map.md 已经点名的第三方交叉校验路径，不能指望从 ppy 测试仓库里
挖到现成的验收线。
