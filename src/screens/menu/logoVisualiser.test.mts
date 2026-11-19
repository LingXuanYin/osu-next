// LogoVisualiser 数值逻辑核实：官方 `osu.Game/Screens/Menu/LogoVisualisation.cs` @ pinned-b11b274d
// 的 `updateAmplitudes()` / `Update()` 移植。测 decayAmplitude、引擎的衰减/更新时序、kiai 倍率、
// 以及 Web Audio 字节到 temporal 的映射。命令式外壳 `attachLogoVisualiser` 用可控 scheduler 测
// 「首帧 elapsed=0 / 快照拷贝 / detach 取消」。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BARS_PER_VISUALISER,
  VISUALISER_ROUNDS,
  BAR_LENGTH,
  TIME_BETWEEN_UPDATES,
  DECAY_PER_MILLISECOND,
  INDEX_CHANGE,
  AMPLITUDE_DEAD_ZONE,
  decayAmplitude,
  LogoVisualiserEngine,
  analyserDbToAmplitudes,
  attachLogoVisualiser,
  createVisualiserRoundPath,
  type LogoVisualiserSource,
  type LogoVisualiserScheduler,
} from './logoVisualiser.ts'

// -------------------------------------------------------------------------------------------
// 46b：一轮 200 根条画成一条 `<path>`（每帧只改 5 个 `d`，不再改 1000 根 rect 的 y / height）。
// 几何与此前的 rect 逐根相同：rect `x=-w/2, y=-(R+L), width=w, height=L`，外面套 `rotate(i × 1.8°)`。
// 期望值是手算的字面量：D=200 ⇒ R=100；w = 200 × sqrt(2(1−cos 1.8°))/2 = 3.14146；
// L = 200 × 600/(0.94×460) × a = 277.5208 × a。
// -------------------------------------------------------------------------------------------

/** 把 `d` 拆回每根条的四个角：`M 根左 l 根左→根右 l 根右→尖右 l 尖右→尖左 z`。 */
function barsOf(d: string): { rootLeft: [number, number]; rootRight: [number, number]; tipRight: [number, number]; tipLeft: [number, number] }[] {
  return d
    .split('M')
    .filter((s) => s.trim() !== '')
    .map((s) => {
      const n = (s.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number)
      assert.equal(n.length, 8, `每根条 8 个数：${s}`)
      const rootLeft: [number, number] = [n[0]!, n[1]!]
      const rootRight: [number, number] = [rootLeft[0] + n[2]!, rootLeft[1] + n[3]!]
      const tipRight: [number, number] = [rootRight[0] + n[4]!, rootRight[1] + n[5]!]
      const tipLeft: [number, number] = [tipRight[0] + n[6]!, tipRight[1] + n[7]!]
      return { rootLeft, rootRight, tipRight, tipLeft }
    })
}

function near(actual: [number, number], expected: [number, number], what: string): void {
  assert.ok(Math.abs(actual[0] - expected[0]) <= 0.006 && Math.abs(actual[1] - expected[1]) <= 0.006, `${what}：${actual} ≠ ${expected}`)
}

test('46b：一轮的路径有 200 根条，几何与原来的 rotate(i×1.8°) 矩形逐角相同', () => {
  const amps = new Array(BARS_PER_VISUALISER).fill(0)
  amps[50] = 0.5 // 90°：朝右
  amps[0] = 0.25 // 0°：朝上
  const bars = barsOf(createVisualiserRoundPath()(amps, 200))
  assert.equal(bars.length, 200)
  // i=50：径向 (1, 0)，切向 (0, 1)；L = 138.7604
  near(bars[50]!.rootLeft, [100, -1.57073], 'i=50 根左')
  near(bars[50]!.rootRight, [100, 1.57073], 'i=50 根右')
  near(bars[50]!.tipRight, [238.7604, 1.57073], 'i=50 尖右')
  near(bars[50]!.tipLeft, [238.7604, -1.57073], 'i=50 尖左')
  // i=0：径向 (0, −1)，切向 (1, 0)；L = 69.3802
  near(bars[0]!.rootLeft, [-1.57073, -100], 'i=0 根左')
  near(bars[0]!.tipRight, [1.57073, -169.3802], 'i=0 尖右')
  // 振幅 0：退化成根部的一条线，不画任何面积
  near(bars[100]!.tipRight, bars[100]!.rootRight, 'i=100 尖 = 根')
  near(bars[100]!.rootLeft, [1.57073, 100], 'i=100（180°，朝下）根左')
})

