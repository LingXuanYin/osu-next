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
  spectrumAmplitudes,
  fftButterflyCount,
  LOGO_BAR_RATIO,
  LOGO_MAX_DRAW_AMPLITUDE,
  LOGO_CANVAS_EXTENT,
  attachLogoVisualiser,
  createVisualiserRoundPath,
  traceVisualiserRound,
  visualiserBarWidth,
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

/** 记下 `moveTo` / `lineTo` 的路径记录器（画布 `Path2D` 的这两个方法）：每根条一段 [起点, 终点]。 */
function recorder(): { path: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void }; segments: [number, number][][] } {
  const segments: [number, number][][] = []
  return {
    segments,
    path: {
      moveTo: (x, y) => void segments.push([[x, y]]),
      lineTo: (x, y) => void segments[segments.length - 1]!.push([x, y]),
    },
  }
}

test('285：画布逐根描的中线（线宽 = 条宽、平头）与路径 `d` 的矩形同一几何：中线两侧各让半个条宽就是根左 / 根右 / 尖右 / 尖左；零长与死区内的条不画', () => {
  const amps = new Array(BARS_PER_VISUALISER).fill(0)
  amps[50] = 0.5 // 90°：朝右，L = 138.7604
  amps[0] = 0.25 // 0°：朝上，L = 69.3802
  amps[7] = AMPLITUDE_DEAD_ZONE * 0.99 // 死区内：官方 `continue`
  const { path, segments } = recorder()
  traceVisualiserRound(path, amps, 200)
  assert.equal(segments.length, 2, '只画两根有长度的条')
  assert.ok(Math.abs(visualiserBarWidth(200) - 3.14146) < 1e-4, `条宽 ${visualiserBarWidth(200)}`)
  const [up, right] = segments as [[number, number][], [number, number][]]
  // 朝上的条：中线 (0, −100) → (0, −169.3802)；让出半个条宽 1.57073 就是 d 里的根左 (−1.57073, −100)、尖右 (1.57073, −169.3802)。
  near(up[0]!, [0, -100], 'i=0 根部中点')
  near(up[1]!, [0, -169.3802], 'i=0 尖端中点')
  near(right[0]!, [100, 0], 'i=50 根部中点')
  near(right[1]!, [238.7604, 0], 'i=50 尖端中点')
  // 与 d 对拍：同一组振幅，d 的四个角的中点就是中线的两端。
  const bars = barsOf(createVisualiserRoundPath()(amps, 200))
  const mid = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  near(mid(bars[50]!.rootLeft, bars[50]!.rootRight), right[0]!, 'i=50 根部中点 = d 的根边中点')
  near(mid(bars[50]!.tipLeft, bars[50]!.tipRight), right[1]!, 'i=50 尖端中点 = d 的尖边中点')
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
// 修复轮 7 item 2（核实第 6 轮 leader 裁定，取代修复轮 2/6 的 dB 换算路线）：自己对时域采样做
// 频谱（267 起是基 2 FFT，此前逐点 DFT）——Hann 窗 + 按"满幅正弦峰值 bin = 1.0"归一化，公式推导见 `logoVisualiser.ts`
// `spectrumAmplitudes()` 头注释。
// -------------------------------------------------------------------------------------------

/** 构造一个 bin 对齐（整数个周期）的正弦时域采样，长度 N，第 `binIndex` 个 DFT bin 应该精确
 *  收到全部能量，不受窗函数主瓣扩散到相邻 bin 的影响干扰"这个 bin 自己"的读数
 *  （见 `spectrumAmplitudes` 头注释里 Hann 窗频域只有 3 个非零系数的闭式推导）。 */
function binAlignedSine(amplitude: number, binIndex: number, n = 512): Float32Array {
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * binIndex * i) / n)
  }
  return out
}

test('spectrumAmplitudes：静音（全零输入）所有 bin 都是 0', () => {
  const out = spectrumAmplitudes(new Float32Array(512))
  assert.equal(out.length, BARS_PER_VISUALISER)
  assert.ok(out.every((v) => v === 0))
})

