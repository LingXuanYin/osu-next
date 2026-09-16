// 全站唯一的「现在几点」（09 号票）。
//
// 判定与物件位置一律读 `getCurrentTimeMs()`，不得读 rAF 时间戳/帧差/帧计数——渲染帧可以掉，
// 判定不能因此偏移。时间由 `AudioContext.currentTime` 外推（硬件音频时钟，不会相对音乐漂移），
// 而不是自己维护一个 setInterval/rAF 计数器。
//
// ## 本类对归档陷阱的修复（`baseline-survey.md` R8）
//
// 归档版本的 `play()` 收的是**未修正**的 buffer 位置，而「现在几点」返回的是**已减 offset**
// 的读数；暂停时把后者存下来，恢复时又喂回 `play()`，于是每一轮暂停/恢复都多扣一次 offset，
// 位置持续漂移。根因是接口里同时存在两种「时间」却不加区分。
//
// 本类的做法是**从公开接口里彻底删除「原始 buffer 位置」这个概念**：`play()`/`resume()`/
// `getCurrentTimeMs()` 全部只说同一种语言——「已经减去 `totalOffsetMs` 的谱面时间」。原始
// buffer 位置只在 `play()` 内部换算一次（`trackTimeMs + totalOffsetMs`），从不出现在任何签名里。
// 这样「暂停 → 恢复」天然是恒等操作：不是因为调用方小心，而是因为公开接口根本没有第二套时间
// 基准可以喂错。

export interface AudioClockOptions {
  /**
   * 这个时钟的输出接到哪个节点。正式调用点应传 `audioManager.musicGain`（见
   * `src/audio/AudioManager.ts`），让播放遵守 Music × Master 总线链——GainNode 串联即是乘法
   * 聚合，等价于官方的 `AggregateBindable`。
   *
   * 默认落到 `context.destination`（绕开总线），只是为了让本类可以脱离 `AudioManager`
   * 独立构造与单测（见同目录 `AudioClock.test.mts` 用的假 `AudioContext`）；正式代码路径
   * 必须显式传 `destination`。
   */
  destination?: AudioNode
  /** 这个时钟自己的音量（0..1），叠在 `destination` 已经应用的总线音量之上。默认 1。 */
  volume?: number
  /** 用户在设置页/校准向导里配置的全局偏移（ms）。见 `totalOffsetMs` 的说明。默认 0。 */
  userOffsetMs?: number
}

/** 音量变更的平滑时间常数（秒）。直接赋 `gain.value` 会在采样点上产生阶跃 → 可闻的「咔」声；
 *  `setTargetAtTime` 是指数趋近，10ms 的时间常数听感上是瞬时的。与 `AudioManager` 用同一个值。 */
const VOLUME_RAMP_TAU = 0.01

export class AudioClock {
  private readonly context: AudioContext
  private buffer: AudioBuffer | null = null
  private source: AudioBufferSourceNode | null = null
  private readonly gainNode: GainNode
  private volumeValue: number

  /** 锚点：`play()`/`setRate()` 被调用那一刻的 `context.currentTime`（秒）。 */
  private anchorContextTimeSec = 0
  /**
   * 锚点处的**原始 buffer 位置**（未减 offset），单位 ms。
   *
   * 全类唯一允许「原始位置」这个概念存在的地方——纯私有实现细节，从不出现在任何公开方法的
   * 参数或返回值里（见文件头注释）。
   */
  private anchorRawTrackTimeMs = 0
  /** 暂停时定格的、已修正的谱面时间；也是尚未开始播放前 `getCurrentTimeMs()` 的返回值。 */
  private pausedTrackTimeMs = 0
  private playing = false
  private rate = 1

  /**
   * 输出管线的固定延迟估算，构造时从 context 读一次，单位 ms。
   *
   * = `AudioContext.outputLatency ?? AudioContext.baseLatency ?? 0`——`outputLatency` 更准确，
   * 部分浏览器/环境不暴露该属性时才退化到 `baseLatency`。
   *
   * **这条回退关系必须写在字段声明这里，不能只埋在构造函数里**：归档版本把同一个取值存进了一个
   * 叫 `baseLatencyMs` 的字段，于是「`totalOffsetMs = baseLatencyMs + userOffsetMs`」这句话字面
   * 为真、却把读者指向 `AudioContext.baseLatency` 本身——而不是这里实际优先读取的 `outputLatency`。
   * 两者量级能差几十毫秒（`tests/helpers/trackTime.ts` 记录 headless 环境下 `outputLatency`
   * 约 64ms），这正是 02 号票要修的判定偏早 bug 的量级。字段改名成 `outputLatencyMs` 就不会再有
   * 「名字叫什么就该读什么」这种误导。
   */
  readonly outputLatencyMs: number
  private userOffsetMsValue: number