test('46b：直径变了，静态部分（根部与条宽）跟着变', () => {
  const build = createVisualiserRoundPath()
  const amps = new Array(BARS_PER_VISUALISER).fill(0)
  amps[50] = 1
  build(amps, 200)
  const bars = barsOf(build(amps, 100)) // D=100：R=50，w=1.57073，L=138.7604
  near(bars[50]!.rootLeft, [50, -0.785365], 'D=100 根左')
  near(bars[50]!.tipRight, [188.7604, 0.785365], 'D=100 尖右')
})

// -------------------------------------------------------------------------------------------
// 常量：逐字对照官方 `LogoVisualisation.cs` 的原始字面量（防止移植时手滑改掉）。
// -------------------------------------------------------------------------------------------

test('常量与官方 LogoVisualisation.cs 的字面量逐字一致', () => {
  assert.equal(BARS_PER_VISUALISER, 200) // bars_per_visualiser（第 41 行）
  assert.equal(VISUALISER_ROUNDS, 5) // visualiser_rounds（第 46 行）
  assert.equal(BAR_LENGTH, 600) // bar_length（第 36 行）
  assert.equal(TIME_BETWEEN_UPDATES, 50) // time_between_updates（第 56 行）
  assert.equal(DECAY_PER_MILLISECOND, 0.0024) // decay_per_millisecond（第 51 行）
  assert.equal(INDEX_CHANGE, 5) // index_change（第 31 行）
  assert.equal(AMPLITUDE_DEAD_ZONE, 1 / BAR_LENGTH) // amplitude_dead_zone = 1f / bar_length（第 61 行）
})

// -------------------------------------------------------------------------------------------
// decayAmplitude：官方 Update() 的逐帧衰减公式。
// -------------------------------------------------------------------------------------------

test('decayAmplitude：数值等于 amplitude - elapsedMs*0.0024*(amplitude+0.03)', () => {
  const expected = 1 - 50 * DECAY_PER_MILLISECOND * (1 + 0.03)
  assert.ok(Math.abs(decayAmplitude(1, 50) - expected) < 1e-9)
})

test('decayAmplitude：elapsedMs 为 0 时不衰减', () => {
  assert.equal(decayAmplitude(0.5, 0), 0.5)
})

test('decayAmplitude：clamp 到 0，不产出负值', () => {
  // 振幅为 0 时 `+0.03` 仍会把结果推向负方向：0 - 1000*0.0024*0.03 = -0.072。
  assert.equal(decayAmplitude(0, 1000), 0)
  assert.ok(decayAmplitude(0, 1000) >= 0)
  assert.ok(decayAmplitude(0.001, 10000) >= 0)
})

// -------------------------------------------------------------------------------------------
// LogoVisualiserEngine：updateAmplitudes() + Update() 的合并步进。
// -------------------------------------------------------------------------------------------

test('LogoVisualiserEngine：喂全零数据保持静息', () => {
  const engine = new LogoVisualiserEngine()
  const zeros = new Array(BARS_PER_VISUALISER).fill(0)

  for (let i = 0; i < 20; i++) engine.step(50, () => zeros, false)

  assert.equal(engine.amplitudes.length, BARS_PER_VISUALISER)
  for (const amplitude of engine.amplitudes) assert.equal(amplitude, 0)
})