test('spectrumAmplitudes：满幅（振幅 1.0）bin 对齐正弦——峰值 bin 精确读到 1.0（Hann 窗闭式归一化，不是近似）', () => {
  const samples = binAlignedSine(1.0, 10)
  const out = spectrumAmplitudes(samples)
  assert.ok(Math.abs(out[10] - 1.0) < 1e-6, `峰值 bin 应该精确为 1.0，实际 ${out[10]}`)
})

test('spectrumAmplitudes：半幅（振幅 0.5）bin 对齐正弦——峰值 bin 精确读到 0.5（归一化对振幅线性）', () => {
  const samples = binAlignedSine(0.5, 10)
  const out = spectrumAmplitudes(samples)
  assert.ok(Math.abs(out[10] - 0.5) < 1e-6, `峰值 bin 应该精确为 0.5，实际 ${out[10]}`)
})

test('305：满幅方波（bin 对齐）的基频读数是 4/π ≈ 1.273，大于 1——振幅上界不是 1（记录：画布要容纳它）', () => {
  const n = 512
  const samples = new Float32Array(n)
  // 采样点取半格偏移，避免正好落在过零点上（sign(0) 会破坏对称）；相位不影响幅值。
  for (let i = 0; i < n; i++) samples[i] = Math.sin((2 * Math.PI * 4 * (i + 0.5)) / n) >= 0 ? 1 : -1
  const out = spectrumAmplitudes(samples)
  assert.ok(out[4] > 1, `满幅方波的基频 bin 应大于 1，实际 ${out[4]}`)
  // 有限长采样的方波，高次奇次谐波会模 512 混叠进同一个 bin，读数与 4/π 差约 1e-4（相对），不是精确的 4/π。
  assert.ok(Math.abs(out[4] - 4 / Math.PI) < 1e-3, `基频 bin 应接近 4/π，实际 ${out[4]}`)
})

test('305：直流满幅（全 +1）第 0 根读数恰为 2——|x| ≤ 1 时 Hann 窗归一化下的硬上界（记录）', () => {
  const out = spectrumAmplitudes(new Float32Array(512).fill(1))
  assert.ok(Math.abs(out[0] - 2) < 1e-9, `bin 0 应为 2，实际 ${out[0]}`)
})

test('305：任意 ±1 输入（确定性伪随机，8 组）读数都不超过 2', () => {
  let seed = 305
  const rand = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let g = 0; g < 8; g++) {
    const samples = new Float32Array(512)
    for (let i = 0; i < 512; i++) samples[i] = rand() < 0.5 ? -1 : 1
    const out = spectrumAmplitudes(samples)
    const max = Math.max(...out)
    assert.ok(max <= 2 + 1e-9, `第 ${g} 组读数最大 ${max}，超过 2`)
  }
})

test('305：画布半宽 = 球半径 + 最大绘制振幅的条长，且最大绘制振幅不小于满幅方波的基频 4/π', () => {
  assert.ok(LOGO_MAX_DRAW_AMPLITUDE >= 4 / Math.PI, `最大绘制振幅 ${LOGO_MAX_DRAW_AMPLITUDE} 应不小于 4/π`)
  assert.equal(LOGO_CANVAS_EXTENT, 0.5 + LOGO_BAR_RATIO * LOGO_MAX_DRAW_AMPLITUDE)
})

test('spectrumAmplitudes：Hann 窗主瓣会扩散到相邻 bin（±1），但远处的 bin 基本读不到能量——不是完全平坦的一片', () => {
  const samples = binAlignedSine(1.0, 20)
  const out = spectrumAmplitudes(samples)
  // 闭式推导：相邻 bin 读到峰值的一半（|W[1]|=N/4 是 |W[0]|=N/2 的一半）。
  assert.ok(Math.abs(out[19] - 0.5) < 1e-6, `bin 19 应该是峰值的一半，实际 ${out[19]}`)
  assert.ok(Math.abs(out[21] - 0.5) < 1e-6, `bin 21 应该是峰值的一半，实际 ${out[21]}`)
  // 远处（比如 bin 100）应该接近 0，不是叠成一片同值。
  assert.ok(out[100] < 0.01, `远处的 bin 应该接近 0，实际 ${out[100]}`)
})

