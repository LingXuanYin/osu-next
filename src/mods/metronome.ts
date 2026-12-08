// 24b 号票：Muted（MU）节拍器——纯计算部分。逐字对照
// `osu.Game/Rulesets/Mods/MetronomeBeat.cs` + 其基类 `osu.Game/Graphics/Containers/
// BeatSyncedContainer.cs`（`pinned-b11b274d`，已 `git show` 核对）：
//   - `Divisor = 1`（`BeatSyncedContainer` 字段——每个节拍触发一次，不细分）。`MinimumBeatLength`
//     未被 `MetronomeBeat` 设置，取基类缺省：旧钉点是 0（`while (beatLength < MinimumBeatLength) beatLength *= 2`
//     恒不生效），自 ppy/osu PR 38997 起是 50 ms（`latest-20261126:BeatSyncedContainer.cs:72,130-131`），
//     所以拍长低于 50 ms 时翻倍，拍号、拍点、距下一拍的时间都按翻倍后的步长算（`shell/beatSync.ts` 的
//     `effectiveBeatLength`）。门槛「第一个物件前一小节」与前瞻不受影响，仍读计时点原拍长（`MetronomeBeat.OnNewBeat`
//     读的是 `timingPoint.BeatLength`）。
//   - `beatIndex = (int)((currentTrackTime - TimingPoint.Time) / beatLength) - (OmitFirstBarLine ? 1 : 0)`，
//     `currentTrackTime < TimingPoint.Time` 时再 `beatIndex--`（`BeatSyncedContainer.cs:130-134`）——
//     `(int)` 是向零截断，不是向下取整，与负数时间下的取整方向有关，故本模块用 `Math.trunc`
//     不用 `Math.floor`。
//   - `TimeSinceLastBeat = beatLength - ((TimingPoint.Time - currentTrackTime) % beatLength 归一化到正)`
//     （`:135-139`）；`MetronomeBeat` 的 `AllowMistimedEventFiring = false`，只有
//     `Math.Abs(TimeSinceLastBeat) < MISTIMED_ALLOWANCE`（`:49` 恒为 16ms）时才真正触发
//     `OnNewBeat`——这条门槛的实际作用是"seek 跳变导致 beatIndex 跨越一大截"时不补放一串节拍音，
//     只有真正贴着拍点边界的那一帧才响。
//   - `OnNewBeat`："play metronome from one measure before the first object"：
//     `if (BeatSyncSource.Clock.CurrentTime < firstHitTime - timingPoint.BeatLength * timeSignature) return;`
//   - `sample.Frequency.Value = beatIndex % timeSignature == 0 ? 1 : 0.5f;`——小节第一拍（downbeat）
//     原音高，其余拍半音高（低八度）。
//
// 官方 `sample` 是 `PausableSkinnableSound(new SampleInfo("Gameplay/catch-banana"))`——
// **这个采样名指向 `ppy.osu.Game.Resources`，永不可抄**（CLAUDE.md 素材版权判据）；本票的点击音
// 由 `mutedMetronomeClick.ts` 自绘合成，与官方是完全不同的音色，只共享"什么时候响、响多响"两条
// 纯计算规则。
//
// 本模块只算"这一帧是否应该触发一次节拍、触发的是不是 downbeat"，不持有任何定时器/音频状态——
// 调用方（`Gameplay.svelte`）每帧用当前谱面时间调用一次 `advanceMetronome`，`state` 就地更新。
//
// ## 24d 号票修复轮 1：前瞻调度
//
// `AudioClock` 帧间插值（见 `src/engine/clockInterpolation.ts`）已经把源时钟量化造成的漏拍降了
// 一个数量级（`.tmp/24d-report.md` §3），但云端复测仍能观察到零星漏拍——追查发现是一个独立于
// 时钟精度的架构因素：官方 `BeatSyncedContainer.Update()` 挂在游戏的 Update 线程上，默认
// `FrameSync.Limit2x`（`pinned-framework-2026.629.0:osu.Framework/Configuration/
// FrameworkConfigManager.cs:42`）下 `GameHost.updateFrameSyncMode()`
// （`osu.Framework/Platform/GameHost.cs` 约 1337-1355 行）把 Update 线程限到刷新率的 **4 倍**
// （`int updateLimiter = drawLimiter * 2` 先取 refreshRate*2，`case FrameSync.Limit2x:
// updateLimiter *= 2` 再翻一次；`maximum_sane_fps = GameThread.DEFAULT_ACTIVE_HZ = 1000` 不夹
// 这个值）——60Hz 屏上是 240Hz ≈ 4.17ms 一次，远高于本仓渲染主循环依赖的
// `requestAnimationFrame`（60Hz ≈ 16.7ms 一次）。`MISTIMED_ALLOWANCE=16ms` 在官方那端几乎每次
// 都能被至少一次 Update 命中；本仓的 rAF 节奏与这个窗口同量级，即使时钟读数完全平滑，也天然有
// 少量拍会被两次 rAF 之间的间隙跨过去——这与时钟精度无关，是"判定发生的频率"本身不够高。
//
// 修法：不再被动等下一帧凑巧落进 `[0, MISTIMED_ALLOWANCE)` 窗口，而是每帧检查"下一个拍点边界
// 是否已经近在咫尺"，一旦发现就直接返回**这一拍自己的谱面时刻**（`MetronomeBeatEvent.
// boundaryTrackTimeMs`）——不区分"反应式命中"与"前瞻排定"，两种情形统一返回同一个字段。调用方
// （`Gameplay.svelte`）统一用 `AudioClock.contextTimeAtTrackTime(boundaryTrackTimeMs)` 把这个
// 谱面时刻换算成精确的 `AudioContext.currentTime`，再交给 `SamplePlayer.playMetronomeClick` 用
// `AudioBufferSourceNode.start(when)` 排定——这个换算天然处理两种情形：算出来的 `when` 已经落在
// 过去（反应式：这一拍已经追上，`|TimeSinceLastBeat|<16ms`）时，Web Audio 规范对 `start(when<=
// now)` 就是"立即播放"；算出来的 `when` 在未来（前瞻）时精确排定——不需要在本模块内部区分这两种
// 情形该怎么调度，调度动作完全交给 `AudioClock`/`SamplePlayer`，本模块只负责"这一拍在谱面时间轴
// 上的哪个点"。
//
// **前瞻窗口用谱面时间度量，观测部分不需要显式传入 `rate`**（24f 起，窗口的下限部分按此刻速率换算，见下面「24f 号票」一节；leader 修复轮 1 第二次裁定——上一版用
// 固定的真实时间常量 `LOOKAHEAD_MS` 换算 `delaySec` 需要调用方显式传 `rate`，且用
// "此刻 ctx.currentTime + delaySec" 排定会被 headless 环境里 `ctx.currentTime` 本身约 20ms 的
// 量化步长拖累，最多把拍点排早 20ms——两个问题的根都在"用实时时钟做加法"这一步）：本模块转而
// 观测"最近几帧里，调用方传入的 `timeMs`（谱面时间）平均每帧前进多少"（`recentFrameDeltaMs`，
// 定长 3 的环形缓冲，取最近 3 帧里最大的一个步长，抵御偶发单帧抖动），乘 2（沿用官方
// `InterpolatingFramedClock.AllowableErrorMilliseconds` 的"2 帧"量级，`InterpolatingFramedClock.
// cs:22`：`1000.0/60*2`，只是这里的"1 帧"用谱面时间自己的步长而不是固定的 16.7ms）作为前瞻窗口。
// 谱面时间的步长本身已经隐含了速率（2x 速率下一帧谱面时间前进约 33ms，不需要另外乘 rate 才能
// 反映出来）——`Gameplay.svelte` 每帧调用一次本函数，"最近几帧的步长"就是最新鲜的真实速率样本，
// 变速/掉帧都会被自动吸收进下一次估计，不需要调用方显式传参。
//
// 24d 号票修复轮 3b（leader 裁定，回应"逐帧重排"这条路径本身正是截断竞态/AS 晚到解码双响这两个
// 缺陷的来源）：前瞻分支曾经改成"只排一次"，修复轮 4（核实第 3 轮，leader 裁定修法 B）已撤销这个
// 门槛——见上面"暂停恰好落在已排未响窗口内"一节，那道门槛与 SamplePlayer.#pendingMetronomeByBeat
// 是两份可能失步的状态，会让暂停恰好撞上的那一拍恢复后永远不响。真正的时间轴不连续跳变（暂停/
// seek/重开/退出/关 MU）仍然通过 SamplePlayer.stopAllLoops() 取消掉那一声还没响的排定，这条路径
// 不变；"同一拍只建一个 source"现在完全由 SamplePlayer 的 has(beatKey) 保证。
//
// **误差上界推导**（修复轮 4 核实第 3 轮改正：原推导的 W 与 AS 单次跳变数字都算错了，此处是改正
// 后的版本；下面这段分析仍然成立——不管前瞻分支重排几次，从"某一帧算出 contextTimeSec 并交给
// SamplePlayer"到"这一拍真正发声"之间的真实时间窗 W 是多少，决定了这段时间内速率漂移能造成多大
// 误差，与是否重排无关，因为 SamplePlayer 一旦建了 source，用的就是建它那一刻的 contextTimeSec，
// 后续帧的重复调用只会被 has(beatKey) 挡掉，不会更新已经建好的排定）：
//
// W 是多少？`msUntilNextBoundary <= lookaheadMs + outputLatencyMs × rate` 是触发阈值（听到的时间轴，谱面 ms），
// 真正排定的目标 `contextTimeAtTrackTime()` 算的是到达时间轴——下面「前瞻」一节的推导（D352）
// 证明两条时间轴的差正好是 `outputLatencyMs` 个真实毫秒（不随速率变），代入阈值可得触发那一刻的真实物理提前量
// = `msUntilNextBoundary/rate − outputLatencyMs = lookaheadMs/rate`——**outputLatencyMs 在这一步
// 代数消掉了**，它只是"听到时间→到达时间"的换算量，不会让排定到发声之间的真实时间变长。所以
// W ≈ lookaheadMs/rate ≈ 2 × 一帧真实耗时 ≈ **33ms**（60fps，16.7ms/帧），不是"典型两帧窗口
// 65ms"——核实方 P-late 实测排定提前量中位数 19-28ms，与 33ms 量级吻合，不是 65ms。单次掉帧
// （FRAME_DELTA_HISTORY 取最近 3 帧最大值，一帧因 GC 卡到 50ms）会让 W 短暂放大到约 100ms——这是
// 既有前瞻架构的固有特性（修复轮 1 就有），不是本轮修复引入的新问题。下面用 W≈33ms 作主口径，
// W≈100ms 作"单次掉帧"的对照口径。
//
// 速率在这 W ms 内如果发生变化 Δr，排定时按旧速率算出的 contextTimeSec 与"真正应该在哪个时刻
// 响"之间就会产生误差——一阶近似：误差 ≈（排定时剩余的谱面距离，约等于 W）× Δr（W 内的速率
// 净变化量），R≈1 时单位直接是 ms。
//
//   - WU/WD（timeRamp.ts，applyTimeRampRate 线性斜坡）：默认参数（InitialRate 1→FinalRate 1.5，
//     斜坡横跨 0.75×谱面时长）下，Δr(33ms) 在正常时长（数十秒级）谱面上是 0.0001 量级，误差
//     远小于 0.1ms。斜坡时长趋近于 0（Math.max(1, ...) 地板保护的退化谱面，例如首尾物件间隔
//     <2ms）时，正确公式是 W×(1−r0/r1)（不是"跑满整个量程"——斜坡在极短时间内从 r0=1 线性推到
//     r1=1.5，W 窗口内 rate 从 r0 到 r1 单调变化，误差按"排定时假设 rate 恒为 r0、实际提前跑到
//     r1"的路程差算，不是二者绝对值之差）≈ 33×(1−1/1.5) ≈ **11ms**——这是 timeRamp.ts 早就标注
//     的"已知简化点"（Math.max(1, finalRateTime - beginRampTime) 地板），round 1/2/3 任何版本在
//     这种退化谱面上都已经有类似量级的误差，不是本轮引入，本轮不修。
//   - AS（adaptiveSpeedRate.ts）：官方 `ModAdaptiveSpeed.cs:68-71` 对"单次命中造成的速率变化"
//     本身就有夹紧——`min/max_allowable_rate_change = 0.9/1.11`（注释"prevents sudden jolts
//     caused by a badly-timed hit"），`pushHitResult()` 入队新值 = clamp(relativeRateChange ×
//     speedChange, 0.4, 2.5)、`getRelativeRateChange()` 算 relativeRateChange 时先夹到
//     [0.9, 1.11]——**不是**"队列一格从 0.4 跳到 2.5"这种极端（那是上一版推导的错误：把"8 格
//     队列的边界值"误当成"单次命中能移动的幅度"，实际单次命中被 0.9-1.11 这层乘法夹紧卡得很紧）。
//     核实方直接 import 生产 `adaptiveSpeedRate.ts`、跑 4000 组偏向连续加/减速的命中序列（间隔
//     1-30 帧）实测：单次判定让 targetRate 的相对跳变最大约 **0.0447**（不是 0.2625）。
//     **上面"误差 ≈ W×Δr"这条一阶公式对 AS 不能直接套**——那条公式假设 W 窗口内速率按 Δr 线性
//     变化到底（WU/WD 的线性斜坡确实如此），但 AS 真正驱动听感/排定的是 `SpeedChange`（不是
//     `targetRate` 本身），`SpeedChange` 每帧只按 `DampContinuously(halfTime=50ms)` 向新
//     `targetRate` 指数阻尼趋近，不是瞬间跳变——单次命中让 `targetRate` 跳变 Δr 之后，`SpeedChange`
//     在 W 窗口内只追出这次跳变的一部分，真实的排定误差是"假设速率恒定"与"`SpeedChange` 实际阻尼
//     曲线"这两条曲线在 [0,W] 上的差值积分，比 W×Δr 这个线性上界更小（W=33/100ms 代入线性上界
//     分别是 33×0.0447≈1.48ms、100×0.0447≈4.47ms——这两个数**不是**下面两个最终值，只是没考虑
//     阻尼、偏保守的上界）。**W=33ms 时误差 ≈ 0.28ms；单次掉帧 W=100ms 时误差 ≈ 3.83ms**——这两个
//     数来自把上述阻尼积分代入数值计算（对 [0,W] 按阻尼曲线数值求积分，不是手工闭式解），两者都
//     远小于线性上界、更远小于 MISTIMED_ALLOWANCE=16ms，端到端 P-late-as（AS 从 1.0 持续推到
//     1.75，60 拍）实测最大误差仅 0.0009ms，与理论上界方向一致（理论给的是保守上界，实测更小）。
//     不存在"超过 16ms"的风险，上一版写的 10.1ms/19.7ms 与"超过 MISTIMED_ALLOWANCE"的结论都是
//     错的，已删除。
//
// 已排定但尚未真正响的这一声，在时间轴发生不连续跳变（暂停/进入失败演出/seek/重开）时必须被取消，
// 否则会在游戏已经不是"正常播放"的状态下凭空响一声——这一半在 `src/audio/SamplePlayer.ts` 的
// `stopAllLoops()` 里实现（该方法已经是这些转场点唯一汇合的收口方法，见其文档注释），本模块自己
// 不持有任何音频对象，只通过 `MetronomeBeatEvent.boundaryTrackTimeMs` 告知调用方"这一拍在谱面
// 时间轴上的哪个点"。
//
// ## 24f 号票：前瞻窗口下限
//
// 上面的前瞻窗口只来自"最近 3 帧里最大的谱面步长 × 2"，有两处缺口，都让一拍被永久丢掉
// （诊断见 `.scratch/rebuild/lane-reports-2026-10-01/diag/timing-report.md` 的 24f 一节）：
//   1. 开局 / 重开：`recentFrameDeltaMs` 为空，窗口恒为 0，一拍都排不了。开局头几次调用之间的
//      墙钟间隔：诊断记录 79-94ms，24f 第 2 阶段在空闲机器上实测 37-78ms（见下「数据」），两者都没有归因到具体
//      工作。夹在其间的那一拍到下一次调用时已经迟到超过 16ms，被标记成"已处理"但不发事件。诊断记录 30/30 次开局触发。
//   2. 稳态：窗口只有 2 帧宽，一次比它更长的主线程停顿同样会让一拍落进两次调用之间的空当。
//
// 官方 `AllowMistimedEventFiring = false`（`MetronomeBeat.cs:24`、`BeatSyncedContainer.cs:147`）
// 对迟到超过 16ms 的拍同样直接跳过，所以修法不是"迟到也补发"，而是让这一拍在停顿开始之前就被
// 排进 Web Audio（`start(when)` 由音频线程准点执行，主线程停多久都不影响）——给前瞻窗口一个下限。
//
// **下限的判据**。设相邻两次调用的墙钟间隔为 g，谱面速率为 r（谱面 ms / 真实 ms），窗口
// W = 前瞻 + `outputLatencyMs × rate`（下面前瞻分支的触发阈值，谱面 ms）。夹在两次调用之间、边界在第 1 次调用时
// 距离为 d（听到的时间轴上的谱面 ms）的一拍：
//   - 第 1 次调用把它排进去 ⇔ d ≤ W；
//   - 否则两次调用之间谱面时间前进 r·g，第 2 次调用时它已经过去 r·g − d；反应式分支只接受 < 16ms。
// 所以丢拍 ⇔ d > W 且 r·g − d ≥ 16，最坏的 d 恰好略大于 W，丢拍可能 ⇔ r·g ≥ W + 16。
// 反过来，要让 g 不超过 `DESIGN_FRAME_GAP_MS` 的任何一次停顿都不丢拍：
//     W ≥ r·DESIGN_FRAME_GAP_MS − 16
// `outputLatencyMs` 在某些浏览器里读不到（`AudioClock.ts` 的回退链最后是 0），按 0 算（偏保守），
// 所以前瞻（窗口里观测步长的那一部分）的下限是 `lookaheadFloorMs(r) = r·DESIGN_FRAME_GAP_MS − 16`。
//
// **r 取此刻的播放速率**，由调用方传入（`advanceMetronome` 的必填参数 `rate`，值来自 `AudioClock.currentRate`）：
// 固定取参考速率 1.5 会在 1.0x 把排定提前量放大到约 164ms，在 2.0x 只覆盖 0.75 倍的设计间隔。
// 这不违背上面「前瞻窗口用谱面时间度量、不传 rate」：那条针对的是用 `ctx.currentTime` 做加法去排定拍点
// （量化误差）；这里的 rate 只用来给窗口定大小，排定仍然走 `AudioClock.contextTimeAtTrackTime()`，
// 观测步长那一半（`recentFrameDeltaMs × 2`）依旧是谱面时间、不依赖 rate。
//
// **数据**（`DESIGN_FRAME_GAP_MS = 130` 的依据）。本机 Windows 11，Chromium 149，`--gpu` = ANGLE / Direct3D11 /
// NVIDIA RTX 4060 Laptop（硬件渲染，不是 SwiftShader），真实游玩主循环相邻两次调用（`ruleset.lastDeliveryKeyMs`
// 变化的那些帧）的墙钟间隔，24 个物件的夹具、MU 开启：
//   - 空闲：48 次开局（18 次冷启动 + 30 次暖启动）共 13948 个间隔，P50 31.2ms，P99 32.1ms，P99.9 61.9ms，
//     最大 77.7ms（出现在开局第 1→2 次调用之间；该处 n=48，P50 47.2ms，P90 56.8ms）；稳态（开局 12 个间隔之后）
//     n=13372，P99.9 37.1ms，最大 62.8ms。
//   - 注入停顿负载（`tests/helpers/stallInjection.ts`，每 250-700ms 一次 30-90ms 的主线程忙等，即 24d 稳定性复跑
//     用的负载）：12 次开局共 3454 个间隔，P99.9 110.6ms，最大 115.6ms。
//   - 诊断（`timing-report.md`）在全量门禁负载下记录的稳态单帧最大 128ms、开局第 1→2 次调用间隔 79.5-94ms（本次
//     空闲实测的开局间隔最大 77.7ms，没有复现 79ms 以上）。
//   - 之后在同一台机器上、用工作树（含他票未提交的改动）重新构建后复测：未改动的基线 21 次开局，开局第 1→2 次
//     调用间隔 P50 35.3ms、最大 38.7ms；终版 48 次开局，P50 37.9ms、最大 50.8ms，稳态最大 63.0ms。开局间隔的分布
//     随构建与机器状态变化（首轮 37-78ms，重建后 34-51ms，门禁负载下诊断 79-94ms），所以 130 不取空闲实测的上沿，
//     取各条件下见过的最大值之上。
// 取 130ms：不低于上面任何一个条件下见过的最大间隔（115.6ms 与诊断的 128ms）。1.0x 下限 114ms，1.5x 下限 179ms，
// 0.75x 下限 81.5ms，2.0x 下限 244ms；换回真实时间，下限给出的提前量恒为 130 − 16/r ms（1.0x 为 114ms）。
// 原始数据与分位数见 `.scratch/rebuild/lane-reports-2026-10-01/24f-evidence/phase2-frame-gaps-*`。
//
// 这个下限同时是"重开 / 恢复 / 首帧"的保证：这些时刻 `estimatedLookaheadMs` 的历史要么为空要么
// 过时，下限不依赖历史。
//
// ## 115 号票：两道官方门槛按「点击发声的时刻」判
//
// 官方两道门槛判的都是点击发声那一刻：`AllowMistimedEventFiring = false` 跳过离自己那一拍超过 MISTIMED_ALLOWANCE 才响的点击
// （`BeatSyncedContainer.cs` 该字段的文档；`Update()` 里的注释：「sometimes used for sound triggers ... avoid firing it if too far away from the beat」），
// 「从第一个物件前一整小节开始播」判的是 `OnNewBeat` 里的 `BeatSyncSource.Clock.CurrentTime`。官方的点击与主音轨走同一条 BASS 输出管线，
// 时钟读数就是送进输出的那一刻。本仓的 `timeMs` 是听到的时间（`AudioClock` 已减输出延迟），点击与主音轨对齐的是到达时间轴
// （`contextTimeAtTrackTime`，比听到的时间早 `outputLatencyMs × rate` 个谱面 ms）。所以两道门槛都在到达时间轴上判（`advanceMetronome` 的 `eventFor`）：
//   - 反应式分支此刻才排的点击立即起播，比拍点晚 `听到的 sinceLastBeat + outputLatencyMs × rate`。此前只用前一项和 16 比，
//     输出延迟 32ms 时晚 32–48ms 的点击照样发出。
//   - 门槛此前按这一帧听到的时刻整帧返回 null，门槛那一拍（第一个物件落在拍上时就在拍上）的前瞻排定也被挡掉，只剩反应式分支，
//     而反应式分支必然晚 ≥ 输出延迟。现在按每一拍判：前瞻排定的点击在自己的拍点上响，拍点不早于门槛就排。
// 后果：起播时刻正好落在一拍上（24d / 24f 误差用例的夹具：第一个物件 500，起播与门槛都在 −1500）时，这一拍的到达时刻在
// `clock.play()` 之前 `outputLatencyMs` 就已经过去，准点排不进去（读数从起播值开始走是官方 `Reset(StartTime)` 的语义，不动它）；
// 输出延迟 ≥ 16ms 时它晚 ≥ 16ms，按官方语义不响。此前它响不响取决于起播后第一帧来得多快（115 票）。