  constructor(context: AudioContext, options: AudioClockOptions = {}) {
    this.context = context
    this.gainNode = context.createGain()
    this.gainNode.connect(options.destination ?? context.destination)
    this.volumeValue = clamp01(options.volume ?? 1)
    this.gainNode.gain.value = this.volumeValue

    const ctxWithOutputLatency = context as AudioContext & { outputLatency?: number }
    this.outputLatencyMs = (ctxWithOutputLatency.outputLatency ?? context.baseLatency ?? 0) * 1000
    this.userOffsetMsValue = options.userOffsetMs ?? 0
  }

  /** 设置校准向导/设置页写入的全局偏移。不分谱面/曲目集，全站只有这一个值（CLAUDE.md 不变量）。 */
  setUserOffsetMs(ms: number): void {
    this.userOffsetMsValue = ms
  }

  get userOffsetMs(): number {
    return this.userOffsetMsValue
  }

  /**
   * 唯一的音频偏移：硬件管线延迟 + 用户校准偏移，在 `getCurrentTimeMs()` 内部相减。
   * 调大它 → 读数变小 → 同一次按键判得更「早」。
   */
  get totalOffsetMs(): number {
    return this.outputLatencyMs + this.userOffsetMsValue
  }

  /** 这个时钟自己的音量（0..1），与 `destination` 已经应用的总线音量相乘。纯增益变更，
   *  从不触碰播放位置，因此不影响 `getCurrentTimeMs()`（判定不受音量调整干扰）。 */
  setVolume(volume: number): void {
    this.volumeValue = clamp01(volume)
    const now = this.context.currentTime
    // 精确到 0 必须用 setValueAtTime——setTargetAtTime 是渐近曲线，永远到不了 0，会留下可闻残噪。
    if (this.volumeValue === 0) this.gainNode.gain.setValueAtTime(0, now)
    else this.gainNode.gain.setTargetAtTime(this.volumeValue, now, VOLUME_RAMP_TAU)
  }

  get volume(): number {
    return this.volumeValue
  }

  /**
   * 24b 号票：Muted（MU）mod 需要精确的「500ms OutQuint」补间，`setVolume()` 的
   * `setTargetAtTime` 是指数趋近曲线、到不了目标值也不服从固定时长，不能满足这个要求——
   * 与 `src/screens/gameplayFailSequence.ts` 对低通滤波器 OutCubic 补间同一处理：调用方
   * （`src/mods/mutedVolume.ts` 的 `buildMutedVolumeCurve`）离散采样好曲线，这里只负责喂给
   * `AudioParam.setValueCurveAtTime`。仍然只碰增益节点，不触碰播放位置/`rate`——判定时钟不受影响。
   *
   * 24b 收尾票：`curve` 可能带负值/超过 1 的样本（`mutedVolume.ts` 的 `mainVolumeAdjust` 官方不
   * 二次夹紧，`combo` 远超 `MuteComboCount` 或 `InverseMuting` 时会越界）——**逐样本 `clamp01`
   * 之后才喂给 `gainNode.gain`**，不只是夹紧下面这个 `volumeValue` 标量（此前的 bug：`volumeValue`
   * 夹了、真正喂进 `AudioParam.setValueCurveAtTime` 的 `curve` 却是未夹紧的原始数组，Web Audio 的
   * `GainNode` 对负增益是反相后原样发声，不是静音）。出处见 `src/audio/SamplePlayer.ts` 里
   * `clamp01` 上方那段官方 `AggregateVolume` 夹紧链路核对。
   */
  rampVolumeToCurve(curve: Float32Array, durationMs: number): void {
    if (curve.length === 0 || durationMs <= 0) return
    const clamped = new Float32Array(curve.length)
    for (let i = 0; i < curve.length; i++) clamped[i] = clamp01(curve[i]!)
    this.volumeValue = clamped[clamped.length - 1]!
    const now = this.context.currentTime
    this.gainNode.gain.cancelScheduledValues(now)
    this.gainNode.gain.setValueCurveAtTime(clamped, now, durationMs / 1000)
  }

  async loadTrack(encoded: ArrayBuffer): Promise<void> {
    this.buffer = await this.context.decodeAudioData(encoded)
  }

  get durationMs(): number {
    return (this.buffer?.duration ?? 0) * 1000
  }

