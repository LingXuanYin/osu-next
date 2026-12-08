// 22g：osu! 的 Relax（RX）。官方 `OsuModRelax.cs:73-156`：玩家只管光标，点击由 mod 出——
//   每帧扫存活物件：未到 `StartTime − 12 ms` 就停；圆圈——光标在圆内且 `CanBeHit` 就要点击；滑条——头没命中先按圆圈处理，
//   光标在跟随圈内（已跟踪时是放大后的 2.4 倍）就要按住；转盘——`SpinsRequired > 0` 就要按住；
//   要点击：先松再按，左右键轮流（`wasLeft` 初值 false，按下时 `wasLeft ? 左 : 右`，然后翻转）；要按住：按下；
//   不再需要且按下已超过 50 ms（`AutoGenerator.KEY_UP_DELAY`）才松开。
// 期望值手写，出处是官方源码；时间点、坐标都是手算的。
//
// 接缝：`OsuRuleset.relaxProbe(timeMs, x, y)`（只读：这一刻要不要点击 / 按住）与 `OsuRelax.step`（状态机：按键输入事件）；
// 整局的端到端用 `ModeRuleset` 的 `loadBeatmap → applyInput → advance → getScoreState`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'
import { OsuRelax } from './osuRelax.ts'

const header = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
`

function load(objects: readonly string[], mods: readonly string[] = ['RX']): OsuRuleset {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(header + objects.join('\n') + '\n', { onWarning: () => {} }), { mods })
  return ruleset
}

const CIRCLE = '100,100,1000,1,0,0:0:0:0:'

test('relaxProbe：圆圈——光标在圆内、距开始 12 ms 内才要点击；早于 12 ms 或不在圆内都不要', () => {
  const ruleset = load([CIRCLE])
  assert.deepEqual(ruleset.relaxProbe(987, 100, 100), { requiresHit: false, requiresHold: false }, '早于 StartTime − 12：还不够近')
  assert.deepEqual(ruleset.relaxProbe(988, 100, 100), { requiresHit: true, requiresHold: false }, 'StartTime − 12 当刻起')
  assert.deepEqual(ruleset.relaxProbe(1000, 100 + 1000, 100), { requiresHit: false, requiresHold: false }, '光标不在圆内')
  const r = ruleset.circleStates[0]!.radius
  assert.equal(ruleset.relaxProbe(1000, 100 + r - 0.5, 100).requiresHit, true, '圆边内')
  assert.equal(ruleset.relaxProbe(1000, 100 + r + 0.5, 100).requiresHit, false, '圆边外')
})

test('relaxProbe：圆圈被打过之后不再要点击；晚过 Meh 窗（CanBeHit 为假）也不要', () => {
  const ruleset = load([CIRCLE])
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000, action: 'primary' })
  assert.equal(ruleset.relaxProbe(1001, 100, 100).requiresHit, false)
  const late = load([CIRCLE])
  late.advance(1400) // 过了 Meh 窗，被动判 Miss
  assert.equal(late.relaxProbe(1400, 100, 100).requiresHit, false)
})

test('relaxProbe：转盘——转盘时间窗内（含开始前 12 ms）一直要按住', () => {
  const ruleset = load(['256,192,1000,12,0,3000,0:0:0:0:'])
  assert.equal(ruleset.relaxProbe(987, 0, 0).requiresHold, false)
  assert.equal(ruleset.relaxProbe(988, 0, 0).requiresHold, true)
  assert.equal(ruleset.relaxProbe(2500, 0, 0).requiresHold, true)
  assert.equal(ruleset.relaxProbe(3001, 0, 0).requiresHold, false, '过了结束时刻')
})

// 滑条：头 (100,100)，向右 L 到 (310,100)（长 210 px，SliderMultiplier 1.4 ⇒ 每拍 140 px ⇒ 1.5 拍 = 750 ms），开始 1000、结束 1750。
const SLIDER = '100,100,1000,2,0,L|310:100,1,210'

test('relaxProbe：滑条——头没命中先按圆圈处理；光标在跟随圈内就要按住（未跟踪时是 1 倍半径）', () => {
  const ruleset = load([SLIDER])
  const radius = ruleset.sliderStates[0]!.radius
  // 开始时刻，光标在头上：既要点击（头）又要按住（在跟随圈内）。
  assert.deepEqual(ruleset.relaxProbe(1000, 100, 100), { requiresHit: true, requiresHold: true })
  // 光标在 1 倍半径之外、2.4 倍之内：未跟踪时不算在跟随区内。
  assert.equal(ruleset.relaxProbe(1000, 100 + radius * 1.5, 100).requiresHold, false)
  assert.equal(ruleset.relaxProbe(1000, 100 + radius * 0.9, 100).requiresHold, true)
})

test('relaxProbe：滑条——已经在跟踪时，跟随圈放大到 2.4 倍', () => {
  const ruleset = load([SLIDER])
  const radius = ruleset.sliderStates[0]!.radius
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000, action: 'primary' })
  ruleset.advance(1100) // 头命中，且光标没动、按住 ⇒ 球在 (100 + 140×0.1/0.5…)，下面只关心「在跟踪」
  const slider = ruleset.sliderStates[0]!
  assert.equal(slider.tracking, true)
  const ball = { x: 100 + (210 * 100) / 750, y: 100 }
  // 球在 (≈128, 100)；光标 (100, 100) 离球约 28 px，小于 1 倍半径（CS5 ≈ 32）。把光标放到 1 倍与 2.4 倍之间：
  const x = ball.x + radius * 1.5
  assert.equal(ruleset.relaxProbe(1100, x, 100).requiresHold, true, '跟踪中：2.4 倍内都算')
})

test('relaxProbe：滑条——全部嵌套物件判完后不再要按住', () => {
  const ruleset = load([SLIDER])
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000, action: 'primary' })
  for (let t = 1000; t <= 1800; t += 16) {
    const ballX = Math.min(310, 100 + (210 * (t - 1000)) / 750)
    ruleset.applyInput({ kind: 'move', x: ballX, y: 100, timeMs: t })
    ruleset.advance(t)
  }
  assert.equal(ruleset.relaxProbe(1800, 310, 100).requiresHold, false)
})

// ---- 状态机 ----

const probeOf = (hit: boolean, hold: boolean) => () => ({ requiresHit: hit, requiresHold: hold })

test('OsuRelax：要点击 ⇒ 按下（第一下是右键 secondary），之后不再要就等满 50 ms 才松开（先 actionUp 后 up）', () => {
  const relax = new OsuRelax()
  const down = relax.step(1000, { x: 10, y: 20 }, probeOf(true, false))
  assert.deepEqual(down, [{ kind: 'down', action: 'secondary', x: 10, y: 20, timeMs: 1000 }])
  assert.deepEqual(relax.step(1030, { x: 10, y: 20 }, probeOf(false, false)), [], '30 ms：还没到 50 ms')
  assert.deepEqual(relax.step(1050, { x: 10, y: 20 }, probeOf(false, false)), [], '恰好 50 ms：官方是「大于」')
  assert.deepEqual(relax.step(1051, { x: 10, y: 20 }, probeOf(false, false)), [
    { kind: 'actionUp', action: 'secondary', x: 10, y: 20, timeMs: 1051 },
    { kind: 'up', x: 10, y: 20, timeMs: 1051 },
  ])
  assert.deepEqual(relax.step(1100, { x: 10, y: 20 }, probeOf(false, false)), [], '松开之后不重复松')
})

test('OsuRelax：左右键轮流（右、左、右…）', () => {
  const relax = new OsuRelax()
  const actions: (string | undefined)[] = []
  let t = 1000
  for (let i = 0; i < 4; i++) {
    for (const e of relax.step(t, { x: 0, y: 0 }, probeOf(true, false))) if (e.kind === 'down') actions.push(e.action)
    t += 60
    relax.step(t, { x: 0, y: 0 }, probeOf(false, false)) // 超过 50 ms，松开
    t += 10
  }
  assert.deepEqual(actions, ['secondary', 'primary', 'secondary', 'primary'])
})

test('OsuRelax：已经按着时又要点击 ⇒ 先松再按（官方 changeState(false); changeState(true)）', () => {
  const relax = new OsuRelax()
  relax.step(1000, { x: 0, y: 0 }, probeOf(false, true)) // 按住
  const events = relax.step(1010, { x: 0, y: 0 }, probeOf(true, true))
  assert.deepEqual(
    events.map((e) => e.kind + (e.action ? `:${e.action}` : '')),
    ['actionUp:secondary', 'up', 'down:primary'],
  )
})

test('OsuRelax：要按住就一直按着，不松', () => {
  const relax = new OsuRelax()
  relax.step(1000, { x: 0, y: 0 }, probeOf(false, true))
  for (let t = 1016; t < 1500; t += 16) assert.deepEqual(relax.step(t, { x: 0, y: 0 }, probeOf(false, true)), [])
})

// ---- 端到端：整局不碰鼠标键，只移光标 ----

const MAP_OBJECTS = [
  '100,100,1000,5,0,0:0:0:0:',
  '300,100,1400,1,0,0:0:0:0:',
  '300,200,1800,6,0,L|300:340,1,140', // 滑条：头 (300,200)，到 (300,340)，140 px = 1 拍 = 500 ms，1800–2300
  '256,192,3000,12,0,4000,0:0:0:0:', // 转盘 3000–4000
  '100,300,4500,1,0,0:0:0:0:',
]

/** 光标的剧本：每个物件前一点到位、跟着滑条球走、围着转盘转。返回每个时刻的光标位置。 */
function cursorAt(t: number): { x: number; y: number } {
  if (t < 1400) return { x: 100, y: 100 }
  if (t < 1800) return { x: 300, y: 100 }
  if (t < 2300) return { x: 300, y: Math.min(340, 200 + (140 * (t - 1800)) / 500) }
  if (t < 3000) return { x: 256, y: 192 }
  if (t < 4000) {
    const a = ((t - 3000) * 2.5 * Math.PI) / 180 // 2.5°/ms ⇒ 每秒 6.9 圈
    return { x: 256 + 50 * Math.sin(a), y: 192 - 50 * Math.cos(a) }
  }
  if (t < 4500) return { x: 100, y: 300 }
  return { x: 100, y: 300 }
}

function play(withRelax: boolean): OsuRuleset {
  const ruleset = load(MAP_OBJECTS)
  const relax = new OsuRelax()
  for (let t = 0; t <= 5500; t += 8) {
    const pos = cursorAt(t)
    ruleset.applyInput({ kind: 'move', x: pos.x, y: pos.y, timeMs: t } satisfies OsuInputEvent)
    if (withRelax) for (const e of relax.step(t, pos, (time, x, y) => ruleset.relaxProbe(time, x, y))) ruleset.applyInput(e)
    ruleset.advance(t)
  }
  return ruleset
}

test('端到端：RX 下光标跟着物件走、不按键——圈、滑条、转盘全 Great，满连击', () => {
  const ruleset = play(true)
  assert.equal(ruleset.isComplete(), true)
  const state = ruleset.getScoreState()
  const miss = state.scoreResultCounts.get(HitResult.Miss) ?? 0
  const meh = state.scoreResultCounts.get(HitResult.Meh) ?? 0
  assert.equal(miss + meh, 0)
  for (const c of ruleset.circleStates) assert.equal(c.result, HitResult.Great, `圈 ${c.index}`)
  assert.equal(ruleset.spinnerStates[0]!.result, HitResult.Great)
  assert.equal(state.hasFailed, false)
  assert.equal(state.combo, state.highestCombo)
})

test('对照：同样的光标剧本、没有 RX 的点击 ⇒ 圈全 Miss（点击确实是 RX 出的）', () => {
  const ruleset = play(false)
  for (const c of ruleset.circleStates) assert.equal(c.result, HitResult.Miss, `圈 ${c.index}`)
})

// ---- #158：Perfect Timing（官方 `OsuModRelax.cs:25-26`、`:110`、`:132-151`，tag 2026.1204.0-tachyon，ppy/osu #34350） ----
//   打开后：圆圈（含滑条头）只在「上一帧 < StartTime ≤ 这一帧」那一帧要点击（`lastProcessTime < StartTime && time >= StartTime`），
//   不看光标在不在圆内、也不看 `CanBeHit`；滑条只要在扫描范围内就要按住（`PerfectTiming.Value || IsMouseInFollowArea(...)`）。
//   `lastProcessTime` 是 mod 的字段，初值 0（C# double 缺省），每帧 `Update` 末尾写成这一帧的时刻（`:130`）。

test('relaxProbe（Perfect Timing）：圆圈只在跨过开始时刻的那一帧要点击，不看光标在不在圆内', () => {
  const ruleset = load([CIRCLE])
  assert.equal(ruleset.relaxProbe(995, 100, 100, { lastProcessTimeMs: 990 }).requiresHit, false, '还没到开始时刻（关掉 PT 时这里已经要点击）')
  assert.equal(ruleset.relaxProbe(1000, 100, 100, { lastProcessTimeMs: 995 }).requiresHit, true, '这一帧跨过开始时刻')
  assert.equal(ruleset.relaxProbe(1003, 900, 900, { lastProcessTimeMs: 997 }).requiresHit, true, '光标远在圆外也照样点击')
  assert.equal(ruleset.relaxProbe(1010, 100, 100, { lastProcessTimeMs: 1000 }).requiresHit, false, '上一帧已经到了开始时刻：不再点击')
  assert.equal(ruleset.relaxProbe(1000, 100, 100, { lastProcessTimeMs: 1000 }).requiresHit, false, '上一帧恰好等于开始时刻（严格小于才算跨过）')
})

test('relaxProbe（Perfect Timing）：滑条在扫描范围内就要按住，不看光标在不在跟随圈内；头照圆圈的跨点规则点击', () => {
  const ruleset = load([SLIDER])
  assert.deepEqual(ruleset.relaxProbe(1000, 900, 900, { lastProcessTimeMs: 990 }), { requiresHit: true, requiresHold: true })
  assert.deepEqual(ruleset.relaxProbe(1200, 900, 900, { lastProcessTimeMs: 1190 }), { requiresHit: false, requiresHold: true })
  assert.deepEqual(ruleset.relaxProbe(1800, 900, 900, { lastProcessTimeMs: 1790 }), { requiresHit: false, requiresHold: false }, '过了结束时刻')
})

test('OsuRelax（Perfect Timing）：把上一帧的时刻交给探针（初值 0，之后每帧更新）；关着时交 null', () => {
  const seen: unknown[] = []
  const record = (_t: number, _x: number, _y: number, perfectTiming: { lastProcessTimeMs: number } | null) => {
    seen.push(perfectTiming === null ? null : perfectTiming.lastProcessTimeMs)
    return { requiresHit: false, requiresHold: false }
  }
  const relax = new OsuRelax({ perfectTiming: true })
  relax.step(-500, { x: 0, y: 0 }, record)
  relax.step(-484, { x: 0, y: 0 }, record)
  relax.step(16, { x: 0, y: 0 }, record)
  assert.deepEqual(seen, [0, -500, -484])
  seen.length = 0
  const plain = new OsuRelax()
  plain.step(0, { x: 0, y: 0 }, record)
  plain.step(16, { x: 0, y: 0 }, record)
  assert.deepEqual(seen, [null, null])
})

test('端到端（Perfect Timing）：光标跟着物件走——每个圈都在开始时刻之后的第一帧被点中', () => {
  const ruleset = load(MAP_OBJECTS)
  const relax = new OsuRelax({ perfectTiming: true })
  const downs: number[] = []
  for (let t = 0; t <= 5500; t += 8) {
    const pos = cursorAt(t)
    ruleset.applyInput({ kind: 'move', x: pos.x, y: pos.y, timeMs: t } satisfies OsuInputEvent)
    for (const e of relax.step(t, pos, (time, x, y, pt) => ruleset.relaxProbe(time, x, y, pt))) {
      if (e.kind === 'down') downs.push(e.timeMs)
      ruleset.applyInput(e)
    }
    ruleset.advance(t)
  }
  // 帧步 8 ms。圈 1000、1400 与滑条头 1800 落在帧上：点击恰在开始时刻；圈 4500 不在帧上，点击在其后的第一帧 4504。
  // 滑条进入扫描范围（1800 − 12 = 1788）后的第一帧 1792 就按住（PT 下不看光标），到 1800 先松再按（头的跨点点击）；
  // 转盘同理在 2988 之后的第一帧 2992 按住。
  assert.deepEqual(downs, [1000, 1400, 1792, 1800, 2992, 4504])
  for (const c of ruleset.circleStates) assert.equal(c.result, HitResult.Great, `圈 ${c.index}`)
  assert.equal(ruleset.getScoreState().combo, ruleset.getScoreState().highestCombo)
})