import type { TimingControlPoint } from '../beatmap/controlPoints.ts'
import { effectiveBeatLength } from '../shell/beatSync.ts'

/** `BeatSyncedContainer.MISTIMED_ALLOWANCE`（`:49`）。 */
const MISTIMED_ALLOWANCE_MS = 16

/** 前瞻窗口的环形缓冲长度——"最近几帧"取 3，见文件头注释「24d 号票修复轮 1」一节。 */
const FRAME_DELTA_HISTORY = 3

/** 前瞻窗口 = 最近几帧里最大的谱面时间步长 × 这个倍数——沿用官方
 *  `InterpolatingFramedClock.AllowableErrorMilliseconds` 的"2 帧"量级（`InterpolatingFramedClock.
 *  cs:22`：`1000.0/60*2`）。见文件头注释。 */
const LOOKAHEAD_FRAME_MULTIPLIER = 2

/** 24f：设计要扛住的相邻两次 `advanceMetronome` 调用的最大**墙钟**间隔（ms）。取值依据与数据见文件头
 *  「24f 号票」一节；它是墙钟量，换算成谱面时间要乘当前速率（`lookaheadFloorMs`）。 */
export const DESIGN_FRAME_GAP_MS = 130

/** 24f：前瞻窗口下限（谱面 ms）= `rate × DESIGN_FRAME_GAP_MS − MISTIMED_ALLOWANCE_MS`（判据见文件头）。
 *  `rate` 是此刻的播放速率（谱面 ms / 真实 ms）。`outputLatencyMs × rate` 另在触发阈值里加（`W = 前瞻 + outputLatencyMs × rate`），
 *  所以这里按 0 算，偏保守。速率不是有限正数（不应出现：`AudioClock.play/setRate` 都要求调用方给出）时没有
 *  可信的换算，返回 0——退回到只靠观测步长的窗口，而不是返回 NaN/Infinity 让每一帧都触发。
 *  导出供单测与端到端按同一个公式推几何，不要在别处再抄一份。 */
