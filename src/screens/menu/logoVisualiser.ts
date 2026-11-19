// 官方 `osu.Game/Screens/Menu/LogoVisualisation.cs` 的 TypeScript 移植——主菜单 logo 背后的
// 「频谱环」：200 根条形沿圆周排布 5 圈，条形长度跟随当前播放谱面的频谱振幅，非 kiai 段减半，
// 每帧按固定速率向回落。
//
// 来源：`$OW_REF_ROOT/osu` @ `pinned-b11b274d`（tag `pinned-b11b274d`，2026-07-17）的
// `osu.Game/Screens/Menu/LogoVisualisation.cs`（MIT）。本文件只搬**振幅更新与衰减的数值逻辑**
// （官方 `updateAmplitudes()` 第 99–120 行 + `Update()` 第 130–146 行），不搬绘制
// （官方 `VisualisationDrawNode` 用顶点批/着色器/纹理做加算混合，那是 PixiJS 侧的事）。
//
// 逐字搬运的常量（官方源码里的原始常量名写在各常量头上）：
//   - `bars_per_visualiser = 200`（第 41 行）。注意官方 `frequencyAmplitudes` 实际是
//     `new float[256]`（第 70 行）、`temporalAmplitudes` 是
//     `new float[ChannelAmplitudes.AMPLITUDES_SIZE]`（第 94 行，同样是 256），但所有读写循环都只走
//     `[0, bars_per_visualiser)`（第 111、136 行），索引 200..255 在任何输入下都不会被官方读到——
//     所以本移植只保留 200 项，不多搬那 56 个死槽位。
//   - `index_change = 5`（第 31 行）、`bar_length = 600`（第 36 行）、`visualiser_rounds = 5`（第 46 行）、
//     `decay_per_millisecond = 0.0024`（第 51 行）、`time_between_updates = 50`（第 56 行）、
//     `amplitude_dead_zone = 1f / bar_length`（第 61 行）。
//
// 与官方的差异（刻意的移植决策，逐条注明）：
//   1. 官方 `updateAmplitudes()` 由 `Scheduler.AddDelayed(updateAmplitudes, time_between_updates, true)`
//      驱动（第 126–127 行），且 `PerformRepeatCatchUpExecutions = false`；本移植没有框架级调度器，
//      而是在 `step()` 里用一个「累加到阈值就触发一次并清零」的累加器近似同一个语义：长时间卡顿后
//      不会在一帧内因为欠账而连续触发多次。
//   2. 官方振幅来自自研的 `ChannelAmplitudes.FrequencyAmplitudes`（`IHasAmplitudes`），经
//      `addAmplitudesFromSource()`（第 149–160 行）把多个源累加进 `temporalAmplitudes` 且**不做归一化**。
//      Web Audio 没有等价物，本移植改由调用方通过 `sampleTemporalAmplitudes()` 注入这一瞬间的
//      原始读数；267 起读 `AnalyserNode.getFloatFrequencyData()`（浏览器原生 FFT，对应官方直接读音轨现成的频谱），
//      由 `analyserDbToAmplitudes()` 把 dB 换成 0..1 线性幅值（Blackman 窗的相干增益反推，推导见其头注释）。
//      修复轮 7 item 2 至 267 之前是对 `getFloatTimeDomainData()` 在主线程自算 Hann 窗 DFT，每次 8–18 ms；
//      更早两轮试过 `getByteFrequencyData()`（`/255` 字节量级错误）与 dB 换算（`maxDecibels` 天花板），都留下过振幅缺陷。
//   3. 官方在 `Update()` 末尾顺带 `Invalidate(Invalidation.DrawNode)`（第 143 行）；绘制侧不在本文件。

