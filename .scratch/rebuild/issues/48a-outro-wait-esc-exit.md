# 48a：尾声等待中 Esc 进入暂停，官方直接去结算

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（37c）尾声等待中 Esc 是暂停，官方直接去结算（PerformExit）；…；收尾批量开票 2026-11-13，leader roster

## 现象

通关后故事板尾声还在放、结算尚未排程的这段等待里，Esc 在本仓走暂停；官方此时 PerformExit 强制 progressToResults(false) 直接去结算。

## 证据

- src/screens/Gameplay.svelte:2852-2862：通关但故事板未放完时不 dispatch complete，playState 仍是 'playing'
- src/screens/Gameplay.svelte:1426-1430：handleBackCommand 在没有菜单时 requestPause('key')；gameplayPlayState.ts:240-243 对 state === 'playing' 返回 paused（pauseClock、showPauseMenu），不看 outroRun / 是否已通关
- src/screens/gameplayPlayState.ts:232-270：只有 resultsPending 状态下 Esc 才直接 finished（已按官方实现），尾声等待不在此状态
- 官方：pinned-b11b274d osu.Game/Screens/Play/Player.cs:642-666（PerformExitWithConfirmation）、:680-700（PerformExit，:684-686 对已通关强制 progressToResults(false)）、:839-843（storyboardStillRunning 分支）

## 核实（2026-11-13，集成分支当前提交）

仍存在：尾声等待期间状态机没有区分，Esc 进入暂停。
