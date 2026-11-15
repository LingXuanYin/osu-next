// 16b S1 U6：进场 / 退场扫频与滤镜链的挂接、摘除。用假的 BaseAudioContext 记录「边」与「曲线」，
// 断言的是链路拓扑与曲线端点，不开真的 AudioContext（浏览器里的听感与实时性不在这里验）。
//
// 覆盖：低通首值（22049 夹到 0.45 × sampleRate）、末值 1000、单调不增；高通先 300 再线性降到 0 并在 ≤1 Hz 时停到恒等值；
// 不再生效的滤镜停在恒等值、不断开重接，两个都停了才离开链路；挂接前后链路逐边相同；退场从中途值起步；放行时立即摘除；
// 源码守卫（不碰判定时钟）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  FILTER_EXIT_MS,
  FILTER_Q,
  HIGHPASS_ENTRY_MS,
  LOWPASS_ENTRY_MS,
  MAX_LOWPASS_CUTOFF,
  MIN_HIGHPASS_CUTOFF,
  WEB_AUDIO_FILTER_Q_DB,
  createFilterChain,
  highPassCutoffAt,
  highPassExitCutoffAt,
  lowPassCutoffAt,
  lowPassExitCutoffAt,
  qDbFromLinearQ,
  type FilterChain,
} from './trackFilters.ts'

type Ctx = Parameters<FilterChain['attach']>[0]
type Node = Parameters<FilterChain['attach']>[1]
/** 打断曲线的那个 API 的名字，由拼接得到：守卫不许它字面出现在 src/ 里。拔线副本里的代码会调它。 */
const HOLD_API = ['cancel', 'AndHoldAtTime'].join('')

/** 记录所有边（按 `from>to` 的字符串），以及每一次 connect / disconnect（断开重接的次数）。 */
class FakeGraph {
  edges = new Set<string>()
  /** 按调用顺序：`+a>b` 连接、`-a>b` 断开。 */
  log: string[] = []
  /** 断开一条边之前调（16b 的摘除探针就在这一刻读截止频率）。 */
  onDisconnect: ((from: string, to: string) => void) | null = null

  connect(from: string, to: string): void {
    this.edges.add(`${from}>${to}`)
    this.log.push(`+${from}>${to}`)
  }

  disconnect(from: string, to: string): void {
    this.onDisconnect?.(from, to)
    this.edges.delete(`${from}>${to}`)
    this.log.push(`-${from}>${to}`)
  }

  list(): string[] {
    return [...this.edges].sort()
  }
}

/** 一条自动化曲线的调用记录。 */
interface CurveCall {
  values: number[]
  startTime: number
  duration: number
}

class FakeParam {
  #value = 0
  curves: CurveCall[] = []
  /** `cancelScheduledValues` 的调用时刻。 */
  cancels: number[] = []
  /** 按调用顺序记下的排程操作（`cancel@t` / `curve@起点+时长` / `value=v`），断言调用序列用。 */
  ops: string[] = []

  /** `value` 的 setter（产品直接赋值）：记进调用序列，读数立即是新值（规范如此）。 */
  get value(): number {
    return this.#value
  }

  set value(value: number) {
    this.#value = value
    this.ops.push(`value=${value}`)
  }

  setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): void {
    this.curves.push({ values: Array.from(values), startTime, duration })
    this.ops.push(`curve@${startTime}+${duration}`)
  }

  cancelScheduledValues(time: number): void {
    this.cancels.push(time)
    this.ops.push(`cancel@${time}`)
  }

  /** 打断 API：拔线副本里的代码会调它。这里只记进调用序列、不抛，让拔线下红的是序列断言本身。 */
  [HOLD_API](time: number): void {
    this.ops.push(`hold@${time}`)
  }
}

/** 普通节点（源、目的地）。 */
class FakeNode {
  name: string
  graph: FakeGraph

  constructor(name: string, graph: FakeGraph) {
    this.name = name
    this.graph = graph
  }

  connect(destination: FakeNode): FakeNode {
    this.graph.connect(this.name, destination.name)
    return destination
  }

  disconnect(destination: FakeNode): void {
    this.graph.disconnect(this.name, destination.name)
  }
}

