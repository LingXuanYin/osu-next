# 107：游玩中关「谱面皮肤」后 HUD 不跟着换，要到下一局

**Status:** needs-triage

**类别建议**：bug（48u 留下的缺口） · **区域**：游玩 HUD / 皮肤
**来源**：收尾批次段 c-skin3（48u，2026-11-16）实现方回报

## 现象

48u 之后，游玩屏挂着时改「谱面皮肤」「谱面颜色」，贴图、连击色、故事板取图都会在同一帧整体切换。只有 HUD 不跟着换：谱面自带的 HUD 图（如 `score-0.png`）要到下一局才换。

原因（行号以 16cbf132 为准）：
- `src/screens/hud/ArgonHud.svelte:88` 只在挂载时按 `currentSkin` 定一次计划（`planHudSkin`）。
- `:99` 用 `loadLegacyHudKit` 装旧版 HUD 字体，也只装这一次。
- 文件注释写的前提是「游玩中套用被挂起」。对这两个开关，48u 之后这个前提已经不成立。

官方依据（pinned-b11b274d）：`Player.cs:363-366`、`:484`。`HUDOverlay` 挂在 `rulesetSkinProvider` 之下，开关一变就重新取图。48u 的 Desired behavior「皮肤化元素重新取图取色」在官方语义下也包括 HUD，但 48u 的验收条款没有列 HUD；当时 HUD 目录归 c-play4 独占，c-skin3 没有动它。

## 建议做法

把 HUD 计划登记为换层的参与方（`registerSkinSwapParticipant`，order 1）：新层预载完成后，HUD 和贴图在同一帧重排、重装字体。

## 证据

- c-skin3 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-skin3.md`「范围外发现」1。
