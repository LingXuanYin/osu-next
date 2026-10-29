# 39e：皮肤自带的数字图集（命中圈数字 / 分数 / 连击）（追加票）

**阻塞于**：39c、39d（皮肤贴图接口与尺寸规则先收口）。
**性质**：功能补漏。**起因**：39c-catch 第 5 轮复核（opus，2026-09-23）指出「全仓皮肤字体零消费」（官方
`LegacyCatchComboCounter` 等依赖它）。spec 故事 **296**：导入带整套位图数字的皮肤后，命中圈数字、计分板分数、
连击数改用皮肤自带的数字图集。欠账登记 `.scratch/DEBTS.md` D16。

## 官方怎么做（参照树逐行复核后再动手）

`skin.ini` `[Fonts]` 段（`HitCirclePrefix` / `HitCircleOverlap`、`ScorePrefix` / `ScoreOverlap`、`ComboPrefix` / `ComboOverlap`）
的解析与默认值；`LegacySpriteText` / `LegacyFont` 的字形查找（`-0`…`-9`、逗号 / 句点 / 百分号 / x 等字符名）、
字距（Overlap）与固定宽度规则；各模式计数器（osu 命中圈数字、HUD 分数与连击、catch 的 `LegacyCatchComboCounter`、
taiko / mania 对应物）何时用皮肤字体。**只认源码，出处写进注释。** 皮肤缺某个字形时的回落照官方。

## 验收条件

1. 🔴 端到端从真实入口：导入带自造数字图集的 `.osk` → 游玩 → 命中圈数字、分数、连击用的是皮肤字形（像素断言，
   用可区分的纯色字形夹具）；缺字形时按官方回落；未导入皮肤时不受影响。每个挂载点各一次拔线红。
2. 视觉验证 ≥3 轮、独立目录、预测看图前落盘。
3. 既有 39b / 39c / 39d spec 保持绿；`npm run check` 退出 0。

## 范围追加（2026-10-29，leader，DEBTS D337）

- taiko 旧版摇铃的剩余次数用皮肤的分数字体：`LegacySpriteText(LegacyFont.Score)`（`osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacySwell.cs:90`）。39j 2c 做旧版摇铃时先不画这串数字，本票做字形查找时接上。
- 来源：39j 第一阶段（`rebuild/issues/39j-taiko-legacy-playfield-skin.md`「第一阶段审查」第 2 条）。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/39e/`。[brief](../lane-reports-2026-10-01/39e-evidence/seg1-brief.md)。
- 实现等第一阶段审完再定分段与工作树。
