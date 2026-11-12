# 48r：旧版光标缺 cursor-ripple、star2 粒子、cursor-smoke

**Status:** needs-triage

**类别建议**：enhancement · **区域**：皮肤
**来源**：（39g）…cursor-ripple、star2 粒子、cursor-smoke 未做（不在票面）；收尾批量开票 2026-11-13，leader roster

## 现象

导入的旧版皮肤里，光标相关的 cursor-ripple 贴图、star2 粒子（LegacyCursorParticles）、cursor-smoke 没有对应实现。

## 证据

- src/modes/osu 下没有旧版 `cursor-ripple`、`cursor-smoke`、LegacyCursorParticles；现有涟漪只读内置的 `argon-cursor-ripple`（src/modes/osu/osuCursorLayer.ts:62、:450）。
- `star2` 只出现在 src/screens/fountain/fountainTexture.ts:13（喷泉用），游玩光标层没有。
- 官方：pinned-b11b274d osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyCursorParticles.cs:45（`GetTexture("star2")`）；OsuLegacySkinTransformer.cs:222-224（`cursor-ripple`）。

## 核实（2026-11-13，集成分支当前提交）

present。git grep 在 src/ 没找到这三项的光标实现。
