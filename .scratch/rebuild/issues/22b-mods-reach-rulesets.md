# 22b：mod 真正进到 ruleset——分数倍率、mania HR/EZ 判定窗、catch HR 偏移（追加票）

**Status:** done

**阻塞于**：22、24、11、26b（`types.ts` 与四个 ruleset 此刻归 26b 修复轮）。
**性质**：追加票，接线波（第 4.5 批）A 阶段。**起因**：[2026-09-13 全仓漏接审计](../audits/2026-09-13-wiring-audit.md) U1 / U8 / U9。

## 现状（审计方证据；开工第一步是对着提交后的树逐条复核）

- **根因**：`ModeRuleset.loadBeatmap(beatmap)` **从不接收 mods**，`Gameplay.svelte` 只传 `playedBeatmap`。于是凡是官方在 ruleset / 计分器内部按 mods 生效的东西都表达不出来。
- **U1 分数倍率恒为 1**：`ScoreProcessor.setScoreMultiplier` 零调用点，`src/scoring/modScoreMultiplier.ts` 的四个 `*ScoreMultiplierCalculator` 从未被构造。
  DT/HR/HD 的分数与 nomod 完全相同，EZ/HT/NC 没有惩罚，AP 没有 ×0.1——错误的分数进 HUD、结算页，**并写进本地排行榜**（29 号票），排序也跟着错。
  11 号票用 210+ 条官方 golden 验过的倍率表，一次都没在游戏里用上。
- **U8 mania HR/EZ 判定窗不变**：`maniaHitWindowDifficultyMultiplierForMods` 零调用点，`src/modes/mania/hitWindows.ts:36` 是字面 `* 1`。选歌页却按改后 OD 显示（`songSelectMods`），显示与实际判定不一致。
  `hitWindows.ts` 头注释说 difficultyMultiplier 只在"classic 分支"生效——审计方指出官方现代分支同样乘 `totalMultiplier`，**该注释要按源码更正**。
- **U9 catch HR 位置偏移从未生效**：`CatchRuleset.ts:106` 调 `convertBeatmapToCatchObjects(beatmap)` 不带 `{ hardRockOffsets }`，下游香蕉 / 水滴的随机流也停在 nomod 顺序。

## 官方出处（审计方给出，实现方回 `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 复核，指不出来的不许写）

| 事实 | 出处 |
| --- | --- |
| `TotalScore = Round(TotalScoreWithoutMods × scoreMultiplier)`；倍率由 `Ruleset.CreateScoreMultiplierCalculator(new ScoreMultiplierContext(BeatmapInfo.Difficulty)).CalculateFor(Mods)` 算，**上下文是未改的难度** | `osu.Game/Rulesets/Scoring/ScoreProcessor.cs:181`、`:401`、`:418-424`；`osu.Game/Rulesets/Ruleset.cs:216` |
| mania HR/EZ 设 `HitWindows` 的 difficulty multiplier（HR 1.4）；`totalMultiplier = speedMultiplier / difficultyMultiplier`，现代分支乘它 | `osu.Game.Rulesets.Mania/Mods/ManiaModHardRock.cs:15,22`；`ManiaModEasy.cs:16,23`；`osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs:58`、`:154-159` |
| catch HR：`catchProcessor.HardRockOffsets = true` | `osu.Game.Rulesets.Catch/Mods/CatchModHardRock.cs:13-16`；`osu.Game.Rulesets.Catch/Beatmaps/CatchBeatmapProcessor.cs:18,45,62,76` |

## 要建什么

1. **一次接口改动解锁三条**：`ModeRuleset` 的加载接收 mods 与**未改的**难度（形状自定，例如 `loadBeatmap(beatmap, { mods, rawDifficulty })`），`registry.ts` / `Gameplay.svelte` 按 23b 的约定传"生谱面 + mods"那一份里的 mods 与原始难度。
   **不许破坏** `tests/mods-bake-once.spec.ts` 锁住的"Gameplay 只烤一次"。回放 / autoplay / 重看（29）三条入口同样带 mods。
2. U1：四个 ruleset 各自构造对应计算器并 `setScoreMultiplier`。
3. U8：mania 判定窗按官方乘 `speed / difficulty`，与选歌页显示的 OD 一致。
4. U9：catch HR 时带 `hardRockOffsets: true` 转换。
5. **30 号票（成绩详情，重放驱动重算）与本票共用同一个加载入口**——重算必须带回放自带的 mods，否则算出来的分数又是 nomod 的。

## 验收条件

1. 单测：四模式各取一张 demo 谱面，开 DT / HR / HD / EZ / HT（按各模式官方覆盖）打同一组 autoplay，**总分 = nomod 总分 × 官方倍率**（绝对值，倍率取自 11 号票的 golden 表，不自己再算一遍）。
2. 单测：mania 开 HR / EZ 时各档判定窗的毫秒边界等于按官方公式算出的绝对值；与选歌页显示的 OD 同源。
3. 单测：catch 开 HR 的物件 x 坐标序列与 22 号票接进来的官方 HR 位置夹具逐项一致；nomod 仍与原夹具一致。
4. 🔴 **端到端，从真实入口出发**：选歌页勾 DT → 开始 → autoplay 打完 → 结算页分数与本地排行榜记录都等于"同谱 nomod 分数 × 倍率"。**在接线被拔掉时这条必须红**（报告里写出你怎么证明的）。
5. `npm run check` 退出 0；既有端到端不许放宽断言。

## 红线

- 不许凭合理推断写官方行为；倍率数值只认 11 号票的 golden 表。
- 不许写"怎么错都是绿"的断言（例如只断言"分数变了"）。
