// 时间伸缩（官方 `AdjustPitch` / `AdjustableProperty.Tempo`）的规则表、候选路线与实现状态。23 号票当时降级为恒变调，
// 23c 号票落地真正的时间伸缩。
//
// ## 规则表（官方，`pinned-b11b274d`）
//
// | 条目 | 官方 | 出处 |
// | --- | --- | --- |
// | 开关的含义 | `AdjustPitch` 为真：速率加在 `Frequency` 上（音高随速度变）；为假：加在 `Tempo` 上（时间伸缩，音高不变） | `osu.Game/Rulesets/Mods/RateAdjustModHelper.cs:40-46` |
// | DT / HT 的默认 | `AdjustPitch` 默认假 ⇒ 默认不变调 | `ModDoubleTime.cs:32-33`、`ModHalfTime.cs:32-33`，接线 `:52` |
// | WU / WD / AS 的默认 | `AdjustPitch` 默认真 ⇒ 默认变调 | `ModWindUp.cs:34`、`ModWindDown.cs:34`、`ModAdaptiveSpeed.cs:50`，接线 `ModTimeRamp.cs:63`、`ModAdaptiveSpeed.cs:132` |
// | NC / DC | 没有开关；`Frequency` 钉在默认速率（1.5 / 0.75），`Tempo` = 速率 ÷ 默认速率 | `ModNightcore.cs:41-58`、`ModDaycore.cs:31-48` |
// | 打击音 | 速率类 mod 一律给采样加 `Frequency`（与开关无关） | `ModRateAdjust.cs:21-24`、`ModTimeRamp.cs:75-78`、`ModAdaptiveSpeed.cs:150-153` |
// | 观看倍速、失败扫频 | 都是 `Frequency` | `osu.Game/Screens/Play/MasterGameplayClockContainer.cs:210`、`FailAnimationContainer.cs:129` |
// | Tempo 的实现 | BASS_FX tempo 流（SoundTouch 系 WSOLA）：快速算法、序列 30 ms、重叠 4 ms；搜索窗未设，取 BASS_FX 默认 28 ms | osu-framework `osu.Framework/Audio/Track/TrackBass.cs:180-189`（`2026.629.0`）；BASS_FX 2.4.12 `bass_fx.h` |
// | 音轨速率 | `Track.Rate = AggregateFrequency × AggregateTempo`，游戏时钟以音轨为源 | osu-framework `Track.cs:110-112` |
//
// 本仓对这张表的落法（`modSettingsConsumers.ts` 的 `trackTempoOf`）：DT / HT 不勾 Adjust pitch ⇒ 音轨按速率伸缩，音高不变；勾上 ⇒ 不伸缩，速率全在 Frequency 上。
// NC / DC（49d）⇒ 音轨按「速率 ÷ 默认速率」伸缩：速度等于默认值（NC 1.5、DC 0.75）时不伸缩，与此前相同；速度改成 1.2 的 NC 是 Frequency 1.5 × Tempo 0.8，音高恒为默认速率的音高。
// 出声 source 的 `playbackRate` = 总速率 ÷ tempo（NC 1.2 ⇒ 1.5），判定时钟按总速率（1.2）前进，不变量同下面「判定时间的不变量」。打击音的频率仍 = 速度（`ModRateAdjust.cs:21-24`）。
//
// ## Web Audio 下的候选路线（23c 研究阶段，2026-11-11）
//
// 1. `AudioBufferSourceNode` 的 `detune` + `playbackRate`：**不可行**。两者都作用在同一个重采样率上（Web Audio 规范的
//    computedPlaybackRate = playbackRate × 2^(detune/1200)），只能速度、音高一起变，没有办法只变其中一个。
// 2. `HTMLMediaElement.preservesPitch`：能变速不变调，但 media element 不能当判定主时钟（`AudioClock` 建在
//    `AudioContext.currentTime` 上就是为了不漂移，spec「四条必须落到实现的硬要求」第 2 条）。**不采用**。
// 3. `AudioWorklet` 里实时时间伸缩（自写或 signalsmith-stretch）：架构上可行，速率通过 worklet 参数下发；但要处理算法延迟的补偿、
//    seek / 暂停时 worklet 内部缓冲的清空与预热，每多一个状态就多一处判定时钟与可听位置可能对不齐的地方。**不采用**。
// 4. **预渲染（采用）**：解码后在 worker 里把整条音轨按 tempo 做一次 WSOLA 时间伸缩（`src/audio/timeStretch.ts`），
//    得到时长 = 原始 / tempo、音高不变的新缓冲，仍用 `AudioBufferSourceNode` 播。判定时钟的全部算式不动，只在把读数换算成
//    source 参数时除以 tempo（`AudioClock.useTimeStretchedTrack`）；观看倍速与失败扫频照旧乘在 `playbackRate` 上，即官方的
//    Frequency 叠在 Tempo 之上。`OfflineAudioContext` + worklet 预渲染与此等价，但多一层图，不需要。
//
// 候选库的许可证（`npm view <包> license`，镜像 registry.npmmirror.com，2026-11-11 实查；本仓 MIT，禁止任何 copyleft）：
//
// | 包 | 版本 | license | 结论 |
// | --- | --- | --- | --- |
// | `soundtouchjs` | 0.3.0 | LGPL-2.1 | copyleft，不可用（2026-09-12 已查过一次，结论相同） |
// | `@soundtouchjs/audio-worklet` | 2.1.1 | MPL-2.0 | 文件级 copyleft，不可用 |
// | `rubberband-web` | 0.2.1 | GPL-2.0-or-later | copyleft，不可用 |
// | `rubberband-wasm` | 3.3.0 | GPLv2 | copyleft，不可用 |
// | `signalsmith-stretch` | 1.3.2 | MIT | 许可可用；没用：实时 worklet 设计（路线 3）、114 KB 内嵌 WASM，频域算法与官方的 WSOLA 不是一类 |
// | `tone` | 15.1.22 | MIT | 许可可用；没用：`GrainPlayer` 是粒子合成，无波形对齐，伪影更重，且自带一套时钟 |
// | `phaze`、`pitch-shifter` | — | MIT | 与音频时间伸缩无关（状态机库、空包） |
//
// 结果：**不加依赖**，按 WSOLA 的公开描述自写，不读、不搬 SoundTouch 代码。
//
// ## 判定时间的不变量（先于实现写下，`src/engine/AudioClock.test.mts`「23c」一条）
//
// 用伸缩音轨的时钟与用原音轨的时钟在同一串操作（起播含前奏、观看倍速、暂停恢复、seek、失败扫频、回放失败斜坡）下：
// `getCurrentTimeMs()` 与 `contextTimeAtTrackTime()` 逐次相等；出声 source 的起播偏移 × tempo、每次速率调度的值 × tempo
// 与原音轨时钟逐项相等。音频内容一侧：伸缩音轨里 t 处的内容来自原始 t × tempo 处，误差不超过
// 搜索窗/2 + hop/2·|1 − tempo| + 重叠（30/4/28 ms 下 tempo 1.5 约 24.5 ms），不累积（`src/audio/timeStretch.test.mts`）。
//
// ## CPU 代价（本机 i9-14900HX）
//
// 测法：`timeStretch()` 处理 3 分钟立体声 48 kHz 的类音乐信号（和弦 + 节拍包络噪声），`performance.now()` 计时。
// - Node 24（V8）：tempo 1.5 约 245 ms，tempo 0.75 约 450 ms（`.tmp/23c-research/bench.tmp.mts`，各两次）。
// - 浏览器侧：端到端 `tests/23c-pitch-preservation.spec.ts`「CPU」一条在真实游玩加载里给 worker 计时，读数写在该条的 annotations 里。
// 放在 worker 里算，主线程不卡；与渲染器创建等装配并行，起播前落定。
//
// ## 仍是退化实现的地方
//
// - WU / WD / AS 关掉 `AdjustPitch`（变速曲线上的时间伸缩）没有做：预渲染只能伸缩一个固定倍数。这三个 mod 的开关不在面板露出
//   （`modSettingRules.ts` 的 `panelVisible`），按官方默认（变调）运行。
// - 音色与官方 BASS_FX 不逐样本相同：官方实现闭源、没有测试向量，只能做到同一类算法、同一组参数。
// - 每次开局（含重开）都重算一遍伸缩音轨。