test('LogoVisualiserEngine：kiai 段的振幅恰好是非 kiai 段的 2 倍', () => {
  const kiaiEngine = new LogoVisualiserEngine()
  const normalEngine = new LogoVisualiserEngine()

  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  temporal[0] = 0.8
  const sample = () => temporal

  // 一次 step(50) 让累加器从 0 到 50 达标，必然触发一次更新；indexOffset 初值 0，索引 0 直接对应。
  kiaiEngine.step(TIME_BETWEEN_UPDATES, sample, true)
  normalEngine.step(TIME_BETWEEN_UPDATES, sample, false)

  assert.ok(Math.abs(kiaiEngine.amplitudes[0] - 0.8) < 1e-9)
  assert.ok(Math.abs(normalEngine.amplitudes[0] - 0.4) < 1e-9)
  assert.ok(Math.abs(kiaiEngine.amplitudes[0] - normalEngine.amplitudes[0] * 2) < 1e-9)
})

test('LogoVisualiserEngine：累计不足 time_between_updates 不触发，且采样是惰性的', () => {
  const engine = new LogoVisualiserEngine()
  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  temporal[0] = 0.6

  let sampleCalls = 0
  const sample = () => {
    sampleCalls++
    return temporal
  }

  // 四次 10ms，累计 40ms，未达 50ms：从未触发过更新，衰减对 0 没有效果。
  for (let i = 0; i < 4; i++) engine.step(10, sample, true)
  assert.equal(engine.amplitudes[0], 0)
  assert.equal(sampleCalls, 0) // 惰性求值：没触发就一次都不能采样

  // 第五次累计到 50ms，触发一次。
  engine.step(10, sample, true)
  assert.equal(sampleCalls, 1)
  assert.ok(Math.abs(engine.amplitudes[0] - 0.6) < 1e-9)
})

test('LogoVisualiserEngine：每帧衰减与 decayAmplitude 的逐帧迭代一致', () => {
  const engine = new LogoVisualiserEngine()

  // 用一次更新把 amplitudes[0] 抬到已知值 1（kiai=true，target = 1 * 1）。
  const ones = new Array(BARS_PER_VISUALISER).fill(0)
  ones[0] = 1
  engine.step(TIME_BETWEEN_UPDATES, () => ones, true)
  assert.ok(Math.abs(engine.amplitudes[0] - 1) < 1e-9)

  // 之后只喂全零 temporal：target = 0 不会大于现有值（官方「只上不下」），下落全靠每帧衰减。
  const zeros = new Array(BARS_PER_VISUALISER).fill(0)
  const elapsedMs = 16.67
  let expected = 1

  for (let frame = 0; frame < 30; frame++) {
    expected = decayAmplitude(expected, elapsedMs)
    engine.step(elapsedMs, () => zeros, false)
    assert.ok(
      Math.abs(engine.amplitudes[0] - expected) < 1e-9,
      `第 ${frame} 帧：engine=${engine.amplitudes[0]} 参考=${expected}`,
    )
  }

  // 30 帧后确实已经衰减到明显低于 1，证明上面比的是真在变化的量而不是常量。
  assert.ok(expected < 0.4)
})

test('LogoVisualiserEngine：indexOffset 每次更新前进 INDEX_CHANGE，索引循环映射', () => {
  const engine = new LogoVisualiserEngine()
  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  temporal[INDEX_CHANGE] = 1

  // 第一次更新：indexOffset=0，amplitudes[i] 读 temporal[(i+0)%200] -> amplitudes[5] 取到 temporal[5]。
  engine.step(TIME_BETWEEN_UPDATES, () => temporal, true)
  assert.ok(Math.abs(engine.amplitudes[INDEX_CHANGE] - 1) < 1e-9)
  assert.equal(engine.amplitudes[0], 0)

  // 第二次更新：indexOffset 已变成 5，amplitudes[i] 读 temporal2[(i+5)%200]，
  // 于是 temporal2[5] 这次落到 amplitudes[0]（整体左移 INDEX_CHANGE 个位置）。
  const temporal2 = new Array(BARS_PER_VISUALISER).fill(0)
  temporal2[INDEX_CHANGE] = 1
  engine.step(TIME_BETWEEN_UPDATES, () => temporal2, true)
  assert.ok(Math.abs(engine.amplitudes[0] - 1) < 1e-9)
})

