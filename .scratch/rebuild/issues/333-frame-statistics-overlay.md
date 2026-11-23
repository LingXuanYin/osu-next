# 333：Ctrl+F11 帧统计图（照官方 FrameStatisticsDisplay）

**Status:** done

**类别**：feature（官方 parity、诊断） · **区域**：游玩屏 / 全局叠层
**来源**：2026-11-23。所有者反馈输入手感有 10 ms 级的变动，并问官方有没有针对这类问题的观测指标。所有者的显示器约 143 Hz。第一版探针报的「7.43% 的帧占两个刷新周期」后来查实是探针的测量假象（同一份数据里全部帧的 p99 只有 7.1 ms），不能当作掉帧的证据。本仓现有的 FPS 表（`src/settings/FpsMeter.svelte`）只显示平均帧率，看不到单帧耗时，这张票补的是这个观测能力。

## 官方

- `osu.Framework/Input/FrameworkActionContainer.cs:18`：`Ctrl+F11` 触发 `CycleFrameStatistics`，在关闭、Minimal、Full 之间循环。
- `osu.Framework/Graphics/Performance/FrameStatisticsDisplay.cs`：按线程画帧耗时图，按 `PerformanceCollectionType` 分色，带 GC 标记和图例。
- `osu.Game/Graphics/UserInterface/FPSCounter.cs:35`：帧耗时超过 `spike_time_ms = 20` 时标记尖峰；`FPSCounterTooltip.cs:77-85` 显示各线程的帧率和当前帧耗时。

## Agent Brief（2026-11-23 leader）

1. `Ctrl+F11` 在关闭、Minimal、Full 之间循环，全局可用，游玩中也能开。默认关闭，关闭时不产生任何采样开销。
2. 浏览器没有官方的多线程，分段按主线程一帧实际做的事划分：判定推进、HUD / DOM、Pixi 绘制提交、帧内其余时间。每帧一根柱，按分段分色，画出当前刷新周期的预算线，超预算的帧醒目标出。
3. Minimal 只显示滚动的帧耗时柱和预算线；Full 再加图例、最近若干秒的 p50 / p95 / p99、超预算帧占比。
4. GC：浏览器没有事件。Chromium 上可用 `performance.memory.usedJSHeapSize` 的回落近似标记，并在图例里写明是近似；别的浏览器不显示这一项。
5. 叠层自身不能造成长帧：采样用预分配的环形缓冲，绘制走单独的小 canvas 2D，不触发页面布局，不产生每帧 DOM 变动。
6. 不改判定、计分和时钟。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：分段按浏览器主线程划分，不是官方的 Update / Draw / Audio / Input 线程；GC 标记是近似。

**Acceptance criteria:**
- [ ] `Ctrl+F11` 三态循环，游玩中和菜单里都能用，不和现有快捷键冲突。
- [ ] 人为注入一帧 20 ms 的忙等，图上出现对应的超预算柱，分段归到注入的那一段（e2e）。
- [ ] 关闭时无采样开销；打开时自身每帧成本低于 0.3 ms（给读数）。
- [ ] 截图三轮，并且亲眼看过；impeccable。
- [ ] 回归：游玩屏帧循环、HUD、快捷键相关 spec。
- [ ] 327 改动 `Gameplay.svelte`，等它合入后再开工。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `c86d7250e`。check 绿；远端 c-stats333-gate-2 共 15 个 spec 98 过。审查六条已落实：掉帧按 rAF 间隔超过 1.5 倍周期算，与脚本超周期分开显示；打开时自身成本远端约 0.18 ms。叠层位置照官方在右上角。
