# 49a：Mod 面板里 RD 与 DA 的顺序按平铺顺序、与官方不同

**Status:** needs-triage

**类别建议**：bug · **区域**：mods
**来源**：（22f）Mod 面板里 RD 与 DA 的顺序按平铺顺序、与官方不同（收尾批量开票 2026-11-13，leader roster）

## 现象

条目只有这一句。taiko、mania 里 RD 与 DA 的先后与官方相反。

## 证据

- src/mods/catalogue.ts:84-85：目录里 DA 在 RD 之前；:107-109 注释写明已知偏离：官方 taiko RD、DA、SW、CS，mania RD、MR、DA、IN、CS、HO，osu DA、RD、MR；扁平目录取 osu 与 catch 的次序。
- 官方：pinned-b11b274d osu.Game.Rulesets.Taiko/TaikoRuleset.cs:156-165、osu.Game.Rulesets.Mania/ManiaRuleset.cs:260-283、osu.Game.Rulesets.Osu/OsuRuleset.cs:184-193、osu.Game.Rulesets.Catch/CatchRuleset.cs:135-141。

## 核实（2026-11-13，集成分支当前提交）

仍存在：目录仍是单一扁平顺序，没有按模式排序的机制。
