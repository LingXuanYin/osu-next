# 18f：taiko 滚动速度对 SV 应是线性的（现在是平方）（追加票）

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
