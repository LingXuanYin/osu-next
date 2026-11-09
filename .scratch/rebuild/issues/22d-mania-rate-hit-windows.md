# 22d：mania 的变速 mod 让判定窗随速率缩放；EZ 的 CS / AR 照官方在四个 ruleset 上减半（追加票）

**Status:** done

**阻塞**：无代码依赖（22b、22c 已关）。
**性质**：数值 parity（游玩判定）。**起因**：DEBTS **D115**、**D118**（2026-10-14 关 22c 时查出：D115 由 B 段实现方普查官方组合顺序时发现，D118 由 leader 核对 EZ 偏离时发现，两条都经 leader 读官方源码核实）。

## 现象

开 DT / NC 时，我们 mania 在真实时间里的判定窗比官方窄（倍率 1.5 时只有官方的 2/3）；开 HT / DC 时则更宽。

- 官方：`IManiaRateAdjustmentMod` 在第 ⑥ 步（`IApplicableToHitObject`）把每个 Note、HoldNote 头尾的 `ManiaHitWindows.SpeedMultiplier` 设成 `SpeedChange`（`osu.Game.Rulesets.Mania/Mods/IManiaRateAdjustmentMod.cs:18-33`）。
  - 实现这个接口的是 `ManiaModDoubleTime`、`ManiaModNightcore`、`ManiaModHalfTime`、`ManiaModDaycore`；WU / WD / AS 不实现。
  - 判定窗乘 `totalMultiplier = speedMultiplier / difficultyMultiplier`（`osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs:29-58,150-159`）。
  - 接口注释：判定窗随速率调整，使真实时间里的判定窗保持不变。
  - 官方选歌页同样按这个前提显示 mania 的 OD（`osu.Game.Rulesets.Mania/ManiaRuleset.cs:427-451`，注释 `:431`）。
- 我们：`src/modes/mania/hitWindows.ts` 的 `speedMultiplier` 恒为 1（文件头 `:10-17`，22b 写下的约定，前提与官方相反）。`ManiaRuleset.loadBeatmap` 只传 `difficultyMultiplier`（`src/modes/mania/ManiaRuleset.ts:178`）。判定比较在谱面时间里进行，所以开 DT 时真实时间里的判定窗被除以 1.5。

## 要建什么

1. **官方规则表**，带 `file:line`。覆盖：
   - 哪些 mod 设 `SpeedMultiplier`、取值是什么（各 mod 的 `SpeedChange` 默认值；本仓变速倍率的单一出处是 `src/difficulty/rateMods.ts`）；
   - 作用到哪些判定窗：Note、HoldNote 头尾；尾判定的放宽倍率与它怎么叠加；
   - 与 HR / EZ 的 `DifficultyMultiplier` 怎么叠加；
   - 判定窗之外，还有哪里读 mania 判定窗：自动 miss 的时机、回放、结算页与 UR、选歌页显示。逐项写明官方的取值，以及我们现在的取值。
2. **修复**：
   - `odToManiaHitWindows` 接收 `speedMultiplier`。倍率在 `src/mods/applyModsToBeatmap.ts` 的 `maniaHitWindowDifficultyMultiplierForMods` 旁边给出，变速倍率复用 `rateMods.ts`，不另写一份。
   - 改掉 `hitWindows.ts` 文件头那条约定。
   - 规则表里其余与官方不一致的读数一并修。
3. 不动 osu! / taiko / catch 的判定窗：它们的判定窗官方就不随速率补偿。
4. **EZ 的 CS / AR 照官方在四个 ruleset 上减半（D118）**。
   - 官方基类 `ModEasy.ApplyToDifficulty` 把 CS、AR、HP 都乘 0.5（`osu.Game/Rulesets/Mods/ModEasy.cs:23-27`）。`ManiaModEasy` 不覆写这一层；`TaikoModEasy` 在此之上再改 OD（`TaikoModEasy.cs:19-23`）。
   - 我们的烤谱（`src/mods/applyModsToBeatmap.ts` 的 `applyDifficultyScalars`）对 taiko / mania 保留 CS / AR 原值。今天不可观察，因为转谱之后没有消费方读它们（见 `lane-reports-2026-10-01/22c-report.md` 残留第 6 条）。但这份烤谱是选歌页显示要收敛到的单一出处（D119 → 43i），必须与官方逐项一致。
   - 唯一会被打断的消费方是 `src/screens/Gameplay.svelte:299` 的按键计数器：它用烤后的 CS 推 mania 键数。官方的列数取自转谱时的原谱 CS（`ManiaBeatmapConverter.cs:77-80`），所以改为读原谱 `beatmap.difficulty.circleSize`。开工时再 `grep` 一遍所有读烤后 CS / AR 的地方。
   - `src/modes/oraclePlayable.test.mts` 里钉住这条偏离的断言改为与 oracle 的可玩难度相等。oracle JSON 只读。

## 验收条件

1. 规则表逐条带出处。
2. 单测：DT / NC / HT / DC 与 HR / EZ 组合时，判定窗等于官方公式（期望值由官方公式在测试里现算，或取自官方测试向量；写明取的是哪一种）。
3. 端到端：从真实入口进 mania，开 DT，读游玩中的判定窗，等于 nomod 判定窗 ×1.5（按官方公式现算，含 floor）。HT 同理 ×0.75。拔线（`speedMultiplier` 恒 1）必须红。
4. 回归：mania 游玩、回放、结算相关 spec，开工时 grep 列全。`npm run check` 退出 0。
5. EZ：四个 ruleset 的可玩难度 CS / AR 与 oracle（`src/difficulty/fixtures/oracle/playable-*.json` 的 `difficulty` 字段）一致；mania 开 EZ 的按键计数器键数不变（端到端或单测，拔线必须红）。
6. 关票核销 D115、D118。
