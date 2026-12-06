// beatSync 纯函数核实：相位换算、静息心跳回落、kiai 读取。不测 `attachBeatSync` 的 rAF 循环本身
// （命令式外壳，留给 Playwright 断言挂载后的类名/自定义属性）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { beatPhase, beatPulse, resolveBeatSyncFrame, attachBeatSync, latestTriggeredBeat, effectiveBeatLength, MINIMUM_BEAT_LENGTH_MS, DEFAULT_BEAT_LENGTH, type BeatSyncSource, type BeatSyncScheduler } from './beatSync.ts'
import { ControlPointInfo } from '../beatmap/controlPoints.ts'

test('beatPhase：拍点上相位为 0', () => {
  assert.equal(beatPhase(1000, 1000, 500), 0)
})

test('beatPhase：半拍处相位为 0.5', () => {
  assert.equal(beatPhase(1250, 1000, 500), 0.5)
})

test('beatPhase：早于计时点起点（负 elapsed）仍规整到 [0,1)', () => {
  // 谱面时间轴上 timingPoint.time 之前也可能有音频在播（前奏/leadIn），相位计算不应该产出负数。
  const phase = beatPhase(800, 1000, 500) // elapsed = -200，wrapped 应为 300/500 = 0.6
  assert.ok(phase >= 0 && phase < 1)
  assert.equal(phase, 0.6)
})

test('beatPhase：beatLength 非正时退回 0，不产出 NaN/Infinity', () => {
  assert.equal(beatPhase(123, 0, 0), 0)
  assert.equal(beatPhase(123, 0, -50), 0)
})

test('resolveBeatSyncFrame：source 为 null 时走静息心跳，60 BPM / 非活跃 / 非 kiai', () => {
  const frame = resolveBeatSyncFrame(null, 250)
  assert.equal(frame.beatLength, DEFAULT_BEAT_LENGTH)
  assert.equal(frame.active, false)
  assert.equal(frame.kiai, false)
  assert.equal(frame.phase, 0.25)
})

test('resolveBeatSyncFrame：有谱面时读取真实 timingPoint 与 kiai 区间', () => {
  const controlPoints = new ControlPointInfo()
  controlPoints.add(0, { kind: 'timing', time: 0, beatLength: 400, timeSignature: 4, omitFirstBarLine: false })
  controlPoints.add(1000, { kind: 'timing', time: 1000, beatLength: 200, timeSignature: 4, omitFirstBarLine: false })
  controlPoints.add(1000, { kind: 'effect', time: 1000, kiaiMode: true, scrollSpeed: 1 })

  const beforeKiai = resolveBeatSyncFrame({ controlPoints, trackTimeMs: 500 }, 999999)
  assert.equal(beforeKiai.beatLength, 400)
  assert.equal(beforeKiai.kiai, false)
  assert.equal(beforeKiai.active, true)
  assert.equal(beforeKiai.phase, beatPhase(500, 0, 400))

  const duringKiai = resolveBeatSyncFrame({ controlPoints, trackTimeMs: 1300 }, 0)
  assert.equal(duringKiai.beatLength, 200)
  assert.equal(duringKiai.kiai, true)
  assert.equal(duringKiai.phase, beatPhase(1300, 1000, 200))
})

test('resolveBeatSyncFrame：空 ControlPointInfo（没有任何计时点）回落到 TIMING_DEFAULT，仍标记为活跃', () => {
  // `ControlPointInfo.timingPointAt` 在列表为空时兜底到 `TIMING_DEFAULT`（controlPoints.ts）——
  // 「有谱面对象但谱面本身没写任何计时点」与「没有谱面」是两种不同状态，前者仍应视为 active。
  const controlPoints = new ControlPointInfo()
  const frame = resolveBeatSyncFrame({ controlPoints, trackTimeMs: 1234 }, 0)
  assert.equal(frame.active, true)
  assert.equal(frame.beatLength, DEFAULT_BEAT_LENGTH)
  assert.equal(frame.kiai, false)
})

