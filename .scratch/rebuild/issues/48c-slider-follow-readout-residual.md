# 48c：滑条未开始时 followScale / followAlpha 读数残留

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：39m 发现：滑条未开始时 followScale/followAlpha 读数残留；收尾批量开票 2026-11-13，leader roster

## 现象

osu 滑条在未开始阶段，测试读数里的 followScale / followAlpha 不是新值，而是对象池里上一次留下的宽度与透明度。

## 证据

- src/modes/osu/OsuPlayfieldRenderer.ts:1065-1105：follow 的 width / height / alpha 只在 `if (showFollow)` 里写（`showFollow` 在 :1034 由 `trackTimeMs >= s.startTime` 决定）。
- src/modes/osu/OsuPlayfieldRenderer.ts:1206-1208：`releaseSlider` 只重置 `follow.visible = false` 与 `alpha = 1`，不重置 width。
- src/modes/osu/OsuPlayfieldRenderer.ts:1606-1608：读数无条件输出 `followScale: follow.width / unit`、`followAlpha: follow.alpha`。
- tests/39m-osu-legacy-feedback.spec.ts:537、:720：读数的使用点（后者已用 `followVisible` 过滤）。

## 核实（2026-11-13，集成分支当前提交）

present。未开始时读数取自池里残留值（宽度来自上一次使用，alpha 为释放时的 1）。
