# 21d：失败演出期间游戏时钟随音轨频率减速（追加票）

**阻塞于**：无。**被阻塞**：27-2（回放失败指示器要用同一套机制）。**性质**：数值 parity + 观感 parity。**起因**：leader 审 27-1 时查出（2026-10-23，DEBTS **D267**）。

## 现象

官方失败演出把音轨的频率从 1 斜降到 0，游戏时钟也跟着慢下来：
- 实况：2.5 s 里物件越走越慢，最后停住。
- 回放：1 s 里停住。

本仓只降了可听的音高，游戏时钟照常走。`src/engine/AudioClock.ts` 的 `rampFrequencyTo` 刻意不碰 `this.rate`，文档原话是「判定/渲染在这 2.5 秒的 fail 序列里仍按 fail 前的速率继续前进——任何音频专属效果都不应该悄悄改变判定时钟的速率」。`src/screens/Gameplay.svelte` 失败分支的注释也写着「失败演出期间时钟仍在正常流逝」。

实况失败时，物件以原速走满 2.5 s，音乐却在减速，画面与声音对不上。

## 官方（`pinned-b11b274d` / `pinned-framework-2026.629.0`，leader 已核）

- **音轨速率含频率调整**：`Track.Rate => AggregateFrequency.Value * AggregateTempo.Value`（framework `osu.Framework/Audio/Track/Track.cs:110-112`）。`TrackBass` 把聚合频率交给声道（`TrackBass.cs:373`）。
- **游戏时钟以音轨为源**，失败演出期间不停：
  - `Player.cs:991` 启动 `failAnimationContainer.Start()`；
  - 直到演出结束的回调 `onFailComplete` 才 `GameplayClockContainer.Stop()`（`:1020-1022`）。
- **实况**：`FailAnimationContainer.cs:118` `TransformBindableTo(trackFreq, 0, duration)`，`duration = 2500`（`:50`）；`:129` 把 `trackFreq` 作为 Frequency 调整挂到音轨上。
- **回放**：`ReplayFailIndicator.cs:137` 1000 ms 线性到 0；`:123` 挂到音轨上。
- **判定记录不受影响**：`GetTrueGameplayRate()` 只乘 mod 的频率与速度（`GameplayClockExtensions.cs:14-22`），判定记录的速率不含这个调整。

## 要做

1. **`AudioClock` 加「频率乘数」**：它同时作用在可听的 `playbackRate` 和墙钟到谱面时间的映射上。
   - 线性斜坡的时间积分有闭式解，不靠逐帧累加。
   - 与 `setRate`（mod 速率、27-3 的用户倍速）相乘。
   - 不改 `HitEvent.gameplayRate`：它照官方 `GetTrueGameplayRate` 只含 mod 速率。
2. **实况失败**：`startFailAudioSequence` 改用这个乘数，2.5 s 线性 1 → 0，游戏时钟随之减速到停。演出结束时照旧停住时钟。
3. **给 27-2 留好接口**：从相位 φ 处续排（27-1 的 `phaseMs`）；倒放越过 `T_fail` 时复位乘数到 1。
4. **改掉过时的说法**：`AudioClock.rampFrequencyTo` 的文档与 `Gameplay.svelte` 那条注释，注明依据是官方 `Track.Rate`。

## 验收

1. **单测**：乘数斜坡期间谱面时间的推进等于乘数对墙钟的积分。整段 1 → 0 的斜坡上，谱面时间推进 `duration × rate / 2`，中途各点也按闭式解核对。拔线（只改可听速率、不改时间映射）必须红。
2. 🔴 **端到端从真实入口**：导入谱面 → 游玩到失败，在失败演出期间读谱面时间与墙钟。
   - 前 1.25 s 墙钟里，谱面时间推进约 `1.25 × (1 − 1.25 / 5) = 0.94` s，按本次实测帧间隔定容差；
   - 2.5 s 时谱面时间停住；
   - 拔线必须红。
3. 判定、HP 与计分在失败演出期间的行为不变：官方 `HasFailed` 闩锁之后 HP 不再变。
4. **回归**：`tests/gameplay-pause-fail.spec.ts`、失败相关的其余 spec（开工时按 testid 列全）、`src/engine/AudioClock.test.mts`、`src/screens/gameplayFailSequence*.test.mts`；`npm run check` 退出 0。
5. **视觉循环 ≥ 3 轮**：失败演出开始后 0.5 s、1.5 s、2.5 s 各截一张，物件越来越慢、最后停住。

## 分段（2026-10-23，leader）

| 段 | 内容 | 浏览器 | 依赖 |
| --- | --- | --- | --- |
| 21d-1 | `AudioClock`：频率斜坡同时作用在谱面时间上（闭式积分、逆运算、插值层），以及暂停 / seek / play / setRate 碰到斜坡的语义；单测与拔线；文档与 `gameplayFailSequence.ts` 的注释。[brief](../lane-reports-2026-10-01/21d-evidence/21d-1-brief.md) | 不要 | 无 |
| 21d-2 | 实况接线（`Gameplay.svelte` 那条注释与需要的调整）、端到端（验收第 2、3 条）、回归、视觉循环 | 要 | 21d-1；46d 并进（同改 `Gameplay.svelte`） |
