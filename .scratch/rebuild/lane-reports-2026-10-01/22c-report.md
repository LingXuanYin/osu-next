# 22c 关票报告（2026-10-14）：难度类 mod 的官方组合顺序；难度计算按 mods 求可玩谱面

> 票面：[`issues/22c-mod-composition-order.md`](../issues/22c-mod-composition-order.md)。核销 DEBTS **D111–D114**；新登记 **D115–D119**。
> A 段（官方实跑 oracle）见 [`22c-a-report.md`](22c-a-report.md)。B 段：opus 子 agent（xhigh），2026-10-14 08:01 派出，起点 `<pruned>`，一轮交付。复核、裁定、报告：leader。B 段证据在 [`22c-evidence/b/`](22c-evidence/b/)。

## 结论

- **游玩**：taiko 转谱读原谱难度（D111），`VELOCITY_MULTIPLIER` 与 `swell_hit_multiplier` 改为官方的 float（D113）。转谱之后的消费方读改后难度：判定窗、HP、滚动速度、鼓卷 tick 间距。
- **难度计算**：四个计算器在内部按官方顺序施加 mods（D112）。
  - HR / EZ 的标量与 osu! 的 HR 翻转复用 `src/mods/applyModsToBeatmap.ts`，catch 的 HR 偏移复用游玩转谱。公式只有一份（spec 450）。
  - osu! 四个技能接上官方的 AP 分支（D114）。
- **对照官方 oracle**：
  - 星级：验收内 138 条，四模式全部在 `1e-5` 内，最大连击全部一致。修复前同一清单有 26 条不符。
  - 可玩谱面摘要：taiko、osu!、mania 逐物件一致；catch 的 X 坐标在 1e-4 osu!px 内（理由见下）。

## 官方顺序 vs 我们（B 段普查；正本在这里）

「原谱」= 未施加 HR / EZ 的 `BeatmapDifficulty`；「改后」= 施加了 `IApplicableToDifficulty` 之后的值。官方顺序：`osu.Game/Beatmaps/WorkingBeatmap.cs:287-345`。

