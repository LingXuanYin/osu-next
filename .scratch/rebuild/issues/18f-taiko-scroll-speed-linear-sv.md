# 18f：taiko 滚动速度对 SV 应是线性的（现在是平方）（追加票）

**Status:** done

**阻塞**：无（`src/modes/taiko/convert.ts` 当前没有在制改动）。**性质**：数值 parity（读谱的滚动速度）。**起因**：18d 第二段实现方在报告里提到「本仓 `scrollPxPerMs` 随 SV 的平方变，官方是否同样没核」，leader 2026-10-19 回源核实，DEBTS **D242**。

## 现象

- **本仓**：`src/modes/taiko/convert.ts:125-138` 的 `scrollPxPerMsAt` 先用 `precisionAdjustedBeatLength(sv, beatLength)`（`:117-121`，即官方 `GetPrecisionAdjustedBeatLength`）得到 `beatLength / sv`，再乘一次 `sv`，结果是 `sliderMultiplier × 100 × sv² / beatLength`。SV 0.5 的段落滚速是 SV 1 的 1/4（官方 1/2），SV 2 的段落是 4 倍（官方 2 倍）。这个值喂给小节线（`:212`）、打击音符（`:243`）、鼓卷（`:258`，屏上长度也随它）、摇铃（`:264`）。
- **官方**（leader 回源核过，`pinned-b11b274d`）：
  - taiko 用 `OverlappingScrollAlgorithm`，屏上位置 = `(time − currentTime) / timeRange × Multiplier × scrollLength`（`OverlappingScrollAlgorithm.cs` 的 `PositionAt`）；
  - `Multiplier => Velocity × EffectPoint.ScrollSpeed × BaseBeatLength / TimingPoint.BeatLength`（`osu.Game/Rulesets/Timing/MultiplierControlPoint.cs:24`）；
  - `Velocity = Beatmap.Difficulty.SliderMultiplier`、`BaseBeatLength` 在 taiko 下是默认的 1000（taiko 不开 `RelativeScaleBeatLengths`，`DrawableScrollingRuleset.cs:80`、`:144-147`）；
  - `ScrollSpeed` 是继承时间点的 `100 / −beatLength`（`LegacyBeatmapDecoder.cs:493`、`:558`）。
  - 所以滚速对 SV 是线性的，拍长不做精度调整（精度调整只用在鼓卷时长上）。

## 要做的

1. `scrollPxPerMsAt` 改成对 SV 线性、拍长用原值；SV 的上下限照官方 `EffectControlPoint.ScrollSpeed` 的 bindable（开工时读出，写进注释）。鼓卷时长那条路径（`precisionAdjustedBeatLength` 的其余调用点）不动。
2. **单测**：SV 0.5 / 1 / 2 三段的 `scrollPxPerMs` 比值是 0.5 / 1 / 2；拔线（改回平方）必须红。
3. **端到端**：自造一张三段 SV 的谱面（纯 ASCII，不用社区谱面），同一时刻读钩子 `window.__owVisibility()` 里三个物件的屏上 x，比值按官方公式算出来比对（不心算）；拔线必须红。
4. **回归**：`18d`、`22h2`、`18c`、`39d-taiko-*`、`gameplay-four-modes`、`24b-challenge-mods`（taiko SG）与其余 taiko spec 逐文件记通过数。它们读的是 ruleset 给出的比值，按理不受影响；受影响的只会是此前迁就平方写死的断言，逐条写「原值 → 新值 + 理由」，判定的性质不放宽。
5. 难度计算（`src/difficulty/taiko/`）不走这条函数，不在本票范围。改完 grep `scrollPxPerMs` 的全部消费点（`convert.ts`、`TaikoPlayfieldRenderer.ts`、`TaikoRuleset.ts`、`src/mods/visibility.ts`），逐个写进报告。

## 验收

1–4 条全过；`npm run check` 退出 0。档位 haiku max（确定性小改）；开浏览器的回归排进浏览器通道。

## 第一段审查（2026-10-19，leader）

第一段交付已收（[报告](../lane-reports-2026-10-01/18f-evidence/seg1-report.md)）。**结论：接受，进第二段。**

