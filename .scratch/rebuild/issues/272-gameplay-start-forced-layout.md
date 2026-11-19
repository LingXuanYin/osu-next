# 272：游玩起步时每帧强制排版（Gameplay 舞台每帧取矩形、按键计数器首挂读动画）

**Status:** done

**类别**：bug（性能） · **区域**：游玩起步
**来源**：261（c-sslayout，2026-11-19）范围外发现，见 `close-2026-11-14/c-sslayout.md`。

## 现象

1. `src/screens/Gameplay.svelte:3127` 每帧都无条件调用 `stageEl.getBoundingClientRect()`，起播时每帧都强制一次排版，本机 30–72 ms。这是复查 D-N2 那帧长帧的主体。这个矩形只在恢复门出现时用得上；官方也只在恢复门弹出时取一次位置（`OsuResumeOverlay.cs:68-83`）。
2. `src/settings/keyCounterFade.ts:42` 首挂时调用 `getAnimations()` 和 `getComputedStyle`，强制排版 20–44 ms。官方 `KeyCounterDisplay.cs:70-80` 从自己记着的 Alpha 开始淡，不需要读。

## Agent Brief

**Category:** bug
**Summary:**
1. 只在恢复门出现时取一次舞台矩形，舞台尺寸变化时再更新（可以用 ResizeObserver）。恢复门的位置判据不变。
2. 按键计数器淡入淡出的起点改从自己记录的透明度状态取，照官方；255 的 100 ms 淡入淡出判据不变。

先红：起播窗口内强制样式与布局的总时长上限，判据依据改前读数。量的时候要关 tracing（见 `tools/local/README.md`）。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3，或本机 `--gpu` 成对）。
- [ ] 255、257、恢复门相关 spec（`git grep -l resume tests/`）、243、247、16b 系远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `60df9458`。报告 close-2026-11-14/c-gpstart.md。两处读取已去掉：先红改前远端 ×3 红、改后 ×3 绿，回归 157 passed。起步长帧里强制排版的总耗时没有下降，是因为排版成本落到了后面的读取上：cursorDisplay 每帧 elementFromPoint，另开 274；loader-logo / shared-logo-layer 的读取归 266 / 268。
