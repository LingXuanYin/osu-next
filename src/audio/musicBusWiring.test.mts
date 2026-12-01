/**
 * 音乐总线的接线（28b-2）：载入屏扫频链（`trackFilters.ts`）与 duck（`musicDuck.ts`，经 `AudioManager` 挂上）串联共存。
 *
 *  - 图：`musicGain → [扫频链：低通 → 高通] → musicBusOut → [duck：入口 → 低通 → 音量] → masterGain → destination`。
 *    两段各自只改自己的边：扫频链只碰 `musicGain` 的出边、它自己的两个滤镜与 `musicBusOut` 的入边；
 *    duck 只碰 `musicBusOut` 的出边、它自己的节点与 `masterGain` 的入边。所以任一方挂上、摘下都不动另一方的边。
 *  - 假图只记「谁接到谁」，断开不存在的边时抛错（与真实 Web Audio 一样），接错的边会在整张边集的断言里直接红。
 *  - 节点按角色命名：`bus:*` 是 `AudioManager` 自己建的，`sweep:*` 是扫频链，`duck:*` 是 duck。
 *  - 计时器用替身：`setInterval` / `setTimeout` 记下来，测试自己推进 `ctx.currentTime` 并手动调用回调。
 *
 * 类型检查由 `tsconfig.unit.json` 覆盖（`npm run check`）；`node --test` 运行时只做类型擦除。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioManager, type AudioTimers } from './AudioManager.ts'
import { createFilterChain } from './trackFilters.ts'
import { DIALOG_OVERLAY_DUCK, SONG_SELECT_ARRIVAL_DUCK, SONG_SELECT_NO_RESULTS_DUCK, resolveDuckParameters, type DuckHandle } from './musicDuck.ts'

// 节点标签（见 `FakeAudioContext.tag`）。
const MASTER = 'bus:g0'
const BUS_OUT = 'bus:g1'
const MUSIC = 'bus:g2'
const EFFECT = 'bus:g3'
/** 打击音总线（`hitsoundGain → masterGain`，与 effect 并列，创建顺序在 effect 之后）。与音乐总线的 duck / 扫频链无关，只是拓扑里多的一条固定边。
 *  再后一个节点 `bus:g5` 是 `mixerEffectGain`（没有出边，不出现在边集里）。 */
const HITSOUND = 'bus:g4'
const SWEEP_LOW = 'sweep:b0'
const SWEEP_HIGH = 'sweep:b1'
const DUCK_IN = 'duck:g0'
const DUCK_OUT = 'duck:g1'
const DUCK_LOW = 'duck:b0'
const DEST = 'destination'

class FakeParam {
  value: number
  curve: Float32Array | null = null
  curveDuration: number | null = null

  constructor(initial: number) {
    this.value = initial
  }

  setValueAtTime(value: number): void {
    this.value = value
    this.curve = null
  }

  /** `AudioManager` 的音量变更用它（非零音量）。这里只关心终值，不模拟渐近曲线。 */
  setTargetAtTime(value: number): void {
    this.value = value
    this.curve = null
  }

  setValueCurveAtTime(curve: Float32Array, _start: number, duration: number): void {
    if (!(duration > 0)) throw new Error('RangeError: setValueCurveAtTime 要求时长为正')
    this.curve = curve
    this.curveDuration = duration
    this.value = curve[curve.length - 1]!
  }

  cancelScheduledValues(): void {}
}

class FakeNode {
  readonly outs = new Set<FakeNode>()
  readonly label: string

  constructor(label: string) {
    this.label = label
  }

  connect(dest: FakeNode): FakeNode {
    this.outs.add(dest)
    return dest
  }

  disconnect(dest?: FakeNode): void {
    if (dest === undefined) {
      this.outs.clear()
      return
    }
    if (!this.outs.has(dest)) throw new Error(`InvalidAccessError: ${this.label} → ${dest.label} 不存在这条连接`)
    this.outs.delete(dest)
  }
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1)
}

class FakeBiquad extends FakeNode {
  type = ''
  readonly frequency = new FakeParam(350)
  readonly Q = new FakeParam(1)
}