/** 官方 `bars_per_visualiser`（`LogoVisualisation.cs` 第 41 行）。 */
export const BARS_PER_VISUALISER = 200
/** 官方 `visualiser_rounds`（第 46 行）。绘制侧每圈重叠几次用，本移植保留常量以便消费方对齐。 */
export const VISUALISER_ROUNDS = 5
/** 官方 `bar_length`（第 36 行）。满振幅条形的像素长度。 */
export const BAR_LENGTH = 600
/** 官方 `OsuLogo.SCALE_ADJUST = 0.94f`（`OsuLogo.cs:42`）：`bar_length` 换算成「对彩球直径的比例」时分母里的
 *  缩放系数（推导见 `LogoVisualiser.svelte` `diameter` prop 头注释，修复轮 10 item 4）。 */
export const LOGO_SCALE_ADJUST = 0.94
/** `IntroSequence.logo_size = 460`（`IntroSequence.cs:21`，官方自注「should probably be 480」）——缩放前 logo
 *  尺寸的**代理值**，不可验证（同上注释）。 */
export const LOGO_REFERENCE_SIZE = 460
/** 满振幅条长 ÷ 彩球直径 = `bar_length / (SCALE_ADJUST × logo_size)` ≈ 1.3876（`LogoVisualiser.svelte` 的
 *  `BAR_RATIO` 即此值）。 */
export const LOGO_BAR_RATIO = BAR_LENGTH / (LOGO_SCALE_ADJUST * LOGO_REFERENCE_SIZE)
/** 官方 `kiaiMultiplier = beatSyncProvider.CheckIsKiaiTime() ? 1 : 0.5f`（`LogoVisualisation.cs:109`）的两个取值；
 *  官方 `bar_length` 的注释（`:34-35`）：「Will be reduced when kiai is not activated」。 */
export const KIAI_AMPLITUDE_MULTIPLIER = 1
export const NON_KIAI_AMPLITUDE_MULTIPLIER = 0.5

/** 频谱环的**非 kiai 满幅包络**：直径 `diameter` 的 logo，振幅满格（1.0）、非 kiai 时条形伸出球边的长度（px）
 *  = `diameter × LOGO_BAR_RATIO × NON_KIAI_AMPLITUDE_MULTIPLIER`（D=48 时 ≈ 33.3）。kiai 满幅是它的
 *  `KIAI_AMPLITUDE_MULTIPLIER / NON_KIAI_AMPLITUDE_MULTIPLIER` = 2 倍。05b 视觉轮的 C1–C5 从这里推 E（不写字面量）。
 *  43c 起选歌页**不再按它让位**：logo 改到页脚右下的官方位置与官方尺寸（`songSelectLayout.ts`
 *  `LOGO_BALL_UNITS`，`SongSelect.cs:78,785` + `ScreenFooter.cs:143-145`），与官方一样压在列表之上、不占版面。 */
export function logoRingEnvelopePx(diameter: number): number {
  return diameter * LOGO_BAR_RATIO * NON_KIAI_AMPLITUDE_MULTIPLIER
}
/** 官方 `time_between_updates`（第 56 行）。两次 amplitude 更新之间至少间隔的毫秒数。 */
export const TIME_BETWEEN_UPDATES = 50
/** 官方 `decay_per_millisecond`（第 51 行）。每毫秒按「满格」比例衰减多少。 */
export const DECAY_PER_MILLISECOND = 0.0024
/** 官方 `index_change`（第 31 行）。每次更新的条形索引偏移步进。 */
export const INDEX_CHANGE = 5
/** 官方 `amplitude_dead_zone`（第 61 行，`1f / bar_length`）。绘制侧低于它就跳过该条形。 */
export const AMPLITUDE_DEAD_ZONE = 1 / BAR_LENGTH

/** 官方 `Update()`：`frequencyAmplitudes[i] -= decayFactor * (frequencyAmplitudes[i] + 0.03f)`，
 *  `decayFactor = elapsedMs * decay_per_millisecond`，结果 clamp 到 `>= 0`。
 *
 *  `+ 0.03` 是官方注释里的「3% of extra bar length to make it a little faster when bar is almost at
 *  it's minimum」（第 137–138 行）——它意味着即使振幅已经是 0，这一帧也会被继续往下推，所以负数
 *  clamp（第 140–141 行）不是防御性代码而是必须的。 */
