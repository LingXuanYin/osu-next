# 70：暂停冷却只应在游玩状态为 Playing 时生效，本仓在间奏里也冷却

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：57 号票分诊（2026-11-14）的附带发现

## 现象

官方的暂停冷却（刚恢复后短时间内不能再暂停）只在本地游玩状态为 Playing 时生效；间奏、开场之前这类「休息」时段可以立刻再暂停。本仓判的是 `playState === 'playing'`（游玩屏的状态机相位），间奏里也冷却。

## 证据

- 官方 pinned-b11b274d `osu.Game/Screens/Play/Player.cs:1046-1047`：冷却条件读 `LocalUserPlaying` / PlayingState == Playing。
- 本仓 `src/screens/Gameplay.svelte:846-847`（<pruned> 上的行号）判 `playState === 'playing'`。
- 依赖 57 号票：57 把「开场之前」「计分完成」并进休息判据后，本票应改为读同一个三态游玩状态。
