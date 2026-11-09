# 21d：失败演出期间游戏时钟随音轨频率减速（追加票）

**Status:** done

**阻塞于**：无。**被阻塞**：27-2（回放失败指示器要用同一套机制）。**性质**：数值 parity + 观感 parity。**起因**：leader 审 27-1 时查出（2026-10-23，DEBTS **D267**）。

## 现象

官方失败演出把音轨的频率从 1 斜降到 0，游戏时钟也跟着慢下来：
- 实况：2.5 s 里物件越走越慢，最后停住。
- ~~回放：1 s 里停住。~~ **2026-10-23 订正（leader，审 21d-1 时）**：回放的扫频按游戏时钟走。时钟随频率减速之后，墙钟上是指数衰减，谱面时间逼近失败时刻后 1000 ms，不会停住。见 27 票面「27-2 开工前的裁定」第 1 条。

本仓只降了可听的音高，游戏时钟照常走。`src/engine/AudioClock.ts` 的 `rampFrequencyTo` 刻意不碰 `this.rate`，文档原话是「判定/渲染在这 2.5 秒的 fail 序列里仍按 fail 前的速率继续前进——任何音频专属效果都不应该悄悄改变判定时钟的速率」。`src/screens/Gameplay.svelte` 失败分支的注释也写着「失败演出期间时钟仍在正常流逝」。

实况失败时，物件以原速走满 2.5 s，音乐却在减速，画面与声音对不上。

## 官方（`pinned-b11b274d` / `pinned-framework-2026.629.0`，leader 已核）

- **音轨速率含频率调整**：`Track.Rate => AggregateFrequency.Value * AggregateTempo.Value`（framework `osu.Framework/Audio/Track/Track.cs:110-112`）。`TrackBass` 把聚合频率交给声道（`TrackBass.cs:373`）。
- **游戏时钟以音轨为源**，失败演出期间不停：
  - `Player.cs:991` 启动 `failAnimationContainer.Start()`；
  - 直到演出结束的回调 `onFailComplete` 才 `GameplayClockContainer.Stop()`（`:1020-1022`）。
- **实况**：`FailAnimationContainer.cs:118` `TransformBindableTo(trackFreq, 0, duration)`，`duration = 2500`（`:50`）；`:129` 把 `trackFreq` 作为 Frequency 调整挂到音轨上。
- **回放**：`ReplayFailIndicator.cs:137` 1000 ms 线性到 0；`:123` 挂到音轨上。这 1000 ms 是**游戏时钟**上的时长（2026-10-23 补，见 27 票面「27-2 开工前的裁定」第 1 条）。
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
3. 判定、HP 与计分在失败演出期间的行为与官方一致（2026-10-27 leader 订正，原句「`HasFailed` 闩锁之后 HP 不再变」不准）：
   - 闩锁之后的判定不再改 HP，也不再计分（`osu.Game/Rulesets/Scoring/HealthProcessor.cs:49-52`、`ScoreProcessor.cs:244`）；
   - 掉血不看 `HasFailed`（`DrainingHealthProcessor.cs:85-97`）。`HealthProcessor` 挂在 `FrameStableComponents` 下（`osu.Game/Screens/Play/Player.cs:466-469`），失败演出期间游戏时钟还在走，所以 HP 照常按谱面时间往下掉，直到时钟停住；
   - 端到端的夹具要让失败那一刻 HP > 0、分数 > 0（例如开 SD），否则读数全是 0，分不出闩锁有没有起作用。
4. **回归**：`tests/gameplay-pause-fail.spec.ts`、失败相关的其余 spec（开工时按 testid 列全）、`src/engine/AudioClock.test.mts`、`src/screens/gameplayFailSequence*.test.mts`；`npm run check` 退出 0。
5. **视觉循环 ≥ 3 轮**：失败演出开始后 0.5 s、1.5 s、2.5 s 各截一张，物件越来越慢、最后停住。

## 分段（2026-10-23，leader）