// -------------------------------------------------------------------------------------------
// beatPulse：38 号票核实方证伪 #3——「CSS 只用 animation:...infinite，从不读 --beat-phase」。
// -------------------------------------------------------------------------------------------

test('beatPulse：拍点（phase=0）最亮，值为 1', () => {
  assert.equal(beatPulse(0), 1)
})

test('beatPulse：半拍（phase=0.5）最暗，值为 0', () => {
  assert.ok(Math.abs(beatPulse(0.5) - 0) < 1e-9)
})

test('beatPulse：四分之一拍（phase=0.25）在中点，值为 0.5', () => {
  assert.ok(Math.abs(beatPulse(0.25) - 0.5) < 1e-9)
})

// -------------------------------------------------------------------------------------------
// attachBeatSync：命令式外壳——用可控 scheduler + 假元素验证「每帧都把 --beat-pulse 写成
// beatPulse(真实相位) 的值」，这是证伪 #3 的直接回归：旧代码从不写这个属性，CSS 也从不读它。
// -------------------------------------------------------------------------------------------

function fakeElement(): {
  style: { props: Map<string, string>; setProperty(k: string, v: string): void; getPropertyValue(k: string): string }
  classList: { classes: Set<string>; toggle(name: string, on: boolean): void }
} {
  const props = new Map<string, string>()
  const classes = new Set<string>()
  return {
    style: {
      props,
      setProperty: (k, v) => props.set(k, v),
      getPropertyValue: (k) => props.get(k) ?? '',
    },
    classList: {
      classes,
      toggle: (name, on) => {
        if (on) classes.add(name)
        else classes.delete(name)
      },
    },
  }
}

function fakeScheduler(): BeatSyncScheduler & { fire(nowMs: number): void; cancelled: boolean } {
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
    fire(nowMs: number) {
      const cb = pending
      pending = null
      cb?.(nowMs)
    },
  }
}

test('attachBeatSync：每帧写 --beat-phase/--beat-length/--beat-pulse，且 pulse 与 beatPulse(phase) 一致', () => {
  const el = fakeElement()
  const scheduler = fakeScheduler()
  const controlPoints = new ControlPointInfo()
  controlPoints.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  let source: BeatSyncSource | null = { controlPoints, trackTimeMs: 125 } // phase = 0.25

  attachBeatSync(el as unknown as HTMLElement, () => source, scheduler)
  scheduler.fire(0)

  assert.equal(el.style.props.get('--beat-phase'), '0.2500')
  assert.equal(el.style.props.get('--beat-length'), '500ms')
  assert.equal(el.style.props.get('--beat-pulse'), beatPulse(0.25).toFixed(4))
  assert.ok(el.classList.classes.has('beat-live'))
  assert.ok(!el.classList.classes.has('idle'))

  // 换一帧、换一个相位——pulse 必须跟着变，不能停在第一帧写死的值（否则又是一次「机制存在但
  // 常量脱钩」）。
  source = { controlPoints, trackTimeMs: 0 } // phase = 0
  scheduler.fire(16)
  assert.equal(el.style.props.get('--beat-pulse'), '1.0000')
})

test('attachBeatSync：source 为 null 时退回静息心跳，idle 类生效', () => {
  const el = fakeElement()
  const scheduler = fakeScheduler()
  attachBeatSync(el as unknown as HTMLElement, () => null, scheduler)
  scheduler.fire(0)
  assert.ok(el.classList.classes.has('idle'))
  assert.ok(!el.classList.classes.has('beat-live'))
  assert.equal(el.style.props.get('--beat-length'), `${DEFAULT_BEAT_LENGTH}ms`)
})

test('attachBeatSync：detach() 后不再请求下一帧（cancel 被调用）', () => {
  const el = fakeElement()
  const scheduler = fakeScheduler()
  const handle = attachBeatSync(el as unknown as HTMLElement, () => null, scheduler)
  scheduler.fire(0)
  handle.detach()
  assert.equal(scheduler.cancelled, true)
})

