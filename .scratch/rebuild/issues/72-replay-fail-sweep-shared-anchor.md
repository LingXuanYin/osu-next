# 72：回放失败扫频的低通与音高斜坡不在同一个锚点上，低通偶发超前 11–14 ms

**Status:** needs-triage

**类别建议**：bug · **区域**：观看回放
**来源**：收尾批次段 c-ins3（2026-11-14，47n）实现方回报

## 现象

回放里失败时，音高斜坡（音轨频率 → 0）和低通扫频（→ 300 Hz，OutCubic）应同时起、同时走。`tests/27-2-replay-fail.spec.ts:370` 在 47n 把容差定为 3 个渲染量子之后，60 次重复里仍有 6 次超限（本机 `--gpu` 1/20，远端 2/20 + 3/20）。超限的形状都一样：低通比音高斜坡超前 11–14 ms（4–5 个渲染量子），持续约扫频的前三分之一。正常运行时的最坏偏差是 0.75–2.84 个量子。

## 证据

- 官方 pinned-b11b274d `osu.Game/Screens/Play/ReplayFailIndicator.cs:127-141`：`failTime = Clock.CurrentTime`，在同一个 `BeginAbsoluteSequence(failTime)` 里排 `TransformBindableTo(trackFreq, 0, 1000)` 和 `failLowPassFilter.CutoffTo(300, 1000, OutCubic)`，两条补间读同一个游戏时钟。
- 本仓（集成分支 a425b409）：
  - 音高走 `startReplaySweep` → `clock.rampFrequencyByGameTime`（`src/screens/gameplayFailSequence.ts:240-243`）；
  - 低通走墙钟曲线，每帧 `applyReplayLowpassWallCurve` 重排（`:288-297`）；
  - 接线在 `src/screens/Gameplay.svelte:2246-2261`。
  - `startReplaySweep` 的头注释（`:236-238`）已经记过同类现象：读 `currentTime` 与锚点之间音频时钟走过一次回调，低通一直超前（09b 实测 Δ = 8.71 ms）。
- 读数与超限前后的序列：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins3/47n/`（`remote-base20.txt`、`remote-base20b.txt`、`over-k-offsets.txt`）。
- 47n 已经把用例定在 K=3，三个拔线（m²、时间基、低通固定）在 K=3 下仍全红，所以仪器本身是对的。修完本票后，验收要包括 27-2 `:370` 本机 `--gpu` ×20 和远端 ×20 全绿。