| 段 | 内容 | 浏览器 | 依赖 |
| --- | --- | --- | --- |
| 21d-1 | `AudioClock`：频率斜坡同时作用在谱面时间上（闭式积分、逆运算、插值层），以及暂停 / seek / play / setRate 碰到斜坡的语义；单测与拔线；文档与 `gameplayFailSequence.ts` 的注释。[brief](../lane-reports-2026-10-01/21d-evidence/21d-1-brief.md) | 不要 | 无 |
| 21d-1b | `AudioClock` 的第二种斜坡：乘数按**谱面时间**线性降到 0，墙钟上是指数衰减，给 27-2 的回放指示器用；单测与拔线（2026-10-23 加，依据见 27 票面「27-2 开工前的裁定」第 1、2 条） | 不要 | 21d-1；由 21d-1 的实现方续做 |
| 21d-2 | 实况接线（`Gameplay.svelte` 那条注释与需要的调整）、端到端（验收第 2、3 条）、回归、视觉循环 | 要 | 21d-1；46d 并进（同改 `Gameplay.svelte`）。与 27-2 由同一实现方按顺序做（27 票面「27-2 开工前的裁定」第 4 条） |

## 21d-1 审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/21d-evidence/21d-1-report.md)（实现方 haiku max 的返回文本，leader 原样落盘），证据在 [21d-1/](../lane-reports-2026-10-01/21d-evidence/21d-1/)。代码 `f667d9a`，并进集成分支 `ed51e55`。

**结论：接受。**

**leader 复核**：
- **单测**：逐文件重跑四份，通过数与报告一致：`AudioClock` 55/55（新增 14，原 41 条未改）、`clockInterpolation` 13/13、`gameplayFailSequence` 4/4、`gameplayFailSequence.replay` 19/19。
- **拔线**：在自建副本里复现 m6：`setRate` 只把可听速率设回新基准，不带乘数和剩余斜坡。2 条红，其中一条的消息是「setRate 之后可听速率仍为 0」。
- **集成态检查链**（并进 28d 与 21d-1 之后）：退出 0，单测 3977/3977。
- 读数在 `21d-1/leader/`。

**读 diff**：
- **积分**：`m0·τ + (m1−m0)·τ²/(2D)`。
- **逆运算**：解二次方程，取从 0 出发的那一支。实现用的是数值稳定形式 `τ = 2J/(m0 + √Δ)`，与求根公式代数上相同；`m1 = m0` 时退化成 `J/m0`。
- **插值层**：用同一瞬间的有效速率。
- **产品路径**：失败演出期间 `loop()` 每帧都调 `syncGameplayRate`（`Gameplay.svelte:1668`）。WU、WD、AS 下速率逐帧变化，所以 `setRate` 会在斜坡进行中被反复调用。
  - `setRate` 在当前积分上重锚，乘数和剩余时长都带过去。所以这些 mod 下失败演出照样减速，上面的 m6 拔线证明了这一点。

**接受的两项决定**：
1. 时刻在斜坡降到 0 之后永远到不了时，返回有限的 `NEVER_CONTEXT_TIME_SEC`（1e9 s）。
   - 理由：节拍器路径把返回值原样交给 `start()`，非有限值会抛错。
   - 代价：到不了的拍会留在 `#pendingMetronomeByBeat` 里，直到这一局结束。
2. `currentRate` 仍是基准速率，即判定速率，27-1 的单测锁住了这一点。
   - 需要有效速率的调用方另开访问器，21d-2 或 27-2 用到时再加。
   - 目前用到 `currentRate` 的两处，在失败演出期间都无害：
     - `InputCapture.correctedTrackTimeMs`：`playState` 不是 `playing` 时，输入不往下转发。
     - 节拍器的前瞻窗口：会多排几拍，多出来的拍拿到上面那个永不到达的时刻，不响。

**留给 21d-2**：
- 并入之后实况已经在减速：`startFailAudioSequence` 早就调用 `rampFrequencyTo`。
- 端到端（验收第 2、3 条）、`Gameplay.svelte:1654` 那条注释、视觉循环，都还没做。

**审查中查出的新问题**：回放指示器的扫频走游戏时钟，与 21d 的反馈叠加后不是墙钟线性。
- 本票「现象」与「官方」两处已就地订正。
- 机制补在 21d-1b，见 27 票面「27-2 开工前的裁定」。

## 21d-1b 审查（2026-10-23，leader）

交付：
- [首轮报告](../lane-reports-2026-10-01/21d-evidence/21d-1b-report.md)、[修复轮报告](../lane-reports-2026-10-01/21d-evidence/21d-1b-repair-report.md)，都是实现方 haiku max 的返回文本，leader 原样落盘；
- 证据在 [21d-1b/](../lane-reports-2026-10-01/21d-evidence/21d-1b/)；
- 代码 `cc7ed21`，并进集成分支 `bcb0435`。

**结论：接受。**