// 下面的 `CONSIDERED_APPROACHES` 与 `PITCH_PRESERVATION_STATUS` 是给开发者看的技术记录（只有单测与文档引用，到不了界面），按 33 号票的扫描规则写成英文。

export interface ConsideredApproach {
  readonly name: string
  readonly viableWithCurrentClockArchitecture: boolean
  readonly notes: string
}

export const CONSIDERED_APPROACHES: readonly ConsideredApproach[] = [
  {
    name: 'AudioBufferSourceNode detune + playbackRate',
    viableWithCurrentClockArchitecture: false,
    notes: 'Both act on the same resampling rate (computedPlaybackRate = playbackRate x 2^(detune/1200)), so speed and pitch can only change together, never just one of them.',
  },
  {
    name: 'HTMLMediaElement.preservesPitch',
    viableWithCurrentClockArchitecture: false,
    notes: 'A media element can change speed without changing pitch, but it cannot be the judgement master clock: the clock is built on AudioContext.currentTime precisely so that it does not drift against the music.',
  },
  {
    name: 'Real-time time-stretching in an AudioWorklet (hand-written, or the MIT signalsmith-stretch)',
    viableWithCurrentClockArchitecture: true,
    notes: 'The rate can be sent through worklet parameters; but algorithm latency has to be compensated, and the internal buffers have to be flushed and warmed up on seek / pause, leaving several more states where the judgement clock and the audible position could disagree. Not adopted.',
  },
  {
    name: 'Pre-rendering: one WSOLA time-stretch of the whole track in a worker, AudioBufferSourceNode plays the stretched buffer (adopted)',
    viableWithCurrentClockArchitecture: true,
    notes: 'The judgement clock formulas stay untouched; the reading is only divided by tempo when converted to source parameters. Watch speed and the fail sweep are still multiplied onto playbackRate (Frequency on top of Tempo). Only a fixed factor can be stretched, so only DT / HT and NC / DC (the factor is rate / default rate) get it.',
  },
]