export function decayAmplitude(amplitude: number, elapsedMs: number): number {
  const decayFactor = elapsedMs * DECAY_PER_MILLISECOND
  const next = amplitude - decayFactor * (amplitude + 0.03)
  return next < 0 ? 0 : next
}

/**
 * 官方 `updateAmplitudes()` + `Update()` 两段逻辑合并成一个可离线单测的 `step()`。
 *
 * 官方两段是**两个不同频率**的循环：`Update()` 每帧跑（第 130 行），`updateAmplitudes()` 每
 * `time_between_updates` 毫秒才跑一次（第 126 行）。`step()` 把两者按「先衰减、后（可能）更新」
 * 的顺序在同一个入口里推进，顺序与官方一致：官方两个回调各自独立，但两者读到/写到的都是同一批
 * `frequencyAmplitudes`，本移植选定这个相对顺序并写进测试。
 */
export class LogoVisualiserEngine {
  /** 长度 `BARS_PER_VISUALISER`，初值全 0（官方 `frequencyAmplitudes` 只搬前 200 项，见文件头）。 */
  private frequencyAmplitudes: number[] = new Array(BARS_PER_VISUALISER).fill(0)
  /** 官方 `indexOffset`（第 64/113/119 行）。每次 amplitude 更新后整体挪 `INDEX_CHANGE`。 */
  private indexOffset = 0
  /** 累计到 `TIME_BETWEEN_UPDATES` 才触发一次 amplitude 更新。对应官方
   *  `Scheduler.AddDelayed(updateAmplitudes, time_between_updates, true)` 且
   *  `PerformRepeatCatchUpExecutions = false`（第 126–127 行）——本移植用「累计到阈值就触发一次并
   *  清零累计器」近似「不追赶」语义，不在一帧内因为长时间没跑而连续触发多次。 */
  private updateAccumulatorMs = 0

  /** 当前 200 根条形的振幅。返回内部数组的只读视图（与官方 `frequencyAmplitudes` 一样原地更新），
   *  调用方需要快照请自行 `slice()`，例如 `attachLogoVisualiser` 的 `onFrame`。 */
  get amplitudes(): readonly number[] {
    return this.frequencyAmplitudes
  }

