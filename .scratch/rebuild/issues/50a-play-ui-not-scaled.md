# 50a：游玩 HUD 与回放界面不随 s1 / 参考画布缩放

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（46c）…游玩 HUD 不随 s1 缩放；27：…界面不随 1024×768 参考画布缩放（全仓做法）；46c 关票评论同记；收尾批量开票 2026-11-13，leader roster

## 现象

46c 与 27 都记过游玩期界面不随缩放单位走。今天按代码看，HUD 已用 `--hud-u`（1024×768 参考画布短边）缩放；回放界面（观看控件、横幅、失败指示器）大多仍是固定 px。

## 证据

- src/screens/hud/ArgonHud.svelte:6：`--hud-u` = 一个官方单位的屏幕像素（参考画布 1024×768 取短边）；src/replay/WatchProgress.svelte:154 用同一个单位。
- src/replay/WatchControls.svelte:151、:360-403：固定 px（`width: 270px`、`gap: 20px`、`margin: 10px`、`height: 30px`、`right: calc(100% + 5px)`、`EXPANDED_WIDTH_PX`）；src/replay/WatchBanner.svelte、ReplayFailIndicator.svelte、WatchIconButton.svelte 没有 `--s1` / `--hud-u` 引用。
- src/screens/Gameplay.svelte:3212：1px 边框，是 Gameplay.svelte 里唯一的 px 值。

## 核实（2026-11-13，集成分支当前提交）

present（范围收窄为回放界面；HUD 本体看起来已按 --hud-u 缩放）。回放控件在非 1024×768 视口下的实际观感本次未渲染核对。
