// 17d 号票：叠在一起的圆圈，按下照官方先交给开始得早的那个（`applyInput` 的目标选择）。
//
// 官方依据（pinned-b11b274d）：输入队列里开始得早的物件排在前面（`HitObjectContainer.cs:184-186`），
// `HitReceptor.OnPressed`（`DrawableHitCircle.cs:268-299`）在没判完且光标在它上面时收下按下并返回 true，
// 不管这一下有没有判出结果，都不再往后传。本仓旧逻辑取"时间上离这次按下最近的"，叠圈 A（1000）、B（1100）
// 在 1060 按下时会错判 B。
//
// 期望值不手抄：同一个圆圈单独放在一张谱上、在同一时刻按下，它的判定结果就是参照（判定窗只由 OD 决定，
// 与邻居无关）。每个用例先断言前置条件（按下位置确实同时落在两个圆内，或确实不叠），再断言行为。
//
// 文件后半（17d 范围追加，DEBTS D301）：判定记下的命中位置照官方 `HitReceptor.ClosestPressPosition`——
// 送到圆圈的按下里离圆心最近的那一下（主动与被动判定都记，强制 miss 不记）。
// 期望的坐标全部由夹具里的圆心与半径算出（`a.x + k * a.radius`），不手抄像素。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset, type OsuCircleState } from './OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { extractHeatmapSourcePoints } from '../../screens/resultsHeatmap.ts'

// 与 OsuRuleset.seek.test.mts 同样的难度设定（OD 5、AR 5、CS 5），StackLeniency 0.7 让同坐标的两个圆
// 经过堆叠算法错开几个像素——它们仍然叠在一起，按下中心两者都落在圆内。
function beatmapOf(objectLines: string[]) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objectLines.join('\n')}
`,
    { onWarning: () => {} },
  )
}

const STACK_LINES = ['256,192,1000,1,0,0:0:0:0:', '256,192,1100,1,0,0:0:0:0:']

/** 与 `ReplayPlayer` 相同的顺序：先推进到按下时刻，再施加输入。 */
function press(rs: OsuRuleset, x: number, y: number, timeMs: number): void {
  rs.advance(timeMs)
  rs.applyInput({ x, y, timeMs })
}

function within(c: OsuCircleState, x: number, y: number): boolean {
  return (x - c.x) ** 2 + (y - c.y) ** 2 <= c.radius ** 2
}

/** 参照：同一个圆圈单独放一张谱，在 `pressAt` 按下，它得到的判定结果（必须是一次命中）。 */
function aloneResult(timeMs: number, pressAt: number): HitResult | null {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf([`256,192,${timeMs},1,0,0:0:0:0:`]))
  const c = rs.circleStates[0]!
  press(rs, c.x, c.y, pressAt)
  assert.ok(c.judged, `参照：单独的圆圈在 ${pressAt} 按下应当被判定`)
  assert.notEqual(c.result, HitResult.None, '参照：判定结果不能是 None')
  return c.result
}

/** 成绩快照的逐项比较：health 另外按 `assertHealthClose` 比（浮点）；计数为 0 的键视为不存在——`seekTo()` 倒回后
 *  `scoreResultCounts` 的 Map 里可能还留着计数为 0 的键（与从零播放的 Map 大小不同），计数本身是相同的。 */
function comparableScore(s: {
  health: number
  scoreResultCounts: ReadonlyMap<unknown, number>
  maximumResultCounts: ReadonlyMap<unknown, number>
}) {
  const nonZero = (m: ReadonlyMap<unknown, number>) =>
    [...m.entries()]
      .filter(([, v]) => v !== 0)
      .map(([k, v]) => [String(k), v] as const)
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
  return { ...s, health: 0, scoreResultCounts: nonZero(s.scoreResultCounts), maximumResultCounts: nonZero(s.maximumResultCounts) }
}

function assertHealthClose(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}：actual=${actual} expected=${expected}`)
}

test('叠圈：A 没判时在 1060 或 1090 按下，判 A，B 不变', () => {
  for (const pressAt of [1060, 1090]) {
    const rs = new OsuRuleset()
    rs.loadBeatmap(beatmapOf(STACK_LINES))
    const a = rs.circleStates[0]!
    const b = rs.circleStates[1]!
    const mx = (a.x + b.x) / 2
    const my = (a.y + b.y) / 2
    assert.ok(within(a, mx, my) && within(b, mx, my), `前置：按下位置应同时落在 A 与 B 的圆内（pressAt=${pressAt}）`)

    press(rs, mx, my, pressAt)

    assert.equal(a.judged, true, `pressAt=${pressAt}：A 应被判定`)
    assert.equal(a.result, aloneResult(1000, pressAt), `pressAt=${pressAt}：A 的结果应与单独放置时相同`)
    assert.equal(b.judged, false, `pressAt=${pressAt}：B 应保持未判`)
    assert.equal(b.result, null, `pressAt=${pressAt}：B 的结果应为 null`)
  }
})

