# 48w：Synesthesia 余项：旧版滑条身着色简化、osu 命中光未按强调色、catch 连击数字强调色无独立测试

**Status:** needs-triage

**类别建议**：enhancement · **区域**：mods
**来源**：（22l）旧版 SliderTrackOverride 未做（旧版滑条身着色简化）；osu 命中光按强调色着色缺；catch 连击数字强调色接线无独立测试；收尾批量开票 2026-11-13，leader roster

## 现象

22l 记了三点余项。今天按代码看，前两点的实现已存在（39g 之后），第三点（catch 连击数字强调色接线无独立测试）仍成立。

## 证据

- 点 1：src/modes/osu/OsuPlayfieldRenderer.ts:824-826 已读 `SliderTrackOverride ?? 连击（强调）色`；src/modes/osu/osuLegacySkin.ts:180 读该配置。
- 点 2：src/modes/osu/OsuPlayfieldRenderer.ts:632-651，圆的 flash tint 取 `accentOf(c.accent, …)`；src/ 里没有另外的 osu「命中光」组件可对照，该点所指对象今天无法从代码确认。
- 点 3：src/modes/catch/CatchPlayfieldRenderer.ts:2192 以 `o.accentTint ?? comboColourTint(…)` 喂连击数字；src/modes/catch/CatchPlayfieldRenderer.comboCounter.test.mts 没有 accentTint 相关断言（accentTint 只在 hitLighting / plateStack / 主 test 与 CatchRuleset.synesthesia.test.mts 里出现）。

## 核实（2026-11-13，集成分支当前提交）

present（仅点 3 确认仍在；点 1 看起来已做；点 2 所指不明）。
