# 48l：回放 seek 后按键计数重复累计、不回退

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：25e：回放 seek 后按键计数重复累计、不回退（官方 InputTrigger 有 forwardPlayback 方向，待核）（收尾批量开票 2026-11-13，leader roster）

## 现象

官方 InputTrigger 有 forwardPlayback 方向，报告方待核。回放 seek 后按键计数重复累计、不回退。

## 证据

- src/settings/keyCounterStore.ts:21-25：press 只 +1，没有减计数的入口；reset 只在一局重开 / 退出时调（src/screens/Gameplay.svelte:1679）。
- src/screens/Gameplay.svelte:1141-1152：handleRulesetInput 对 playing 状态下的每次按下都 press，不分前进还是回放途经。
- src/screens/gameplaySeek.ts 的 performSeek 不碰 keyCounterStore（grep 无）；前跳经 replayPlayer.advanceTo 重新喂帧，会再触发监听。
- 官方：pinned-b11b274d osu.Game/Screens/Play/HUD/InputTrigger.cs:52-68：Activate 只在 forwardPlayback 时 +1，Deactivate 在 !forwardPlayback 时 −1。

## 核实（2026-11-13，集成分支当前提交）

仍存在：seek 路径没有对计数做回退或按方向处理。没有运行验证 seek 后的具体数字。