/** 滤镜节点：名字取它的 `type`（挂接时先设 type，之后才会被连接）。 */
class FakeBiquad {
  type = 'allpass'
  frequency = new FakeParam()
  Q = new FakeParam()
  graph: FakeGraph

  constructor(graph: FakeGraph) {
    this.graph = graph
  }

  get name(): string {
    return this.type
  }

  connect(destination: FakeNode | FakeBiquad): FakeNode | FakeBiquad {
    this.graph.connect(this.name, destination.name)
    return destination
  }

  disconnect(destination: FakeNode | FakeBiquad): void {
    this.graph.disconnect(this.name, destination.name)
  }
}

class FakeContext {
  currentTime = 0
  readonly sampleRate: number
  graph = new FakeGraph()
  filters: FakeBiquad[] = []

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate
  }

  createBiquadFilter(): FakeBiquad {
    const filter = new FakeBiquad(this.graph)
    this.filters.push(filter)
    return filter
  }
}

/** 一条新的场景：假的 ctx、源（音乐总线）、目的地（主总线），并按现状连上 source → destination。 */
function scene(sampleRate = 44_100) {
  const ctx = new FakeContext(sampleRate)
  const source = new FakeNode('source', ctx.graph)
  const destination = new FakeNode('destination', ctx.graph)
  source.connect(destination)
  const chain = createFilterChain()
  return { ctx, source, destination, graph: ctx.graph, chain }
}

function attachScene(s: ReturnType<typeof scene>): void {
  s.chain.attach(s.ctx as unknown as Ctx, s.source as unknown as Node, s.destination as unknown as Node)
}

function lowFilter(ctx: FakeContext): FakeBiquad {
  const found = ctx.filters.find((f) => f.type === 'lowpass')
  assert.ok(found, '应当有一个低通滤镜')
  return found
}

function highFilter(ctx: FakeContext): FakeBiquad {
  const found = ctx.filters.find((f) => f.type === 'highpass')
  assert.ok(found, '应当有一个高通滤镜')
  return found
}

/** 只有 `source → destination` 一条直连时的边集合（挂接前的样子）。 */
const DIRECT_ONLY = ['source>destination']
/** 两个滤镜都在链上。 */
const BOTH_IN_PATH = ['highpass>destination', 'lowpass>highpass', 'source>lowpass']

// 63 号票的期望值（出处是票面与 Chromium 的 Biquad，不从产品代码取）：44.1 kHz 下低通恒等截止 = sampleRate / 2 = 22050、扫频夹值 = 0.45 × 44100 = 19845；
// 48 kHz 下分别是 24000 与 21600；高通恒等截止 = 0。
const IDENTITY_LOW_HZ = 22_050
const SWEEP_CAP_HZ = 19_845