export function lookaheadFloorMs(rate: number): number {
  if (!(Number.isFinite(rate) && rate > 0)) return 0
  return Math.max(0, rate * DESIGN_FRAME_GAP_MS - MISTIMED_ALLOWANCE_MS)
}

/** 触发阈值里输出延迟的那一项（谱面 ms）：`outputLatencyMs`（真实 ms）× 此刻的速率（D352，推导见 `advanceMetronome` 的「前瞻」一节）。
 *  速率不是有限正数时没有可信的换算，按 0 算（偏保守，与 `lookaheadFloorMs` 一致）：不让 NaN 进比较——`msUntilNextBoundary > NaN` 恒为假，
 *  会让每一帧都排。 */
function outputLatencyWindowMs(outputLatencyMs: number, rate: number): number {
  if (!(Number.isFinite(rate) && rate > 0)) return 0
  return outputLatencyMs * rate
}

export interface MetronomeState {
  /** 上一次已经"处理过"（立即触发，或前瞻调度到期后确认过）的 `(timingPoint.time, beatIndex)`
   *  复合键——只用来判断"这一帧的 beatIndex 是不是一个新拍"，避免同一拍内多帧重复触发。
   *  `null` 表示本局还没响过任何一拍。 */
  lastFiredKey: string | null
  /** 这一拍已经进入过前瞻窗口的下一拍键——只用来防止真正到达自己的官方窗口时反应式分支重复
   *  触发（不双响）。24d 号票修复轮 3b 曾经让它兼管"前瞻分支对同一拍的重复排定"，修复轮 4
   *  （核实第 3 轮，leader 裁定修法 B）撤销那个额外职责——见文件头注释"暂停恰好落在已排未响
   *  窗口内"一节：这份状态一旦与 `SamplePlayer.#pendingMetronomeByBeat` 失步（`stopAllLoops()`
   *  清了后者、没清这里），会让这一拍永远排不回来。"同一拍只建一个 source"现在完全由
   *  `SamplePlayer` 的 `#pendingMetronomeByBeat.has(beatKey)` 保证，这个字段回到只做它最初那一
   *  件事。 */
  scheduledKey: string | null
  /** 上一次调用 `advanceMetronome` 时的 `timeMs`（谱面时间）——`null` 表示还没有可参照的上一帧
   *  （本局第一次调用）。 */
  lastCallTimeMs: number | null
  /** 最近几帧观测到的谱面时间步长（ms），定长环形缓冲，见 `FRAME_DELTA_HISTORY`/文件头注释。 */
  recentFrameDeltaMs: number[]
}