// -------------------------------------------------------------------------------------------
// 267：频谱从 `AnalyserNode.getFloatFrequencyData()` 取（浏览器原生 FFT），换算见 `logoVisualiser.ts`
// `analyserDbToAmplitudes()`。此前（修复轮 7 item 2 起）是在主线程对时域采样自己算 DFT（Hann 窗），每次 8–18 ms。
//
// 下面两个函数是测试里的「参照物」：
//   - `hannDftAmplitudes`：改前的实现原样搬来（Hann 窗 + 峰值 bin 归一化到 1.0），当作旧做法的数值基准。
//   - `webAudioAnalyserDb`：按 Web Audio 规范 `AnalyserNode` 的定义建模——Blackman 窗（alpha=0.16，周期形式）、
//     幅值除以 fftSize、取 20·log10，不平滑（`smoothingTimeConstant=0`）；静音得 -Infinity。
//     真实浏览器是否与这个模型一致，由 `tests/267-logo-visualiser-cost.spec.ts` 的标定用例在 Chromium 里核对。
// -------------------------------------------------------------------------------------------

function hannDftAmplitudes(samples: ArrayLike<number>): number[] {
  const n = samples.length
  const out = new Array<number>(BARS_PER_VISUALISER).fill(0)
  const windowed = new Array<number>(n)
  let windowSum = 0
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
    windowed[i] = (samples[i] ?? 0) * w
    windowSum += w
  }
  for (let k = 0; k < Math.min(BARS_PER_VISUALISER, n); k++) {
    let re = 0
    let im = 0
    for (let i = 0; i < n; i++) {
      const angle = (-2 * Math.PI * k * i) / n
      re += windowed[i]! * Math.cos(angle)
      im += windowed[i]! * Math.sin(angle)
    }
    out[k] = (Math.sqrt(re * re + im * im) * 2) / windowSum
  }
  return out
}

function webAudioAnalyserDb(samples: ArrayLike<number>): Float32Array {
  const n = samples.length
  const alpha = 0.16
  const a0 = 0.5 * (1 - alpha)
  const a1 = 0.5
  const a2 = 0.5 * alpha
  const windowed = new Array<number>(n)
  for (let i = 0; i < n; i++) {
    const x = i / n
    windowed[i] = (samples[i] ?? 0) * (a0 - a1 * Math.cos(2 * Math.PI * x) + a2 * Math.cos(4 * Math.PI * x))
  }
  const out = new Float32Array(n / 2)
  for (let k = 0; k < n / 2; k++) {
    let re = 0
    let im = 0
    for (let i = 0; i < n; i++) {
      const angle = (-2 * Math.PI * k * i) / n
      re += windowed[i]! * Math.cos(angle)
      im += windowed[i]! * Math.sin(angle)
    }
    out[k] = 20 * Math.log10(Math.sqrt(re * re + im * im) / n)
  }
  return out
}

/** bin 对齐（整数个周期）的正弦，长度 N：第 `binIndex` 个 bin 收到全部能量。 */
function binAlignedSine(amplitude: number, binIndex: number, n = 512): Float32Array {
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = amplitude * Math.sin((2 * Math.PI * binIndex * i) / n)
  return out
}

test('analyserDbToAmplitudes：静音（分析器给 -Infinity）所有 bin 都是 0，长度恒为 200', () => {
  const out = analyserDbToAmplitudes(new Float32Array(256).fill(Number.NEGATIVE_INFINITY))
  assert.equal(out.length, BARS_PER_VISUALISER)
  assert.ok(out.every((v) => v === 0))
})