- **核过的**：`effect.ScrollSpeed` 的上下限 [0.01, 10] 在 `EffectControlPoint.cs:22-26`（不是 difficulty 点的 [0.1, 10]），与实现一致；`Multiplier = Velocity × ScrollSpeed × BaseBeatLength / BeatLength`（`MultiplierControlPoint.cs:24`）；taiko 不开 `RelativeScaleBeatLengths`（`DrawableScrollingRuleset.cs:109`、`:145`）。新单测的期望值由测试内的官方公式算出，不写结果数；拔线 M1（改回平方）、M2（去掉夹紧）、M3（整段还原 HEAD）都红在预期的用例上。
- **偏离 brief 的地方，采纳**：用例 B 按 brief 原写要用 `buildFixtureTaiko22hOsz`，但那三个物件在 3000 / 22000 / 28000 ms，渲染器的在场窗口约 360 ms，三者不可能同时在场。改用时间压缩夹具（10000 / 10100 / 10200 ms，SV 0.5 / 1 / 2），仍复用导出的 `buildOsz`，窗口推算写进 spec 头注释。
- **注释过时的两处**：`tests/18d-taiko-drumroll-entry.spec.ts:50-52` 与 `tests/22h2-taiko-preempt.spec.ts:114`、`:116` 里写着「SV 0.5 对应比值 0.25 / timeRange/0.25」这类平方时代的说法，断言本身读 ruleset 的比值、自适应。第二段改掉 18d 那处（18d 已关，没人动它）；22h2 那两处等 22h-4 入库后再改，本段只记下来。
- **「其他发现」三条，逐条核过**：
  1. **mania 绿线 SV 不影响滚动——属实，且是产品缺陷**（不是本票范围）：`parser.ts:635` 对所有 ruleset 都写 `scrollSpeed: 1`，官方的 taiko/mania 分支在 `LegacyBeatmapDecoder.cs:555-558`。`src/modes/mania/scrollAlgorithm.test.mts:7-15` 的头注释在 20 号票当时就写明了这个缺口，测试绕开 parser，所以单测绿而产品不生效。开 **20d**，登记 **D243**。
  2. **taiko 难度侧 SV 没夹紧——属实**，与第 1 条同一根因；修法在 20d（改成直接读 effect 点，夹紧随之而来）。
  3. **「首个时间点之前的物件」那条不成立**：官方 `ControlPointInfo.DifficultyPointAt` 在首个点之前返回 `DifficultyControlPoint.DEFAULT`（SV 1，`ControlPointInfo.cs:41`、`:67`），只有 timing 与 sample 点回落到首个点（`:75`、`LegacyControlPointInfo.cs:26`）。本仓行为与官方一致，不改。

## 第二段验收与关票（2026-10-19，leader）

第二段交付已收（[报告](../lane-reports-2026-10-01/18f-evidence/seg2-report.md)），证据在 [`18f-evidence/seg2/`](../lane-reports-2026-10-01/18f-evidence/seg2/)。**结论：接受，关票；D242 核销。**

- **leader 隔离复核**：HEAD `<pruned>` 加本票的 2 个 src 文件建副本，与实现方的 fixed 副本 `diff -rq` 一致。
  - 提交态检查：style、svelte-check（1170 个文件 0 错误）、tsc node / tests / unit 都退出 0；单测 3766/3766。
  - 端到端 34/34（4.3 分钟，D3D11 硬件渲染）：本票 spec 2/2，票面回归八组 32/32（18c 3、18d 5、22h2 1、22c 1、24b 5、39d-taiko 10、39d-default 3、gameplay-four-modes 4），逐文件与实现方的读数相同。
  - 实现方另跑的 13 个 taiko 相关 spec（116 条，报告第 2 节）leader 没重跑，照它的逐文件 JSON 记。
- **视觉循环补到三轮**：brief 只要了一张（t = 9500，实现方截）。滚速属于动效，leader 补了 t = 9000、t = 9800 两张，截图前先写预测（`seg2/leader-recheck/shot-predictions.md`）：
  - 两张的钩子读数与预测逐个相同：210 / 462 / 1008 px、42 / 126 / 336 px。连同 t = 9500 的 105 / 252 / 588，三轮的距离比都符合线性律；按平方律，快音符在 t = 9000、t = 9500 都会在画外。
  - 图上看到的：三个 don 一样大；t = 9000 时快的那颗刚进右缘，被屏幕切掉一部分；t = 9800 时慢的那颗左缘压着判定线。
  - 实现方记的「左端蓝色圆盘（x≈84）」是输入鼓，不是判定圈（鼓区宽 180 个局部单位，`TaikoPlayfield.cs:32`）。判定线处看不到两个判定圈，因为副本里没有 18e 的改动；18e 第一段已照 `ArgonHitTarget.cs:38-69` 做了。
- **报告里的两处，核过**：
  1. spec 头注释的窗口推算：`computeTaikoTimeRangeMs` 与官方 `ComputeTimeRange`（`TaikoPlayfieldAdjustmentContainer.cs:62-90`）同式，T ∈ [3143, 4952] ms，SV 2 的物件最晚 9414 ms 出现，t* = 9900 时三个都在场。
  2. 18e 改 18d spec 的三处 `H`，放在 `.tmp/18e/staged-tests/`，不在 git 暂存区，所以实现方在暂存区里找不到。18e 第二段用 `.tmp/18e/replay-18d-H.tmp.mjs` 把它们重放到新基线上；本票只改 18d spec 第 50–52 行的注释，与那三处不重叠。
- **复核时新查出的，不在本票范围**：spec 头注释写着「base 是第一个物件的滚速」，渲染器确实把屏上滚速对第一个物件归一化（`TaikoPlayfieldRenderer.ts:663`、`:669`），而官方的屏上滚速随 Multiplier 变。常见谱面上我们大约慢 4 倍，HR / EZ 推断也不改变滚速。开 **18h**，登记 **D258**。本票的比值断言不受影响：两种标度下，比值都只由 SV 和拍长决定。
- 实现方问要不要提交：由 leader 提交（`git log --grep '^18f'`）。