export function createMetronomeState(): MetronomeState {
  return { lastFiredKey: null, scheduledKey: null, lastCallTimeMs: null, recentFrameDeltaMs: [] }
}

export interface MetronomeBeatEvent {
  /** 官方 `sample.Frequency.Value`——1 = downbeat（小节第一拍，原音高），0.5 = 其余拍（低八度）。 */
  pitchMultiplier: 1 | 0.5
  /**
   * 24d 号票修复轮 1：这一拍在谱面时间轴上的精确时刻（ms）——不区分"反应式命中"与"前瞻排定"，
   * 两种情形统一填这个字段。调用方应该用 `AudioClock.contextTimeAtTrackTime(boundaryTrackTimeMs)`
   * 换算成 `AudioContext.currentTime`，再交给 `SamplePlayer.playMetronomeClick` 排定——换算结果
   * 落在过去（反应式）时 Web Audio 的 `start(when<=now)` 按规范立即播放，落在未来（前瞻）时精确
   * 排定，调用方不需要自己判断走哪条路径。见文件头注释。
   */
  boundaryTrackTimeMs: number
}

/** 逐字对应 `BeatSyncedContainer.Update()` 里的 `beatIndex` 计算（见文件头注释出处）。
 *  `timingPoint.beatLength <= 0`（病态谱面数据）时没有意义的节拍可数，返回 0。 */