test('spectrumAmplitudes：多频率叠加的宽带信号不会叠成一片同值（此前 dB 换算路线的两次缺陷都是这个症状）', () => {
  const n = 512
  const samples = new Float32Array(n)
  const bins = [5, 15, 30, 60, 120]
  for (let i = 0; i < n; i++) {
    let v = 0
    for (const b of bins) v += Math.sin((2 * Math.PI * b * i) / n) / bins.length
    samples[i] = v
  }
  const out = spectrumAmplitudes(samples)
  assert.equal(out.length, BARS_PER_VISUALISER)
  // 5 个叠加频率对应的 bin 应该都明显高于大部分静默 bin——不是叠成一圈同值实心（此前两次 dB
  // 换算的缺陷都是"绝大多数 bin 挤在同一个值附近"这个症状，这里反过来断言"有信号的 bin 明显
  // 突出、没信号的地方明显更低"）。
  for (const b of bins) assert.ok(out[b] > 0.1, `bin ${b} 应该有明显能量，实际 ${out[b]}`)
  const quietBinSample = out[75] // 5 个信号频率之外、离主瓣扩散范围也够远的一个 bin。
  assert.ok(quietBinSample < 0.02, `没有信号的 bin 应该接近 0，实际 ${quietBinSample}`)
  // 每个频率分摊振幅 1/5，峰值 bin 预期 ≈0.2；只要峰值明显高于静默 bin（差距一个数量级以上）
  // 就足以证明"没有叠成一片同值"，不需要绝对数值凑一个具体落差门槛。
  assert.ok(Math.max(...out) > quietBinSample * 5, '应有明显的振幅落差，不是一片同值')
})

test('spectrumAmplitudes：输入长度不足 200 时，超出部分的 bin 保持 0（不越界、不产出 NaN）', () => {
  const out = spectrumAmplitudes(new Float32Array(8))
  assert.equal(out.length, BARS_PER_VISUALISER)
  assert.ok(out.slice(8).every((v) => v === 0))
  assert.ok(out.every((v) => Number.isFinite(v)))
})

// -------------------------------------------------------------------------------------------
// 267：逐点 DFT（改前的生产实现，原样搬来当参照物）换成基 2 FFT。两者必须在浮点舍入内一致。
// 误差上限 `FFT_VS_DFT_TOLERANCE = 1e-9`（绝对误差，输出值域 0–1）：双精度下 512 点 FFT 与逐点 DFT 的差实测 50 帧白噪声最大 2.4e-15，
// 上限留四个数量级余量，同时比 Float32 时域输入本身的量化（~6e-8）还严一个数量级以上，抓得住窗函数、归一化、bin 错位、符号约定这类真实缺陷。
// -------------------------------------------------------------------------------------------

const FFT_VS_DFT_TOLERANCE = 1e-9

/** 改前的 `dftAmplitudes()`（Hann 窗 + 逐点 DFT + 2/Σw 归一化），逐行原样。 */
function referenceDftAmplitudes(timeDomainSamples: Float32Array | ArrayLike<number>): number[] {
  const n = timeDomainSamples.length
  const out = new Array(BARS_PER_VISUALISER).fill(0)
  if (n === 0) return out

  const windowed = new Array(n)
  let windowSum = 0
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
    windowed[i] = (timeDomainSamples[i] ?? 0) * w
    windowSum += w
  }
  const normalization = windowSum > 0 ? 2 / windowSum : 0

  const binsToCompute = Math.min(BARS_PER_VISUALISER, n)
  for (let k = 0; k < binsToCompute; k++) {
    let re = 0
    let im = 0
    const angleStep = (-2 * Math.PI * k) / n
    for (let i = 0; i < n; i++) {
      const angle = angleStep * i
      re += windowed[i] * Math.cos(angle)
      im += windowed[i] * Math.sin(angle)
    }
    out[k] = Math.sqrt(re * re + im * im) * normalization
  }
  return out
}

function maxAbsDiff(a: readonly number[], b: readonly number[]): number {
  assert.equal(a.length, b.length)
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!))
  return m
}

function lcgNoise(n: number, seed: number): Float32Array {
  const out = new Float32Array(n)
  let s = seed >>> 0
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    out[i] = s / 0x100000000 - 0.5
  }
  return out
}

