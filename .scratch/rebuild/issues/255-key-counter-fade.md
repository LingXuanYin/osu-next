# 255：游玩中切换按键计数器设置时瞬切（复查 D-N3）

**Status:** ready-for-agent

**类别**：bug（观感 parity） · **区域**：游玩 HUD 按键计数器
**来源**：2026-11-19 模块级复查，报告在 `.scratch/rebuild/audit-2026-11-19/`（每条的位置、官方依据 `file:line`、实测、复现、证据都在报告里），证据在 `<repo>/.tmp/recheck-2026-11-19/<模块>/`。

## 条目

- **D-N3**：游玩中切换按键计数器设置，计数器瞬间出现或消失，没有官方 100 ms 的淡入淡出。官方依据见 D.md。

## Agent Brief

**Category:** bug
**Summary:** 照官方做 100 ms 淡入淡出，缓动按官方。先红：逐帧读不透明度。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端）。
- [ ] 122-ux-hud、48j、243 远端全绿；`npm run check` 退出 0。