export function beatIndexAt(timingPoint: TimingControlPoint, timeMs: number): number {
  if (!(timingPoint.beatLength > 0)) return 0
  let beatIndex = Math.trunc((timeMs - timingPoint.time) / effectiveBeatLength(timingPoint.beatLength))
  if (timingPoint.omitFirstBarLine) beatIndex -= 1
  if (timeMs < timingPoint.time) beatIndex -= 1
  return beatIndex
}

/** 逐字对应 `TimeSinceLastBeat` 的计算（`BeatSyncedContainer.cs:135-139`）。 */
function timeSinceLastBeatMs(timingPoint: TimingControlPoint, timeMs: number): number {
  const beatLength = effectiveBeatLength(timingPoint.beatLength)
  let timeUntilNextBeat = (timingPoint.time - timeMs) % beatLength
  if (timeUntilNextBeat <= 0) timeUntilNextBeat += beatLength
  return beatLength - timeUntilNextBeat
}

/** 记录这一帧的谱面时间步长，更新环形缓冲——见 `MetronomeState.recentFrameDeltaMs` 文档。
 *  负数/零步长（seek 回退、同一帧内重复调用）不计入估计，只更新 `lastCallTimeMs`。 */
function recordFrameDelta(state: MetronomeState, timeMs: number): void {
  if (state.lastCallTimeMs !== null) {
    const delta = timeMs - state.lastCallTimeMs
    if (delta > 0) {
      state.recentFrameDeltaMs.push(delta)
      if (state.recentFrameDeltaMs.length > FRAME_DELTA_HISTORY) state.recentFrameDeltaMs.shift()
    }
  }
  state.lastCallTimeMs = timeMs
}