  /**
   * 步进一帧。`elapsedMs` 是这一帧的真实耗时（对应官方 `Time.Elapsed`，第 134 行）。
   * `sampleTemporalAmplitudes()` 只在真正触发一次「amplitude 更新」时才会被调用（惰性求值，
   * 不要提前调用）——返回值是长度 >= `BARS_PER_VISUALISER` 的数组，代表当前这一瞬间的原始频谱
   * 振幅读数（0..1）。`kiai` 为 true/false 对应官方 `beatSyncProvider.CheckIsKiaiTime()`（第 109 行）。
   *
   * 执行顺序（严格照官方）：
   * 1) 先对现有 200 个 `frequencyAmplitudes` 逐个应用 `decayAmplitude(amp, elapsedMs)`
   *    （对应官方 `Update()`，每帧都执行，与「是否触发了 amplitude 更新」无关）。
   * 2) `updateAccumulatorMs += elapsedMs`；若 `>= TIME_BETWEEN_UPDATES`，则清零并调用
   *    `sampleTemporalAmplitudes()`，执行「应用更新」逻辑。
   *
   * 应用更新逻辑（对应官方 `updateAmplitudes()`，第 109–119 行）：
   *   `kiaiMultiplier = kiai ? 1 : 0.5`
   *   逐个 `i`：`target = temporal[(i + indexOffset) % BARS_PER_VISUALISER] * kiaiMultiplier`，
   *   只在 `target > frequencyAmplitudes[i]` 时抬升（**只上不下**，下落交给每帧的衰减）。
   *   最后 `indexOffset = (indexOffset + INDEX_CHANGE) % BARS_PER_VISUALISER`。
   */
  step(elapsedMs: number, sampleTemporalAmplitudes: () => readonly number[], kiai: boolean): void {
    // 1) 官方 `Update()`：每帧无条件衰减（第 134–142 行）。
    for (let i = 0; i < BARS_PER_VISUALISER; i++) {
      this.frequencyAmplitudes[i] = decayAmplitude(this.frequencyAmplitudes[i], elapsedMs)
    }

    // 2) 官方 `Scheduler.AddDelayed(updateAmplitudes, time_between_updates, true)` +
    //    `delayed.PerformRepeatCatchUpExecutions = false`（`LoadComplete()`，第 126-127 行）。
    //    修复轮 2（leader 裁定 2026-09-23 item 9）：`ScheduledDelegate.SetNextExecution()`
    //    （`osu.Framework/Threading/ScheduledDelegate.cs`）的真实语义是
    //    `ExecutionTime += RepeatInterval`（无条件累加，天然保留"这一轮超出多少"的余数）——只有
    //    `!PerformRepeatCatchUpExecutions && ExecutionTime < currentTime`（落后了不止一整个周期）
    //    时才把 `ExecutionTime` 拍平到 `currentTime + RepeatInterval`（丢弃积压、不连环补跑）。
    //    此前的实现每次触发都无条件把累加器清零——即使只多出 1ms 的余数也照丢不误，等价于每次都在
    //    "追赶"，与官方"只有落后超过一整个周期才丢积压"不符。改成：先减去一个周期（保留余数），
    //    若减完还是 `>= TIME_BETWEEN_UPDATES`（意味着落后了不止一整个周期）才清零（对应官方的
    //    "拍平"分支）——`step()` 每帧只调用一次、不含 while 循环，所以"落后超过一整个周期"这一帧
    //    仍然只触发一次更新，不会连环补跑，语义与官方一致。
    this.updateAccumulatorMs += elapsedMs
    if (this.updateAccumulatorMs < TIME_BETWEEN_UPDATES) return
    this.updateAccumulatorMs -= TIME_BETWEEN_UPDATES
    if (this.updateAccumulatorMs >= TIME_BETWEEN_UPDATES) this.updateAccumulatorMs = 0

    // 惰性求值：只有真的触发更新时才去采样（与官方「回调被调度到才跑 updateAmplitudes」一致）。
    const temporalAmplitudes = sampleTemporalAmplitudes()
    const kiaiMultiplier = kiai ? KIAI_AMPLITUDE_MULTIPLIER : NON_KIAI_AMPLITUDE_MULTIPLIER

    for (let i = 0; i < BARS_PER_VISUALISER; i++) {
      // 官方对 `temporalAmplitudes` 的索引同样只走到 bars_per_visualiser，且 `%` 保证不越界；
      // 这里的 `?? 0` 只兜住调用方给的数组比 BARS_PER_VISUALISER 还短（官方数组恒为 256）。
      const source = temporalAmplitudes[(i + this.indexOffset) % BARS_PER_VISUALISER] ?? 0
      const targetAmplitude = source * kiaiMultiplier

      if (targetAmplitude > this.frequencyAmplitudes[i]) this.frequencyAmplitudes[i] = targetAmplitude
    }

    this.indexOffset = (this.indexOffset + INDEX_CHANGE) % BARS_PER_VISUALISER
  }
}

