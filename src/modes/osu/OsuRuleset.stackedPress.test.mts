// 17d 号票：叠在一起的圆圈，按下照官方先交给开始得早的那个（`applyInput` 的目标选择）。
//
// 官方依据（pinned-b11b274d）：输入队列里开始得早的物件排在前面（`HitObjectContainer.cs:184-186`），
// `HitReceptor.OnPressed`（`DrawableHitCircle.cs:268-299`）在没判完且光标在它上面时收下按下并返回 true，
// 不管这一下有没有判出结果，都不再往后传。本仓旧逻辑取"时间上离这次按下最近的"，叠圈 A（1000）、B（1100）
// 在 1060 按下时会错判 B。
//
// 期望值不手抄：同一个圆圈单独放在一张谱上、在同一时刻按下，它的判定结果就是参照（判定窗只由 OD 决定，
// 与邻居无关）。每个用例先断言前置条件（按下位置确实同时落在两个圆内，或确实不叠），再断言行为。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset, type OsuCircleState } from './OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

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
