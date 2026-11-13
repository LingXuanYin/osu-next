# 61：回放横幅的滚动速度与出生偏移没随游玩 UI 缩放

**Status:** needs-triage

**类别建议**：bug · **区域**：回放
**来源**：收尾批次段 c-watch（2026-11-14，50a 并入时）实现方回报

## 现象

50a 之后，回放横幅本身随游玩 UI 缩放（`--hud-u`），但它的滚动速度 0.05 px/ms 与出生偏移 10 px 仍按屏幕像素走。视口越大，横幅按比例越慢。

## 证据

- `src/replay/WatchBanner.svelte:5-6`、`:27-37`；步长在 `src/replay/watchBanner.ts` 的 `bannerScrollStep`。
- 官方 `osu.Game/Screens/Play/HUD/ScrollingMessage.cs:29-41`（pinned-b11b274d）：速度与偏移以 osu! 的缩放后单位计。
- 47u、50a 的票面都写了滚动速度不动，所以两票都没改。