test('267：FFT 与改前的逐点 DFT 对拍——白噪声（8 组）、单频、多频叠加、非 bin 对齐正弦、直流、冲激，误差 ≤ 1e-9', () => {
  const signals: [string, Float32Array][] = []
  for (let seed = 1; seed <= 8; seed++) signals.push([`白噪声 seed=${seed}`, lcgNoise(512, seed * 7919)])
  signals.push(['bin 对齐 bin 10', binAlignedSine(1, 10)])
  signals.push(['bin 对齐 bin 199', binAlignedSine(0.7, 199)])
  signals.push(['非 bin 对齐 440Hz@44.1k', Float32Array.from({ length: 512 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100))])
  signals.push(['非 bin 对齐 1234.5Hz@48k', Float32Array.from({ length: 512 }, (_, i) => 0.9 * Math.sin((2 * Math.PI * 1234.5 * i) / 48000 + 0.3))])
  signals.push(['多频叠加', Float32Array.from({ length: 512 }, (_, i) => [5, 15, 30, 60, 120].reduce((v, b) => v + Math.sin((2 * Math.PI * b * i) / 512) / 5, 0))])
  signals.push(['直流', new Float32Array(512).fill(0.25)])
  signals.push(['冲激', Float32Array.from({ length: 512 }, (_, i) => (i === 100 ? 1 : 0))])
  signals.push(['满幅方波', Float32Array.from({ length: 512 }, (_, i) => (Math.floor(i / 8) % 2 === 0 ? 1 : -1))])
  for (const [name, samples] of signals) {
    const diff = maxAbsDiff(spectrumAmplitudes(samples), referenceDftAmplitudes(samples))
    assert.ok(diff <= FFT_VS_DFT_TOLERANCE, `${name}：FFT 与 DFT 最大绝对误差 ${diff}`)
  }
})

test('267：FFT 与逐点 DFT 对拍——别的窗长（8、64、256、1024、2048）同样一致；长度 0 返回全零', () => {
  for (const n of [8, 64, 256, 1024, 2048]) {
    const samples = lcgNoise(n, n)
    const diff = maxAbsDiff(spectrumAmplitudes(samples), referenceDftAmplitudes(samples))
    assert.ok(diff <= FFT_VS_DFT_TOLERANCE, `n=${n}：最大绝对误差 ${diff}`)
  }
  assert.ok(spectrumAmplitudes(new Float32Array(0)).every((v) => v === 0))
})

test('267：窗长不是 2 的幂时抛 RangeError（fftSize 恒为 2 的幂，这是前提，不是静默降级）', () => {
  assert.throws(() => spectrumAmplitudes(new Float32Array(500)), RangeError)
})

test('267：FFT 不改写输入，连续调用结果相同（复用预计算表不留状态）', () => {
  const samples = lcgNoise(512, 99)
  const copy = Float32Array.from(samples)
  const first = spectrumAmplitudes(samples)
  const second = spectrumAmplitudes(samples)
  assert.deepEqual(Array.from(samples), Array.from(copy))
  assert.deepEqual(first, second)
})

test('271：FFT 的运算量是 O(n log n)：每次恰好 (n/2)·log2(n) 个蝶形，且预计算表建好后不再调 Math.sin / Math.cos（确定性判据，不计时）', () => {
  // 逐点 DFT 是 200 × n 次乘加、每次一对 sin/cos：改回去则蝶形计数不动，且三角函数调用数 > 0，两条都会红。
  // 真实耗时门槛由 e2e tests/267-logo-visualiser-cost.spec.ts 守，单测里不留墙钟。
  for (const n of [64, 512, 2048]) {
    const samples = lcgNoise(n, n + 1)
    spectrumAmplitudes(samples) // 预热：建好这个窗长的预计算表

    const realSin = Math.sin
    const realCos = Math.cos
    let trigCalls = 0
    Math.sin = (x: number) => (trigCalls++, realSin(x))
    Math.cos = (x: number) => (trigCalls++, realCos(x))
    const before = fftButterflyCount()
    try {
      spectrumAmplitudes(samples)
    } finally {
      Math.sin = realSin
      Math.cos = realCos
    }
    assert.equal(fftButterflyCount() - before, (n / 2) * Math.log2(n), `n=${n}：蝶形次数应为 (n/2)·log2(n)`)
    assert.equal(trigCalls, 0, `n=${n}：预热后每次调用不应再算三角函数（旋转因子与窗在预计算表里）`)
  }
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
