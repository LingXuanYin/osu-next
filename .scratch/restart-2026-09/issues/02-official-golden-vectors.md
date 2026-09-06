# 官方自带 golden 测试向量的全貌

Type: research
Status: resolved

## Question
已知官方**自带**可直接当验收线的测试向量：

- `osu.Game.Rulesets.*.Tests/*DifficultyCalculatorTest.cs` —— 四个模式各自写死期望星级 + 期望满连，
  含 DT 变体、Classic mod 变体、以及 osu! 的逐时刻星级（`TestTimedExtended`）。
  容差 `CHECK_PRECISION = 0.00001`。
- `Resources/Testing/Beatmaps/*-expected-conversion.json` —— 跨模式**转谱**的 golden 数据。

问题：**官方还有哪些块自带 golden 数据，能被我们移植成验收夹具？**

至少要覆盖这些方向并给出结论（有 / 没有 / 有但不可移植，各附路径）：
判定窗与命中判定、计分（Standardised + Classic）、HP / 血量处理、mod 对谱面的改写
（HR/EZ/DA 的属性变换）、slider 路径几何与 stacking、`.osu` 解析（`LegacyBeatmapDecoder` 测试）、
`.osr` 回放编解码、皮肤 `skin.ini` 解析、timing point / 控制点查找、pp 计算。

同时判定**每一份夹具的版权归属**：ppy 自造的合成夹具（`diffcalc-test`、`zero-length-sliders`、
`very-fast-slider`、`nan-slider` 等）随仓库 MIT，可提交；真实社区谱面（`801165`、`1124896`、
`103019` 等）与 `test_map/` 同类，可本地用、不可提交。**逐个标注**，这直接决定夹具能不能进仓库。

答案要记录：一张表——可移植的验收面 / 官方路径 / 夹具版权 / 预计能覆盖哪一层 parity。

## Answer

**findings：[research/02-official-golden-vectors.md](../research/02-official-golden-vectors.md)**（410 行，含逐面摘要表）

官方自带的可移植 golden 数据**远多于已知的难度与转谱两块**。按可操作性分三档：

**可以立刻搬、零版权顾虑：**

| 验收面 | 官方路径 | 向量数 | 容差 |
|---|---|---|---|
| 每 mod 分数倍率（四模式全表）| `*ScoreMultiplierTest.cs` | 210+ | `Precision.DOUBLE_EPSILON` |
| 判定语义真值表（`AffectsCombo`/`AffectsAccuracy`/`IsBonus`/`IsHit`/`IsScorable`/`MinResult`）| `ScoreProcessorTest.cs` | ~96 | 精确布尔 |
| Standardised 计分公式 | `ScoreProcessorTest.cs` | ~28 | `.Within(0.5d)` |
| `.osu` 解析 | `LegacyBeatmapDecoderTest.cs` | 49 个合成夹具 / ~50 方法 | 精确 |
| HP 掉血率拟合搜索 | `TestSceneDrainingHealthProcessor.cs` | 4（`4.5E-5`/`9.1E-5`）| `.Within(0.1E-5)` |
| 各模式失败阈值真值表 | `*HealthProcessorTest.cs` | ~29 | 布尔/区间 |
| 控制点冗余判定 | `ControlPointInfoTest.cs` | ~15 方法 | 精确整数 |
| UnstableRate 公式 | `UnstableRateTest.cs` | 6 方法 | `DOUBLE_EPSILON` |
| `skin.ini` / mania 皮肤配置解析 | `LegacySkinDecoderTest.cs` + `LegacyManiaSkinDecoderTest.cs` | 8 方法 | 精确 |
| 跨模式转谱（合成子集）| `*BeatmapConversionTest.cs` + `*-expected-conversion.json` | 88 个 JSON 中约 50 个合成 | 逐字段 + `conversion_lenience` |
| legacy mod 位标志 ↔ Mod 类型映射 | `*LegacyModConversionTest.cs` | osu! 18 / taiko·catch 各 ~14 / mania 26 | 类型相等 |

`ControlPointInfoTest` 与 `UnstableRateTest` 被单独点名为**性价比最高**：零夹具、纯代码构造、
零版权问题、直接验证核心语义。

**三处明确的空白**（比"有什么"更重要，因为它们划出了 parity 无法被自动验收的边界）：

1. **判定窗的字面 ms 值** —— 没有任何 golden 测试。OD→窗口的具体数字只能读源码。
2. **`PathApproximator` 的曲线几何** —— 没有。`TestSceneSliderPath.cs` 只做自洽回归（算出的点
   再拿去反查同一条路径），不是外部字面期望坐标。这正好命中 CLAUDE.md 记载的"曲线几何是**近似
   而非 lazer 精确**"那条既有偏离——它在官方侧也没有可对照的基准。
3. **pp / `PerformanceCalculator`** —— 完全没有。仓库内没有任何断言字面 pp 值的自动化测试。

**需要额外处理的：** 转谱数据里驱动自真实社区谱面的约 30 个（`801165`/`1124896` 等）——JSON 期望值
可先进仓库当参考，但要本地放好对应 `.osu`（走 `test_map/` 同款 gitignore）才能跑。
`StackingTest.cs` 里那段直接嵌在 MIT 源码里的 `801165` 片段建议**不照抄**，改用同构的自建合成谱面
复现同一堆叠场景。`.osr` 二进制编解码的 4 个合成夹具可搬，但风险在 TS 侧 LZMA/字节级兼容而非版权。

这份表是 **数值 parity 的验收线定到哪** 那张票的直接输入。
