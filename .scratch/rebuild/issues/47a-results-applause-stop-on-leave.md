# 47a：结算掌声在离开结算页后仍会响完

**Status:** needs-triage

**类别建议**：bug · **区域**：结算
**来源**：44 段 D 报：结算掌声离开结算页后仍会响完（hub.play 不返回句柄）→ needs-triage；44：结算掌声在离开结算页后仍会响完（uiSounds.play 不返回句柄，官方离开屏幕即停）（段 D 报）；收尾批量开票 2026-11-13，leader roster

## 现象

44 段 D（ebab6883）接了结算掌声。`uiSounds.play` 不返回句柄，掌声一旦触发，离开结算页时没法停；官方离开屏幕即停。44 号票仍是 ready-for-agent，票面 E7 只写「只在入场时间线播放时出声」，没写离开即停。

## 证据

- src/audio/ui/uiSounds.ts:42 `play(request): void`，无返回值；同文件 `startLoop`（:71 起）返回 `UiLoopVoice`，一次性音没有对应句柄。
- src/screens/results/AccuracyCircle.svelte:81 `uiSounds.play({ ... tag: 'results-${cue.kind}' })` 触发掌声；:84-86 卸载只 `cancelAnimationFrame(frame)`，阻止后续 cue，不停已经起播的掌声。
- tests/44d-ui-sounds-play.spec.ts 没有离开结算页时停声的断言（该文件只在暂停菜单循环处有 loopStop 断言）。
- 官方：ResultsScreen.cs:265-266 掌声只在结算页仍是当前屏时才播（本仓 AccuracyCircle.svelte 注释所引）。

## 核实（2026-11-13，集成分支当前提交）

present：仍存在。掌声是 `play` 的一次性音，卸载路径只取消尚未触发的 cue，已起播的会响完。