| ruleset | 消费方 | 官方 | 我们（修后） |
| --- | --- | --- | --- |
| osu! | HR / EZ 标量 | `OsuModHardRock` / `OsuModEasy`（IApplicableToDifficulty） | `applyModsToBeatmap.ts` `applyModsToDifficulty`；游玩经 `Gameplay.svelte:200`，难度经 `osu/calculator.ts:86,124` |
| osu! | ApplyDefaults：AR / CS / OD | 改后（`OsuHitObject.cs:174,182`、`HitObject.cs:161`） | 改后（`OsuRuleset.ts:409-413`） |
| osu! | HR 翻转 | 第 ⑥ 步 IApplicableToHitObject（`WorkingBeatmap.cs:334`） | `applyModsToHitObjects` |
| osu! | 堆叠 | PostProcess（`OsuBeatmapProcessor.cs:63`），读改后难度 | `stacking.ts:69`、`OsuRuleset.ts:425`（改后） |
| osu! | 难度计算器 | 可玩谱面（`DifficultyCalculator.cs:183-186`） | **原为原谱 → 修**：`osu/calculator.ts:86,124` |
| taiko | 转谱：鼓卷时长 | **原谱**（`TaikoBeatmapConverter.cs:185-205`） | **原为改后（D111）→ 修**：`convert.ts:166-167` |
| taiko | 转谱：swell 所需击打数 | **原谱**（`:149-156`） | **原为改后 → 修**：`convert.ts:263` |
| taiko | 鼓卷 tick 间距 | 改后（`DrumRoll.cs:54-59`） | 改后（`convert.ts:172`） |
| taiko | 判定窗 / HP / 滚动速度 | 改后（`HitObject.cs:161`、`TaikoHealthProcessor.cs:71-72`、`DrawableScrollingRuleset.cs:117,144,161`） | 改后（`TaikoRuleset.ts:218,340`、`convert.ts:129,134`） |
| taiko | 难度计算器 | 转谱读原谱；判定窗（`DifficultyHitObject.cs:74`，取物件 ApplyDefaults 后的 `HitWindows`）与全局 SV（`TaikoDifficultyCalculator.cs:88`）读改后 | **原为全部原谱 → 修**：`taiko/calculator.ts:80-84` |
| taiko | `VELOCITY_MULTIPLIER` / `swell_hit_multiplier` | `const float 1.4f` / `1.65f`（`TaikoBeatmapConverter.cs:30,36`） | **原为 double → 修**：`convert.ts:36,41`、`difficulty/taiko/objectModel.ts:25`；`layout.ts:50` 经 import 继承 |
| catch | AR / CS 默认值、hyperdash | 改后（`CatchHitObject.cs:153,155`、`CatchBeatmapProcessor.cs:218`） | 游玩改后；难度 `objectModel.ts` **原为原谱 → 修** |
| catch | HR 位置偏移 | PostProcess（`CatchBeatmapProcessor.cs:45,62-77`） | 游玩 `CatchRuleset.ts:181`；难度**原缺（D112）→ 修**：取游玩转谱的结果（`catchHardRockFruitPositions`） |
| mania | 列数 | **原谱** CS（`ManiaBeatmapConverter.cs:77-80`） | `ManiaRuleset.ts:184` 改为显式读原谱（我们的烤谱本来就不改 mania CS，结果相同） |
| mania | HR / EZ | HP 改后；判定窗 `DifficultyMultiplier`（`ManiaModHardRock.cs`、`ManiaModEasy.cs`） | `ManiaRuleset.ts:178` |
| mania | 变速类 mod 的判定窗 | `SpeedMultiplier = SpeedChange`（`IManiaRateAdjustmentMod.cs:18-33`） | **缺**：恒为 1 → D115 / 22d |
| mania | 难度计算器 | 星级不读难度字段 | 同（不需要 HR / EZ） |

## 改了什么

逐文件的 diff 与理由在实现方的交付文本里；要点：

- `src/mods/applyModsToBeatmap.ts`：按官方的组合顺序拆成三层粒度：`applyModsToDifficulty`（第 ③ 步）、`applyModsToHitObjects`（第 ⑥ 步的 osu! 翻转）、`applyModsToBeatmapForRuleset`（两步合起来）。`applyModsToBeatmap` 转调最后一个。公式没动，未选 HR / EZ 时三者都原样返回同一个引用。
- `src/mods/catchHardRockOffset.ts`：`catchHardRockOffsetsForMods`，游玩与难度计算共用。
- `src/difficulty/{osu,taiko,catch}/calculator.ts`、`catch/objectModel.ts`、`taiko/objectModel.ts`：按上表施加。
- osu! 四个技能：AP 的位置与系数照官方（Aim `:54-55` 衰减之前返回 0；Speed `:59-66` ×0.5；Reading `:64-65` ×0.1，在 OD 系数之前；Flashlight `:70-71` ×0.4）。
- `src/modes/taiko/convert.ts`、`TaikoRuleset.ts`：转谱读 `rawDifficulty`；新增只读的 `hitWindowsMs`，供端到端读取。
- `src/modes/catch/convert.ts`：抽出 `convertCatchInternal`，新增 `catchHardRockFruitPositions`。
- `src/modes/mania/ManiaRuleset.ts`、`src/modes/types.ts`：列数读原谱；`rawDifficulty` 的文档。
- `src/mods/applyModsToBeatmap.test.mts`：新增 3 条。
- 新增 `src/difficulty/oracle.test.mts`（145 条）、`src/modes/oraclePlayable.test.mts`（39 条）、`tests/22c-mod-composition.spec.ts`（1 条）。两个单测在运行时读 oracle JSON，不抄数。
- **改动的既有断言：0 条。**

## 对照官方 oracle（修后）

