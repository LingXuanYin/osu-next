# 22c A 段报告（2026-10-14）：官方实跑 oracle

> 票面：[`issues/22c-mod-composition-order.md`](../issues/22c-mod-composition-order.md)（DEBTS **D111**、**D112**；本段新登记 **D113**、**D114**）。
> 实现：sonnet 子 agent（xhigh），2026-10-14 07:29 派出，起点 `1c3bc45`，一轮交付。复核、裁定、报告：leader。证据在 [`22c-evidence/a/`](22c-evidence/a/)。

## 结论

- **工具** `tools/ref/diffcalc-oracle/`：从参照树 `git archive` 导出钉住版本（`b11b274d`），在本机编译运行官方计算器；用法与字段说明见该目录的 `README.md`。
- **产出** `src/difficulty/fixtures/oracle/`，共 6 份 JSON：
  - `difficulty.json`：167 条作业，osu 68 / taiko 45 / catch 26 / mania 28；
  - `playable-{taiko,catch,mania,osu}.json`：12 / 12 / 6 / 12 条；
  - `calibration.json`。
- **校准全部通过**：ppy 四个 `*DifficultyCalculatorTest` 的全部向量（19 行，外加 `TestTimedExtended` 的 11 个时刻点）星级都在 `1e-5` 内，最大连击都完全一致；每一行 `CalculateTimed().Last()` 都等于 `Calculate()`。
- **可复现**：实现方删掉构建产物与导出树后重跑，6 份逐字节一致；leader 又跑了一次，也一致。

## 对我们现状的结论

逐条数字在 [`compare-output.txt`](22c-evidence/a/compare-output.txt)，容差 `1e-5`。

- **D111 确认**：官方 taiko 在 nomod / HR / EZ / DT 下的可玩谱面摘要完全相同。原生 `diffcalc-test`：鼓卷总时长 7470 ms、tick 90、swell 所需击打数 29。我们 HR 时是 3990 / 70 / 42，EZ 时是 9360 / 100 / 21。
- **D112 确认**：
  - osu 的 EZ、HR、HR+DT、EZ+HT 有偏差，最大是 HR+DT 的 1.118（oracle 10.5856，我们 9.4678）；
  - catch 的 EZ、HR、HR+DT、EZ+HT 有偏差（0.34–0.45）；
  - taiko 只有 HR+DT 偏差 0.169，HR 单独只差 2.7e-6，在容差内；
  - mania 全部一致：官方 mania 星级不随 HR / EZ 变。
- **D113（新）**：nomod 下我们的 taiko 鼓卷比官方长 1 ms。原生 `diffcalc-test` 30 个鼓卷，每个都长 1 ms，合计 7500 vs 7470 ms。
  - 根因：官方 `VELOCITY_MULTIPLIER` 是 C# float `1.4f`，我们是 double `1.4`。
  - 实现方在副本里改成 `Math.fround(1.4)` 后，30 个鼓卷全部对上（[`probe-fround-output.txt`](22c-evidence/a/probe-fround-output.txt)）。
  - 星级走 `src/difficulty/taiko/objectModel.ts` 自己的路径，在 golden 精度下不受影响。
- **D114（新）**：AP 是面板上有的 osu! mod，官方开 AP 会改变星级（`diffcalc-test` 1.881，nomod 6.524），我们的难度代码里没有 AP 分支。
  - 实现方说官方「四个技能都返回 0」，这不准确。leader 读源码更正：Aim 的应变直接是 0，Speed ×0.5，Reading ×0.1，Flashlight ×0.4。出处写在 D114。
- **转谱行只作参考**：osu! 谱转 taiko / mania 的行连 nomod 都有很大偏差，因为我们的难度代码没有这两条转谱路径。所有者 Q4 裁定不做转谱，这些行不进 B 段验收（见票面裁定）。
- **其他**：
  - 官方 WU / WD / AS 等于 nomod（取 t = 0 处的倍率 1），与我们一致。
  - osu 行与 ppy 记录值差到 8.7e-6，仍在 `1e-5` 内。实现方用自包含 .NET 8.0.31 复跑，结果相同；关掉 SIMD / tiering 也不变。我们的 TS 与 oracle 只差约 1e-9。所以这点差距来自 ppy 记录值本身，不是 oracle 的问题。
  - catch HR 的可玩谱面与 ppy 自己的转谱期望 JSON 交叉核对：`hardrock-stream` 33/33 个物件完全一致；`hardrock-repeat-slider`、`hardrock-spinner` 在 ppy 的容差 3 内（[`catch-hr-crosscheck-output.txt`](22c-evidence/a/catch-hr-crosscheck-output.txt)）。

## 许可证与工具副作用

- 还原到的 228 个 NuGet 包里有 LGPL：
  - `TagLibSharp` 2.3.0，LGPL-2.1-only，`osu.Game` 的直接依赖；
  - `OpenTabletDriver*` 0.6.7 共 4 个，LGPL-3.0-or-later，经 `ppy.osu.Framework` 引入。
- `ppy.osu.Game.Resources`（不是 MIT）也被还原进了缓存，但从未被读取。全部清单在 [`nuget-licenses.txt`](22c-evidence/a/nuget-licenses.txt)。
- 这些包只在 `.tmp/diffcalc-oracle/nuget`（gitignored）里。实现方扫过一次 `vite build` 产物，没有任何痕迹（[`product-leak-scan.txt`](22c-evidence/a/product-leak-scan.txt)）。
- leader 裁定允许，依据写在票面「A 段完成与 B 段裁定」第 4 条。
- NuGet 自己在 `%LOCALAPPDATA%\NuGet\Migrations\1` 建了一个空的标记文件，环境变量管不到这个位置。它留在原处，README 已记。
- `.tmp/diffcalc-oracle/` 占 3.7 GB（NuGet 缓存、导出树、构建产物）。B 段可能要对照，22c 关票前保留。

## leader 复核

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 工作树 | 只新增 `tools/ref/diffcalc-oracle/` 与 `src/difficulty/fixtures/oracle/`，没有改任何已跟踪文件 | 直接 |
| 重跑 | `run.mjs --no-copy` 退出 0，说明校准通过；6 份产出与仓库里的逐字节一致（[`leader-rerun-sha256.txt`](22c-evidence/a/leader-rerun-sha256.txt)） | 直接 |
| 校准期望值 | `Calibration.cs` 里的 24 个星级字面量与 ppy 四个测试文件逐一相同，两个方向都没有多出或缺少（[`leader-calibration-literals.txt`](22c-evidence/a/leader-calibration-literals.txt)） | 直接 |
| D113 根因 | 官方 `osu.Game.Rulesets.Taiko/Beatmaps/TaikoBeatmapConverter.cs:30` 是 `public const float VELOCITY_MULTIPLIER = 1.4f;`，我们 `src/modes/taiko/convert.ts:20` 是 `1.4` | 直接（读源码） |
| D114 | 官方四个技能的 AP 分支见 D114；`grep -rn "'AP'" src/difficulty` 没有结果 | 直接（读源码） |
| 转谱不在范围 | spec 1471 行；决策地图 Q4 | 直接（读文档） |
| C# 代码 | 没有逐行审。只看了 `run.mjs` 的删除与写入范围（只动自己的 `.tmp/diffcalc-oracle/`），以及校准期望值从哪来 | 间接 |
