# 106：HUD 相关按键的两处行为和官方不一致（未绑定的 Tab / Shift+Tab、暂停层与失败层下的 HUD 键）

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩输入 / HUD
**来源**：收尾批次段 c-play4（48j，2026-11-16）实现方回报

## 现象

1. **改键之后，按 Shift+Tab 可能让游戏暂停（推断，没有单独取证）。** 把 HUD 显隐改到别的键后，Shift+Tab（Tab 同理）就没有处理者，浏览器会拿它挪焦点。焦点一离开页面就触发 `onWindowBlur`（`src/screens/Gameplay.svelte:1551`，a4d9ba02 上的行号），游戏进入暂停。官方的做法是：没绑定的键什么都不做。目前唯一的证据是 `tests/48j-hud-overlay.spec.ts:190` 第一版跑红的那一次。
2. **暂停层或失败层露出时，HUD 键没有反应**（`Gameplay.svelte:1332`，从 40 号票起本仓就是这样）。官方的菜单不拦这两个键，`HUDOverlay.OnPressed`（pinned-b11b274d `HUDOverlay.cs:389-424`）照样收得到。

## 分诊时要定

- 第 1 条：先复现。确认属实的话，游玩屏在捕获阶段把未绑定的 Tab / Shift+Tab 的默认行为拦掉。
- 第 2 条：照官方放行。动手前先查 40 号票当初拦这两个键有没有写下理由。

## 证据

- c-play4 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play4.md`「范围外发现」。