  /**
   * (重新)开始播放，使得**从此刻起** `getCurrentTimeMs()` 读到的值以 `trackTimeMs` 为起点、
   * 按 `rate` 前进。
   *
   * `trackTimeMs` 与 `getCurrentTimeMs()` 的返回值**说同一种语言**：都是「已经减去
   * `totalOffsetMs` 的谱面时间」。这是本类对归档陷阱的根本修复——开始一局（0）、Retry（0）、
   * seek（任意谱面时刻）都调用这一个方法；「从暂停恢复」见 `resume()`，同样落到这里。
   *
   * `rate` 是必填参数，不给默认值 1——这是刻意的：命中窗口/AR/HP drain 全部停留在谱面时间，
   * 时钟的速率是唯一的缩放来源，恢复播放/seek 若忘记传当前速率就会静默丢掉 DT/HT。不给默认值，
   * 让「忘记传」在类型层面就写不出来，而不是运行时悄悄退化成 1x。
   *
   * `trackTimeMs` 可以是负数（例如倒计时/前奏阶段，谱面时间尚未到 0）：真正的音频缓冲区没有
   * 负数内容，此时会把 `source.start()` 的实际起播时刻往后**延迟**到虚拟位置到达 0 buffer 偏移
   * 的那一刻，而不是提前把开头几秒的音频放掉——`getCurrentTimeMs()` 在这段延迟期间仍然按真实
   * 流逝的墙钟时间平滑地从负数推进到 0。
   */
  play(trackTimeMs: number, rate: number): void {
    if (!this.buffer) throw new Error('AudioClock.play called before loadTrack resolved')
    this.stopSource()

    const source = this.context.createBufferSource()
    source.buffer = this.buffer
    source.playbackRate.value = rate
    source.connect(this.gainNode)

    // 把「已修正」的入参换算回 buffer 里的原始播放位置——全类唯一发生这次换算的地方。
    const rawTrackTimeMs = trackTimeMs + this.totalOffsetMs
    const nowSec = this.context.currentTime
    let whenSec = nowSec
    let bufferOffsetSec = rawTrackTimeMs / 1000
    if (bufferOffsetSec < 0) {
      // 原始位置还没到 buffer 起点：延迟到真正到达那一刻才出声，期间保持静音而不是把
      // 位置钳到 0 直接提前放（那会让听到的内容和 getCurrentTimeMs() 报告的时刻错位）。
      whenSec = nowSec + -bufferOffsetSec / rate
      bufferOffsetSec = 0
    }
    source.start(whenSec, bufferOffsetSec)

    this.source = source
    this.rate = rate
    this.anchorContextTimeSec = nowSec
    this.anchorRawTrackTimeMs = rawTrackTimeMs
    this.playing = true
  }

  /** 暂停播放，记住当前（已修正的）谱面时间供 `resume()` 使用。 */
  pause(): void {
    if (!this.playing) return
    this.pausedTrackTimeMs = this.getCurrentTimeMs()
    this.stopSource()
    this.playing = false
  }

  /**
   * 从上一次 `pause()` 定格的谱面时间继续播放。
   *
   * **不接受位置参数**——这是刻意的接口设计：调用方不需要（也不能）自己去读
   * `getCurrentTimeMs()` 再喂回来，从根上消灭「传进去的到底是修正前还是修正后的时间」这个
   * 问题存在的可能性。`rate` 仍然必填，理由同 `play()`。
   */
  resume(rate: number): void {
    this.play(this.pausedTrackTimeMs, rate)
  }

  /**
   * 26 号票：seek——跳到 `trackTimeMs`，但**不改变播放/暂停这个二元状态本身**。
   *
   * 不能简单地在调用方统一写 `clock.play(targetMs, rate)`：`play()` 总是让 `this.playing`
   * 变真、真正起播一个新 source。如果调用时时钟正处于暂停态（`playState === 'paused'`，
   * 27 号票的拖动条主场景——暂停后拖动、此时预览新位置但不应该出声/不应该让判定继续流逝），
   * 这样调会产生两个错误：(1) 静默开始播放，用户没有按"继续"却听见了声音；(2) 更隐蔽的是，
   * 后续真正点"继续"时 `resumeClock` 效果调用的是 `clock.resume()`，它读的是 `pausedTrackTimeMs`
   * 而不是 seek 刚跳到的位置——`play()` 从不写这个字段（只有 `pause()` 会写），于是恢复播放会
   * 跳回 seek 之前的旧暂停点，把这次 seek 静默丢弃。
   *
   * 因此这里按 `this.playing` 分支：播放中就等价于 `play()`（重锚 + 换算，行为不变——`rate`
   * 必填，理由同 `play()`：调用方此刻手里通常已经拿着 `ruleset.getGameplayRate()` 的最新值，
   * 不应该退化成读 `this.rate` 这个"上一次 `setRate()` 生效时"的旧值，两者在 Adaptive Speed/
   * Wind Up 下可能已经不同步）；暂停中只重写 `pausedTrackTimeMs`，不触碰 source/playing/rate，
   * 保持"仍是暂停态、仍不出声"——`rate` 在这个分支被忽略（暂停时没有正在播放的 source 可改速率，
   * 真正生效要等下一次 `resume()`，那时会读 `ruleset.getGameplayRate()` 的当值,不是这里的旧值）。
   */
  seek(trackTimeMs: number, rate: number): void {
    if (this.playing) {
      this.play(trackTimeMs, rate)
      return
    }
    this.pausedTrackTimeMs = trackTimeMs
  }

