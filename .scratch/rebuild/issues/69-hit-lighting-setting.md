# 69：设置缺官方「游玩 → 通用 → 命中光效」开关

**Status:** needs-triage

**类别建议**：enhancement · **区域**：设置 / 游玩
**来源**：收尾批次段 c-osu2（2026-11-14，48w 实现时）实现方回报

## 现象

48w 给 osu! 判定层加了皮肤 `lighting` 命中光。判定层有 `hitLighting` 选项，缺省为开，但产品里没有设置项，也没传这个选项；目前只有单测证明「关的时候不出光」。玩家没法关掉命中光。

## 证据

- 官方 pinned-b11b274d：`osu.Game/Overlays/Settings/Sections/Gameplay/GeneralSettings.cs:35-36` 有 `GraphicsSettingsStrings.HitLighting` 开关，绑 `OsuSetting.HitLighting`；`osu.Game/Configuration/OsuConfigManager.cs:146` 缺省 `true`；`osu.Game.Rulesets.Osu/Objects/Drawables/DrawableOsuJudgement.cs:75-79` 在 `ApplyHitAnimations` 时读它。
- 本仓：`OsuJudgementLayer` 的构造选项 `hitLighting`（48w 新增，产品里不传）；`src/settings/schema.ts` 没有对应的键。
- 其它模式有没有读这个设置（catch / taiko / mania 的命中光）没有核实，分诊时要查官方的使用点。
- 48w 报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-osu2.md`。
