# 49b：RD 种子未设时难度 / 星级显示用回退种子 0，官方是 Seed ??= RNG.Next()

**Status:** needs-triage

**类别建议**：bug · **区域**：mods
**来源**：（22f）…RD 种子未设时难度与星级显示用回退种子 0（官方 ApplyToBeatmap 时 Seed ??= RNG.Next()）；收尾批量开票 2026-11-13，leader roster

## 现象

RD 的 seed 没写入设置时，难度计算与星级显示读到固定回退值 0；官方在 ApplyToBeatmap 时取随机种子。游玩路径开局前已写入种子，不受影响。

## 证据

- src/mods/modSettingsConsumers.ts:65：`RANDOM_SEED_FALLBACK = 0`；:68-70 `randomSeedOf` 为 `seed ?? 回退值`；:59-63 注释写明这是有意选择（保证可重复）。
- src/difficulty/taiko/calculator.ts:86、src/modes/osu/osuRandom.ts:539、src/modes/mania/ManiaRuleset.ts:257、src/modes/taiko/TaikoRuleset.ts:279 经 `randomSeedOf` 取种子。
- src/mods/modSettingsConsumers.ts:82-85：`resolveRandomSeed` 只在开局写入种子（官方 `OsuModRandom.cs:44` 等 `Seed.Value ??= RNG.Next()`）。

## 核实（2026-11-13，集成分支当前提交）

present。回退种子 0 仍在难度 / 星级路径上，与官方每次取新种子不同；代码注释说明是已知取舍。