/**
 * 267：把 `AnalyserNode.getFloatFrequencyData()` 的 dB 读数换算成引擎要的线性幅值（前 `BARS_PER_VISUALISER` 个 bin）。
 *
 * 官方 `LogoVisualisation.cs:153` 读的是音轨现成的频谱（`ChannelAmplitudes.FrequencyAmplitudes`，BASS `FFT512`，
 * 每个 bin 值域 0–1），不在 UI 线程算 FFT。Web Audio 里对应的现成频谱就是 `AnalyserNode` 的原生 FFT：
 * 此前（修复轮 7 起）改成在主线程对时域采样自己算 DFT，每次 8–18 ms，整条链路的目的只是为了拿到「窗函数与归一化可控」，
 * 而这两样用 Web Audio 规范里写死的定义反推就行，不需要自己算。
 *
 * 规范（Web Audio 1.1 §AnalyserNode，Chromium / Firefox / Safari 同）：对最近 `fftSize` 个样本加 Blackman 窗
 * （alpha = 0.16：`w[n] = 0.42 - 0.5·cos(2πn/N) + 0.08·cos(4πn/N)`），做 FFT，每个 bin 的幅值除以 `fftSize`，
 * `getFloatFrequencyData()` 返回 `20·log10(幅值)`（不钳到 min/maxDecibels，静音是 -Infinity）。
 * `smoothingTimeConstant` 必须为 0，否则幅值会跨读数做指数平滑（`jukebox.ts` 的 `#ensureAnalyser()` 设了）。
 *
 * 归一化与旧实现同口径——**满幅 bin 对齐正弦的峰值 bin 读到 1.0**（这是从 BASS 文档「每个 bin 值域 0 到 1」反推的实现决策，
 * 不是逐位对照过的官方常量，见下）：窗后 DFT 在峰值 bin 的幅值是 `(A/2)·Σw[n]`，Blackman 窗 `Σw[n] = 0.42·N`，
 * 除以 `N` 之后分析器读到 `0.21·A`，所以 `A = 线性值 / 0.21`。
 *
 * 与改前（Hann 窗）的数值差别，只在窗函数：bin 对齐的单频峰值逐位一致；Blackman 主瓣更宽（±3 bin，Hann ±2 bin）、旁瓣更低；
 * 宽带噪声每个 bin 的平均读数高约 7.3%（噪声等效带宽之比 √0.3046/0.42 对 √0.375/0.5）。BASS 官方用的是 Hann
 * （un4seen 文档：「A Hann window is applied to the sample data」），所以这是一处刻意接受的小偏差：AnalyserNode 的窗函数不可配置。
 * 想要逐位 Hann 的话只能回到自算 FFT（512 点基 2 FFT 约几十微秒，不需要 DFT 的 O(N·200)）——本票按 brief 走原生分析器。
 *
 * 返回长度恒为 `BARS_PER_VISUALISER`；输入 bin 不够 200 个时超出部分为 0；NaN / -Infinity 读成 0。
 */
export const ANALYSER_BLACKMAN_COHERENT_GAIN = 0.42
export function analyserDbToAmplitudes(frequencyDb: ArrayLike<number>): number[] {
  const out = new Array<number>(BARS_PER_VISUALISER).fill(0)
  const bins = Math.min(BARS_PER_VISUALISER, frequencyDb.length)
  const scale = 2 / ANALYSER_BLACKMAN_COHERENT_GAIN // = 1 / 0.21
  for (let k = 0; k < bins; k++) {
    const db = frequencyDb[k]!
    // `db > -Infinity` 同时挡掉 NaN（比较为 false）与 -Infinity。
    if (db > Number.NEGATIVE_INFINITY) out[k] = Math.pow(10, db / 20) * scale
  }
  return out
}

// -------------------------------------------------------------------------------------------
// 绘制：一轮 200 根条拼成一条 SVG 路径（46b）。
// -------------------------------------------------------------------------------------------

/** 条宽 ÷ 彩球直径：官方 `LogoVisualisation.cs:220` 的 `size * sqrt(2 * (1 - cos(360° / bars_per_visualiser))) / 2`
 *  （相邻两根条中心在半径 1 的圆上的弦长的一半 × 直径，200 根条在球边上首尾相接）。≈ 0.0157073。 */
export const LOGO_BAR_WIDTH_FACTOR = Math.sqrt(2 * (1 - Math.cos((2 * Math.PI) / BARS_PER_VISUALISER))) / 2