class FakeAudioContext {
  currentTime = 0
  /** 63 号票：duck 与扫频链的恒等截止（sampleRate / 2）与扫频夹值（0.45 × sampleRate）都按它算。 */
  readonly sampleRate = 44_100
  state: 'suspended' | 'running' | 'closed' = 'running'
  readonly destination = new FakeNode('destination')
  readonly gains: FakeGain[] = []
  readonly biquads: FakeBiquad[] = []
  /** 当前创建节点归谁：`AudioManager` 建的总线是 `bus`，扫频链建的是 `sweep`，duck 建的是 `duck`。 */
  tag = 'bus'

  createGain(): FakeGain {
    const index = this.gains.filter((g) => g.label.startsWith(`${this.tag}:`)).length
    const node = new FakeGain(`${this.tag}:g${index}`)
    this.gains.push(node)
    return node
  }

  createBiquadFilter(): FakeBiquad {
    const index = this.biquads.filter((b) => b.label.startsWith(`${this.tag}:`)).length
    const node = new FakeBiquad(`${this.tag}:b${index}`)
    this.biquads.push(node)
    return node
  }

  resume(): Promise<void> {
    this.state = 'running'
    return Promise.resolve()
  }
}

function withTag<T>(ctx: FakeAudioContext, tag: string, fn: () => T): T {
  const outer = ctx.tag
  ctx.tag = tag
  try {
    return fn()
  } finally {
    ctx.tag = outer
  }
}

interface FakeTimer {
  kind: 'interval' | 'timeout'
  ms: number
  fn: () => void
  handle: object
}

interface TimerDoubles {
  api: AudioTimers
  armed: FakeTimer[]
  cleared: Set<unknown>
  /** 还没被清掉的轮询。 */
  liveIntervals(): FakeTimer[]
}

function fakeTimers(): TimerDoubles {
  const armed: FakeTimer[] = []
  const cleared = new Set<unknown>()
  const api: AudioTimers = {
    setInterval: (fn, ms) => {
      const handle = {}
      armed.push({ kind: 'interval', ms, fn, handle })
      return handle
    },
    clearInterval: (handle) => {
      cleared.add(handle)
    },
    setTimeout: (fn, ms) => {
      const handle = {}
      armed.push({ kind: 'timeout', ms, fn, handle })
      return handle
    },
  }
  return {
    api,
    armed,
    cleared,
    liveIntervals: () => armed.filter((t) => t.kind === 'interval' && !cleared.has(t.handle)),
  }
}

interface DuckHook {
  volume: number
  cutoffHz: number
  lowpassAttached: boolean
  ctxSec: number
}

/** 装一份假 `AudioContext`，然后建一个 `AudioManager`（它的 `#ensure` 惰性建图）。 */
function rig(): { manager: AudioManager; ctx: FakeAudioContext; timers: TimerDoubles } {
  const timers = fakeTimers()
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
  delete (globalThis as unknown as { __owMusicDuckState?: unknown }).__owMusicDuckState
  const manager = new AudioManager(timers.api)
  const ctx = manager.context as unknown as FakeAudioContext
  return { manager, ctx, timers }
}

/** 整张图的边集（排好序），`a>b` 形式。 */
function edgesOf(ctx: FakeAudioContext): string[] {
  const out: string[] = []
  for (const from of [...ctx.gains, ...ctx.biquads, ctx.destination]) {
    for (const to of from.outs) out.push(`${from.label}>${to.label}`)
  }
  return out.sort()
}

function expected(...edges: string[]): string[] {
  return [...edges].sort()
}

/** 只有总线本身（没有扫频链、没有 duck）时的边。 */
const BUS_ONLY = [`${MUSIC}>${BUS_OUT}`, `${BUS_OUT}>${MASTER}`, `${EFFECT}>${MASTER}`, `${HITSOUND}>${MASTER}`, `${MASTER}>${DEST}`]
const SWEEP_EDGES = [`${MUSIC}>${SWEEP_LOW}`, `${SWEEP_LOW}>${SWEEP_HIGH}`, `${SWEEP_HIGH}>${BUS_OUT}`]
/** duck 挂上：入口 → 低通 → 出口。低通常驻（63 号票），生效与否只看截止，这几条边不变。 */
const DUCK_EDGES = [`${BUS_OUT}>${DUCK_IN}`, `${DUCK_IN}>${DUCK_LOW}`, `${DUCK_LOW}>${DUCK_OUT}`, `${DUCK_OUT}>${MASTER}`]
/** 44.1 kHz 下的恒等截止（sampleRate / 2）与扫频夹值（0.45 × sampleRate）。 */
const IDENTITY_HZ = 22_050
const SWEEP_CAP_HZ = 19_845
/** 两段都不在链上时，musicGain 直接接出口；其余边与 BUS_ONLY 相同。 */
const MUSIC_TO_OUT = `${MUSIC}>${BUS_OUT}`
const REST = [`${EFFECT}>${MASTER}`, `${HITSOUND}>${MASTER}`, `${MASTER}>${DEST}`]

