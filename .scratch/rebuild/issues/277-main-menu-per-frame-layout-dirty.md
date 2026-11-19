# 277：主菜单空闲时每帧都有人把布局写脏（SharedLogo 每帧读矩形 6–8 ms）

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：主菜单 / 共享 logo
**来源**：266 / 268（c-loader2，2026-11-19）范围外发现，见 `close-2026-11-14/c-loader2.md`。

## 现象

在诊断构建里观察到：主菜单停着不动时，`SharedLogo.svelte:268-279` 的 `readFrameInput` 每帧调 `getBoundingClientRect`，每次 6–8 ms。这说明在它之前，每帧都有代码把布局写脏了。正式构建上还没有核对。

## 待定

先在正式构建上关掉 tracing 复测，确认现象是否存在。若存在，找出每帧写脏布局的那段代码（候选：可视化、跑马灯、光标、logo 节拍动画），再决定修法。

## Comments

- 2026-11-19 leader 分诊：转为 ready-for-agent。以下为合同。

## Agent Brief

**Category:** bug
**Summary:**
1. 在正式构建上关掉 tracing 复测：主菜单停着不动时，是否每帧都有代码把布局写脏。
2. 如果属实，找出写脏的那段代码（带调用栈的 trace），在原因上修，例如只写合成器属性，或者先读后写。
3. 如果不属实，在报告里写明读数，然后关票。

能修的，补先红：主菜单空闲时每帧强制布局为 0 次，或有上限。
**Acceptance criteria:**
- [ ] 报告写明是否属实，并附读数。
- [ ] 能修的，先红改前红、改后绿（远端 ×3）；05b 系、117、223 远端全绿；`npm run check` 退出 0。