/** 路径坐标保留 3 位小数（SVG 用户单位 = CSS px，见 `LogoVisualiser.svelte`）。 */
function coord(v: number): string {
  return String(Math.round(v * 1000) / 1000)
}

/**
 * 46b：返回一个「振幅 + 直径 → 一轮 200 根条的路径 `d`」的函数。频谱环原先是 1000 个 `<rect>`，每帧改写 2000 个属性
 * （c-meas 实测去掉这些写入每帧少 5 ms）；改成每轮一条 `<path>` 之后每帧只改 5 个 `d`。
 *
 * 几何与原来的 rect 逐根相同：第 i 根是 `x=-w/2, y=-(R+L), width=w, height=L` 的矩形再 `rotate(i × 360/200)`，
 * R = 直径/2（条根落在球边），w = 直径 × `LOGO_BAR_WIDTH_FACTOR`，L = 直径 × `LOGO_BAR_RATIO` × 振幅。
 * 转角 θ 处径向单位向量 (sinθ, −cosθ)、切向 (cosθ, sinθ)，四个角写成 `M 根左 l 根左→根右 l 根右→尖右 l 尖右→尖左 z`：
 * 只有中间那一段随振幅变，根部与两条横边只随直径变，按直径缓存成字符串，每帧每根条只格式化两个数。
 * 振幅为 0 的条退化成根部的一条线（不占面积，不画任何东西），与原来高度为 0 的 rect 一样；条数恒为 200，
 * 每轮的顺序就是索引 i（端到端按这个顺序把每根条拆回来量屏幕几何）。
 * 112：振幅低于死区 `AMPLITUDE_DEAD_ZONE`（严格小于；官方 `LogoVisualisation.cs:211` 直接 `continue` 跳过）的条同样退化成零长度——不从路径里省掉，
 * 否则索引与 M 的顺序错位；面积为零，画面与官方等价。
 *
 * 同一条路径里的 200 根条互不重叠（条宽就是相邻条在球边上的弦长，往外只会分开），所以单条路径的填充与逐根绘制一样；
 * 5 轮之间的叠加（同一角度上 5 根条按加法求和）靠每轮各自一条路径、各自 `plus-lighter`，见 `LogoVisualiser.svelte`。
 */
export function createVisualiserRoundPath(): (amplitudes: readonly number[], diameter: number) => string {
  const n = BARS_PER_VISUALISER
  const sin = new Float64Array(n)
  const cos = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const theta = (i / n) * 2 * Math.PI
    sin[i] = Math.sin(theta)
    cos[i] = Math.cos(theta)
  }
  let builtFor = Number.NaN
  const heads: string[] = new Array<string>(n)
  const tails: string[] = new Array<string>(n)
  return (amplitudes, diameter) => {
    if (diameter !== builtFor) {
      const r = diameter / 2
      const w = diameter * LOGO_BAR_WIDTH_FACTOR
      for (let i = 0; i < n; i++) {
        const s = sin[i]!
        const c = cos[i]!
        heads[i] = `M${coord(r * s - (w / 2) * c)} ${coord(-r * c - (w / 2) * s)}l${coord(w * c)} ${coord(w * s)}l`
        tails[i] = `l${coord(-w * c)} ${coord(-w * s)}z`
      }
      builtFor = diameter
    }
    const maxLength = diameter * LOGO_BAR_RATIO
    let d = ''
    for (let i = 0; i < n; i++) {
      // 112：官方 `LogoVisualisation.cs:211` `if (audioData[i] < amplitude_dead_zone) continue;`（严格小于）。路径里条数与顺序要保持（索引 = M 的出现顺序），
      // 所以死区内的条长度当 0：根部一条线，面积为零，画面与官方的 `continue` 等价。
      const a = amplitudes[i] ?? 0
      const length = a < AMPLITUDE_DEAD_ZONE ? 0 : maxLength * a
      d += heads[i]! + coord(length * sin[i]!) + ' ' + coord(-length * cos[i]!) + tails[i]!
    }
    return d
  }
}

