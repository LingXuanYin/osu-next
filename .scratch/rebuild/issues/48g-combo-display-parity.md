# 48g：连击数显示两处与官方不同：色序偏移用到用户层 / 内置层，catch 淡入淡出按曲目时间

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：39e：用户层与内置层用 ComboIndexWithOffsets（官方只谱面层用）；catch 连击数淡入淡出按曲目时间走，暂停时停住。（收尾批量开票 2026-11-13，leader roster）

## 现象

(a) ComboIndexWithOffsets 官方只谱面层用，本仓用户层与内置层也用；(b) catch 连击数淡入淡出按曲目时间走，暂停时停住。

## 证据

- (a) src/modes/osu/OsuRuleset.ts:567、src/modes/catch/convert.ts:566：对象的连击色序号一律取 `comboIndexWithOffsets`；src/modes/osu/OsuPlayfieldRenderer.ts:191 `currentSkin.getComboColour(comboIndex)`；src/skin/import/ComposedSkin.ts:127-136 把同一个 index 依次问谱面层、用户层、内置层。
- (a) 官方：pinned-b11b274d osu.Game/Rulesets/Objects/Types/IHasComboInformation.cs:71 `GetComboColour(skin) => GetSkinComboColour(this, skin, ComboIndex)`；osu.Game/Skinning/LegacyBeatmapSkin.cs:89-90 只有谱面层改用 `combo.ComboIndexWithOffsets`。
- (b) src/modes/catch/CatchPlayfieldRenderer.ts:2192 `this.comboView.model.updateCombo(trackTimeMs, ...)`；src/modes/catch/legacyCatchComboCounter.ts:348-350、:407：`engine.time = timeMs`，淡入淡出变换随传入的曲目时间走。

## 核实（2026-11-13，集成分支当前提交）

(a) 仍存在：index 没有按层区分。(b) 仍存在于代码：变换时钟 = 传入的曲目时间，暂停时曲目时间不走所以停住；官方在暂停时的实际表现没有核对。