| 范围 | 条数 | 星级最大 \|diff\| | 最大连击不符 |
| --- | --- | --- | --- |
| osu! | 68 | 1.408e-7 | 0 |
| taiko | 30 | 0 | 0 |
| catch（原生） | 13 | 3.075e-9 | 0 |
| catch（osu! 格式谱，与产品路径相同） | 13 | 8.278e-8 | 0 |
| mania | 14 | 0 | 0 |

- 不进验收的 29 条：osu! 谱转 taiko 的 15 条、转 mania 的 14 条。依据是票面裁定第 1 条（Q4 不做转谱）。`oracle.test.mts` 断言它们被排除，而且只排除这两类。
- 可玩谱面摘要：
  - taiko 8 组，每组 238/238 个物件全部一致，比了类型、起止时间、strong、tick 数、`requiredHits`；
  - osu! 12 组，每组 124/124 个物件，位置差 0、难度字段差 0；
  - mania 6 组，列数一致；
  - catch：物件类型与时间全部一致；X 最大偏差 3.28e-5 osu!px，容差取 1e-4。理由：官方路径位置用 float32 的 `Vector2` 求值，我们全程 double。[256, 512) 内 float32 的一个 ULP 是 3.05e-5，1e-4 约为 3 个 ULP。ppy 自己的转谱测试容差是 3 osu!px。

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 官方出处 | leader 打开了 AP 四处（`Aim.cs:54-55`、`Speed.cs:59-66`、`Reading.cs:64-67`、`Flashlight.cs:70-73`）、`TaikoBeatmapConverter.cs:30,36`、`TaikoDifficultyCalculator.cs:66-95`、`DifficultyHitObject.cs:54-74`、`ModEasy.cs`、`ManiaModEasy.cs`、`TaikoModEasy.cs`、`IManiaRateAdjustmentMod.cs`、`ManiaHitWindows.cs`，逐处与 diff 对过 | 直接（读源码） |
| 冻结字节 | 实现方 `final-bytes-sha256.txt` 的 23 个文件与 leader 复核时的工作树逐字节一致，改动集合里没有遗漏的文件 | 直接 |
| 新 spec（leader） | ×1 1/1（[`leader/spec-x1.txt`](22c-evidence/b/leader/spec-x1.txt)）；同一构建上 `mods-bake-once` 1/1、`gameplay-four-modes` 4/4 | 直接 |
| oracle 单测（leader） | 184/184 | 直接 |
| `npm run check`（leader） | 退出 0，单测 2317/2317；实现方在冻结字节上也是 2317/2317 | 直接 |
| 回归（实现方） | 43 个 spec，即 `grep -lE "taiko\|catch\|mania\|mods\|HR\|EZ" tests/*.spec.ts` 的全部结果（含 `mods-score-multiplier-e2e`、`24b-challenge-mods`）。在起点 `<pruned>` 的干净副本上录基线，终稿再跑一次，A 段 137/137、B 段 125 过 29 跳 2 红，逐用例状态与基线完全相同（leader 用 `diff` 复核），2 红两边同名同因 | 直接 |
| 变异（实现方，全部在副本里做） | 见下表 | 直接 |
| 变异（leader，查覆盖，只跑单测） | 见下表；预测先落盘（[`leader/predictions.txt`](22c-evidence/b/leader/predictions.txt)） | 直接 |