test('analyserDbToAmplitudes：满幅 / 半幅 bin 对齐正弦——峰值 bin 读到 1.0 / 0.5（Blackman 相干增益 0.42 反推，对振幅线性）', () => {
  const full = analyserDbToAmplitudes(webAudioAnalyserDb(binAlignedSine(1, 10)))
  assert.ok(Math.abs(full[10]! - 1) < 1e-5, `满幅峰值 bin 应为 1.0，实际 ${full[10]}`)
  const half = analyserDbToAmplitudes(webAudioAnalyserDb(binAlignedSine(0.5, 10)))
  assert.ok(Math.abs(half[10]! - 0.5) < 1e-5, `半幅峰值 bin 应为 0.5，实际 ${half[10]}`)
})

test('analyserDbToAmplitudes：与改前的 Hann DFT 在 bin 对齐正弦上峰值逐位一致，远处 bin 都接近 0', () => {
  for (const bin of [3, 40, 120, 199]) {
    const samples = binAlignedSine(0.8, bin)
    const next = analyserDbToAmplitudes(webAudioAnalyserDb(samples))
    const old = hannDftAmplitudes(samples)
    assert.ok(Math.abs(next[bin]! - old[bin]!) < 1e-5, `bin ${bin}：新 ${next[bin]} 旧 ${old[bin]}`)
    // 主瓣宽度不同（Blackman ±3 bin，Hann ±2 bin），主瓣之外两种窗都读不到能量。
    for (let k = 0; k < BARS_PER_VISUALISER; k++) {
      if (Math.abs(k - bin) > 4) assert.ok(next[k]! < 0.01 && old[k]! < 0.01, `bin ${k} 离峰值 ${bin} 很远，应接近 0：新 ${next[k]} 旧 ${old[k]}`)
    }
  }
})

test('analyserDbToAmplitudes：多频率叠加的宽带信号不会叠成一片同值（此前 dB 换算路线的两次缺陷都是这个症状）', () => {
  const n = 512
  const samples = new Float32Array(n)
  const bins = [5, 15, 30, 60, 120]
  for (let i = 0; i < n; i++) {
    let v = 0
    for (const b of bins) v += Math.sin((2 * Math.PI * b * i) / n) / bins.length
    samples[i] = v
  }
  const out = analyserDbToAmplitudes(webAudioAnalyserDb(samples))
  const old = hannDftAmplitudes(samples)
  for (const b of bins) {
    assert.ok(out[b]! > 0.1, `bin ${b} 应有明显能量，实际 ${out[b]}`)
    assert.ok(Math.abs(out[b]! - old[b]!) < 1e-5, `bin ${b}：新 ${out[b]} 旧 ${old[b]}`)
  }
  assert.ok(out[75]! < 0.02, `没有信号的 bin 应接近 0，实际 ${out[75]}`)
})

test('analyserDbToAmplitudes：白噪声的每 bin 平均读数比改前的 Hann DFT 高 5%–10%（窗函数的噪声带宽差，理论 1.073），不是量级差', () => {
  let seed = 12345
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000 - 0.5
  }
  let sumNew = 0
  let sumOld = 0
  for (let frame = 0; frame < 8; frame++) {
    const samples = new Float32Array(512)
    for (let i = 0; i < 512; i++) samples[i] = rand()
    const next = analyserDbToAmplitudes(webAudioAnalyserDb(samples))
    const old = hannDftAmplitudes(samples)
    // 跳过 bin 0–2（直流与窗的低频泄漏）。
    for (let k = 3; k < BARS_PER_VISUALISER; k++) {
      sumNew += next[k]!
      sumOld += old[k]!
    }
  }
  const ratio = sumNew / sumOld
  assert.ok(ratio > 1.05 && ratio < 1.1, `新/旧 平均幅值比 ${ratio}`)
})

