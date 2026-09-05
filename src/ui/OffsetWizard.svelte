<script lang="ts">
  // 延迟校准向导（模态）。
  //
  // 存在理由：设置里原本只有一个裸的「音频偏移 ±ms」滑块 —— 玩家根本无从知道该填多少，等于没有。
  // 节奏游戏里这个值是体验的地基，官方客户端为此专门做了一条校准流程。这里做的是同一件事：
  // 放稳定节拍 → 玩家跟着敲 → 统计他敲的时刻与"真正听到"的时刻之差 → 剔除离群值 → 给建议值。
  //
  // -------------------------------------------------------------------------------------------
  // 时间基准（这是整个向导唯一真正要紧的地方，写清楚免得被人"顺手优化"掉）
  // -------------------------------------------------------------------------------------------
  // 节拍是用 Web Audio 提前排程的：第 n 拍排在 AudioContext 时间 `startCtx + n * period`。
  // 但排程时间 ≠ 玩家听到的时间，两者差一个输出管线延迟。要拿到"听到的墙钟时刻"，用
  // `AudioContext.getOutputTimestamp()`：它返回一对 { contextTime, performanceTime }，语义是
  // "此刻正从扬声器送出的那一帧，其 context 时间是 contextTime，对应墙钟 performanceTime"。
  // 于是：
  //     heardAtPerf(n) = anchorPerf + (beatCtxTime(n) - anchorCtx) * 1000
  // 按键时刻直接取 KeyboardEvent.timeStamp（与 performance.now() 同基准，且是浏览器记录的
  // **硬件事件时刻**，比在 handler 里再读一次 performance.now() 少一段派发抖动）。
  //     误差 D = keyPerf - heardAtPerf(nearest beat)      D > 0 表示"敲晚了"
  //
  // getOutputTimestamp 不可用 / 返回 0 时退回等价的 outputLatency 模型（与 AudioClock 同一套公式），
  // 见 anchorNow()。
  //
  // 为什么建议值 = D 的均值（而不是"当前偏移 + D"）：
  //   AudioClock.getCurrentTimeMs() = 原始曲时 − baseLatencyMs − userOffsetMs。
  //   一个"零个人偏差"的玩家，在听到曲时 T 的瞬间按下，引擎读到的正是 T − userOffset。
  //   本向导测出的 D 已经把设备输出延迟扣干净了，剩下的就是纯粹的个人/残余偏差，
  //   所以令 userOffset = D 即可把判定中心搬到玩家真正的击打中心上。
  // -------------------------------------------------------------------------------------------
  import { onDestroy, onMount } from 'svelte'
  import { audioManager } from '../audio/AudioManager'

  interface Props {
    /** 当前已保存的偏移，用于「保持原值」对比显示。 */
    currentOffsetMs: number
    onApply: (ms: number) => void
    onClose: () => void
  }
  let { currentOffsetMs, onApply, onClose }: Props = $props()

  const BPM = 120
  const PERIOD_MS = 60000 / BPM
  /** 前若干拍只放不采：给玩家进入节奏、也给音频管线预热。 */
  const WARMUP_BEATS = 4
  /** 采样目标数；到量自动进入结果页。 */
  const TARGET_TAPS = 16
  /** 超出这个范围的按键不算"跟着这一拍敲"，直接丢弃（半个拍距 = 250ms）。 */
  const MAX_ABS_MS = PERIOD_MS / 2

  type Phase = 'intro' | 'running' | 'done'
  let phase = $state<Phase>('intro')

  // 模态的键盘可达性：挂载即把焦点放到主行动按钮；Tab 在模态内循环（下方 handleKeydown 的
  // 焦点陷阱），Esc 关闭 —— 纯键盘用户既进得来也出得去，且不会 Tab 到模态背后的设置页。
  let modalEl: HTMLElement | undefined = $state()
  let introStartEl: HTMLButtonElement | undefined = $state()
  onMount(() => {
    introStartEl?.focus()
  })

  let taps = $state<number[]>([])
  let beatIndex = $state(0)
  /** 只用于视觉脉冲：最近一次"应当听到"的拍号。 */
  let pulseSeq = $state(0)
  let lastTapMs = $state<number | null>(null)
  let discarded = $state(0)

  let ctx: AudioContext | null = null
  let masterGain: GainNode | null = null
  let startCtxTime = 0
  let scheduledUpTo = 0
  let schedulerHandle: ReturnType<typeof setInterval> | undefined
  let pulseHandle: ReturnType<typeof setInterval> | undefined

  // 设备侧延迟：与 engine/AudioClock.ts 用的是同一个表达式，显示出来是为了让玩家明白
  // "系统已经替你补了 X ms，你现在校准的是在这之上的个人偏差"。
  let outputLatencyMs = $state<number | null>(null)
  let baseLatencyMs = $state<number | null>(null)
  let timebase = $state<'outputTimestamp' | 'outputLatency'>('outputTimestamp')

  /** 手动微调（在建议值基础上 ±），应用时叠加。 */
  let manualNudge = $state(0)

  // ---- 统计：中位数 + MAD 剔除离群值 ------------------------------------------------------------
  function median(sorted: number[]): number {
    if (sorted.length === 0) return 0
    const mid = sorted.length >> 1
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  }

  interface Stats {
    kept: number[]
    rejected: number[]
    mean: number
    sd: number
  }

  /**
   * 用 MAD（中位数绝对偏差）而不是均值±2σ 来剔除离群值：一次手滑打成 200ms 会把均值和 σ 一起
   * 拉大，用均值筛的话那个坏点反而筛不掉。MAD 对离群值不敏感，1.4826 是把 MAD 换算成正态 σ 的常数。
   */
  function computeStats(samples: number[]): Stats {
    if (samples.length === 0) return { kept: [], rejected: [], mean: 0, sd: 0 }
    const sorted = [...samples].sort((a, b) => a - b)
    const med = median(sorted)
    const mad = median([...samples.map((s) => Math.abs(s - med))].sort((a, b) => a - b))
    const sigma = mad * 1.4826
    // 全部样本高度一致时 MAD 可能为 0 —— 那就没有离群值可剔，全留。
    const limit = sigma > 0.5 ? sigma * 2.5 : Infinity
    const kept: number[] = []
    const rejected: number[] = []
    for (const s of samples) (Math.abs(s - med) <= limit ? kept : rejected).push(s)
    const base = kept.length > 0 ? kept : samples
    const mean = base.reduce((a, b) => a + b, 0) / base.length
    const variance = base.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, base.length - 1)
    return { kept, rejected, mean, sd: Math.sqrt(variance) }
  }

  const stats = $derived(computeStats(taps))
  const suggested = $derived(Math.round(stats.mean) + manualNudge)
  const progress = $derived(Math.min(1, taps.length / TARGET_TAPS))

  /** 标准差决定这次校准可不可信 —— 直接讲人话，别让玩家自己解读一个 σ 数字。 */
  const confidence = $derived(
    taps.length < 6 ? { label: '样本不足', tone: 'warn' as const, note: '至少需要 6 次有效敲击。' }
      : stats.sd <= 12 ? { label: '很稳', tone: 'good' as const, note: '离散度低，这个建议值可以直接用。' }
      : stats.sd <= 25 ? { label: '可用', tone: 'ok' as const, note: '有一定抖动，建议再测一轮取相近结果。' }
      : { label: '不稳', tone: 'warn' as const, note: '抖动偏大，可能是没跟上节拍或系统有卡顿，建议重测。' },
  )

  const tendency = $derived(
    taps.length === 0 ? '—'
      : stats.mean > 6 ? '你整体偏晚'
      : stats.mean < -6 ? '你整体偏早'
      : '你基本压在拍上',
  )

  // ---- 打点分布图 ------------------------------------------------------------------------------
  //
  // 坐标轴是**自适应**的：以本次样本的中位数为中心，半量程取"能把所有点装进来"和"至少 ±30ms"
  // 里的较大者。固定成 ±120ms 是行不通的 —— 蓝牙耳机的偏移动辄 100ms 以上，那种情况下所有点会
  // 一起挤到画布最左/最右边、叠成一个点，分布图恰好在最该看清楚的时候变成一条边线。
  // （这是截图验证发现的：均值 −169ms 时 16 个点全被夹到左边缘，只看得见一个。）
  const PLOT_MIN_HALF_MS = 30
  const PLOT_MAX_HALF_MS = 260

  const plotCenter = $derived(taps.length === 0 ? 0 : Math.round(median([...taps].sort((a, b) => a - b))))
  const plotHalf = $derived(
    taps.length === 0
      ? PLOT_MIN_HALF_MS
      : Math.min(
          PLOT_MAX_HALF_MS,
          Math.max(PLOT_MIN_HALF_MS, ...taps.map((v) => Math.abs(v - plotCenter) * 1.18)),
        ),
  )
  /** ms → 0..1 的画布横向位置。越界的点贴边显示（仍然看得见"有一个离群点"）。 */
  function plotX(v: number): number {
    const clamped = Math.max(-plotHalf, Math.min(plotHalf, v - plotCenter))
    return (clamped / plotHalf + 1) / 2
  }

  const plotDots = $derived(
    taps.map((v, i) => ({
      v,
      i,
      x: plotX(v),
      // 纵向按顺序错开，避免多个相近样本叠成一个点看不出密度。这个取模在 JS 里算 ——
      // CSS 的 mod() 是 Values-4 的新函数，浏览器支持还不齐，落到旧引擎上整排点会全叠在顶端。
      y: i % 7,
      out: stats.rejected.includes(v),
    })),
  )
  const meanX = $derived(plotX(stats.mean))
  const sdSpan = $derived(Math.min(1, stats.sd / plotHalf))
  /** 0ms（"正好压在拍上"）在自适应坐标轴上的位置；跑到画布外时不画这条线。 */
  const zeroX = $derived(plotX(0))
  const zeroVisible = $derived(Math.abs(0 - plotCenter) <= plotHalf)
  const axisLabels = $derived([
    Math.round(plotCenter - plotHalf),
    plotCenter,
    Math.round(plotCenter + plotHalf),
  ])

  // ---- 节拍合成 --------------------------------------------------------------------------------
  //
  // 不引入任何新音频资产（版权边界）：一段带指数衰减包络的正弦，重拍 1320Hz / 弱拍 880Hz。
  function scheduleClick(at: number, accent: boolean): void {
    if (!ctx || !masterGain) return
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(accent ? 1320 : 880, at)
    env.gain.setValueAtTime(0.0001, at)
    env.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.32, at + 0.002)
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.06)
    osc.connect(env)
    env.connect(masterGain)
    osc.start(at)
    osc.stop(at + 0.09)
  }

  /** { contextTime, performanceTime } 锚点：把 AudioContext 时间换算成墙钟时间。 */
  function anchorNow(): { ctxTime: number; perfMs: number } {
    if (!ctx) return { ctxTime: 0, perfMs: performance.now() }
    const ts = ctx.getOutputTimestamp?.()
    if (ts && ts.contextTime && ts.performanceTime) {
      timebase = 'outputTimestamp'
      return { ctxTime: ts.contextTime, perfMs: ts.performanceTime }
    }
    // 退路：getOutputTimestamp 不可用时，用 AudioClock 同款的 outputLatency 模型 ——
    // 此刻听到的是 currentTime 之前 outputLatency 秒排出去的那一帧。
    timebase = 'outputLatency'
    const latency = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? ctx.baseLatency ?? 0
    return { ctxTime: ctx.currentTime - latency, perfMs: performance.now() }
  }

  function pump(): void {
    if (!ctx) return
    const horizon = ctx.currentTime + 0.35
    while (scheduledUpTo < horizon) {
      const n = Math.round((scheduledUpTo - startCtxTime) / (PERIOD_MS / 1000))
      scheduleClick(scheduledUpTo, n % 4 === 0)
      scheduledUpTo += PERIOD_MS / 1000
    }
  }

  async function start(): Promise<void> {
    stop()
    taps = []
    discarded = 0
    manualNudge = 0
    lastTapMs = null
    beatIndex = 0
    phase = 'running'

    // 共享 context（src/audio/AudioManager.ts）。**不要**改回 `new AudioContext()`：
    // 校准测的是"这台设备上引擎实际用的那条输出管线"的延迟，用另一个 context 测出来的
    // outputLatency 未必与游玩时那条一致；而且浏览器对同时存活的 context 数量有硬上限。
    const audio = audioManager.context
    ctx = audio
    await audioManager.resume()
    // 节拍器归入「音效」总线：它是 UI 音效，理应跟着设置里的音效音量走（与 hitsound 同一条链）。
    // 本地这一级 gain 只做包络汇总，永远是 1。
    masterGain = audio.createGain()
    masterGain.gain.value = 1
    masterGain.connect(audioManager.effectGain)

    const lat = (audio as AudioContext & { outputLatency?: number }).outputLatency
    outputLatencyMs = typeof lat === 'number' && lat > 0 ? lat * 1000 : null
    baseLatencyMs = typeof audio.baseLatency === 'number' ? audio.baseLatency * 1000 : null

    // 留 0.25s 起步余量，第一拍不会因为排程赶不上而被丢。
    startCtxTime = audio.currentTime + 0.25
    scheduledUpTo = startCtxTime
    pump()
    schedulerHandle = setInterval(pump, 60)

    // 视觉脉冲跟着"听到的时刻"走，而不是排程时刻 —— 否则圈会比声音早一个输出延迟。
    pulseHandle = setInterval(() => {
      if (!ctx) return
      const a = anchorNow()
      const heardBeat = Math.floor((a.ctxTime - startCtxTime) / (PERIOD_MS / 1000)) + 1
      if (heardBeat > beatIndex) {
        beatIndex = heardBeat
        pulseSeq++
      }
    }, 16)
  }

  function stop(): void {
    if (schedulerHandle) clearInterval(schedulerHandle)
    if (pulseHandle) clearInterval(pulseHandle)
    schedulerHandle = undefined
    pulseHandle = undefined
    // 共享 context 不能关闭（关掉就是全 app 静音且不可恢复）—— 只把本向导挂上去的那一级
    // gain 从总线摘掉。已排程但尚未发声的 click 因此立即失声，与旧版 close() 的效果一致。
    if (masterGain) {
      masterGain.disconnect()
      masterGain = null
    }
    ctx = null
  }

  function registerTap(eventTimeStampMs: number): void {
    if (phase !== 'running' || !ctx) return
    const a = anchorNow()
    // 按键墙钟时刻 → AudioContext 时间轴（"玩家此刻听到的是曲子的哪一秒"）。
    const keyCtxTime = a.ctxTime + (eventTimeStampMs - a.perfMs) / 1000
    const beatsElapsed = (keyCtxTime - startCtxTime) / (PERIOD_MS / 1000)
    const nearest = Math.round(beatsElapsed)
    if (nearest < WARMUP_BEATS) return // 预热拍不采样
    const deltaMs = (beatsElapsed - nearest) * PERIOD_MS
    if (!Number.isFinite(deltaMs) || Math.abs(deltaMs) > MAX_ABS_MS - 1) {
      discarded++
      return
    }
    lastTapMs = deltaMs
    taps = [...taps, deltaMs]
    if (taps.length >= TARGET_TAPS) finish()
  }

  function finish(): void {
    stop()
    phase = 'done'
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.repeat) return
    if (e.code === 'Escape') {
      e.preventDefault()
      cancel()
      return
    }
    // 焦点陷阱：非采样阶段用 Tab 在模态内的可聚焦控件间循环，不让焦点漏到模态背后的设置页。
    // 采样阶段（running）下方已吃掉所有按键，Tab 自然出不去。
    if (e.code === 'Tab' && (phase === 'intro' || phase === 'done') && modalEl) {
      const focusables = Array.from(
        modalEl.querySelectorAll<HTMLElement>('button:not([disabled]), input, select, [tabindex]:not([tabindex="-1"])'),
      )
      if (focusables.length > 0) {
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (e.shiftKey && active === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && active === last) {
          e.preventDefault()
          first.focus()
        }
      }
      return
    }
    if (phase === 'intro') {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault()
        void start()
      }
      return
    }
    if (phase !== 'running') return
    // 采样期间吃掉所有普通按键，避免空格顺带触发底下的按钮。
    e.preventDefault()
    // KeyboardEvent.timeStamp 与 performance.now() 同基准，是浏览器记的硬件事件时刻。
    registerTap(e.timeStamp)
  }

  function cancel(): void {
    stop()
    onClose()
  }

  function apply(): void {
    stop()
    onApply(suggested)
    onClose()
  }

  onDestroy(stop)
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- 模态本体。遮罩点击 = 取消；键盘在 window 上监听（采样期间必须无视焦点在哪）。 -->
<div class="ow-scrim" role="presentation" onclick={cancel}></div>
<div class="ow-modal" role="dialog" aria-modal="true" aria-label="延迟校准向导" bind:this={modalEl}>
  <header class="ow-head">
    <span class="ow-head-bar shear" aria-hidden="true"></span>
    <div class="ow-titles">
      <h3>延迟校准<span class="ow-latin" aria-hidden="true">CALIBRATION</span></h3>
      <p>跟着节拍敲 {TARGET_TAPS} 次，向导会算出你的个人偏差并给出建议偏移。</p>
    </div>
    <button class="ow-close" onclick={cancel} aria-label="关闭校准向导">✕</button>
  </header>

  <!-- 设备侧延迟：这是"系统已经替你补掉的部分"，让玩家明白自己校的到底是什么。
       这三项都要等 AudioContext 真的建起来（点「开始」）才有值 —— 在那之前显示占位文案，
       而不是把默认值当成实测结果摆出来。 -->
  <div class="ow-device">
    <span class="ow-dev-cap">
      设备输出延迟 · 引擎已自动补偿{#if phase === 'intro'}（开始后测得）{/if}
    </span>
    <div class="ow-dev-row">
      <span class="ow-dev-item">
        <i>outputLatency</i>
        <b class="num">{phase === 'intro' ? '—' : outputLatencyMs === null ? '不可用' : `${outputLatencyMs.toFixed(1)} ms`}</b>
      </span>
      <span class="ow-dev-item">
        <i>baseLatency</i>
        <b class="num">{phase === 'intro' ? '—' : baseLatencyMs === null ? '不可用' : `${baseLatencyMs.toFixed(1)} ms`}</b>
      </span>
      <span class="ow-dev-item">
        <i>时间基准</i>
        <b>{phase === 'intro' ? '—' : timebase === 'outputTimestamp' ? 'getOutputTimestamp' : 'outputLatency 模型'}</b>
      </span>
    </div>
    {#if phase !== 'intro'}
      <p class="ow-dev-note">
        以上是系统已经自动补偿掉的部分。你这次校准的是<b>在此之上的个人偏差</b>：听觉反应、屏幕延迟、按键行程。
      </p>
    {/if}
  </div>

  {#if phase === 'intro'}
    <div class="ow-body ow-intro">
      <ol class="ow-steps">
        <!-- 正文一律裹在 .ow-step-text 里：li 是 flex 容器且有 gap，行内的 <b>/<code> 会各自
             变成 flex item，在强调词两侧多出两段间隙（截图里"实际游玩时"就是这样被撑开的）。 -->
        <li><span class="ow-idx num">1</span><span class="ow-step-text">戴上你<b>实际游玩时</b>用的耳机 / 音箱，音量调到平时的大小。</span></li>
        <li><span class="ow-idx num">2</span><span class="ow-step-text">点「开始测量」后会响起 {BPM} BPM 的节拍，前 {WARMUP_BEATS} 拍只用来跟节奏、不计入统计。</span></li>
        <li><span class="ow-idx num">3</span><span class="ow-step-text">之后每听到一声就按一次空格（任意键都行），共采集 {TARGET_TAPS} 次。</span></li>
        <li><span class="ow-idx num">4</span><span class="ow-step-text">凭听觉敲，不要盯着屏幕上的圈 —— 校的是音频延迟，看着画面敲会把结果带偏。</span></li>
      </ol>
      <button class="ow-primary shear" bind:this={introStartEl} onclick={() => void start()}>
        <span class="unshear">开始测量</span>
      </button>
    </div>
  {:else if phase === 'running'}
    <div class="ow-body ow-running">
      {#key pulseSeq}
        <div class="ow-pulse" class:accent={beatIndex % 4 === 1}>
          <span class="ow-pulse-ring"></span>
          <span class="ow-pulse-core"></span>
        </div>
      {/key}
      <p class="ow-prompt">
        {beatIndex <= WARMUP_BEATS ? '先跟上节奏…' : '听到一声就按一次'}
      </p>
      <div class="ow-progress">
        <span class="ow-progress-fill" style="--p: {progress}"></span>
      </div>
      <p class="ow-count">
        <span class="num">{taps.length}</span> / {TARGET_TAPS}
        {#if lastTapMs !== null}
          <span class="ow-last" class:late={lastTapMs > 0}>
            上一次 {lastTapMs > 0 ? '晚' : '早'} {Math.abs(lastTapMs).toFixed(0)} ms
          </span>
        {/if}
        {#if discarded > 0}<span class="ow-drop">已丢弃 {discarded} 次偏离过大的按键</span>{/if}
      </p>
      <div class="ow-run-actions">
        <button class="ow-ghost" onclick={cancel}>取消</button>
        <button class="ow-ghost" onclick={finish} disabled={taps.length < 6}>提前结束并统计</button>
      </div>
    </div>
  {:else}
    <div class="ow-body ow-result">
      <div class="ow-verdict">
        <div class="ow-suggest">
          <span class="ow-sug-cap">建议偏移</span>
          <span class="ow-sug-value num">
            {suggested > 0 ? '+' : suggested < 0 ? '−' : '±'}{Math.abs(suggested)}<i>ms</i>
          </span>
          <span class="ow-sug-prev">当前值 {currentOffsetMs > 0 ? '+' : ''}{currentOffsetMs} ms</span>
        </div>
        <dl class="ow-stats">
          <div><dt>有效样本</dt><dd class="num">{stats.kept.length} / {taps.length}</dd></div>
          <div><dt>平均偏移</dt><dd class="num">{stats.mean.toFixed(1)} ms</dd></div>
          <div><dt>标准差 σ</dt><dd class="num">{stats.sd.toFixed(1)} ms</dd></div>
          <div><dt>倾向</dt><dd>{tendency}</dd></div>
        </dl>
      </div>

      <div class="ow-conf tone-{confidence.tone}">
        <span class="ow-conf-tag">{confidence.label}</span>
        <span class="ow-conf-note">{confidence.note}</span>
      </div>

      <!-- 打点分布：每次按键一个点，左早右晚。竖线是均值，浅色带是 ±1σ。 -->
      <div class="ow-plot-wrap">
        <p class="ow-plot-cap">按键分布 · 左＝偏早 / 右＝偏晚</p>
        <div class="ow-plot">
          <span class="ow-plot-sd" style="--m: {meanX}; --sd: {sdSpan}"></span>
          {#if zeroVisible}
            <span class="ow-plot-zero" style="--z: {zeroX}"></span>
          {/if}
          <span class="ow-plot-mean" style="--m: {meanX}"></span>
          {#each plotDots as d (d.i)}
            <span class="ow-dot" class:out={d.out} style="--x: {d.x}; --y: {d.y}; --i: {d.i}" title="{d.v.toFixed(1)} ms"></span>
          {/each}
        </div>
        <div class="ow-plot-axis">
          {#each axisLabels as label}
            <span>{label > 0 ? `+${label}` : label} ms</span>
          {/each}
        </div>
        {#if !zeroVisible}
          <p class="ow-plot-note">坐标轴已按本次样本自动缩放，0ms（正好压在拍上）在画面之外。</p>
        {/if}
        {#if stats.rejected.length > 0}
          <p class="ow-plot-note">空心点为被剔除的离群值（{stats.rejected.length} 个），未计入建议值。</p>
        {/if}
      </div>

      <div class="ow-tune">
        <span class="ow-tune-cap">手动微调</span>
        <button class="ow-nudge" onclick={() => (manualNudge -= 1)} aria-label="建议值减少 1 毫秒">−1</button>
        <button class="ow-nudge" onclick={() => (manualNudge += 1)} aria-label="建议值增加 1 毫秒">＋1</button>
        <span class="ow-tune-val num">{manualNudge > 0 ? '+' : ''}{manualNudge} ms</span>
      </div>

      <div class="ow-actions">
        <button class="ow-ghost" onclick={cancel}>取消</button>
        <button class="ow-ghost" onclick={() => void start()}>重新测一次</button>
        <button class="ow-primary shear" onclick={apply}><span class="unshear">应用建议值</span></button>
      </div>
    </div>
  {/if}
</div>

<style>
  /* =============================================================================================
   * 延迟校准向导 —— 设置页里的模态流程。造型沿用全站设计系统：切角斜切的主行动按钮、小圆角描边的
   * 次要按钮、--accent 电光蓝、--s* 间距、--r* 圆角。
   * ============================================================================================= */
  .ow-scrim {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgba(4, 7, 13, 0.72);
    backdrop-filter: blur(3px);
    animation: owFade 180ms var(--ease-out);
  }

  @keyframes owFade {
    from { opacity: 0; }
    to   { opacity: 1; }
  }

  .ow-modal {
    position: fixed;
    z-index: 41;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(680px, calc(100vw - 48px));
    max-height: calc(100vh - 64px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--s4);
    padding: var(--s5) var(--s5) var(--s5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r3);
    /* 扁平化（P1 去渐变）：纯 surface-1 卡（原本是 surface-2 -> surface-1 的斜向渐变），
       层级靠已有的 --line-strong 描边 + 一条内侧细边高光。 */
    background: var(--surface-1);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), var(--shadow-2), 0 0 60px rgba(61, 157, 255, 0.10);
    animation: owRise 260ms var(--ease-spring) backwards;
  }

  @keyframes owRise {
    from { opacity: 0; transform: translate(-50%, calc(-50% + 18px)) scale(0.97); }
    to   { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  }

  .ow-head {
    display: flex;
    align-items: flex-start;
    gap: var(--s3);
  }

  .ow-head-bar {
    flex: none;
    width: 8px;
    height: 34px;
    border-radius: 1px;
    /* 扁平化：纯 accent 竖条（原本上亮下暗）。 */
    background: var(--accent);
    box-shadow: 0 0 12px color-mix(in srgb, var(--accent) 55%, transparent);
  }

  .ow-titles { flex: 1; min-width: 0; }

  .ow-titles h3 {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: var(--s3);
    font-size: 1.24rem;
    font-weight: 800;
    letter-spacing: 0.02em;
  }

  .ow-latin {
    font-size: 0.56rem;
    font-weight: 800;
    letter-spacing: 0.26em;
    color: var(--faint);
  }

  .ow-titles p {
    margin: 4px 0 0;
    font-size: 0.78rem;
    line-height: 1.55;
    color: var(--dim);
  }

  .ow-close {
    flex: none;
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: var(--r1);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--dim);
    font-size: 0.78rem;
    transition: color var(--t-fast) var(--ease-out), border-color var(--t-fast) var(--ease-out);
  }

  .ow-close:hover { color: var(--rose); border-color: var(--rose); }

  /* ---- 设备延迟条 ---- */
  .ow-device {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    padding: var(--s3) var(--s4);
    border-radius: var(--r2);
    border: 1px solid var(--line);
    background: var(--bg-deep);
  }

  .ow-dev-cap {
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.18em;
    color: var(--faint);
  }

  .ow-dev-row { display: flex; flex-wrap: wrap; gap: var(--s5); }

  .ow-dev-note {
    margin: 0;
    font-size: 0.72rem;
    line-height: 1.55;
    color: var(--faint);
  }

  .ow-dev-note b { color: var(--text-soft); font-weight: 700; }

  .ow-dev-item { display: flex; flex-direction: column; gap: 2px; }
  .ow-dev-item i { font-style: normal; font-size: 0.64rem; color: var(--faint); }
  .ow-dev-item b {
    font-size: 0.86rem;
    font-weight: 800;
    color: var(--text-soft);
    font-variant-numeric: tabular-nums;
  }

  .ow-body { display: flex; flex-direction: column; gap: var(--s4); }

  /* ---- 引导页 ---- */
  .ow-steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }

  .ow-steps li {
    display: flex;
    align-items: flex-start;
    gap: var(--s3);
    font-size: 0.82rem;
    line-height: 1.6;
    color: var(--text-soft);
  }

  .ow-step-text { flex: 1; min-width: 0; }
  .ow-step-text b { font-weight: 800; color: var(--text); }

  .ow-idx {
    flex: none;
    width: 18px;
    height: 18px;
    margin-top: 3px;
    display: grid;
    place-items: center;
    border-radius: 2px;
    background: var(--surface-3);
    color: var(--accent-bright);
    font-size: 0.64rem;
    font-weight: 800;
    transform: skewX(var(--shear));
  }

  /* 主行动按钮：切角斜切 + 实心蓝（全站主按钮语言）。 */
  .ow-primary {
    align-self: flex-start;
    padding: 11px 30px;
    border: none;
    border-radius: var(--r1);
    /* 扁平化：纯 accent 底 + 内侧细边高光。 */
    background: var(--accent);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28);
    color: var(--accent-ink);
    font-size: 0.9rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    box-shadow: var(--glow-soft);
    transition: transform var(--t-fast) var(--ease-out), box-shadow var(--t-base) var(--ease-out);
  }

  .ow-primary:hover { transform: translateY(-2px); box-shadow: var(--glow); }
  .ow-primary:active { transform: translateY(0) scale(0.97); }

  /* 次要按钮：小圆角描边。 */
  .ow-ghost {
    padding: 9px 18px;
    border-radius: var(--r2);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--text-soft);
    font-size: 0.82rem;
    font-weight: 700;
    transition: border-color var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                background var(--t-fast) var(--ease-out);
  }

  .ow-ghost:hover:not(:disabled) { border-color: var(--line-accent); color: var(--accent-bright); background: var(--surface-3); }
  .ow-ghost:disabled { opacity: 0.4; cursor: default; }

  /* ---- 采样页 ---- */
  .ow-running { align-items: center; }

  .ow-pulse {
    position: relative;
    width: 92px;
    height: 92px;
    display: grid;
    place-items: center;
  }

  .ow-pulse-ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 2px solid var(--accent);
    animation: owPulse 500ms var(--ease-out) forwards;
  }

  @keyframes owPulse {
    from { transform: scale(0.55); opacity: 1; }
    to   { transform: scale(1); opacity: 0; }
  }

  .ow-pulse-core {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    /* 扁平化：节拍球从"打了高光的球体"改成纯色圆盘 + 2px 亮边（与 GameplayTransition 的 .core
       同一处理），立体感交给描边与外发光。 */
    background: var(--accent);
    border: 2px solid var(--accent-bright);
    animation: owCore 300ms var(--ease-out);
  }

  .ow-pulse.accent .ow-pulse-core { width: 52px; height: 52px; }

  @keyframes owCore {
    from { transform: scale(1.3); }
    to   { transform: scale(1); }
  }

  .ow-prompt {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    color: var(--text);
  }

  .ow-progress {
    width: 100%;
    height: 6px;
    border-radius: 3px;
    background: var(--surface-4);
    overflow: hidden;
  }

  .ow-progress-fill {
    display: block;
    height: 100%;
    width: calc(var(--p) * 100%);
    border-radius: 3px;
    /* 扁平化：纯 accent 填充。 */
    background: var(--accent);
    transition: width var(--t-base) var(--ease-out);
  }

  .ow-count {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: var(--s3);
    font-size: 0.82rem;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
  }

  .ow-count .num { font-size: 1.2rem; font-weight: 800; color: var(--accent-bright); }

  .ow-last { color: var(--mint); font-weight: 700; }
  .ow-last.late { color: var(--amber); }
  .ow-drop { color: var(--faint); font-size: 0.74rem; }

  .ow-run-actions { display: flex; gap: var(--s2); }

  /* ---- 结果页 ---- */
  .ow-verdict {
    display: flex;
    align-items: stretch;
    gap: var(--s5);
    flex-wrap: wrap;
  }

  .ow-suggest {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-right: var(--s5);
    border-right: 1px solid var(--line);
  }

  .ow-sug-cap {
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.18em;
    color: var(--faint);
  }

  .ow-sug-value {
    display: flex;
    align-items: baseline;
    font-family: var(--font-num);
    font-variant-numeric: tabular-nums;
    font-size: 3.1rem;
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.03em;
    color: var(--accent-bright);
    text-shadow: 0 0 18px color-mix(in srgb, var(--accent) 40%, transparent);
  }

  .ow-sug-value i { font-style: normal; font-size: 0.9rem; font-weight: 700; color: var(--dim); margin-left: 5px; }

  .ow-sug-prev { font-size: 0.7rem; color: var(--faint); }

  .ow-stats {
    flex: 1;
    min-width: 220px;
    margin: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--s2) var(--s4);
    align-content: center;
  }

  .ow-stats div { display: flex; flex-direction: column; gap: 1px; }
  .ow-stats dt { font-size: 0.64rem; color: var(--faint); }
  .ow-stats dd {
    margin: 0;
    font-size: 0.86rem;
    font-weight: 700;
    color: var(--text-soft);
    font-variant-numeric: tabular-nums;
  }

  .ow-conf {
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: var(--s2) var(--s3);
    border-radius: var(--r2);
    border-left: 3px solid var(--line-accent);
    background: var(--surface-1);
  }

  .ow-conf-tag {
    flex: none;
    padding: 3px 10px;
    border-radius: var(--r1);
    font-size: 0.7rem;
    font-weight: 800;
    transform: skewX(var(--shear));
  }

  .ow-conf.tone-good { border-left-color: var(--mint); }
  .ow-conf.tone-good .ow-conf-tag { background: var(--mint); color: #04140d; }
  .ow-conf.tone-ok { border-left-color: var(--accent); }
  .ow-conf.tone-ok .ow-conf-tag { background: var(--accent); color: var(--accent-ink); }
  .ow-conf.tone-warn { border-left-color: var(--amber); }
  .ow-conf.tone-warn .ow-conf-tag { background: var(--amber); color: #1a1204; }

  .ow-conf-note { font-size: 0.78rem; color: var(--dim); line-height: 1.5; }

  /* ---- 打点分布图 ---- */
  .ow-plot-wrap { display: flex; flex-direction: column; gap: var(--s2); }

  .ow-plot-cap {
    margin: 0;
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.18em;
    color: var(--faint);
  }

  .ow-plot {
    position: relative;
    height: 62px;
    border-radius: var(--r2);
    border: 1px solid var(--line);
    /* 扁平化（P1 去渐变）："偏早 / 偏晚"两侧的语义染色改成两块硬边色块（hard-stop，纯色，不再是
       向中间淡出的渐变），中间 42%~58% 留空作中性区，读起来是两个区间而不是一条色带。 */
    background:
      linear-gradient(90deg,
        color-mix(in srgb, var(--mint) 6%, transparent) 0 42%,
        transparent 42% 58%,
        color-mix(in srgb, var(--amber) 6%, transparent) 58% 100%),
      var(--bg-deep);
    overflow: hidden;
  }

  /* 0ms 基准线。坐标轴是自适应的（见 plotCenter/plotHalf），所以位置由 --z 给出而不是写死 50%。 */
  .ow-plot-zero {
    position: absolute;
    left: calc(var(--z) * 100%);
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--line-strong);
  }

  .ow-plot-mean {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--m) * 100%);
    width: 2px;
    margin-left: -1px;
    background: var(--accent-bright);
    box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 70%, transparent);
  }

  .ow-plot-sd {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc((var(--m) - var(--sd) / 2) * 100%);
    width: calc(var(--sd) * 100%);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }

  /* 打点：--y 由脚本给出的 0..6 错位序号（见 plotDots 的注释）。 */
  .ow-dot {
    position: absolute;
    left: calc(var(--x) * 100%);
    top: calc(12% + var(--y) * 11%);
    width: 9px;
    height: 9px;
    margin-left: -4.5px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 55%, transparent);
    animation: owDotIn 320ms var(--ease-spring) backwards;
    animation-delay: calc(var(--i) * 26ms);
  }

  .ow-dot.out {
    background: transparent;
    border: 1.5px solid var(--rose);
    box-shadow: none;
  }

  @keyframes owDotIn {
    from { opacity: 0; transform: scale(0.2); }
    to   { opacity: 1; transform: scale(1); }
  }

  .ow-plot-axis {
    display: flex;
    justify-content: space-between;
    font-size: 0.62rem;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }

  .ow-plot-note { margin: 0; font-size: 0.72rem; color: var(--faint); }

  .ow-tune {
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding-top: var(--s3);
    border-top: 1px solid var(--line);
  }

  .ow-tune-cap { font-size: 0.76rem; font-weight: 600; color: var(--dim); margin-right: var(--s2); }

  .ow-nudge {
    padding: 5px 12px;
    border-radius: var(--r1);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--text-soft);
    font-size: 0.76rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    transition: border-color var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out);
  }

  .ow-nudge:hover { border-color: var(--line-accent); color: var(--accent-bright); }

  .ow-tune-val { font-size: 0.78rem; font-weight: 700; color: var(--faint); }

  .ow-actions {
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding-top: var(--s2);
  }

  .ow-actions .ow-primary { margin-left: auto; align-self: auto; }
</style>
