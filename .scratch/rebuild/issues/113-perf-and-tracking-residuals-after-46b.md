# 113：46b 之后剩下的三处每帧开销与跟随问题

**Status:** needs-triage

**类别建议**：enhancement（性能 / 观感 parity） · **区域**：结算页、游玩光标、主菜单推屏
**来源**：收尾批次段 c-perf（46b，2026-11-16）实现方回报

## 现象

1. **结算页三角纹**：`src/shell/Triangles.svelte:174` 给每个三角形挂一条无限 CSS 动画。结算页经 `src/scores/DrawableRank.svelte:44` 一共有 24 个三角形，每帧样式重算约 0.4–0.5 ms。这仍在预算内，但官方是一次批量绘制。
2. **游玩中的命中检测**：有光标提供者时，每帧仍调用 `elementFromPoint`（`src/shell/cursorDisplay.ts:232`），每次都是一次强制同步布局读取。游玩不在 46b 范围内，它占游玩帧预算多少要另量。官方 `GlobalCursorDisplay.cs:60-91` 也是每帧取，但走的是自己的输入树，没有强制布局这一项。
3. **推屏时 logo 落后一帧**（46b 之前就有）：打开设置推屏时，logo 圆心比主菜单中心晚一帧。46b 之后偏差 2.7–4.7 px，之前 6.4–8.8 px。官方是同一帧跟随（`LogoTrackingContainer.cs:83-98`）。读数在 `c-perf/46b/shots/r*/*/readings.json` 的 `tracking.push`。

## 分诊时要定

- 第 2 条：先在游玩中量出这一项的开销，再决定是否把命中检测挪进 `frameReads` 的读取段，或按指针移动节流。
- 第 3 条：推屏的位移由谁驱动、在哪一帧写入，logo 跟随又在哪一帧读。查清后把两者对齐到同一帧。

## 证据

- c-perf 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-perf.md`「范围外发现」2–4。
