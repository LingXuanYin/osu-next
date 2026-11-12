# 47m：taiko kiai 光晕判定后读到宽 150（应约 178），疑晚一帧

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（门禁）39j :600 kiai：判定后 0.1–0.9 ms 读到 taiko-glow 宽 150（应约 178，0.95 缩放没生效），本机 repeat 4 红 1、远端 S16 红；疑录制读到的游玩时间比渲染用的晚一帧，未读渲染器验证。／39j :600 kiai glow 晚一帧本机 repeat 4 红 1、远端 S16 红：既有间歇。／39j :600 kiai glow 晚一帧（待开票）（收尾批量开票 2026-11-13，leader roster）

## 现象

S10 过、S16 首红；窗口含 39i（taiko 旧版 HUD / Playfield.json）。判定后 0.1–0.9 ms 读到 taiko-glow 宽 150（静止 0.8 缩放），应是 0.95 缩放的约 178。未读渲染器验证是产品还是读数时刻。

## 证据

- tests/39j-taiko-legacy-playfield.spec.ts:600-680：rAF 里读 `window.__owTaikoEffects()`，录 `trackTimeMs`、`glow.widthPx`、`hits[0].judgedAtMs`。
- src/modes/taiko/TaikoPlayfieldRenderer.ts:1101-1107：每帧 render 里 `legacyKiaiGlow.update(..., trackTimeMs, latestKiaiHitMs(objects, trackTimeMs, ...))` 写缩放；src/modes/taiko/legacyKiai.ts:36-42 `kiaiGlowScaleAt`（0.95，80 ms OutQuad 收回）。
- src/modes/taiko/TaikoPlayfieldRenderer.ts:2241-2262、:2317：钩子读数里 `trackTimeMs` 取 `this.lastTrackTimeMs`，`judgedAtMs` 来自 `this.lastObjects`，glow 宽取精灵当前世界包围盒；三者是否同一次 render 写入，读代码不能确定。
- 官方：LegacyKiaiGlow（门见 TaikoLegacySkinTransformer.cs:209-213）。

## 核实（2026-11-13，集成分支当前提交）

unknown：只读代码判断不了。钩子读数与渲染用的是同一份 render 结果，还是读数先于本帧 render，取决于 rAF 与游玩循环在同一帧里的先后；红是间歇的（本机 4 次红 1、远端 S16 红）。下一步：在 rAF 读数时同时记录渲染器 render 的帧序号与 `lastTrackTimeMs`，重复跑看红的那帧是否读到上一帧状态。
