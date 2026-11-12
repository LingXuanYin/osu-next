# 48q：ComposedSkin 默认配置 CursorTrailRotate=false 与官方 ?? true 相反

**Status:** needs-triage

**类别建议**：bug · **区域**：皮肤
**来源**：（39g）ComposedSkin DEFAULT_SKIN_CONFIG 的 CursorTrailRotate=false 与官方 ?? true（LegacyCursorTrail.cs:37）相反，经 currentSkin.getConfig 读会错（39g 绕开）（收尾批量开票 2026-11-13，leader roster）

## 现象

39g 消费层绕开，但经 currentSkin.getConfig 读仍会错。

## 证据

- src/skin/config.ts:15：`CursorTrailRotate: false`；src/skin/DefaultSkin.ts:49 getConfig 返回它，src/skin/import/ComposedSkin.ts:149-158 最后落到它。
- 消费方 src/modes/osu/osuLegacyCursor.ts:74 用 `trailLayer.getConfig('CursorTrailRotate') ?? true` 直接问皮肤层，绕开了这个默认值。
- 官方：pinned-b11b274d osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyCursorTrail.cs:37 `?.Value ?? true`。

## 核实（2026-11-13，集成分支当前提交）

仍存在：默认值仍是 false；目前没有消费方经 currentSkin.getConfig 读它，所以尚无可见后果。（注：DEFAULT_SKIN_CONFIG 在 src/skin/config.ts，不在 ComposedSkin.ts。）