test('analyserDbToAmplitudes：NaN 与 -Infinity 都读成 0；输入不足 200 个 bin 时超出部分保持 0', () => {
  const out = analyserDbToAmplitudes([-6, Number.NaN, Number.NEGATIVE_INFINITY, 0])
  assert.equal(out.length, BARS_PER_VISUALISER)
  assert.ok(out[0]! > 0 && out[3]! > 0)
  assert.equal(out[1], 0)
  assert.equal(out[2], 0)
  assert.ok(out.slice(4).every((v) => v === 0))
  assert.ok(out.every((v) => Number.isFinite(v)))
})

// -------------------------------------------------------------------------------------------
// 修复轮 2（leader 裁定 2026-09-23 item 9）：更新累加器语义对齐官方 `ScheduledDelegate`——
// `ExecutionTime += RepeatInterval`（保留余数），只有落后超过一整个周期才拍平到 0。
// -------------------------------------------------------------------------------------------

test('累加器保留余数：触发后不是清零，下次凑够余数会立刻再触发一次', () => {
  const engine = new LogoVisualiserEngine()
  let sampleCalls = 0
  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  const sample = () => {
    sampleCalls++
    return temporal
  }

  engine.step(60, sample, false) // 60 >= 50：触发一次，余数 10ms 被保留（不是清零到 0）
  assert.equal(sampleCalls, 1)

  engine.step(40, sample, false) // 10 + 40 = 50：应该立刻再触发——这是余数被保留的直接证据
  assert.equal(sampleCalls, 2)
})

test('累加器落后超过一整个周期时拍平到 0（不连环补跑，单次 step 只触发一次）', () => {
  const engine = new LogoVisualiserEngine()
  let sampleCalls = 0
  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  const sample = () => {
    sampleCalls++
    return temporal
  }

  engine.step(130, sample, false) // 落后 2.6 个周期：仍只触发一次，且积压被丢弃（拍平到 0）
  assert.equal(sampleCalls, 1)

  // 拍平到 0 之后，要重新攒够 50ms 才会再触发——不会因为丢弃的积压提前触发。
  engine.step(40, sample, false)
  assert.equal(sampleCalls, 1)
  engine.step(10, sample, false)
  assert.equal(sampleCalls, 2)
})

// -------------------------------------------------------------------------------------------
// attachLogoVisualiser：命令式外壳（可控 scheduler）。
// -------------------------------------------------------------------------------------------

function fakeScheduler(): LogoVisualiserScheduler & { fire(nowMs: number): void; cancelled: boolean } {
  let pending: ((nowMs: number) => void) | null = null
  return {
    cancelled: false,
    request(cb) {
      pending = cb
      return 1
    },
    cancel() {
      this.cancelled = true
      pending = null
    },
    now: () => 0,
    fire(nowMs) {
      const cb = pending
      pending = null
      cb?.(nowMs)
    },
  }
}

test('attachLogoVisualiser：首帧 elapsedMs 为 0，之后按真实时间差触发更新', () => {
  const scheduler = fakeScheduler()
  const frames: (readonly number[])[] = []
  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  temporal[0] = 0.5
  const source: LogoVisualiserSource = { getTemporalAmplitudes: () => temporal, kiai: true }

  attachLogoVisualiser(() => source, (a) => frames.push(a), scheduler)

  scheduler.fire(1000) // 首帧 elapsedMs = 0：不到 50ms 阈值，尚未更新
  assert.equal(frames.length, 1)
  assert.equal(frames[0]![0], 0)

  scheduler.fire(1050) // elapsedMs = 50：触发一次更新
  assert.equal(frames.length, 2)
  assert.ok(Math.abs(frames[1]![0] - 0.5) < 1e-9)
})