**读 diff**：
- 新方法 `rampFrequencyByGameTime(spanMs, fromRate?)`。斜坡记录改成两种：`wall`（21d-1）与 `game`（本段），同一时刻只有一条生效。
- 闭式与推导一致：
  - 乘数 m₀·e^(−r·τ/D′)；
  - 积分 m₀·τ·(1 − e^(−x))/x，x = r·τ/D′，用 `expm1` 写；
  - 逆运算用 `log1p` 写，渐近线之外返回 `NEVER_CONTEXT_TIME_SEC`。
- `setRate` 先用旧基准算出此刻的积分与乘数，再换基准，时间常数改成 D′/r_new。
- 21d-1 的 `wall` 斜坡行为不变：原 55 条单测照过。

**leader 复核**：
- **单测**：逐文件重跑。`AudioClock` 首轮 67/67、修复轮后 69/69；`clockInterpolation` 13/13；`gameplayFailSequence` 4/4、`gameplayFailSequence.replay` 19/19。
- **读数表**与推导一致：r = 1 时墙钟 1000、3000 ms 分别对应 632.12、950.21 ms。
- **审查中的拔线**：让 `game` 分支的乘数不随基准速率衰减（指数里去掉 r）。
  - 首轮 67 条全绿：读乘数本身的用例都在 r = 1 下，插值那条又有 0.5 ms 容差。
  - DT、HT 回放与 27-3 的用户倍速都会走到这里，所以出修复轮补两条 r = 1.5 的单测：
    - 斜坡中途 `setRate`；
    - 斜坡中途不给 `fromRate` 再起一条。
  - 修复后 leader 在新副本里复现同一根拔线，2 条红。
- **集成态检查链**：退出 0，svelte-check 1180 个文件 0 错误，单测 3991/3991。
- 读数在 `21d-1b/leader/`。

**留给 27-2**（报告第 5 节，leader 认可，并已写进 [21d-2 + 27-2 的 brief](../lane-reports-2026-10-01/27-evidence/21d-2-27-2-brief.md)）：
- **暂停**：官方回放的暂停是停游戏时钟（`ReplayPlayer.cs:190-195`），指示器挂在同一个时钟上，所以暂停时扫频也冻住，恢复后接着走。
  - 本仓 `AudioClock` 暂停时作废斜坡，所以调用方在恢复播放、`seek` 或 `play` 之后，都要按此刻的相位重新挂上斜坡：`rampFrequencyByGameTime(1000, 基准 × m(g))`，m(g) = 1 − (g − T_fail)/1000。
  - `seek` 之后缺省的起点乘数是 1，必须显式给 `fromRate`。
- **结束**：扫频在墙钟上永远不结束，「走完」只能按游戏时间定义。
  - 低通可以用 `contextTimeAtTrackTime` 把游戏时刻换成墙钟时刻来排曲线；渐近线之外它返回 `NEVER_CONTEXT_TIME_SEC`。
- **留到浏览器里核**：在进行中的 `setTargetAtTime` 上 `cancelScheduledValues`，以及同一时刻 `setValueAtTime` 接 `setTargetAtTime` 的先后顺序。归 27-2 第二阶段。

## 关票（2026-10-27，leader）

21d-2 与 27-2 由同一实现方按顺序交付，审查记在 27 票面：「27-2 第二阶段审查」「第二阶段 b 审查」「第二阶段 c 审查」「第二阶段 c 端到端审查与并入」。并进集成分支 `<pruned>`。

**验收逐条**：
1. 单测：21d-1、21d-1b 已审（见上）。
2. 端到端从真实入口：`tests/21d-2-fail-clock.spec.ts` 3/3，直接。
   - 读到前 1.25 s 墙钟里谱面时间推进约 0.94 s，2.5 s 时停住。
   - 拔线红，见 27 票面「第二阶段 b 审查」第 5 条。
3. 判定、HP 与计分在失败演出期间的行为：闩锁之后判定不改分数与计数，掉血照常。
   - 直接证据在回放路径上：`tests/27-2-replay-fail.spec.ts` 用 AC 夹具测。
   - 闩锁在 `HealthProcessor`、`ScoreProcessor` 里，实况与回放走同一份代码，所以对实况是间接证据。
4. 回归：
   - 第二阶段 19 个 spec、121 条全过；
   - 第二阶段 c 40 个 spec、196 条全过；
   - 检查链退出 0。
5. 视觉循环：0.5 s、1.5 s 两张，加上 2.45 s 第 1 轮那张，看得出物件越来越慢，最后停住。2.5 s 那张截到的是结算页，那是 D280 的事，归 21b。

**核销**：D267。