// -------------------------------------------------------------------------------------------
// 命令式外壳：把引擎接到一个真实 rAF 循环上（风格比照 `src/shell/beatSync.ts` 的 `attachBeatSync`）。
// -------------------------------------------------------------------------------------------

export interface LogoVisualiserSource {
  /** 已经把所有登记的振幅源求和之后的结果（对应官方 `addAmplitudesFromSource` 对多个
   *  `IHasAmplitudes` 的累加，第 149–160 行），长度 >= `BARS_PER_VISUALISER`，值域不限
   *  （求和可能超过 1，官方也没有对求和结果做归一化）。 */
  readonly getTemporalAmplitudes: () => readonly number[]
  /** 对应官方 `beatSyncProvider.CheckIsKiaiTime()`（第 109 行）。 */
  readonly kiai: boolean
}

export interface LogoVisualiserScheduler {
  /** 等价 `requestAnimationFrame`：接受一个「下一帧调用」回调，返回一个句柄。 */
  request(callback: (nowMs: number) => void): number
  /** 等价 `cancelAnimationFrame`。 */
  cancel(handle: number): void
  /** 等价 `performance.now()`——测试可以注入可控时钟。 */
  now(): number
}

export interface LogoVisualiserHandle {
  /** 停止 rAF 循环（调用方即将卸载/重建视觉元素）。 */
  detach(): void
}

function defaultScheduler(): LogoVisualiserScheduler {
  return {
    request: (cb) => requestAnimationFrame(cb),
    cancel: (handle) => cancelAnimationFrame(handle),
    now: () => performance.now(),
  }
}

/** 「当前没有可用的音频分析源」时喂给引擎的全零 temporal（见 `attachLogoVisualiser`）。冻结以防
 *  被任何一个消费方原地改写。 */
const ZERO_TEMPORAL_AMPLITUDES: readonly number[] = Object.freeze(new Array(BARS_PER_VISUALISER).fill(0))

/**
 * 每帧调用 `getSource()`：返回 `null` 代表「当前没有可用的音频分析源」（例如尚未选中任何预览
 * 曲目），此时按 `kiai = false`、temporal 全零处理（引擎会继续对已有振幅做衰减，最终收敛到 0，
 * **不是保持不动**——`updateAmplitudes()` 的「只上不下」不会把已有的非零值压回去，唯一的下落途径
 * 就是每帧衰减）。
 *
 * `onFrame` 在每帧 `step()` 之后被调用一次，参数是最新的 amplitudes 快照（普通数组拷贝，不是内部
 * 引用，避免调用方拿到的数组随下一帧被引擎原地修改）。
 *
 * 首帧 `elapsedMs` 传 0（此时 `lastNowMs` 尚未建立，没有真实时间差可言；传 NaN/undefined 会污染
 * 引擎内部状态）。
 */
export function attachLogoVisualiser(
  getSource: () => LogoVisualiserSource | null,
  onFrame: (amplitudes: readonly number[]) => void,
  scheduler: LogoVisualiserScheduler = defaultScheduler(),
): LogoVisualiserHandle {
  const engine = new LogoVisualiserEngine()
  let handle: number | null = null
  let lastNowMs: number | null = null

  function tick(nowMs: number): void {
    const elapsedMs = lastNowMs === null ? 0 : nowMs - lastNowMs
    lastNowMs = nowMs

    const source = getSource()
    if (source === null) {
      engine.step(elapsedMs, () => ZERO_TEMPORAL_AMPLITUDES, false)
    } else {
      engine.step(elapsedMs, source.getTemporalAmplitudes, source.kiai)
    }

    onFrame(engine.amplitudes.slice())
    handle = scheduler.request(tick)
  }

  handle = scheduler.request(tick)

  return {
    detach(): void {
      if (handle !== null) scheduler.cancel(handle)
      handle = null
    },
  }
}