function sweepAttach(ctx: FakeAudioContext, manager: AudioManager) {
  const chain = createFilterChain()
  withTag(ctx, 'sweep', () => chain.attach(ctx as unknown as BaseAudioContext, manager.musicGain, manager.musicBusOut))
  return chain
}

function duckAttach(ctx: FakeAudioContext, manager: AudioManager, partial?: Parameters<AudioManager['duckMusic']>[0]): DuckHandle {
  return withTag(ctx, 'duck', () => manager.duckMusic(partial))
}

function duckState(): DuckHook {
  const read = (globalThis as unknown as { __owMusicDuckState?: () => DuckHook }).__owMusicDuckState
  assert.ok(read, '挂上 duck 之后应有 __owMusicDuckState 钩子')
  return read()
}

// ---------------------------------------------------------------------------------------------
// 拓扑与挂接
// ---------------------------------------------------------------------------------------------

test('默认拓扑：musicGain 经出口接 masterGain，没有 musicGain → masterGain 的直连；没用到 duck 时没有计时器、没有钩子', () => {
  const { manager, ctx, timers } = rig()
  assert.equal(manager.musicBusOut, ctx.gains[1])
  assert.deepEqual(edgesOf(ctx), expected(...BUS_ONLY))
  assert.equal(timers.armed.length, 0)
  assert.equal((globalThis as unknown as { __owMusicDuckState?: unknown }).__owMusicDuckState, undefined)
})

test('挂 duck 只改出口的边：出口改接 duck 入口，低通接上、duck 出口接回 masterGain；musicGain 的边不动', () => {
  const { manager, ctx } = rig()
  duckAttach(ctx, manager)
  assert.deepEqual(edgesOf(ctx), expected(MUSIC_TO_OUT, ...DUCK_EDGES, ...REST))
})

test('扫频链先挂、duck 后挂：两者串联共存，duck 挂上不断开扫频链', () => {
  const { manager, ctx } = rig()
  const chain = sweepAttach(ctx, manager)
  assert.equal(chain.isAttached, true)
  assert.deepEqual(edgesOf(ctx), expected(...SWEEP_EDGES, `${BUS_OUT}>${MASTER}`, ...REST))

  duckAttach(ctx, manager)
  assert.deepEqual(edgesOf(ctx), expected(...SWEEP_EDGES, ...DUCK_EDGES, ...REST))
  assert.equal(chain.isAttached, true, '扫频链仍在链上')
})

test('duck 先挂、扫频链后挂：扫频链挂上不断开 duck', () => {
  const { manager, ctx } = rig()
  duckAttach(ctx, manager)
  sweepAttach(ctx, manager)
  assert.deepEqual(edgesOf(ctx), expected(...SWEEP_EDGES, ...DUCK_EDGES, ...REST))
})

test('duck 先挂、扫频链后挂、扫频链放行（detachNow）：只还原 musicGain → 出口，duck 的边不动', () => {
  const { manager, ctx } = rig()
  duckAttach(ctx, manager)
  const chain = sweepAttach(ctx, manager)
  chain.detachNow()
  assert.equal(chain.isAttached, false)
  assert.deepEqual(edgesOf(ctx), expected(MUSIC_TO_OUT, ...DUCK_EDGES, ...REST))
})

test('扫频链进场、退场走完后 detachSettled 摘掉，duck 的边不动', () => {
  const { manager, ctx } = rig()
  ctx.currentTime = 0
  duckAttach(ctx, manager)
  const chain = sweepAttach(ctx, manager)
  chain.scheduleEntry(0)
  ctx.currentTime = 2
  chain.scheduleExit(2)
  ctx.currentTime = 3
  chain.detachSettled()
  assert.equal(chain.isAttached, false, '退场走完、直通之后扫频链摘掉')
  assert.deepEqual(edgesOf(ctx), expected(MUSIC_TO_OUT, ...DUCK_EDGES, ...REST))
})