  /**
   * 播放中途改变速率（Wind Up/Down、Adaptive Speed 这类「游玩中速率持续变化」的 mod 用）。
   *
   * 不重建 `AudioBufferSourceNode`（那会产生可闻的咔嗒声），只重设当前 source 的
   * `playbackRate` 并把锚点重新钉在此刻——否则直接改 `rate` 会把已经流逝的整段时间一起按新
   * 速率重新缩放，造成 `getCurrentTimeMs()` 当场跳变。重锚保证连续：调用前后同一瞬间读到的值
   * 不变，时间函数因此从单段线性变成分段线性。
   *
   * 若尚未播放，只是记下 `rate` 供下一次 `play()`/`resume()` 使用（不影响暂停态的读数）。
   *
   * 已知限制（未核实是否会成为实际问题）：若此刻仍处于 `play()` 因负数 `trackTimeMs` 而安排的
   * 「延迟到 0 才出声」窗口内（`source.start()` 的 `when` 还没到），这里只重设了
   * `playbackRate`、没有重新计算那个已经排定的 `when`——理论上会让实际出声时刻与新速率下
   * `getCurrentTimeMs()` 到达 0 的时刻略微对不齐。变速类 mod 与「倒计时/前奏尚未结束」同时成立
   * 是一个很窄的时间窗，此处未特殊处理。
   */
  setRate(rate: number): void {
    if (!this.playing || !this.source) {
      this.rate = rate
      return
    }
    const trackTimeMs = this.getCurrentTimeMs()
    const now = this.context.currentTime
    this.source.playbackRate.setValueAtTime(rate, now)
    this.rate = rate
    this.anchorContextTimeSec = now
    this.anchorRawTrackTimeMs = trackTimeMs + this.totalOffsetMs
  }

  /**
   * fail 演出专用：把**可听的**播放速率线性斜降到 `targetRate`，历时 `durationMs`。
   *
   * 刻意不碰 `this.rate`：那是 `getCurrentTimeMs()` 用来把流逝的墙钟时间映射成谱面时间的
   * 判定速率字段。只有可听输出衰减，判定/渲染在这 2.5 秒的 fail 序列里仍按 fail 前的速率继续
   * 前进——任何音频专属效果都不应该悄悄改变判定时钟的速率。
   *
   * 若当前没有正在播放的 source，直接 no-op（没有什么可以衰减）。
   */
  rampFrequencyTo(targetRate: number, durationMs: number): void {
    if (!this.playing || !this.source) return
    const param = this.source.playbackRate
    const now = this.context.currentTime
    param.cancelScheduledValues(now)
    param.setValueAtTime(param.value, now)
    param.linearRampToValueAtTime(targetRate, now + durationMs / 1000)
  }

  private stopSource(): void {
    if (this.source) {
      try {
        this.source.stop()
      } catch {
        // 已经停止过，忽略。
      }
      this.source.disconnect()
      this.source = null
    }
  }

  get isPlaying(): boolean {
    return this.playing
  }

  /**
   * `getCurrentTimeMs()` 当前使用的速率倍率（DT/NC 1.5x、HT/DC 0.75x，否则 1）——与最近一次
   * `play()`/`resume()`/`setRate()` 传入的值相同。纯只读访问器，供需要把「墙钟时长」换算成
   * 「谱面时长」的调用方（例如 `InputManager` 回推派发延迟）复用同一个倍率，不需要另外假设 1x。
   */
  get currentRate(): number {
    return this.rate
  }

  /**
   * 权威的「现在几点」，单位 ms，已修正 `totalOffsetMs`。这是全站唯一允许判定/物件位置读取的
   * 时间来源。
   */
  getCurrentTimeMs(): number {
    if (!this.playing) return this.pausedTrackTimeMs
    const elapsedSec = this.context.currentTime - this.anchorContextTimeSec
    const rawTrackTimeMs = this.anchorRawTrackTimeMs + elapsedSec * 1000 * this.rate
    return rawTrackTimeMs - this.totalOffsetMs
  }

  /** 停止播放并断开这个时钟自己的增益节点。**绝不关闭 `AudioContext`**——那是
   *  `src/audio/AudioManager.ts` 拥有的全站共享资源，各处释放时只断开自己接进总线的那个节点。 */
  dispose(): void {
    this.stopSource()
    this.playing = false
    this.gainNode.disconnect()
    this.buffer = null
  }
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}