export type PitchPreservationSupportStatus = 'time-stretch'

export interface PitchPreservationStatus {
  readonly status: PitchPreservationSupportStatus
  /** One-sentence conclusion. */
  readonly reason: string
  /** What is still a degraded implementation (see the last section of the file header). */
  readonly remainingGaps: readonly string[]
}

export const PITCH_PRESERVATION_STATUS: PitchPreservationStatus = {
  status: 'time-stretch',
  reason:
    'DT / HT time-stretch the track by the rate with WSOLA by default (parameters follow the official BASS_FX tempo stream), so the pitch is unchanged; with Adjust pitch ticked the track is simply sped up and the pitch follows. ' +
    'NC / DC pin the pitch at the default rate (1.5 / 0.75) and time-stretch the track by rate / default rate, so at the default speed nothing is stretched and at any other speed only the difference is. ' +
    'The times read for judgement are identical, item by item, to the unstretched case.',
  remainingGaps: [
    'Switching Adjust pitch off for WU / WD / AS (time-stretching along the speed ramp) is not done; the switch is not exposed and they run with the official default (pitch follows speed)',
    'The timbre is not sample-identical to the official BASS_FX: the official implementation is closed source with no test vectors, so only the same class of algorithm and the same parameters are matched',
    'The stretched track is recomputed in a worker at the start of every play (restarts included)',
  ],
}
