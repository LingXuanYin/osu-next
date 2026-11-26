# 302：mania 1K–10K 与双舞台照官方做成普通可选 mod

**Status:** done

**类别**：enhancement（复刻缺口） · **区域**：mod / mania
**来源**：2026-11-19 复刻缺口盘点。

## 现象

- 官方把它们当作普通的可选转换类 mod。对转谱有效；对原生 mania 谱面不起作用（`ManiaKeyMod.cs:24`、`ManiaModDualStages.cs:30` 在 `IsForCurrentRuleset` 时提前返回）。
- 本仓的 mod 面板目前没有这几个 mod。

## 待定

先核对两件事，再定实现范围：
- 官方 `ManiaKeyMod`、`ManiaModDualStages` 对转谱与原生谱面分别做了什么；
- 本仓 mania 的转谱实现能否承接这两种 mod。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** enhancement（复刻缺口）
**Summary:** mania 面板的 Conversion 栏加 DS（Dual Stages）和 1K–10K，按官方次序；选中后不改变原生 mania 谱面的谱面本身（列数、物件、判定、星级）；分数倍率与 Ranked 照官方（2026-11-22 更正：`ManiaModKey1/2/3/10` 的 Ranked 为假，键位 mod 在原生谱上也带官方的倍率）。

**依据：** 决策地图 Q5(3)、Q39 与 spec 故事 118（`.scratch/rebuild/spec.md:600-603`）已写明：进面板，作用于转谱，原生谱面不受影响。这与 `22-mods-core.md:33` 的「面板中不存在可勾选但无效的 mod」冲突，按所有者裁定（Q39）作为例外；`src/mods/catalogue.ts:3` 引的「CLAUDE.md 明令」在现行 CLAUDE.md 里已经没有，注释要同步改，22 号票那一行加一句例外说明。

**官方：** `ManiaKeyMod.cs:16-42`（Conversion 类型，`IsForCurrentRuleset` 时提前返回，`Ranked => UsesDefaultConfiguration`，十个键位 mod 两两互斥）；`ManiaModDualStages.cs:23-34`（无 Ranked 覆写）；`IsForCurrentRuleset` = 谱面源模式是 mania（`ManiaBeatmapConverter.cs:63`）；面板次序 `ManiaRuleset.cs:260-283`，其中 `MultiMod(Key1..Key10)` 展平。

**已知偏离：** 本仓不做跨模式转谱（Q4），所以这 11 张卡永远不改变游玩。在 `catalogue.ts` 头注释与 `panelOrder.ts` 注释里登记。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Acceptance criteria:**
- [ ] 栏内次序等于 `ManiaRuleset.cs:260-283` 展平（只含本仓有的 mod）。
- [ ] 十个键位 mod 两两互斥；DS 不入这个组。Ranked 照官方：4K–9K 为真，1K、2K、3K、10K 与 DS 为假。
- [ ] 原生 7K 选 4K 加 DS：列数、物件、判定、星级与不选逐项相同；倍率照官方。
- [ ] 预设、已选 mod 持久化、成绩记录里的 acronym 往返不丢。
- [ ] 用例先写，实现前红；Conversion 栏卡片变多，看溢出与滚动，截图三轮；impeccable。
- [ ] 回归：49a-mod-panel-column-order、22k-conversion-mods、22c、22m、22j、43j-songselect-mods-panel、22i、mods-score-multiplier-e2e。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `60ff302a9`。远端门禁 c92835400 绿（c-mania302-green-9-9 70 项、46a 19 项），之后只订正注释（ff97c6847）。