/** 浮点比较，容差覆盖 Float32 的舍入（曲线样本存成 Float32Array）。 */
function near(actual: number, expected: number, tolerance: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} 期望 ${expected}，实际 ${actual}`)
}

// ---- 纯函数：曲线端点与形状 ----

test('U6 lowPassCutoffAt：起点 22049、650 ms 处为 1000，负时间与超过终点时返回端点', () => {
  assert.equal(lowPassCutoffAt(0), MAX_LOWPASS_CUTOFF)
  assert.equal(lowPassCutoffAt(LOWPASS_ENTRY_MS), 1000)
  assert.equal(lowPassCutoffAt(-5), MAX_LOWPASS_CUTOFF)
  assert.equal(lowPassCutoffAt(99_999), 1000)
})

test('U6 lowPassCutoffAt：单调不增（每毫秒采样一次）', () => {
  let previous = lowPassCutoffAt(0)
  for (let ms = 1; ms <= LOWPASS_ENTRY_MS; ms++) {
    const current = lowPassCutoffAt(ms)
    assert.ok(current <= previous, `${ms} ms 处 ${current} 大于前一毫秒的 ${previous}`)
    previous = current
  }
})

test('U6 lowPassCutoffAt：先在赫兹上线性插值再套 OutQuint；325 ms 处 = 22049 + (1000-22049)·0.96875 = 1657.78125', () => {
  assert.equal(lowPassCutoffAt(325), 1657.78125)
})

test('U6 highPassCutoffAt：0 时 300、625 ms 时 150（线性）、1250 ms 时 0 且之后保持 0；构造时的负时间为 1 Hz', () => {
  assert.equal(highPassCutoffAt(0), 300)
  assert.equal(highPassCutoffAt(625), 150)
  assert.equal(highPassCutoffAt(312.5), 225)
  assert.equal(highPassCutoffAt(HIGHPASS_ENTRY_MS), 0)
  assert.equal(highPassCutoffAt(2000), 0)
  assert.equal(highPassCutoffAt(-1), MIN_HIGHPASS_CUTOFF)
})

test('U6 退场曲线：低通从 fromHz 线性回到 22049、高通线性降到 0，都是 300 ms', () => {
  assert.equal(lowPassExitCutoffAt(150, 1000), 11524.5)
  assert.equal(lowPassExitCutoffAt(FILTER_EXIT_MS, 1000), MAX_LOWPASS_CUTOFF)
  assert.equal(lowPassExitCutoffAt(-10, 1000), 1000)
  assert.equal(highPassExitCutoffAt(150, 228), 114)
  assert.equal(highPassExitCutoffAt(FILTER_EXIT_MS, 228), 0)
})

test('U6 Q：线性 0.7 换成 dB 是 20·log10(0.7)，两个滤镜都用它', () => {
  assert.equal(FILTER_Q, 0.7)
  near(qDbFromLinearQ(1), 0, 1e-12)
  near(qDbFromLinearQ(0.7), -3.0980391997148634, 1e-12)
  assert.equal(WEB_AUDIO_FILTER_Q_DB, qDbFromLinearQ(FILTER_Q))
})

// ---- 挂接与排程 ----

test('U6 attach：断开原有直连，改接成 source → 低通 → 高通 → destination；两个滤镜的类型、初值与 Q 都已设好', () => {
  const s = scene()
  attachScene(s)

  assert.deepEqual(s.graph.list(), ['highpass>destination', 'lowpass>highpass', 'source>lowpass'])
  assert.equal(s.chain.isAttached, true)

  const low = lowFilter(s.ctx)
  const high = highFilter(s.ctx)
  assert.equal(low.frequency.value, MAX_LOWPASS_CUTOFF, '低通要显式设成直通值，否则 BiquadFilterNode 默认 350 Hz 会闷掉整首')
  assert.equal(high.frequency.value, MIN_HIGHPASS_CUTOFF)
  assert.equal(low.Q.value, WEB_AUDIO_FILTER_Q_DB)
  assert.equal(high.Q.value, WEB_AUDIO_FILTER_Q_DB)
})

test('U6 scheduleEntry：低通 650 ms 曲线从 22049 夹到 19845 起步、到 1000、单调不增，夹值以下与模型相同；高通 1250 ms 曲线从 300 线性降到 0', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)

  const low = lowFilter(s.ctx)
  assert.equal(low.frequency.curves.length, 1)
  const lowCurve = low.frequency.curves[0]
  assert.equal(lowCurve.startTime, 2, '曲线从给定的 ctx 时间开始')
  assert.equal(lowCurve.duration, LOWPASS_ENTRY_MS / 1000)
  assert.equal(lowCurve.values.length, 64)
  assert.equal(lowCurve.values[0], SWEEP_CAP_HZ, '低通首值：模型的 22049 夹到 0.45 × sampleRate，不从贴近奈奎斯特的值起扫')
  assert.ok(Math.max(...lowCurve.values) <= SWEEP_CAP_HZ, '没有一个点越过夹值')
  assert.equal(lowCurve.values[1], SWEEP_CAP_HZ, '第 1 点（10.3 ms，模型约 20431 Hz）仍在夹值之上，被夹')
  near(lowCurve.values[2], lowPassCutoffAt((LOWPASS_ENTRY_MS * 2) / 63), 1e-2, '第 2 点（20.6 ms，模型约 18900 Hz）在夹值以下，与模型相同')
  near(lowCurve.values[63], 1000, 1e-3, '低通末值')
  for (let i = 1; i < lowCurve.values.length; i++) {
    assert.ok(lowCurve.values[i] <= lowCurve.values[i - 1], `低通第 ${i} 点不应上升`)
  }

  const high = highFilter(s.ctx)
  assert.equal(high.frequency.curves.length, 1)
  const highCurve = high.frequency.curves[0]
  assert.equal(highCurve.startTime, 2)
  assert.equal(highCurve.duration, HIGHPASS_ENTRY_MS / 1000)
  near(highCurve.values[0], 300, 1e-3, '高通首值')
  near(highCurve.values[63], 0, 1e-3, '高通末值')
  // 线性：第 32 个采样点应当在 300·(1 - 32/63) 附近。
  near(highCurve.values[32], 300 * (1 - 32 / 63), 0.01, '高通的线性中段')
})

test('U6 scheduleEntry 之前挂接后的 detachSettled：还没有排程开始，两个滤镜都不摘', () => {
  const s = scene()
  attachScene(s)
  s.ctx.currentTime = 5
  s.chain.detachSettled()
  assert.deepEqual(s.graph.list(), ['highpass>destination', 'lowpass>highpass', 'source>lowpass'])
})

test('U6 scheduleEntry 排程但还没开始（now 早于 at）时 detachSettled 不摘', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.ctx.currentTime = 1.9
  s.chain.detachSettled()
  assert.equal(s.graph.list().length, 3)
})

test('U6 曲线起点那一刻（now === at，值还停在直通值）不摘：低通进场从 22049 出发，第一帧就把自己摘掉的话整段下扫不会响（16b2 浏览器实测）', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)

  // 加载页第一帧：`ctx.currentTime` 还没有前进过，`detachSettled` 读到的就是排程起点。
  s.ctx.currentTime = 2
  s.chain.detachSettled()
  assert.deepEqual(s.graph.list(), ['highpass>destination', 'lowpass>highpass', 'source>lowpass'], '起点那一帧两个滤镜都还在链上')
  assert.equal(s.chain.isAttached, true)

  // 同一帧稍后（曲线已经走了一点点，低通不再是直通值）也不摘。
  s.ctx.currentTime = 2 + 0.001
  s.chain.detachSettled()
  assert.equal(s.graph.list().length, 3)
})

test('U6 detachSettled：高通按官方 int 口径，1243 ms 时四舍五入为 2 Hz 仍生效，1244 ms 为 1 Hz 不再生效：停在恒等值 0（先取消再赋值），不断开重接；低通照旧', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  const high = highFilter(s.ctx)
  high.frequency.ops.length = 0
  const rewiresBefore = s.graph.log.length

  // 连续值：1243 ms → 300·7/1250 = 1.68 Hz（四舍五入 2，不停）；1244 ms → 1.44 Hz（四舍五入 1，停）。
  s.ctx.currentTime = 2 + 1.243
  s.chain.detachSettled()
  assert.deepEqual(high.frequency.ops, [], '1243 ms 时高通还是 2 Hz，不该停')

  s.ctx.currentTime = 2 + 1.244
  s.chain.detachSettled()
  assert.deepEqual(high.frequency.ops, [`cancel@${2 + 1.244}`, 'value=0'], '高通停在恒等值 0')
  assert.deepEqual(s.graph.list(), BOTH_IN_PATH, '链路不动：高通以恒等值留在链上')
  assert.equal(s.graph.log.length, rewiresBefore, '没有任何断开或连接')
  assert.equal(s.chain.isAttached, true, '低通还在生效')

  // 低通在 1000 Hz 停着，很久之后仍然生效（只有退场才会把它推回直通）。
  s.ctx.currentTime = 2 + 10
  s.chain.detachSettled()
  assert.deepEqual(s.graph.list(), BOTH_IN_PATH)
  assert.equal(s.chain.isAttached, true)
})


// ---- 退场（Esc） ----

test('U6 scheduleExit 从中途值起步：低通从进场 300 ms 处的值起、300 ms 升向 22049，写进参数的值夹到 19845；高通从它的当前值起、到 0', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.chain.scheduleExit(2.3)

  const low = lowFilter(s.ctx)
  assert.deepEqual(low.frequency.cancels, [2.3], '退场前先在 2.3 s 删掉跨过它的进场曲线')
  assert.deepEqual(low.frequency.ops, ['value=22049', 'curve@2+0.65', 'cancel@2.3', 'curve@2.3+0.3'], '调用序列：挂接时的初值 → 进场曲线 → cancelScheduledValues(2.3) → 退场曲线')
  assert.equal(low.frequency.curves.length, 2)
  const lowExit = low.frequency.curves[1]
  assert.equal(lowExit.startTime, 2.3)
  assert.equal(lowExit.duration, FILTER_EXIT_MS / 1000)
  near(lowExit.values[0], lowPassCutoffAt(300), 1e-2, '低通退场从 300 ms 处的值起')
  assert.ok(lowExit.values[0] !== MAX_LOWPASS_CUTOFF && lowExit.values[0] !== 1000, '不是从端点起')
  near(lowExit.values[32], lowPassExitCutoffAt((FILTER_EXIT_MS * 32) / 63, lowPassCutoffAt(300)), 1e-2, '中段（约 11800 Hz）在夹值以下，与模型相同')
  assert.equal(lowExit.values[63], SWEEP_CAP_HZ, '低通退场的末点：模型的 22049 夹到 0.45 × sampleRate')
  assert.ok(Math.max(...lowExit.values) <= SWEEP_CAP_HZ, '没有一个点越过夹值')

  const high = highFilter(s.ctx)
  assert.deepEqual(high.frequency.cancels, [2.3])
  assert.deepEqual(high.frequency.ops, ['value=1', 'curve@2+1.25', 'cancel@2.3', 'curve@2.3+0.3'], '调用序列同低通')
  const highExit = high.frequency.curves[1]
  near(highExit.values[0], highPassCutoffAt(300), 1e-2, '高通退场从 300 ms 处的值起')
  near(highExit.values[0], 228, 1e-2)
  near(highExit.values[63], 0, 1e-3, '高通退场到 0')
})

test('U6 退场走完后 detachSettled：两个滤镜先停到恒等值（低通恰为 sampleRate / 2、高通 0），都不再生效之后才离开链路；链路与挂接前逐边相同，isAttached 为假', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.chain.scheduleExit(2.3)
  const low = lowFilter(s.ctx)
  const high = highFilter(s.ctx)
  // 16b 的摘除探针在 `disconnect` 那一刻读截止频率：断开时两个滤镜都必须已经停在恒等值上。
  const atDisconnect: Record<string, number> = {}
  s.graph.onDisconnect = (from) => {
    if (from === 'lowpass') atDisconnect.lowpass = low.frequency.value
    if (from === 'highpass') atDisconnect.highpass = high.frequency.value
  }

  s.ctx.currentTime = 2.3 + FILTER_EXIT_MS / 1000
  s.chain.detachSettled()
  assert.equal(low.frequency.value, IDENTITY_LOW_HZ, '低通停在恰为 sampleRate / 2')
  assert.equal(high.frequency.value, 0, '高通停在 0')
  assert.deepEqual(atDisconnect, { lowpass: IDENTITY_LOW_HZ, highpass: 0 }, '断开那一刻读到的是恒等值')
  assert.deepEqual(s.graph.list(), DIRECT_ONLY, '摘掉后逐边相同')
  assert.equal(s.chain.isAttached, false)
})

test('U6 退场还没走完（299 ms）时低通仍生效；高通从 228 Hz 线性降，约 298 ms 时四舍五入到 1 Hz 以下就已停在 0；两个都还在链上', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.chain.scheduleExit(2.3)
  s.ctx.currentTime = 2.3 + 0.299
  s.chain.detachSettled()
  assert.deepEqual(s.graph.list(), BOTH_IN_PATH, '低通在 299 ms 时还没回到 22048.5（四舍五入前的阈值），链路不动')
  assert.equal(highFilter(s.ctx).frequency.value, 0)
  assert.equal(s.chain.isAttached, true)
})

test('U6 高通已经停在恒等值时退场：只排低通，不对已停的高通排曲线', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.ctx.currentTime = 2 + 1.5
  s.chain.detachSettled()
  const high = highFilter(s.ctx)
  assert.equal(high.frequency.value, 0, '前提：高通已经停在 0')

  const highCurvesBefore = high.frequency.curves.length
  s.chain.scheduleExit(3.5)
  assert.equal(high.frequency.curves.length, highCurvesBefore, '已停的高通不再排退场曲线')
  assert.equal(lowFilter(s.ctx).frequency.curves.length, 2)
})

test('U6 已经离开链路之后 detachNow：不再断开、重接 source → destination（多一次重接就多一次空档的机会）', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.chain.scheduleExit(2.3)
  s.ctx.currentTime = 2.3 + FILTER_EXIT_MS / 1000
  s.chain.detachSettled()
  assert.deepEqual(s.graph.list(), DIRECT_ONLY)
  const logBefore = s.graph.log.length

  s.chain.detachNow()
  assert.equal(s.graph.log.length, logBefore, '拓扑没变就不碰任何边')
  assert.deepEqual(s.graph.list(), DIRECT_ONLY)
})

test('U6 48 kHz：扫频夹值 21600、低通恒等截止 24000（都按 sampleRate 算）', () => {
  const s = scene(48_000)
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.chain.scheduleExit(2.3)
  const low = lowFilter(s.ctx)
  assert.equal(low.frequency.curves[0]!.values[0], 21_600)
  assert.equal(low.frequency.curves[1]!.values[63], 21_600)
  s.ctx.currentTime = 2.3 + FILTER_EXIT_MS / 1000
  s.chain.detachSettled()
  assert.equal(low.frequency.value, 24_000)
})

// ---- 放行（OnSuspending）与生命周期 ----

test('U6 detachNow：放行时立即摘掉两个滤镜，直连恢复，之后的排程都不生效', () => {
  const s = scene()
  attachScene(s)
  s.chain.scheduleEntry(2)
  s.ctx.currentTime = 2.5
  s.chain.detachNow()

  assert.deepEqual(s.graph.list(), DIRECT_ONLY)
  assert.equal(s.chain.isAttached, false)

  const low = lowFilter(s.ctx)
  const curvesBefore = low.frequency.curves.length
  s.chain.scheduleExit(2.6)
  s.chain.scheduleEntry(3)
  assert.equal(low.frequency.curves.length, curvesBefore, '放行后不再排程')
  assert.deepEqual(s.graph.list(), DIRECT_ONLY)
})

test('U6 挂接前后逐边相同：挂接前的边集合，经过完整的进场与退场并放行后一模一样', () => {
  const s = scene()
  const before = s.graph.list()
  assert.deepEqual(before, DIRECT_ONLY)

  attachScene(s)
  s.chain.scheduleEntry(2)
  s.chain.scheduleExit(2.3)
  s.ctx.currentTime = 2.3 + FILTER_EXIT_MS / 1000
  s.chain.detachSettled()
  s.chain.detachNow()

  assert.deepEqual(s.graph.list(), before)
})

test('U6 调用顺序：未挂接就排程抛异常；挂接两次抛异常；未挂接就放行不抛异常', () => {
  const unattached = scene().chain
  assert.throws(() => unattached.scheduleEntry(0), /not attached yet/)
  assert.throws(() => unattached.scheduleExit(0), /not attached yet/)
  assert.doesNotThrow(() => unattached.detachNow())

  const s = scene()
  attachScene(s)
  assert.throws(() => attachScene(s), /can only be attached once/)
})

// ---- 源码守卫：扫频不碰判定时钟 ----

test('源码守卫：trackFilters.ts 不引用播放速率、不引用游玩时钟（判定时钟与扫频无关）', () => {
  const source = readFileSync(fileURLToPath(new URL('./trackFilters.ts', import.meta.url)), 'utf8')
  assert.equal(source.includes('playbackRate'), false, '不许出现 playbackRate')
  assert.equal(source.includes('setRate'), false, '不许出现 setRate')
  assert.equal(source.includes('AudioClock'), false, '不许引用游玩时钟 AudioClock')
})