test('attachLogoVisualiser：onFrame 收到的是快照拷贝而非引擎内部数组', () => {
  const scheduler = fakeScheduler()
  const frames: (readonly number[])[] = []
  const temporal = new Array(BARS_PER_VISUALISER).fill(0)
  temporal[0] = 1
  const source: LogoVisualiserSource = { getTemporalAmplitudes: () => temporal, kiai: true }

  attachLogoVisualiser(() => source, (a) => frames.push(a), scheduler)
  scheduler.fire(1000)
  scheduler.fire(1050)

  assert.notStrictEqual(frames[0], frames[1])
  // 第一帧的快照必须仍停留在全零，不能被第二帧的更新原地改写（内部引用就会是 1）。
  assert.equal(frames[0]![0], 0)
  assert.ok(Math.abs(frames[1]![0] - 1) < 1e-9)
})

test('attachLogoVisualiser：没有可用源时按 kiai=false / temporal 全零处理，不抛错', () => {
  const scheduler = fakeScheduler()
  const frames: (readonly number[])[] = []

  attachLogoVisualiser(() => null, (a) => frames.push(a), scheduler)
  scheduler.fire(0)
  scheduler.fire(100)

  assert.equal(frames.length, 2)
  for (const amplitude of frames[1]!) assert.equal(amplitude, 0)
})

test('attachLogoVisualiser：detach() 后不再请求下一帧（cancel 被调用）', () => {
  const scheduler = fakeScheduler()
  const handle = attachLogoVisualiser(() => null, () => {}, scheduler)
  scheduler.fire(0)
  handle.detach()
  assert.equal(scheduler.cancelled, true)
})

// -------------------------------------------------------------------------------------------
// 112：死区。官方 `LogoVisualisation.cs:211`：`if (audioData[i] < amplitude_dead_zone) continue;`（严格小于，等于死区的照画）。
// 本仓的路径要保持「每轮 200 根条、第 i 个 M 就是索引 i」（端到端按这个顺序拆条），所以死区内的条不是从字符串里省掉，而是长度当 0 画（根部一条线，面积为零）。
// -------------------------------------------------------------------------------------------

test('112：低于死区的条不画（长度 0，仍占索引位）；等于死区的照画；条数恒为 200', () => {
  const amps = new Array(BARS_PER_VISUALISER).fill(0)
  amps[10] = AMPLITUDE_DEAD_ZONE * 0.99
  amps[11] = AMPLITUDE_DEAD_ZONE
  amps[12] = 0.5
  const bars = barsOf(createVisualiserRoundPath()(amps, 200))
  assert.equal(bars.length, BARS_PER_VISUALISER)
  near(bars[10]!.tipRight, bars[10]!.rootRight, 'i=10（低于死区）尖 = 根')
  near(bars[10]!.tipLeft, bars[10]!.rootLeft, 'i=10（低于死区）尖左 = 根左')
  // i=11 的长度 = 200 × 600/(0.94×460) × (1/600) = 0.462535 px，沿径向 (sin θ, −cos θ)，θ = 11 × 1.8°。
  const theta = (11 / BARS_PER_VISUALISER) * 2 * Math.PI
  const length = 0.462535
  const grown = [bars[11]!.tipRight[0] - bars[11]!.rootRight[0], bars[11]!.tipRight[1] - bars[11]!.rootRight[1]]
  assert.ok(Math.abs(Math.hypot(grown[0]!, grown[1]!) - length) < 0.006, `i=11（等于死区）长度 ${Math.hypot(grown[0]!, grown[1]!)} ≈ ${length}`)
  assert.ok(Math.abs(grown[0]! - length * Math.sin(theta)) < 0.006 && Math.abs(grown[1]! + length * Math.cos(theta)) < 0.006, 'i=11 方向沿径向')
  // 正常条不受影响
  assert.ok(Math.hypot(bars[12]!.tipRight[0] - bars[12]!.rootRight[0], bars[12]!.tipRight[1] - bars[12]!.rootRight[1]) > 100, 'i=12 照画')
})
