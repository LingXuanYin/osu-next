# 277：主菜单空闲时每帧都有人把布局写脏（SharedLogo 每帧读矩形 6–8 ms）

**Status:** needs-triage

**类别**：bug（性能） · **区域**：主菜单 / 共享 logo
**来源**：266 / 268（c-loader2，2026-11-19）范围外发现，见 `close-2026-11-14/c-loader2.md`。

## 现象

在诊断构建里观察到：主菜单停着不动时，`SharedLogo.svelte:268-279` 的 `readFrameInput` 每帧调 `getBoundingClientRect`，每次 6–8 ms。这说明在它之前，每帧都有代码把布局写脏了。正式构建上还没有核对。

## 待定

先在正式构建上关掉 tracing 复测，确认现象是否存在。若存在，找出每帧写脏布局的那段代码（候选：可视化、跑马灯、光标、logo 节拍动画），再决定修法。