test('duck 的低通在恢复走完、直通后被轮询停到恒等值，所有边都不动（duck 与扫频链都是）', () => {
  const { manager, ctx, timers } = rig()
  ctx.currentTime = 0
  sweepAttach(ctx, manager)
  duckAttach(ctx, manager).dispose()
  assert.equal(duckState().lowpassAttached, true, '恢复开始前低通在生效')

  // 恢复（500 ms，In）走完之后，轮询里的 detachSettled 把截止停到恒等值。
  ctx.currentTime = 1
  const [poll] = timers.liveIntervals()
  assert.ok(poll, '有一个轮询在跑')
  poll.fn()

  assert.equal(duckState().lowpassAttached, false)
  assert.equal(duckState().cutoffHz, IDENTITY_HZ, '不生效时截止恰为 sampleRate / 2')
  assert.deepEqual(edgesOf(ctx), expected(...SWEEP_EDGES, ...DUCK_EDGES, ...REST))
})

// ---------------------------------------------------------------------------------------------
// 轮询（`detachSettled` 的持有者，28b-1 审查留下的一项）
// ---------------------------------------------------------------------------------------------

test('用到 duck 时排一个 50 ms 轮询，已经在轮询时不再排第二个；低通直通后轮询收掉，下一次用 duck 再排', () => {
  const { manager, ctx, timers } = rig()
  ctx.currentTime = 0
  const first = duckAttach(ctx, manager)
  const second = duckAttach(ctx, manager)
  assert.equal(timers.armed.filter((t) => t.kind === 'interval').length, 1, '已经在轮询就不再排第二个')
  const [poll] = timers.liveIntervals()
  assert.equal(poll!.ms, 50)

  // 两次压低都还在：低通接着，轮询留着。
  ctx.currentTime = 0.05
  poll!.fn()
  assert.equal(timers.liveIntervals().length, 1)

  // 两个操作都释放（恢复 500 ms，从 0.05 s 开始）：过渡走完之后轮询摘掉低通并收掉自己。
  first.dispose()
  second.dispose()
  ctx.currentTime = 0.3
  poll!.fn()
  assert.equal(duckState().lowpassAttached, true, '恢复还没走完，低通不摘')
  assert.equal(timers.liveIntervals().length, 1)
  ctx.currentTime = 0.6
  poll!.fn()
  assert.equal(duckState().lowpassAttached, false)
  assert.equal(timers.liveIntervals().length, 0, '轮询收掉')
  assert.ok(timers.cleared.has(poll!.handle), '收掉的正是这一个句柄')

  // 收掉之后再用 duck，会重新排一个轮询。
  ctx.currentTime = 0.7
  duckAttach(ctx, manager)
  assert.equal(timers.liveIntervals().length, 1)
})

test('样本音量为 0 时 duck 整段不做：不建节点、不排计时器（官方 Duck:298-300、DuckMomentarily:336-337）', () => {
  const { manager, ctx, timers } = rig()
  manager.setVolumes({ effect: 0 })
  duckAttach(ctx, manager).dispose()
  manager.duckMusicMomentarily(0, SONG_SELECT_ARRIVAL_DUCK)
  assert.equal(ctx.gains.length, 6, '只有 AudioManager 自己的六个节点（master、音乐出口、音乐、效果、打击音、mixer 内的 effect 乘数）')
  assert.equal(ctx.biquads.length, 0)
  assert.equal(timers.armed.length, 0)
  assert.deepEqual(edgesOf(ctx), expected(...BUS_ONLY))
})

// ---------------------------------------------------------------------------------------------
// 预设（官方参数）与它们的实际曲线
// ---------------------------------------------------------------------------------------------

test('确认框预设解析成官方值：音量到 1、时长 100、恢复 100；截止 300、Out、In 取缺省（DialogOverlay.cs:116-124）', () => {
  assert.deepEqual(resolveDuckParameters(DIALOG_OVERLAY_DUCK), {
    duckDuration: 100,
    duckVolumeTo: 1,
    duckCutoffTo: 300,
    duckEasing: 1,
    restoreDuration: 100,
    restoreEasing: 2,
  })
})