test('叠圈：A 判完之后再按，判 B', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(STACK_LINES))
  const a = rs.circleStates[0]!
  const b = rs.circleStates[1]!
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  assert.ok(within(a, mx, my) && within(b, mx, my), '前置：按下位置应同时落在 A 与 B 的圆内')

  press(rs, mx, my, 1060)
  assert.equal(a.judged, true, '第一次按下应判 A')
  assert.equal(b.judged, false, '第一次按下之后 B 仍未判')

  press(rs, mx, my, 1090)
  assert.equal(b.judged, true, 'A 判完之后，第二次按下应判 B')
  assert.equal(b.result, aloneResult(1100, 1090), 'B 的结果应与单独放置时相同')
  assert.equal(a.result, aloneResult(1000, 1060), 'A 的结果不应因为第二次按下而改变')
})

test('不叠的两个圆圈：行为不变（各自按下各自判定）', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['100,100,1000,1,0,0:0:0:0:', '400,300,1100,1,0,0:0:0:0:']))
  const a = rs.circleStates[0]!
  const b = rs.circleStates[1]!
  assert.ok(!within(a, b.x, b.y) && !within(b, a.x, a.y), '前置：两个圆圈互不覆盖')

  press(rs, a.x, a.y, 1060)
  assert.equal(a.judged, true, 'A 应被判定')
  assert.equal(a.result, aloneResult(1000, 1060), 'A 的结果应与单独放置时相同')
  assert.equal(b.judged, false, '按 A 的位置不应判到 B')

  press(rs, b.x, b.y, 1090)
  assert.equal(b.judged, true, 'B 应被判定')
  assert.equal(b.result, aloneResult(1100, 1090), 'B 的结果应与单独放置时相同')
})

test('叠圈：倒回到按下之前再前进，判定与计数和从零播放逐项相同', () => {
  const beatmap = beatmapOf(STACK_LINES)
  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const a = probe.circleStates[0]!
  const b = probe.circleStates[1]!
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  assert.ok(within(a, mx, my) && within(b, mx, my), '前置：按下位置应同时落在 A 与 B 的圆内')

  // 两次按下：A 在叠圈中心 1060，B 在 B 的圆心 1120。
  const playStack = (rs: OsuRuleset): void => {
    press(rs, mx, my, 1060)
    press(rs, b.x, b.y, 1120)
  }
  const judgedOf = (rs: OsuRuleset) => rs.circleStates.map((c) => [c.judged, c.result] as const)

  // 从零播放到 T。
  const fromZeroT = new OsuRuleset()
  fromZeroT.loadBeatmap(beatmap)
  playStack(fromZeroT)
  fromZeroT.advance(3000)
  const snapshotT = fromZeroT.getScoreState()
  const judgedT = judgedOf(fromZeroT)
  // 从零播放的判定本身就是本票要的结果：A 收下 1060 的按下，B 在 1120 才被判。
  assert.equal(fromZeroT.circleStates[0]!.result, aloneResult(1000, 1060), '从零播放：A 应在 1060 被判')
  assert.equal(fromZeroT.circleStates[1]!.result, aloneResult(1100, 1120), '从零播放：B 应在 1120 被判')

  // 播放到 T 后倒回到 M=1050（A 的按下之前），与"只播放到 M"的实例逐项相同。
  const M = 1050
  const fromZeroM = new OsuRuleset()
  fromZeroM.loadBeatmap(beatmap)
  fromZeroM.advance(M)
  const snapshotM = fromZeroM.getScoreState()

  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmap)
  playStack(rs)
  rs.advance(3000)
  const popped = rs.seekTo(M)
  assert.ok(popped >= 1, `应该至少弹出 A 的判定，实际 ${popped}`)
  const afterSeek = rs.getScoreState()
  assertHealthClose(afterSeek.health, snapshotM.health, 'afterSeek.health')
  assert.deepEqual(comparableScore(afterSeek), comparableScore(snapshotM), '倒回 M 之后的成绩应与只播放到 M 的实例相同')
  assert.deepEqual(judgedOf(rs), judgedOf(fromZeroM), '倒回 M 之后每个圆圈的判定应与只播放到 M 的实例相同')

  // 再前进回 T：重新喂 (M,T] 的输入，结果应与从零播放到 T 逐项相同。
  playStack(rs)
  rs.advance(3000)
  const afterForward = rs.getScoreState()
  assertHealthClose(afterForward.health, snapshotT.health, 'afterForward.health')
  assert.deepEqual(comparableScore(afterForward), comparableScore(snapshotT), '前进回 T 之后的成绩应与从零播放到 T 相同')
  assert.deepEqual(judgedOf(rs), judgedT, '前进回 T 之后每个圆圈的判定应与从零播放到 T 相同')
})

