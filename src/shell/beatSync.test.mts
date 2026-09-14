// beatSync 纯函数核实：相位换算、静息心跳回落、kiai 读取。不测 `attachBeatSync` 的 rAF 循环本身
// （命令式外壳，留给 Playwright 断言挂载后的类名/自定义属性）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { beatPhase, beatPulse, resolveBeatSyncFrame, attachBeatSync, DEFAULT_BEAT_LENGTH, type BeatSyncSource, type BeatSyncScheduler } from './beatSync.ts'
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

function fakeElement(): { style: { props: Map<string, string>; setProperty(k: string, v: string): void }; classList: { classes: Set<string>; toggle(name: string, on: boolean): void } } {
  const props = new Map<string, string>()
  const classes = new Set<string>()
  return {
    style: {
      props,
      setProperty: (k, v) => props.set(k, v),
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