| 变异 | 单测 | 端到端 |
| --- | --- | --- |
| m1 taiko 把烤过的谱面拿去转谱 | 4 红 | **红**，诊断为「先烤 HR 再转谱（D111 回来了）」 |
| m2 计算器不施加 HR / EZ | 23 红 | 绿（目前产品不带 mods 调计算器，见残留第 6 条） |
| m3 catch 难度不做 HR 偏移 | 5 红 | 绿（同上） |
| m4 `VELOCITY_MULTIPLIER` 退回 double | 10 红 | **红**，诊断为「每个鼓卷都长 1 ms（D113 回来了）」 |
| m5 去掉四个技能的 AP 分支；m5-aim / -speed / -reading 单独去掉 | 5 红；3 / 5 / 3 红 | 绿（同上） |
| m6 taiko 处处读原谱（矫枉过正） | 5 红 | **红**，「判定窗应当来自官方 HR 的改后 OD」 |
| **LM1**（leader）taiko 难度计算的判定窗改回原谱 OD | **0 红**（145/145） | — |
| **LM2**（leader）taiko 难度计算的全局 SV 改回原谱 | 3 红（taiko HR+DT ×2、worker） | — |
| **LM3**（leader）osu! 难度路径保留 HR 标量、不做翻转 | 3 红（osu `diffcalc-test` HR、HR+DT、worker） | — |

- **LM1 全绿**：这些夹具上 taiko 星级对判定窗不敏感。修复前 HR 单独只差 2.7e-6，HR+DT 的差全部来自 SV（LM2）。所以 taiko 难度计算读改后 OD 这一半，靠读源码核实（官方 `DifficultyHitObject.cs:74` 取物件 ApplyDefaults 之后的 `HitWindows`），没有数值证据。
- **LM3 红**：HR 翻转经过堆叠影响星级，所以难度路径的翻转也被数值盯住了。这一点我事先没有预测出来，预测文件里写的是「不确定」。

## 残留与新登记

1. **D115 → 22d（新开）**：mania 的 DT / NC / HT / DC 不缩放判定窗，开 DT 时真实时间里的判定窗只有官方的 2/3。官方出处见上表。`src/modes/mania/hitWindows.ts:10-17` 记着 22b 写下的「`speedMultiplier` 恒 1」，前提与官方相反。
2. **D116 → 45**：osu! 的 Flashlight 技能缺官方 `Flashlight.cs:73` 的 OD 系数（`0.985 + max(0, OD)² / 4000`）；TouchDevice / Magnetised / Deflate / Relax 分支也没移植。FL 不在本仓 mod 面板上，产品走不到这一支，AP×FL 的移植同样没有数值验收。等 45 号票为 FL 开出实现票时转给那张票。
3. **D117 → 45（新开）**：spec 146–154「核心集：难度与自动化」写的是「默认保留」，但 DA、HD、FL、NF、RX、SO、MR、RD、SD、PF 都没有承接票，面板上也没有。`src/mods/catalogue.ts` 的头注释写着「尚未分票」。43g 查出的故事 214 是同一类缺口，所以 45 号票对 541 条故事做全量对账。
4. **D118 → 22d**：官方基类 `ModEasy` 把四个 ruleset 的 CS / AR 都减半（`ModEasy.cs:23-27`），我们的 taiko / mania 烤谱保留原值。
   - 今天不可观察：官方在转谱之后不读这两项，mania 列数读原谱 CS。`oraclePlayable.test.mts` 暂时把这条偏离钉住。
   - 要修，是因为这份烤谱是选歌页显示要收敛到的单一出处（D119）。
   - 修时唯一会被打断的消费方是 `Gameplay.svelte:299` 的按键计数器：它读烤后的 CS，要改成读原谱，与官方的列数来源一致。
5. **D119 → 43i**：选歌页详情的 `applyDifficultyMods`（`src/screens/songSelectMods.ts:158`）是 HR / EZ 公式的第二份独立移植，没有 float32 语义。43i 接 mod 星级时改取 `applyModsToDifficulty`，显示层只保留官方显示独有的那一层，并列出显示值的变化。
6. **端到端看不见 m2 / m3 / m5**：目前唯一的产品调用点是导入时的 `calculateDifficulty(原谱, 模式)`，不带 mods。43i 的 brief 要求端到端在开 HR / DT / EZ 时显示 oracle 的值，接上之后这几类回退在端到端也会红。
7. 实现方工具副作用：无。端口 42180–42189 没有残留监听；变异副本与槽位目录已按路径删除。