// ---------------------------------------------------------------------------------------------
// 17d 范围追加（DEBTS D301）：命中位置 = 送到圆圈的按下里离圆心最近的那一下。
// ---------------------------------------------------------------------------------------------

/** 圆圈 `c` 唯一的那条判定事件的命中位置（`HitEvent.position`，即 `JudgementResult.position`）。 */
function hitPositionOf(rs: OsuRuleset, c: OsuCircleState): { x: number; y: number } | null {
  const events = rs.getScoreState().hitEvents.filter((e) => e.hitObject === c)
  assert.equal(events.length, 1, `圆圈应当恰有一条判定事件，实际 ${events.length}`)
  return events[0]!.position
}

test('范围追加：圆外的按下送到了它但没收下，之后圆内判中，记的是圆内那一下', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['256,192,1000,1,0,0:0:0:0:']))
  const a = rs.circleStates[0]!
  const outside = { x: a.x + 1.5 * a.radius, y: a.y }
  const inside = { x: a.x + 0.5 * a.radius, y: a.y }
  assert.ok(!within(a, outside.x, outside.y), '前置：第一下按在圆外')
  assert.ok(within(a, inside.x, inside.y), '前置：第二下按在圆内')

  press(rs, outside.x, outside.y, 1040)
  assert.equal(a.judged, false, '圆外的按下不应判定')

  press(rs, inside.x, inside.y, 1060)
  assert.equal(a.judged, true, '圆内的按下应判定')
  assert.deepEqual(hitPositionOf(rs, a), inside, '命中位置应是离圆心更近的那一下（圆内）')
})

test('范围追加：太早按在圆内（判不出结果、被收下），再在圆内靠边处判中，记的是更近的那一次', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['256,192,1000,1,0,0:0:0:0:']))
  const a = rs.circleStates[0]!
  const centre = { x: a.x, y: a.y }
  const edge = { x: a.x + 0.8 * a.radius, y: a.y }
  assert.ok(within(a, centre.x, centre.y) && within(a, edge.x, edge.y), '前置：两次按下都在圆内')

  press(rs, centre.x, centre.y, 550)
  assert.equal(a.judged, false, '前置：太早的按下判不出结果，圆圈不判定')

  press(rs, edge.x, edge.y, 1060)
  assert.equal(a.judged, true, '靠边的按下应判定')
  assert.notEqual(a.result, HitResult.None, '靠边的按下应判中')
  assert.deepEqual(hitPositionOf(rs, a), centre, '命中位置应是离圆心更近的那一次（太早的那一下）')
})

test('范围追加：被动 miss 没有按下送到过时位置为 null；未进存活期的圆圈收不到按下', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['100,100,1000,1,0,0:0:0:0:', '400,300,5000,1,0,0:0:0:0:']))
  const a = rs.circleStates[0]!
  const b = rs.circleStates[1]!
  assert.ok(b.time - b.preemptMs > 1000, '前置：1000 时 B 还没进存活期')
  assert.ok(!within(a, b.x, b.y) && !within(b, a.x, a.y), '前置：两个圆互不覆盖')

  // 按在 B 的圆心上：B 还没进存活期，收不到；A 是存活的，送到了但圆在别处，没收下。
  press(rs, b.x, b.y, 1000)
  assert.equal(a.judged, false, '前置：A 没有被这一下判定')
  rs.advance(6000)

  assert.equal(b.result, HitResult.Miss, 'B 应被被动 miss')
  assert.equal(hitPositionOf(rs, b), null, 'B 没有按下送到过，位置应为 null')
  assert.equal(a.result, HitResult.Miss, 'A 应被被动 miss')
  assert.deepEqual(hitPositionOf(rs, a), { x: b.x, y: b.y }, 'A 收到过这一下，位置应是它')
})

test('范围追加：被动 miss 有按下送到过时，位置是离圆心最近的那一下', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['256,192,1000,1,0,0:0:0:0:']))
  const a = rs.circleStates[0]!
  const far = { x: a.x + 2 * a.radius, y: a.y }
  const near = { x: a.x + 1.2 * a.radius, y: a.y }
  assert.ok(!within(a, far.x, far.y) && !within(a, near.x, near.y), '前置：两下都在圆外')
  assert.ok(near.x - a.x < far.x - a.x, '前置：near 比 far 离圆心近')

  press(rs, far.x, far.y, 1010)
  press(rs, near.x, near.y, 1100)
  assert.equal(a.judged, false, '前置：圆外的按下都不判定')

  rs.advance(1500)
  assert.equal(a.result, HitResult.Miss, 'A 应被被动 miss')
  assert.deepEqual(hitPositionOf(rs, a), near, '命中位置应是离圆心更近的那一下')
})