/** 前瞻窗口（谱面时间 ms）——最近几帧观测到的步长 × 2，但不低于 `lookaheadFloorMs(rate)`。
 *
 *  24f：此前历史为空（开局 / 重开的头两次调用）时返回 0，"避免用凭空的默认值冒充已观测到的节奏"；
 *  代价是这几次调用一拍都排不了，夹在头几次调用之间的拍永久丢失。下限不是冒充观测值，而是
 *  "设计要扛住的停顿"（文件头「24f 号票」一节的判据与数据），与历史无关，所以开局、重开、
 *  seek 之后、历史被一次大步长污染之外的任何时刻都成立。
 *
 *  **必须在 `recordFrameDelta(state, timeMs)` 之前调用**（见 `advanceMetronome` 调用点的顺序）：
 *  这个窗口要回答的是"按过去几帧的节奏，下一拍还有多久到"，用来决定**这一帧自己**要不要前瞻——
 *  如果反过来先把这一帧自己的步长也记进历史再取窗口，一次异常的大步长（掉帧，或调用方在两次
 *  调用之间隔了很久）会在同一帧内把窗口撑得又宽又假，使判定对自己的异常输入完全失去抵抗力
 *  （实测复现：`metronome.test.mts` 早期版本里两个用例因为先记后取而在窗口膨胀到几百 ms 时
 *  意外触发，已改成先取后记）。 */
function estimatedLookaheadMs(state: MetronomeState, rate: number): number {
  const observedMs = state.recentFrameDeltaMs.length === 0 ? 0 : Math.max(...state.recentFrameDeltaMs) * LOOKAHEAD_FRAME_MULTIPLIER
  return Math.max(observedMs, lookaheadFloorMs(rate))
}

/**
 * 每帧调用一次。`timingPoint` 是 `timeMs` 生效的那个 `TimingControlPoint`
 * （调用方传 `beatmap.controlPoints.timingPointAt(timeMs)`）；`firstHitTimeMs` 是
 * `beatmap.hitObjects[0].time`（官方 `MetronomeBeat` 构造参数）；`timeMs` 是当前谱面时间。
 * `outputLatencyMs` 是调用方 `AudioClock` 此刻的 `outputLatencyMs`（`clock.outputLatencyMs`）——
 * **必填、不给默认值**：前瞻窗口用它补偿"听到的时间轴"与"排定目标所在的到达时间轴"之间的落差，
 * 忘记传会退化成 0（=不补偿），静默复现核实第 2 轮缺陷 1（见下方前瞻分支注释），不给默认值让
 * "忘记传"在类型层面写不出来。115 起它也用来判点击会晚多少（文件头「115 号票」）。
 * `rate`（24f）是调用方 `AudioClock` 此刻的播放速率（`clock.currentRate`）——同样**必填、不给默认值**：
 * 用来换算前瞻窗口的下限（`lookaheadFloorMs`，文件头「24f 号票」）与输出延迟换成的谱面 ms（`outputLatencyWindowMs`），不参与拍点位置的计算。
 *
 * 返回这一帧应该触发的节拍事件（`MetronomeBeatEvent.boundaryTrackTimeMs` 是这一拍的谱面时刻，
 * 调用方统一用 `AudioClock.contextTimeAtTrackTime()` 换算成精确的音频时刻再排定——见文件头
 * 注释与 `MetronomeBeatEvent` 文档）；同一拍不会在自己的官方窗口重复触发（不双响），点击会比自己的拍点晚
 * ≥ `MISTIMED_ALLOWANCE` 才响的（seek 跳变、停顿越过、起播时已经过去的拍）不触发（在到达时间轴上判，见
 * 文件头「115 号票」），`state` 就地更新以记住"已经处理过这个 beatIndex"、"最近几帧的谱面时间步长"。
 */