test('确认框 duck 的实际参数：音量保持 1（只压低音色），低通 100 ms 内到 300 Hz', () => {
  const { manager, ctx } = rig()
  ctx.currentTime = 0
  duckAttach(ctx, manager, DIALOG_OVERLAY_DUCK)
  const state = duckState()
  assert.equal(state.volume, 1)
  assert.equal(state.cutoffHz, 300)
  assert.equal(state.lowpassAttached, true)
  const lowpass = ctx.biquads.find((b) => b.label === DUCK_LOW)!
  assert.equal(lowpass.frequency.curveDuration, 0.1, '截止过渡 100 ms')
})

test('钩子的 ctxSec 是读的那一刻的 AudioContext.currentTime（秒）：时钟推进之后再读，读到的是新值', () => {
  const { manager, ctx } = rig()
  ctx.currentTime = 1.25
  duckAttach(ctx, manager, DIALOG_OVERLAY_DUCK)
  assert.equal(duckState().ctxSec, 1.25)
  ctx.currentTime = 3.5
  assert.equal(duckState().ctxSec, 3.5)
})

test('进选歌页预设解析成官方值：音量瞬时到 0、截止缺省 300 Hz，800 ms OutQuint 渐回（SongSelect.cs:721-732）', () => {
  assert.deepEqual(resolveDuckParameters(SONG_SELECT_ARRIVAL_DUCK), {
    duckDuration: 0,
    duckVolumeTo: 0,
    duckCutoffTo: 300,
    duckEasing: 1,
    restoreDuration: 800,
    restoreEasing: 13,
  })
})

test('选歌页无结果预设解析成官方值：音量到 1、截止 500、压低 250 ms、恢复 2000；缓动取缺省 Out、In（SongSelect.cs:920-926，MusicController.cs:618、630）', () => {
  assert.deepEqual(resolveDuckParameters(SONG_SELECT_NO_RESULTS_DUCK), {
    duckDuration: 250,
    duckVolumeTo: 1,
    duckCutoffTo: 500,
    duckEasing: 1,
    restoreDuration: 2000,
    restoreEasing: 2,
  })
})

test('进选歌页的渐回曲线：瞬时静音，恢复时音量从 0 以 800 ms OutQuint 升到 1，截止从 300 Hz 升向 22049、写进参数的值夹到 19845', () => {
  const { manager, ctx, timers } = rig()
  ctx.currentTime = 0
  withTag(ctx, 'duck', () => manager.duckMusicMomentarily(0, SONG_SELECT_ARRIVAL_DUCK))

  // 压低是瞬时的：此刻音量为 0、截止为 300。
  assert.equal(duckState().volume, 0)
  assert.equal(duckState().cutoffHz, 300)

  // 到点恢复（0 ms 之后）：音量与截止各排一条 800 ms 的 OutQuint 曲线。
  const restore = timers.armed.find((t) => t.kind === 'timeout')
  assert.ok(restore, '排了一个到点恢复')
  assert.equal(restore!.ms, 0)
  restore!.fn()

  const output = ctx.gains.find((g) => g.label === DUCK_OUT)!
  assert.equal(output.gain.curveDuration, 0.8)
  assert.equal(output.gain.curve![0], 0)
  assert.equal(output.gain.curve![output.gain.curve!.length - 1], 1)
  // OutQuint：1 - (1 - t)^5。中间一个采样点，容差按 Float32 量化。
  const mid = 32
  const t = mid / 63
  assert.ok(Math.abs(output.gain.curve![mid]! - (1 - (1 - t) ** 5)) < 1e-5, `第 ${mid} 点应为 OutQuint(${t.toFixed(4)})`)

  const lowpass = ctx.biquads.find((b) => b.label === DUCK_LOW)!
  assert.equal(lowpass.frequency.curveDuration, 0.8)
  assert.equal(lowpass.frequency.curve![0], 300)
  assert.equal(lowpass.frequency.curve![lowpass.frequency.curve!.length - 1], SWEEP_CAP_HZ, '模型的终点是 22049，写进参数的值夹到 0.45 × sampleRate')
})