test('范围追加：extractHeatmapSourcePoints 收进了被动 miss 的点，命中位置是那次按下', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['100,100,500,1,0,0:0:0:0:', '400,300,1000,1,0,0:0:0:0:']))
  const p = rs.circleStates[0]!
  const a = rs.circleStates[1]!
  const outside = { x: a.x + 2 * a.radius, y: a.y }
  assert.ok(!within(a, outside.x, outside.y), '前置：按下在 A 圆外')

  press(rs, p.x, p.y, 500)
  assert.equal(p.judged, true, '前置：P 在圆心被判中，作为 A 的上一物件')
  press(rs, outside.x, outside.y, 1010)
  assert.equal(a.judged, false, '前置：A 没有被圆外的按下判定')
  rs.advance(1500)
  assert.equal(a.result, HitResult.Miss, 'A 应被被动 miss')

  const points = extractHeatmapSourcePoints(rs.getScoreState().hitEvents)
  assert.deepEqual(
    points,
    [{ lastPosition: { x: p.x, y: p.y }, position: { x: a.x, y: a.y }, hitPosition: outside }],
    '热力图应只收进 A 这一个被动 miss 的点，命中位置是那次圆外的按下',
  )
})

test('范围追加：倒回到按下之前再前进，命中位置与从零播放逐项相同', () => {
  const beatmap = beatmapOf(STACK_LINES)
  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const a = probe.circleStates[0]!
  const b = probe.circleStates[1]!
  const centre = { x: a.x, y: a.y }
  const edge = { x: a.x + 0.8 * a.radius, y: a.y }
  assert.ok(within(a, centre.x, centre.y) && within(a, edge.x, edge.y), '前置：A 圆内两个按下点')
  assert.ok(within(b, b.x, b.y), '前置：B 的圆心在 B 上')

  // 1) 580 按在 A 的圆心上：太早（判不出结果）、被 A 收下。
  // 2) 1040 按在 A 的靠边处：判中 A，位置应是 1) 那一下（离圆心更近）。
  // 3) 1120 按在 B 的圆心上：判中 B，位置是它自己。
  const playStack = (rs: OsuRuleset): void => {
    press(rs, centre.x, centre.y, 580)
    press(rs, edge.x, edge.y, 1040)
    press(rs, b.x, b.y, 1120)
  }
  const positionsOf = (rs: OsuRuleset) => rs.circleStates.map((c) => (c.judged ? hitPositionOf(rs, c) : null))

  const fromZero = new OsuRuleset()
  fromZero.loadBeatmap(beatmap)
  playStack(fromZero)
  fromZero.advance(3000)
  const expected = positionsOf(fromZero)
  assert.deepEqual(expected[0], centre, '从零播放：A 的命中位置应是 580 那一下')
  assert.deepEqual(expected[1], { x: b.x, y: b.y }, '从零播放：B 的命中位置应是它自己的圆心')

  // 播放到 3000 后倒回 1020（A 的判定 1040 与 B 的判定 1120 都被撤销），再重新喂 1040、1120。
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmap)
  playStack(rs)
  rs.advance(3000)
  const popped = rs.seekTo(1020)
  assert.ok(popped >= 1, `应该至少弹出 A 的判定，实际 ${popped}`)
  press(rs, edge.x, edge.y, 1040)
  press(rs, b.x, b.y, 1120)
  rs.advance(3000)
  assert.deepEqual(positionsOf(rs), expected, '倒回之后再前进，每个圆圈的命中位置应与从零播放相同')
})

test('范围追加：强制 miss 不记位置，即使有按下送到过（官方 MissForcefully 只 ApplyMinResult）', () => {
  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmapOf(['100,100,1000,1,0,0:0:0:0:', '400,300,1100,1,0,0:0:0:0:']))
  const a = rs.circleStates[0]!
  const b = rs.circleStates[1]!
  assert.ok(!within(a, b.x, b.y) && within(b, b.x, b.y), '前置：按下只落在 B 上，A 更早但按下不在 A 上')

  press(rs, b.x, b.y, 1120)
  assert.equal(b.result, aloneResult(1100, 1120), 'B 的判定应与单独放置时相同')
  assert.equal(a.result, HitResult.Miss, 'A 应被强制 miss')
  assert.equal(hitPositionOf(rs, a), null, '强制 miss 不记位置')
  assert.deepEqual(hitPositionOf(rs, b), { x: b.x, y: b.y }, 'B 的命中位置是它自己那一下')
})