// -------------------------------------------------------------------------------------------
// 46b：逐帧写入只落在真正读它们的节点上。挂载节点（结算页 `<main>`、设置抽屉根）的子树很大，自定义属性又是继承的，
// 每帧在它上面写一次，整棵子树都要重算样式（c-meas 实测结算页每帧 6.3 → 1.9 ms）。
// -------------------------------------------------------------------------------------------

function countingElement(): ReturnType<typeof fakeElement> & { writes: string[] } {
  const el = fakeElement()
  const writes: string[] = []
  const set = el.style.setProperty
  el.style.setProperty = (k, v) => {
    writes.push(k)
    set(k, v)
  }
  return Object.assign(el, { writes })
}

test('46b：给了逐帧节点时，--beat-phase / --beat-pulse 每帧写在它上面；挂载节点只有类名与 --beat-length', () => {
  const root = countingElement()
  const glow = countingElement()
  const scheduler = fakeScheduler()
  const controlPoints = new ControlPointInfo()
  controlPoints.add(0, { kind: 'timing', time: 0, beatLength: 250, timeSignature: 4, omitFirstBarLine: false })
  let source: BeatSyncSource = { controlPoints, trackTimeMs: 125 } // phase = 0.5
  attachBeatSync(root as unknown as HTMLElement, () => source, scheduler, { frameTarget: () => glow as unknown as HTMLElement, registry: null })
  scheduler.fire(0)
  assert.equal(glow.style.props.get('--beat-phase'), '0.5000')
  assert.equal(glow.style.props.get('--beat-pulse'), '0.0000')
  assert.ok(root.classList.classes.has('beat-live'))
  assert.equal(root.style.props.get('--beat-length'), '250ms')
  assert.equal(root.style.props.has('--beat-phase'), false)
  assert.equal(root.style.props.has('--beat-pulse'), false)

  source = { controlPoints, trackTimeMs: 250 } // phase = 0
  scheduler.fire(16)
  assert.equal(glow.style.props.get('--beat-pulse'), '1.0000')
  assert.deepEqual(root.writes, ['--beat-length'], '拍长没变：挂载节点上只写过第一帧那一次')
})

test('46b：--beat-length 只在拍长变化时写（没变的那些帧不碰挂载节点的样式）', () => {
  const el = countingElement()
  const scheduler = fakeScheduler()
  attachBeatSync(el as unknown as HTMLElement, () => null, scheduler, { registry: null })
  for (let t = 0; t < 5; t++) scheduler.fire(t * 16)
  assert.equal(el.writes.filter((k) => k === '--beat-length').length, 1)
  assert.equal(el.writes.filter((k) => k === '--beat-pulse').length, 5, '没给逐帧节点时逐帧属性照旧写在挂载节点上')
  // 整串重写 style 属性（Svelte 的动态 `style={…}`）冲掉了行内值：下一帧补回来。
  el.style.props.clear()
  scheduler.fire(100)
  assert.equal(el.style.props.get('--beat-length'), `${DEFAULT_BEAT_LENGTH}ms`)
})

test('46b：逐帧属性登记为不继承的数值属性（CSS.registerProperty），全站只登记一次；已登记过（抛错）不影响挂载', () => {
  const defs: { name: string; syntax: string; inherits: boolean; initialValue: string }[] = []
  const registry = {
    registerProperty(def: { name: string; syntax: string; inherits: boolean; initialValue: string }) {
      defs.push(def)
      if (def.name === '--beat-phase') throw new Error('InvalidModificationError: already registered')
    },
  }
  const scheduler = fakeScheduler()
  attachBeatSync(fakeElement() as unknown as HTMLElement, () => null, scheduler, { registry })
  attachBeatSync(fakeElement() as unknown as HTMLElement, () => null, fakeScheduler(), { registry })
  assert.deepEqual(
    defs.map((d) => [d.name, d.syntax, d.inherits, d.initialValue]),
    [
      ['--beat-phase', '<number>', false, '0'],
      ['--beat-pulse', '<number>', false, '0'],
    ],
  )
  scheduler.fire(0) // 第一个挂载照常跑
})