export function advanceMetronome(
  state: MetronomeState,
  timingPoint: TimingControlPoint,
  firstHitTimeMs: number,
  timeMs: number,
  outputLatencyMs: number,
  rate: number,
): MetronomeBeatEvent | null {
  if (!(timingPoint.beatLength > 0)) return null
  // 顺序刻意：先用"这一帧之前"的历史步长估计窗口，再把这一帧自己的步长记进历史——见
  // `estimatedLookaheadMs` 文档。
  const lookaheadMs = estimatedLookaheadMs(state, rate)
  recordFrameDelta(state, timeMs)
  const timeSignature = timingPoint.timeSignature > 0 ? timingPoint.timeSignature : 4
  // "从第一个物件前一整小节开始播"（`MetronomeBeat.OnNewBeat`）。115：按每一拍判（见 `eventFor`），不在这里按这一帧的时刻整帧返回——
  // 整帧返回会把门槛那一拍的前瞻也挡掉。
  const measureStartMs = firstHitTimeMs - timingPoint.beatLength * timeSignature

  const beatIndex = beatIndexAt(timingPoint, timeMs)
  const key = `${timingPoint.time}:${beatIndex}`
  const sinceLastBeat = timeSinceLastBeatMs(timingPoint, timeMs)
  const stepMs = effectiveBeatLength(timingPoint.beatLength) // MinimumBeatLength 翻倍后的步长
  const boundaryTrackTimeMsFor = (b: number): number => timingPoint.time + b * stepMs
  // 115：到达时间轴（`AudioClock.contextTimeAtTrackTime` 换算 `when` 用的那条，点击与主音轨在这条轴上对齐）上的「现在」，谱面 ms。
  // `timeMs` 是听到的时间，比它晚 `outputLatencyMs × rate`（推导见下面「前瞻」一节）。
  const outputNowMs = timeMs + outputLatencyWindowMs(outputLatencyMs, rate)
  /** 第 `b` 拍的事件，两道官方门槛都按点击发声的时刻在到达时间轴上判（文件头「115 号票」）：
   *  点击在 `max(拍点, outputNowMs)` 发声（`when` 已经过去时 `start(when)` 立即起播）；晚于拍点 ≥ MISTIMED_ALLOWANCE、或早于门槛，返回 null。 */
  const eventFor = (b: number): MetronomeBeatEvent | null => {
    const boundaryTrackTimeMs = boundaryTrackTimeMsFor(b)
    if (outputNowMs - boundaryTrackTimeMs >= MISTIMED_ALLOWANCE_MS) return null
    if (Math.max(boundaryTrackTimeMs, outputNowMs) < measureStartMs) return null
    return { pitchMultiplier: b % timeSignature === 0 ? 1 : 0.5, boundaryTrackTimeMs }
  }

  if (state.lastFiredKey !== key) {
    // seek 之后 beatIndex 可能一次跨越很多拍——只在真正贴着拍点边界（16ms 门槛）或已经被前瞻
    // 调度过的这一帧触发，但仍然记录这个 key，避免之后每一帧都重新判定同一个"迟到"的 beatIndex
    // （逐字保留修复前的既有行为）。
    const wasScheduled = state.scheduledKey === key
    state.lastFiredKey = key
    if (wasScheduled) state.scheduledKey = null
    if (!wasScheduled && Math.abs(sinceLastBeat) < MISTIMED_ALLOWANCE_MS) {
      const event = eventFor(beatIndex)
      if (event) return event
    }
  }

  // 前瞻：无论当前这一拍刚才是立即响了、被前瞻调度确认过、还是迟到被跳过，都要单独判断
  // "下一拍是不是已经近到需要现在就排定"——这是一个独立于"当前这一拍"结果的、逐帧持续成立的检查。
  // 不再对"是否已经排过"设门槛：只要还在窗口内就每帧重新返回同一拍的事件（见文件头注释）——
  // 24d 号票修复轮 5 更正措辞：不是"调用方每帧都重新排定"，`SamplePlayer.playMetronomeClick()`
  // 只有在 `#pendingMetronomeByBeat` 里还没有这个 `beatKey` 的表项时才真正排定；表项一旦建好，
  // 后续帧的重复调用会被 `has(beatKey)` 同步短路成跳过，不会重复创建 source（见该方法文档）。
  // 每帧无条件返回同一拍的事件，只是让调用方"总有机会用最新锚点换算一次"，多数帧里这次换算的
  // 结果会被 `has(beatKey)` 直接扔掉。
  //
  // 24d 号票修复轮 3（核实第 2 轮缺陷 1）：判"是否近到该排"用的 `msUntilNextBoundary` 是**听到的
  // 时间**（`timeMs` 由 `AudioClock.getCurrentTimeMs()` 经 `Gameplay.svelte` 传入，已经减去了
  // `outputLatencyMs`），而真正排定的目标 `contextTimeAtTrackTime()`（`AudioClock.ts`）算的是
  // **到达 DAC 的时间**（只加 `userOffsetMs`，不加 `outputLatencyMs`，见该方法文档"刻意不对称"）——
  // 到达时刻天然比听到时刻早 `outputLatencyMs`。不补偿的后果：`lookaheadMs`（本票修复轮 1 设计
  // 的原意是"提前这么久去排"）在**到达时间轴**上实际只剩 `lookaheadMs/rate − outputLatencyMs`（真实 ms）——
  // headless 环境、rate = 1 时 `lookaheadMs≈33ms`、`outputLatencyMs≈32ms`，实际提前量只剩约 1ms，再刨掉 decode 的
  // 1.4-4.6ms 异步耗时，几乎全部排定请求落地时 `contextTimeSec` 已经过去，退化成"立即播放"而不是
  // 精确排定——核实方 P-late 实测：排进未来的 start 只剩 1/29、0/29、0/28，实际迟到 0.5-22ms；
  // 冻结 outputLatency=0 的对照组（M7）29/29 精确排进未来、迟到 0，证实问题出在这条不对称本身，
  // 不是插值或别的什么。
  // 修法：把 `outputLatencyMs × rate` 加进比较阈值——效果等价于"提前 lookaheadMs（到达时间轴）+
  // outputLatencyMs × rate（补偿两个时间基准的落差）"，换算回听到时间轴上看到的窗口自然变宽了
  // `outputLatencyMs × rate` 个谱面 ms，但这不是"故意排得更早"，是把两条时间轴重新对齐回同一个基准。
  //
  // **阈值里的 `outputLatencyMs` 要乘 `rate`（D352）**：偏移是真实毫秒，读数是
  // `R(t) = track(t) − (outputLatencyMs + userOffsetMs) × r`（`AudioClock.ts` 文件头），
  // `contextTimeAtTrackTime(x)` 解的是「只含用户偏移的读数等于 x」：`track(t) − userOffsetMs × r = x`，**不含** `outputLatencyMs`。
  // 两式相减：读数等于 `timeMs` 的那一刻记 `t₀`（恒速），读数每走 1 谱面 ms 要 `1/rate` 真实 ms，所以
  //     `contextTimeAtTrackTime(x) = t₀ + (x − timeMs)/(1000·rate) − outputLatencyMs/1000`（秒）；
  // 即 `contextTimeAtTrackTime(timeMs) = t₀ − outputLatencyMs/1000`：到达比听到早 `outputLatencyMs` 个**真实**毫秒，不除以 `rate`。
  // 代入 `x = boundaryTrackTimeMs = timeMs + msUntilNextBoundary`，目标物理时刻相对现在的真实提前量
  //     `= msUntilNextBoundary/rate − outputLatencyMs`（真实 ms）。
  // 要让它等于 `lookaheadMs/rate`（`lookaheadMs` 由观测到的谱面步长求得，本身已隐含 `rate`，见 `estimatedLookaheadMs` 文档，
  // `/rate` 换回真实 ms 后就是"最近 2 个真实帧"这个不随速率变化的目标提前量），解得触发阈值
  //     `msUntilNextBoundary = lookaheadMs + outputLatencyMs × rate`——`outputLatencyMs` 是真实 ms，换成谱面 ms 要乘 `rate`；
  // 乘 `rate` 之后真实提前量里的 `outputLatencyMs` 刚好消掉，`W = lookaheadMs/rate` 不随 `outputLatencyMs` 变，不是巧合。
  const msUntilNextBoundary = stepMs - sinceLastBeat
  const nextBeatIndex = beatIndex + 1
  const nextKey = `${timingPoint.time}:${nextBeatIndex}`

  // 24d 号票修复轮 3b 曾经在这里加过"`state.scheduledKey === nextKey` 就不再重排"的门槛——
  // 修复轮 4（核实第 3 轮，leader 裁定修法 B）撤销：那道门槛与 `SamplePlayer.#pendingMetronomeByBeat`
  // 是两份分别维护、可能失步的状态——`stopAllLoops()`（暂停/seek/重开）会删掉 `SamplePlayer` 那边
  // 的表项，但不会清这边的 `scheduledKey`；如果暂停恰好落在"已经排过、还没到拍点"这个窗口内，
  // 恢复播放后这道门槛会让本函数继续认为"这一拍处理过"，永远不再返回它——核实方 P-resume 实测
  // 4/4 复现，且概率不低（暂停落进窗口的概率 ≈ 前瞻窗口宽度 / 拍间隔，120BPM 下约 13%）。
  //
  // 修法：不在这里维护"是否已经排过"这份状态，改成每帧都无条件返回同一拍的事件（`scheduledKey`
  // 只保留"防反应式分支重复触发"这一个职责，见上面 `if (state.lastFiredKey !== key)` 那段——
  // 24d 号票修复轮 5 更正：这里此前写死的行号引用一直是错的（写过"239-249"，核实第 4 轮查到实际
  // 是 255-265，本轮再查又因为上面新增注释挪到了 263-273），干脆改成按代码特征描述而不是写死
  // 行号，避免下次改动又对不上），"同一拍只真正创建一个 source"
  // 这件事完全交给 `SamplePlayer.playMetronomeClick()` 的 `#pendingMetronomeByBeat.has(beatKey)`
  // 判断——它与"这一拍真的建过 source 没有"这件事本身是同一份状态（表项存在 ⇔ 建过），不会像这里
  // 的 `scheduledKey` 那样在 `stopAllLoops()` 清表之后继续指向一个已经不存在的排定；暂停恰好删掉
  // 表项时，本函数下一次照常返回事件，`SamplePlayer` 会看到"表里没有这一拍了"从而正常重新排定，
  // 恢复后这一拍能响。代价是同一拍在前瞻窗口内会被多次调用 `playMetronomeClick`（每帧一次，直到
  // 表项建好为止）——`has(beatKey)` 这条检查在调用当场就同步短路，不会真的重复发起解码/创建
  // source（唯一的例外是"表项还没建好、上一次的解码还在飞"这个短暂窗口，两次解码同时在飞，
  // `playMetronomeClick` 的 post-decode 二次检查负责收尾，见该方法文档），成本可以忽略。
  if (msUntilNextBoundary > lookaheadMs + outputLatencyWindowMs(outputLatencyMs, rate)) return null

  const event = eventFor(nextBeatIndex)
  if (event) state.scheduledKey = nextKey
  return event
}
