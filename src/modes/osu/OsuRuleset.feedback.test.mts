// 17b S1：OsuRuleset 的只读状态与事件——被挡回的按下、newCombo、控制点 getter、追踪切换、判定时刻、
// 转盘开始/转够时刻、官方 SpinnerSpmCalculator 的 rpm 出队。期望值全部从官方公式或谱面几何手算成字面量，
// 不调被测代码算期望（出处写在每个用例注释里）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function beatmap(objects: string[], timing = '0,500,4,2,0,50,1,0', circleSize = 5) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timing}

[HitObjects]
${objects.join('\n')}
`,
    { onWarning: () => {} },
  )
}

/** 圆：type 1（普通）或 5（新连击）。 */
function circle(x: number, y: number, t: number, newCombo = false): string {
  return `${x},${y},${t},${newCombo ? 5 : 1},0,0:0:0:0:`
}

// ---------------------------------------------------------------------------------------------
// 被挡回的按下：StartTimeOrderedHitPolicy.CheckHittable（StartTimeOrderedHitPolicy.cs:23-29,46-47,51-52）
// ---------------------------------------------------------------------------------------------

test('被挡回的按下：挡者未判且按下早于挡者起点 ⇒ noteLock，circleIndex 为被点的圆', () => {
  // A(100,100)@1000 挡住 B(300,100)@1500。B 在 AR5（preempt 1200）下 300 ms 起可点；900 < 1000 且 A 未判 ⇒ 挡回。
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000), circle(300, 100, 1500)]))
  r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 900 })
  assert.deepEqual(r.rejectedPresses, [{ timeMs: 900, x: 300, y: 100, kind: 'noteLock', circleIndex: 1, sliderHead: false }])
  assert.equal(r.circleStates[1]!.judged, false)
})

test('被挡回的按下：没有挡者、按下早于判定窗 ⇒ tooEarly（StartTimeOrderedHitPolicy.cs:51-52 的 result==None）', () => {
  // C(100,100)@2000，preempt 1200 ⇒ 800 起可点；1000 点它：偏差 −1000 ms，超过 400 ms 的 Miss 窗 ⇒ None ⇒ 挡回。
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 2000)]))
  r.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  assert.deepEqual(r.rejectedPresses, [{ timeMs: 1000, x: 100, y: 100, kind: 'tooEarly', circleIndex: 0, sliderHead: false }])
  assert.equal(r.circleStates[0]!.judged, false)
})

test('被挡回的按下：被点的是滑条头 ⇒ sliderHead=true（DrawableSliderHead.cs:75-79 同时摇滑条身体）', () => {
  // A(100,100)@800 挡住滑条头 S(300,100)@1000；S 在 800 起可点（1000−1200<0 早已可点）；700 < 800 且 A 未判 ⇒ noteLock。
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 800), '300,100,1000,2,0,L|330:100,1,30']))
  r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 700 })
  assert.deepEqual(r.rejectedPresses, [{ timeMs: 700, x: 300, y: 100, kind: 'noteLock', circleIndex: 1, sliderHead: true }])
})

test('不产生挡回事件：命中、自动判定、挡者已判', () => {
  // 命中：正好在判定时刻点击。
  let r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000)]))
  r.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  assert.equal(r.circleStates[0]!.result, HitResult.Great)
  assert.deepEqual(r.rejectedPresses, [])

  // 自动判定：没人点，时间走过窗口，被动 Miss，不是挡回。
  r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000)]))
  r.advance(1500)
  assert.equal(r.circleStates[0]!.judged, true)
  assert.deepEqual(r.rejectedPresses, [])

  // 挡者已判：A 先被命中；B(300,100)@1500 在 1200 被点，早于 B 的起点，但挡者 A 已判 ⇒ 不挡，偏差 −300 ms ⇒ Miss（≠None）。
  r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000), circle(300, 100, 1500)]))
  r.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 1200 })
  assert.equal(r.circleStates[1]!.judged, true)
  assert.deepEqual(r.rejectedPresses, [])
})

test('seek：被挡回的按下按 timeMs 过滤；回退后重新喂入才会再次记录', () => {
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000), circle(300, 100, 1500)]))
  r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 900 })
  assert.equal(r.rejectedPresses.length, 1)
  r.seekTo(850)
  assert.equal(r.rejectedPresses.length, 0)
  r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 900 })
  r.seekTo(950)
  assert.equal(r.rejectedPresses.length, 1)
  assert.equal(r.rejectedPresses[0]!.timeMs, 900)
})

// ---------------------------------------------------------------------------------------------
// newCombo（只读镜像，OsuHitObject.cs:106 NewCombo；谱面 type 位 4）
// ---------------------------------------------------------------------------------------------

test('newCombo：圆、滑条头、滑条、转盘各自取谱面的 newCombo', () => {
  const r = new OsuRuleset()
  r.loadBeatmap(
    beatmap([
      circle(100, 100, 1000, true),
      circle(300, 100, 1500, false),
      '300,100,2000,6,0,L|330:100,1,30', // 类型 6 = 滑条(2)+新连击(4)
      '256,192,3000,12,0,4000,0:0:0:0:', // 类型 12 = 转盘(8)+新连击(4)
    ]),
  )
  assert.deepEqual(
    r.circleStates.map((c) => c.newCombo),
    [true, false, true], // 第三项是滑条头（与滑条同一个谱面对象）
  )
  assert.equal(r.sliderStates[0]!.newCombo, true)
  assert.equal(r.spinnerStates[0]!.newCombo, true)
})

// ---------------------------------------------------------------------------------------------
// 控制点 getter（谱面的 ControlPointInfo，kiai 与拍点用）
// ---------------------------------------------------------------------------------------------

test('控制点 getter：返回谱面的 ControlPointInfo（计时点与 kiai 可读），dispose 后为 null', () => {
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000)], '0,400,4,2,0,50,1,1'))
  const cp = r.controlPoints
  assert.ok(cp, '加载谱面后 controlPoints 必须非空')
  assert.equal(cp.timingPointAt(1000).beatLength, 400)
  assert.equal(cp.effectPointAt(1000).kiaiMode, true) // 效果位 1 = kiai
  r.dispose()
  assert.equal(r.controlPoints, null)
})

// ---------------------------------------------------------------------------------------------
// 判定时刻 judgedAtMs（圆）与撤销（DeliveryKey 与判定栈同值）
// ---------------------------------------------------------------------------------------------

test('判定时刻：圆判定后 judgedAtMs = 判定时刻（1010），回退撤销后清空，重新判定后再次写入', () => {
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap([circle(100, 100, 1000)]))
  r.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1010 })
  const c0 = r.circleStates[0]!
  assert.equal(c0.judged, true)
  assert.equal(c0.judgedAtMs, 1010)
  r.seekTo(900)
  assert.equal(c0.judged, false)
  assert.equal(c0.judgedAtMs, null)
  r.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1010 })
  assert.equal(c0.judgedAtMs, 1010)
})

test('判定时刻：滑条嵌套物件（尾）被被动判定后有 judgedAtMs ≥ 名义时刻，回退撤销后清空', () => {
  // 30 px 直线、一段，尾在 1000 + 30/0.28 ≈ 1107（SliderMultiplier 1.4，beatLength 500）。不按键 ⇒ 头与尾都被动判 miss。
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap(['300,100,1000,2,0,L|330:100,1,30']))
  const slider = r.sliderStates[0]!
  r.advance(2000)
  const tail = slider.nested[slider.nested.length - 1]!
  assert.equal(tail.judged, true)
  assert.ok(tail.judgedAtMs !== null && tail.judgedAtMs >= tail.time, `tail.judgedAtMs=${tail.judgedAtMs} tail.time=${tail.time}`)
  r.seekTo(900)
  assert.equal(tail.judged, false)
  assert.equal(tail.judgedAtMs, null)
})

// ---------------------------------------------------------------------------------------------
// 追踪切换 trackingTransitions（advanceSlider 里 tracking 变化才记；seek 按回放起点过滤后重算）
// ---------------------------------------------------------------------------------------------

test('追踪切换：按住并跟在球上 ⇒ 1000 记 true；松开（1050）⇒ 1051 记 false（181：1 ms 网格上松开后的第一个采样点）；seek 回到 1030 后保留 1000 那条，续播得到同一结果', () => {
  // 30 px 直线滑条头在 (300,100)@1000。光标按住不动：球以 0.28 px/ms 离开头，30 ms 后仍在跟随圈（≈130 px）内。
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap(['300,100,1000,2,0,L|330:100,1,30']))
  const slider = r.sliderStates[0]!
  r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 1000 })
  r.advance(1000)
  r.advance(1020)
  r.advance(1040)
  assert.deepEqual(slider.trackingTransitions, [{ timeMs: 1000, tracking: true }])
  r.applyInput({ kind: 'up', x: 300, y: 100, timeMs: 1050 })
  r.advance(1060)
  assert.deepEqual(slider.trackingTransitions, [
    { timeMs: 1000, tracking: true },
    { timeMs: 1051, tracking: false },
  ])
  assert.equal(slider.tracking, false)

  // seek 到 1030：松开（1050）之后的切换被删掉；1000 那条保留，tracking 从它重算为 true。
  r.seekTo(1030)
  assert.deepEqual(slider.trackingTransitions, [{ timeMs: 1000, tracking: true }])
  assert.equal(slider.tracking, true)

  // 续播：重新喂入松开，并推进到 1060，得到与不 seek 时完全相同的切换序列。
  r.applyInput({ kind: 'up', x: 300, y: 100, timeMs: 1050 })
  r.advance(1060)
  assert.deepEqual(slider.trackingTransitions, [
    { timeMs: 1000, tracking: true },
    { timeMs: 1051, tracking: false },
  ])
})

// ---------------------------------------------------------------------------------------------
// 转盘两个时刻（DrawableSpinner.cs:322-323 TimeStarted；:251-252 TimeCompleted）
// ---------------------------------------------------------------------------------------------

const CX = 256
const CY = 192
const RADIUS = 50

/** 转盘中心 (256,192) 半径 50 上、角度 a（度）的点。 */
function spinPoint(angleDeg: number): { x: number; y: number } {
  const a = (angleDeg * Math.PI) / 180
  return { x: CX + RADIUS * Math.sin(a), y: CY - RADIUS * Math.cos(a) }
}

test('转盘时刻：按住开始转记 timeStartedMs=1000；转够（第 164 步累计 1804° ≥ 1800°）记 completedAtMs=2312；seek 到开始前清空', () => {
  // spinsRequired=5（OD5，3 s 转盘），需要累计 1800°。每步 11°、8 ms：第 163 步 1793°（未够），第 164 步 1804°（够）。
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap(['256,192,1000,12,0,3000,0:0:0:0:']))
  const s = r.spinnerStates[0]!
  for (let i = 0; i <= 170; i++) {
    const t = 1000 + i * 8
    const p = spinPoint(i * 11)
    r.applyInput({ kind: i === 0 ? 'down' : 'move', x: p.x, y: p.y, timeMs: t })
    r.advance(t)
    if (i === 0) assert.equal(s.timeStartedMs, 1000)
    if (i === 163) assert.equal(s.completedAtMs, null, '第 163 步（1793°）还没转够')
  }
  assert.equal(s.timeStartedMs, 1000)
  assert.equal(s.completedAtMs, 2312)
  assert.equal(s.judged, false, '判定仍在 endTime 才发生')

  r.seekTo(900)
  assert.equal(s.timeStartedMs, null)
  assert.equal(s.completedAtMs, null)
})

// ---------------------------------------------------------------------------------------------
// rpm：SpinnerSpmCalculator.SetRotation（SpinnerSpmCalculator.cs:37-57）的破坏性出队。
// 手算：窗口 595 ms；队首超窗就出队，最后出队的那条是基准；rpm = Δrot/Δt·1000·60/360 = Δrot/Δt·166.667。
// ---------------------------------------------------------------------------------------------

/** 按 (时刻, 累计角度) 序列喂入：第一项是按下，其余是移动；每个采样之后推进一次（与主循环一致）。 */
function feedSpin(r: OsuRuleset, steps: { tMs: number; angleDeg: number }[]): void {
  steps.forEach((st, i) => {
    const p = spinPoint(st.angleDeg)
    r.applyInput({ kind: i === 0 ? 'down' : 'move', x: p.x, y: p.y, timeMs: st.tMs })
    r.advance(st.tMs)
  })
}

function spinnerRuleset(): OsuRuleset {
  const r = new OsuRuleset()
  r.loadBeatmap(beatmap(['256,192,1000,12,0,3000,0:0:0:0:']))
  return r
}

test('rpm（匀速）：每 200 ms 转 36°（0.18°/ms）⇒ 1800 ms 时 rpm = 30', () => {
  // 记录：1000(0°) 1200(36°) 1400(72°) 1600(108°) 1800(144°)。1800 时：1000、1200 超窗出队，record=1200，
  // Δrot=144−36=108，Δt=600，rpm = 108/600·166.667 = 30。
  const r = spinnerRuleset()
  feedSpin(r, [
    { tMs: 1000, angleDeg: 0 },
    { tMs: 1200, angleDeg: 36 },
    { tMs: 1400, angleDeg: 72 },
    { tMs: 1600, angleDeg: 108 },
    { tMs: 1800, angleDeg: 144 },
  ])
  assert.ok(Math.abs(r.spinnerStates[0]!.rpm - 30) < 1e-6, `rpm=${r.spinnerStates[0]!.rpm}`)
})

test('rpm（先慢后快）：200 ms 步，前两步 18°、后两步 72° ⇒ 1800 ms 时 rpm = 45', () => {
  // 累计角度 0,18,36,108,180。1800 时 record=1200（rot 18，Δt=600）；Δrot=180−18=162；rpm = 162/600·166.667 = 45。
  // 若基准退回窗口里最早一条（1400，rot 36）则得 144/400·166.667 = 60——这个用例能分辨。
  const r = spinnerRuleset()
  feedSpin(r, [
    { tMs: 1000, angleDeg: 0 },
    { tMs: 1200, angleDeg: 18 },
    { tMs: 1400, angleDeg: 36 },
    { tMs: 1600, angleDeg: 108 },
    { tMs: 1800, angleDeg: 180 },
  ])
  assert.ok(Math.abs(r.spinnerStates[0]!.rpm - 45) < 1e-6, `rpm=${r.spinnerStates[0]!.rpm}`)
})

test('rpm（帧间隔不均）：1000/1100/1300/1350/1700 ms ⇒ 1700 时 rpm = 25；同一时刻再采样不重算', () => {
  // 累计角度 0,10,50,60,100。1700 时：1000（700 ms）、1100（600 ms）超窗出队，record=1100（rot 10），Δt=600；
  // Δrot=100−10=90；rpm = 90/600·166.667 = 25。
  // 同一时刻 1700 再来一个采样（累计 110°）：SpinnerSpmCalculator.cs:44-45 直接返回，rpm 仍为 25。
  const r = spinnerRuleset()
  feedSpin(r, [
    { tMs: 1000, angleDeg: 0 },
    { tMs: 1100, angleDeg: 10 },
    { tMs: 1300, angleDeg: 50 },
    { tMs: 1350, angleDeg: 60 },
    { tMs: 1700, angleDeg: 100 },
  ])
  const s = r.spinnerStates[0]!
  assert.ok(Math.abs(s.rpm - 25) < 1e-6, `rpm=${s.rpm}`)
  const same = spinPoint(110)
  r.applyInput({ kind: 'move', x: same.x, y: same.y, timeMs: 1700 })
  r.advance(1700)
  assert.ok(Math.abs(s.rpm - 25) < 1e-6, `同一时刻不重算，rpm=${s.rpm}`)
})

// ---------------------------------------------------------------------------------------------
// 17b S2b：谱面顺序（beatmapOrder）——三种状态的 index 是各自种类的计数，同一时刻的物件先后要靠它
// ---------------------------------------------------------------------------------------------

test('beatmapOrder：谱面里的下标；滑条头与滑条同值；圆、滑条、转盘各自的 index 不是它', () => {
  // 谱面顺序：0 圆@1000、1 滑条@1000（同一时刻，在圆之后）、2 转盘@2000、3 圆@3000、4 滑条@4000。
  //   circleStates（含滑条头）按谱面顺序依次为：圆0（order 0）、滑条1的头（order 1）、圆3（order 3）、滑条4的头（order 4）。
  //   index：圆各自计数 0、1、2、3（滑条头也占一个 circle index）；滑条 index 0、1；转盘 index 0。
  const r = new OsuRuleset()
  r.loadBeatmap(
    beatmap([
      circle(100, 100, 1000),
      '300,100,1000,2,0,L|330:100,1,30',
      '256,192,2000,12,0,2500,0:0:0:0:',
      circle(120, 80, 3000),
      '200,250,4000,2,0,L|260:250,1,60',
    ]),
  )
  assert.deepEqual(
    r.circleStates.map((c) => [c.index, c.beatmapOrder, c.sliderRef !== null]),
    [
      [0, 0, false],
      [1, 1, true],
      [2, 3, false],
      [3, 4, true],
    ],
  )
  assert.deepEqual(
    r.sliderStates.map((s) => [s.index, s.beatmapOrder, s.head.beatmapOrder]),
    [
      [0, 1, 1],
      [1, 4, 4],
    ],
  )
  assert.deepEqual(
    r.spinnerStates.map((s) => [s.index, s.beatmapOrder]),
    [[0, 2]],
  )
})

// ---------------------------------------------------------------------------------------------
// 转盘的物件缩放（17b S2b-F1）：判定文字的缩放取转盘自己的 HitObject.Scale，由谱面 CS 算
// ---------------------------------------------------------------------------------------------

test('转盘的物件缩放：= 谱面 CS 算的 Scale（OsuHitObject.cs:182 CalculateScaleFromCircleSize(CS, true)），与同一张谱面里圆的 Scale 一致，不依赖圆或滑条', () => {
  // 手算（LegacyRulesetExtensions.cs:46-60）：Scale = (1 − 0.7 × (CS − 5) / 5) / 2 × 1.00041。
  //   CS 3：(1 + 0.28) / 2 × 1.00041 = 0.64 × 1.00041 = 0.6402624；CS 5：0.5 × 1.00041 = 0.500205；CS 7：(1 − 0.28) / 2 × 1.00041 = 0.36 × 1.00041 = 0.3601476。
  for (const [cs, want] of [
    [3, 0.6402624],
    [5, 0.500205],
    [7, 0.3601476],
  ] as const) {
    const r = new OsuRuleset()
    r.loadBeatmap(beatmap(['256,192,1000,12,0,2000,0:0:0:0:'], undefined, cs))
    assert.equal(r.circleStates.length + r.sliderStates.length, 0, '前置：只有转盘')
    assert.ok(Math.abs(r.spinnerStates[0]!.scale - want) < 1e-6, `CS ${cs} 的转盘缩放 ${r.spinnerStates[0]!.scale}，期望 ${want}`)
  }
  // 圆与转盘同一张谱面：两者的缩放一致（圆的 radius = 64 × Scale）。
  const both = new OsuRuleset()
  both.loadBeatmap(beatmap([circle(100, 100, 1000), '256,192,2000,12,0,3000,0:0:0:0:'], undefined, 3))
  assert.ok(Math.abs(both.circleStates[0]!.radius / 64 - both.spinnerStates[0]!.scale) < 1e-6)
})