// -------------------------------------------------------------------------------------------
// 17b S1：`latestTriggeredBeat`（BeatSyncedContainer 语义，见 beatSync.ts 注释逐行出处）。
// 期望值全部从官方公式手算成字面量，不调被测函数。
// -------------------------------------------------------------------------------------------

function beatMap(): ControlPointInfo {
  // 0ms 起 BL 500（kiai 关）；1000ms 起 BL 250（kiai 开）；2000ms 起 kiai 关
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  cp.add(1000, { kind: 'timing', time: 1000, beatLength: 250, timeSignature: 4, omitFirstBarLine: false })
  cp.add(1000, { kind: 'effect', time: 1000, kiaiMode: true, scrollSpeed: 1 })
  cp.add(2000, { kind: 'effect', time: 2000, kiaiMode: false, scrollSpeed: 1 })
  return cp
}

// ppy/osu PR 38997：BeatSyncedContainer.MinimumBeatLength 缺省 50 ms（latest-20261126:BeatSyncedContainer.cs:72），
// 拍长低于它就翻倍（:130-131）。BL 20 ms（3000 BPM）→ 20、40、80：有效步长 80 ms。
test('effectiveBeatLength：低于 50 ms 一路翻倍，不低于则原样；非正拍长不死循环', () => {
  assert.equal(effectiveBeatLength(20), 80)
  assert.equal(effectiveBeatLength(25), 50)
  assert.equal(effectiveBeatLength(49.9), 99.8)
  assert.equal(effectiveBeatLength(50), 50)
  assert.equal(effectiveBeatLength(500), 500)
  assert.equal(effectiveBeatLength(0), 0)
  assert.equal(effectiveBeatLength(-5), -5)
  assert.equal(MINIMUM_BEAT_LENGTH_MS, 50)
})

test('latestTriggeredBeat：BL 20 ms 按翻倍后的 80 ms 步长出拍点与拍号，beatLengthMs 仍是计时点原值', () => {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 20, timeSignature: 4, omitFirstBarLine: false })
  // now=1000：1000 % 80 = 40，拍点 960，(int)(1000/80)=12
  const beat = latestTriggeredBeat(cp, 1000, 0)
  assert.equal(beat.beatTimeMs, 960)
  assert.equal(beat.beatIndex, 12)
  assert.equal(beat.beatLengthMs, 20)
})

test('resolveBeatSyncFrame：BL 20 ms 时拍长与相位都按 80 ms 算', () => {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 20, timeSignature: 4, omitFirstBarLine: false })
  const frame = resolveBeatSyncFrame({ controlPoints: cp, trackTimeMs: 1000 }, 0)
  assert.equal(frame.beatLength, 80)
  assert.equal(frame.phase, 0.5)
})

test('latestTriggeredBeat：kiai 段内，拍点、拍长、拍号与 kiai 都对', () => {
  // now=1500, early=80 -> c=1580；计时点 1000、BL 250：(1580-1000)%250=80，拍点=1580-80=1500；(int)(580/250)=2
  const beat = latestTriggeredBeat(beatMap(), 1500, 80)
  assert.equal(beat.beatTimeMs, 1500)
  assert.equal(beat.beatLengthMs, 250)
  assert.equal(beat.beatIndex, 2)
  assert.equal(beat.kiai, true)
})

test('latestTriggeredBeat：kiai 段外（段前与段后）为 false', () => {
  // now=500 -> c=580；BL 500：580%500=80，拍点 500，(int)(580/500)=1
  const before = latestTriggeredBeat(beatMap(), 500, 80)
  assert.equal(before.beatTimeMs, 500)
  assert.equal(before.beatIndex, 1)
  assert.equal(before.kiai, false)
  // now=2100 -> c=2180；BL 250、计时点 1000：(2180-1000)%250=180，拍点 2000，kiai 在 2000 处已关（effect 点按「<=时刻」取）
  const after = latestTriggeredBeat(beatMap(), 2100, 80)
  assert.equal(after.beatTimeMs, 2000)
  assert.equal(after.beatLengthMs, 250)
  assert.equal(after.kiai, false)
})

test('latestTriggeredBeat：跨计时点，计时点本身就是一拍', () => {
  // now=990 -> c=1070，属于计时点 1000 的 BL 250 段，拍点 1000、拍号 0
  const onBoundary = latestTriggeredBeat(beatMap(), 990, 80)
  assert.equal(onBoundary.beatTimeMs, 1000)
  assert.equal(onBoundary.beatLengthMs, 250)
  assert.equal(onBoundary.beatIndex, 0)
  // now=900 -> c=980，仍在 BL 500 段，拍点 500
  const beforeBoundary = latestTriggeredBeat(beatMap(), 900, 80)
  assert.equal(beatMap().timingPointAt(980).beatLength, 500)
  assert.equal(beforeBoundary.beatTimeMs, 500)
  assert.equal(beforeBoundary.beatLengthMs, 500)
})

test('latestTriggeredBeat：提前量 80ms 的触发时刻（拍点前 80ms 已经触发）', () => {
  // 只有 BL 500 的谱面，拍在 0,500,1000,1500……
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  // 拍点 1500 的前 80ms，即 now=1420 时刻，已经触发 1500
  assert.equal(latestTriggeredBeat(cp, 1420, 80).beatTimeMs, 1500)
  // 前一毫秒（now=1419）还只到 1000
  assert.equal(latestTriggeredBeat(cp, 1419, 80).beatTimeMs, 1000)
  // 不提前（early=0）时要等到 now=1500 才触发
  assert.equal(latestTriggeredBeat(cp, 1499, 0).beatTimeMs, 1000)
  assert.equal(latestTriggeredBeat(cp, 1500, 0).beatTimeMs, 1500)
})

test('latestTriggeredBeat：seek 回退后只按当前时刻现算，与先前的调用无关', () => {
  const cp = beatMap()
  const later = latestTriggeredBeat(cp, 1600, 80) // c=1680 -> 拍点 1500（BL 250 段，(1680-1000)%250=180 -> 1680-180=1500）
  assert.equal(later.beatTimeMs, 1500)
  assert.equal(later.beatIndex, 2)
  // 回退到 700：c=780，BL 500 段，拍点 500，拍号 1（与从零开始直接算的结果一致）
  const rewound = latestTriggeredBeat(cp, 700, 80)
  const fresh = latestTriggeredBeat(beatMap(), 700, 80)
  assert.deepEqual(rewound, fresh)
  assert.equal(rewound.beatTimeMs, 500)
  assert.equal(rewound.beatIndex, 1)
})

test('latestTriggeredBeat：早于第一个计时点时拍号减一，拍点仍是最近一拍（官方 :133-134）', () => {
  const cp = new ControlPointInfo()
  cp.add(1000, { kind: 'timing', time: 1000, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  // now=500 -> c=580 < 1000：相位 (580-1000)%500 规整到 80，拍点 500；(int)(-420/500)=0，再减一得 -1
  const beat = latestTriggeredBeat(cp, 500, 80)
  assert.equal(beat.beatTimeMs, 500)
  assert.equal(beat.beatIndex, -1)
})

test('latestTriggeredBeat：拍长非正（病态数据）时不产出 NaN', () => {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 0, timeSignature: 4, omitFirstBarLine: false })
  const beat = latestTriggeredBeat(cp, 300, 80)
  assert.equal(beat.beatIndex, 0)
  assert.equal(beat.beatTimeMs, 380)
  assert.equal(beat.beatLengthMs, 0)
  assert.equal(Number.isFinite(beat.beatTimeMs), true)
})
