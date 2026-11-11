// 26 号票：seek（逐物件判定回退）—— osu! ruleset 的 `seekTo()` 单元测试。
//
// 验收条第 1 条（四模式各一份）在这里落地：正向播放到 T → 回退到 M（M<T）→ 成绩状态**等于**
// 「只播放到 M」；再前进回 T → **等于**回退前的快照。
// 验收条第 2 条（耗时不随位置线性增长）：`seekTo()` 返回本次实际弹栈的判定条目数，用它断"回退
// 成本只随 (M,T] 区间内的物件数变化，不随 M 在整曲里的绝对位置变化"——这是"越往后越慢"那个
// 归档陷阱的直接反面证据。
// 验收条第 4 条（滑条头批量追认的入栈顺序）：见下方"批量追认整体回退"一节。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

// 26d 号票：`seekTo()` 前跳尾巴现在按 1000/60ms 分步调用 `advance()`（取代已删除的
// `stepDrainTo()`）——与"一次 advance() 跳过去"这条参照路径在浮点加法结合律上不再逐位相同
// （差异量级 ~1e-13，是浮点舍入噪声，不是数值缺陷；ppy 自己的
// `TestSceneDrainingHealthProcessor` 用的容差是 1e-4，这里选更紧的 1e-6 只是为了不掩盖真正的
// 回归——`toFixed(9)` 在舍入边界上会因为最后一位进位而误判，改用绝对值容差）。
function assertHealthClose(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}：actual=${actual} expected=${expected}`)
}

function threeCircleBeatmap() {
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
100,100,1000,5,0,0:0:0:0:
300,100,1500,1,0,0:0:0:0:
500,100,2000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

/** N 个等间隔（200ms）圆圈，用于成本测试——只关心"物件数量多"，坐标/时间本身不重要。 */
function manyCircleBeatmap(count: number) {
  const lines: string[] = []
  for (let i = 0; i < count; i++) {
    const x = 100 + (i % 3) * 150
    lines.push(`${x},100,${1000 + i * 200},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  }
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
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )
}

/** 短滑条（长 30px）+ 最大 TickRate ⇒ 恰好 1 个 tick，到期时刻只比头晚一点点——专门用来测
 *  "迟按头，但按下瞬间已经过了 tick 的到期时刻"这个批量追认场景（与 `OsuRuleset.test.mts` 里
 *  的同名 fixture 完全一致，为了让本测试文件自包含而不去 export 一个内部辅助函数）。 */
function lateHeadSliderBeatmap() {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:8

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,2,0,L|130:100,1,30
`,
    { onWarning: () => {} },
  )
}

function singleSpinnerBeatmap() {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

test('seek：回退到 M 等于只播放到 M；再前进回 T 等于回退前快照（圆圈，含绝对值断言）', () => {
  const beatmap = threeCircleBeatmap()

  const rsT = new OsuRuleset()
  rsT.loadBeatmap(beatmap)
  for (const c of rsT.circleStates) {
    rsT.advance(c.time)
    rsT.applyInput({ x: c.x, y: c.y, timeMs: c.time })
  }
  rsT.advance(3000)
  const snapshotT = rsT.getScoreState()
  // 绝对值断言（不是只对比两条可能同时错的路径）：完美演奏三个圆圈的已知结果。
  assert.equal(snapshotT.combo, 3)
  assert.equal(snapshotT.judgedCount, 3)
  assert.equal(snapshotT.accuracy, 1)

  const M = 1200 // 介于第一个(1000)与第二个(1500)物件之间
  const rsFreshM = new OsuRuleset()
  rsFreshM.loadBeatmap(beatmap)
  const c0 = rsFreshM.circleStates[0]!
  rsFreshM.advance(c0.time)
  rsFreshM.applyInput({ x: c0.x, y: c0.y, timeMs: c0.time })
  rsFreshM.advance(M)
  const snapshotM = rsFreshM.getScoreState()
  assert.equal(snapshotM.combo, 1)
  assert.equal(snapshotM.judgedCount, 1)

  const popped = rsT.seekTo(M)
  assert.ok(popped >= 2, `应该至少弹出后两个物件的判定，实际 ${popped}`)
  const afterSeek = rsT.getScoreState()
  assert.equal(afterSeek.combo, snapshotM.combo)
  assert.equal(afterSeek.judgedCount, snapshotM.judgedCount)
  assert.equal(afterSeek.totalScore, snapshotM.totalScore)
  assert.equal(afterSeek.accuracy, snapshotM.accuracy)
  assertHealthClose(afterSeek.health, snapshotM.health, 'afterSeek.health')
  assert.equal(afterSeek.hasFailed, snapshotM.hasFailed)
  assert.equal(rsT.circleStates[0]!.judged, true)
  assert.equal(rsT.circleStates[1]!.judged, false)
  assert.equal(rsT.circleStates[2]!.judged, false)

  // 再前进回 T：离散点击不会被 `CursorTrack` 记住，调用方（真实场景是 27 号票的回放/输入重放）
  // 必须重新喂 (M,T] 区间的输入——这正是票面"播放只替换输入那一半"的边界，本条测试从
  // `ModeRuleset` 接缝直接驱动，不经过任何 UI。
  for (const c of rsT.circleStates) {
    if (c.time <= M) continue
    rsT.advance(c.time)
    rsT.applyInput({ x: c.x, y: c.y, timeMs: c.time })
  }
  rsT.advance(3000)
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.combo, snapshotT.combo)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
  assert.equal(afterForward.accuracy, snapshotT.accuracy)
  assertHealthClose(afterForward.health, snapshotT.health, 'afterForward.health')
})

test('seek：滑条头批量追认（头+tick 共享同一个判定时刻）整体回退，不会被从中间劈开', () => {
  const beatmap = lateHeadSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  const tail = slider.nested[1]!
  const lateClickTime = tick.time + 1
  assert.ok(lateClickTime < tail.time)

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: lateClickTime })
  assert.equal(slider.head.judged, true, '前置条件：头判定成立')
  assert.equal(tick.judged, true, '前置条件：批量追认成立（否则本测试没有测到目标场景）')
  assert.notEqual(slider.head.result, HitResult.Miss)

  // 头与 tick 的 `timeOffsetMs` 都以同一个 `lateClickTime` 为基准算出（头：timeMs-head.time；
  // tick：hitTimeMs-tick.time），因此两者的 judgedAtMs（=endTimeMs+timeOffsetMs）都精确等于
  // `lateClickTime`——任何 `M < lateClickTime` 都应该把这一批**整体**弹出，不存在"只弹 tick
  // 不弹头"或反过来的中间态。用严格早于 `lateClickTime` 但仍晚于头名义到期时刻的 M 验证。
  const M = slider.head.time
  const popped = ruleset.seekTo(M)
  assert.equal(popped, 2, '头 + tick 应该整体弹出（=2 条），不多不少')
  assert.equal(slider.head.judged, false)
  assert.equal(tick.judged, false)
  assert.equal(tail.judged, false)

  const fresh = new OsuRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.advance(M)
  assert.equal(ruleset.getScoreState().judgedCount, fresh.getScoreState().judgedCount)
  assert.equal(ruleset.getScoreState().combo, fresh.getScoreState().combo)
  assert.equal(ruleset.getScoreState().totalScore, fresh.getScoreState().totalScore)

  // 再前进回 lateClickTime：重新喂同一次点击，应该复现回退前的判定。
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: lateClickTime })
  assert.equal(slider.head.judged, true)
  assert.equal(tick.judged, true)
  assert.equal(tick.result, HitResult.LargeTickHit)
})

test('seek：转盘回退到"已完成一部分整圈"的中途，与从零只播放到同一时刻的实例状态相等；前进回 T 同理', () => {
  const beatmap = singleSpinnerBeatmap()

  function buildSteps(spinner: { x: number; y: number; startTime: number }, turns: number) {
    const stepDeg = 20
    const radius = 50
    const totalSteps = Math.ceil((turns * 360) / stepDeg)
    const steps: Array<{ kind: 'down' | 'move'; x: number; y: number; timeMs: number }> = []
    for (let i = 0; i <= totalSteps; i++) {
      const angleRad = (i * stepDeg * Math.PI) / 180
      steps.push({
        kind: i === 0 ? 'down' : 'move',
        x: spinner.x + radius * Math.sin(angleRad),
        y: spinner.y - radius * Math.cos(angleRad),
        timeMs: spinner.startTime + i * 8,
      })
    }
    return steps
  }

  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const steps = buildSteps(probe.spinnerStates[0]!, 2.5)
  const midIndex = Math.floor(steps.length / 2)
  const M = steps[midIndex]!.timeMs
  const T = steps[steps.length - 1]!.timeMs

  function feed(rs: OsuRuleset, upToIndexInclusive: number): void {
    for (let i = 0; i <= upToIndexInclusive; i++) {
      rs.applyInput(steps[i]!)
      rs.advance(steps[i]!.timeMs)
    }
  }

  const rsFreshM = new OsuRuleset()
  rsFreshM.loadBeatmap(beatmap)
  feed(rsFreshM, midIndex)
  const snapshotM = rsFreshM.getScoreState()
  const spinnerFreshM = rsFreshM.spinnerStates[0]!

  const rsT = new OsuRuleset()
  rsT.loadBeatmap(beatmap)
  feed(rsT, steps.length - 1)
  const snapshotT = rsT.getScoreState()
  const ticksJudgedT = rsT.spinnerStates[0]!.ticks.map((t) => t.judged)

  rsT.seekTo(M)
  const afterSeek = rsT.getScoreState()
  assert.equal(afterSeek.judgedCount, snapshotM.judgedCount)
  assert.equal(afterSeek.combo, snapshotM.combo)
  const spinnerAfterSeek = rsT.spinnerStates[0]!
  assert.equal(spinnerAfterSeek.completedFullSpins, spinnerFreshM.completedFullSpins)
  assert.equal(spinnerAfterSeek.totalRotationDeg, spinnerFreshM.totalRotationDeg)
  assert.deepEqual(
    spinnerAfterSeek.ticks.map((t) => t.judged),
    spinnerFreshM.ticks.map((t) => t.judged),
  )

  // 再前进回 T：`seekTo(M)` 内部已经用 `CursorTrack.truncateAfter(M)` 清空了 (M,T] 区间的旧采样
  // （2026-09-13 review 修复——不清空的话，真实回放场景下调用方重新喂这段区间的输入会与旧采样
  // 重复,转盘积分被计两次)。因此这里必须真的重新喂 (M,T] 区间的输入，不能再指望"旧采样还在"，
  // 这正是 `types.ts` `ModeRuleset.seekTo` 头注释里"连续物理状态由调用方重新喂真实输入"这条
  // 架构边界在转盘上的体现——与三圆测试（前面）对点击输入的重新喂法完全同构。
  for (let i = midIndex + 1; i < steps.length; i++) {
    rsT.applyInput(steps[i]!)
    rsT.advance(steps[i]!.timeMs)
  }
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
  assert.equal(afterForward.combo, snapshotT.combo)
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
  assert.deepEqual(
    rsT.spinnerStates[0]!.ticks.map((t) => t.judged),
    ticksJudgedT,
  )
})

test('seek：转盘回退后按 ReplayPlayer 真实调用顺序（先 advance() 再 applyInput()）重新喂——覆盖真实回放接线用的那种顺序，不止本文件自己的 feed() 顺序', () => {
  // 2026-09-13 review 补充：本文件其余用例的 `feed()` helper 是"先 applyInput 再 advance"，但
  // `ReplayPlayer.advanceTo()`（真实回放通路，见 `src/replay/player.ts`）是反过来的"先
  // advance(frame.timeMs) 再 applyInput(frame.action)"——这条用例按真实顺序重新喂，覆盖
  // `feed()` 顺序覆盖不到的接缝。**实测结论**：这条用例即使不调用 `CursorTrack.truncateAfter()`
  // 也会通过——`CursorTrack.recordMove()` 自带的"时间戳必须单调不减，更早的直接丢弃"这条既有
  // 保护（见该方法头注释），恰好让"重新喂入与历史完全相同的回放帧"这个场景天然幂等，本身就不会
  // 产生真正的重复样本。`truncateAfter()` 保留下来是防御性加固（有界内存、保护 `downIntervals`
  // 在"重新喂入的按下/松开边界与历史不完全一致"这类本用例没有构造出的场景下不产生重复区间），
  // 不是这条用例在验证的东西——不要把这条用例当成"证明了 truncateAfter 修了一个 bug"的证据，
  // 真正有实测证据的是下一条用例（转盘一个整圈都没转完就回退,靠"未判定转盘"补充规则）。
  const beatmap = singleSpinnerBeatmap()

  function buildSteps(spinner: { x: number; y: number; startTime: number }, turns: number) {
    const stepDeg = 20
    const radius = 50
    const totalSteps = Math.ceil((turns * 360) / stepDeg)
    const steps: Array<{ kind: 'down' | 'move'; x: number; y: number; timeMs: number }> = []
    for (let i = 0; i <= totalSteps; i++) {
      const angleRad = (i * stepDeg * Math.PI) / 180
      steps.push({
        kind: i === 0 ? 'down' : 'move',
        x: spinner.x + radius * Math.sin(angleRad),
        y: spinner.y - radius * Math.cos(angleRad),
        timeMs: spinner.startTime + i * 8,
      })
    }
    return steps
  }

  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const steps = buildSteps(probe.spinnerStates[0]!, 2.5)
  const midIndex = Math.floor(steps.length / 2)
  const M = steps[midIndex]!.timeMs
  const T = steps[steps.length - 1]!.timeMs

  // 真实回放顺序：先 advance 再 applyInput（同 `ReplayPlayer.advanceTo`）。
  function feedReal(rs: OsuRuleset, fromIndexInclusive: number, toIndexInclusive: number): void {
    for (let i = fromIndexInclusive; i <= toIndexInclusive; i++) {
      rs.advance(steps[i]!.timeMs)
      rs.applyInput(steps[i]!)
    }
  }

  const rsFreshT = new OsuRuleset()
  rsFreshT.loadBeatmap(beatmap)
  feedReal(rsFreshT, 0, steps.length - 1)
  rsFreshT.advance(T)
  const snapshotT = rsFreshT.getScoreState()
  const totalRotationT = rsFreshT.spinnerStates[0]!.totalRotationDeg

  const rsT = new OsuRuleset()
  rsT.loadBeatmap(beatmap)
  feedReal(rsT, 0, steps.length - 1)
  rsT.advance(T)

  rsT.seekTo(M)
  feedReal(rsT, midIndex + 1, steps.length - 1)
  rsT.advance(T)
  const afterForward = rsT.getScoreState()

  assert.equal(
    rsT.spinnerStates[0]!.totalRotationDeg,
    totalRotationT,
    '按真实调用顺序重新喂之后，转盘旋转累积应该与从未回退过的原始快照一致',
  )
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
})

test('seek：转盘回退到"一个整圈都还没转完"的中途——没有任何判定条目可弹栈，也必须重置旋转累积', () => {
  // 2026-09-13 review 发现的真实 bug：转盘的整圈 tick 判定只在 `reportSpinnerDelta` 里"每完成一个
  // 整圈"才触发（`onSpinnerSpinCompleted`），不是按时间批量触发。如果 `seekTo()` 只从"被弹栈的
  // 判定条目"反推"哪些转盘受影响"（`spinnerOfHitObject(entry.result.hitObject)`），那么回退到一个
  // **连第一个整圈都还没转完**的中途时，`judgementStack` 里根本没有这个转盘的任何条目可弹——
  // `affectedSpinners` 会是空集，`resetSpinnerAccumulator` 永远不会被调用，`totalRotationDeg`
  // 会原样保留在"回退前推进到的位置"，而不是"只播放到 M"应有的值。
  //
  // 实测（修复前）：转 0.5 圈到 T（180°），回退到中途 M（应该是 100°）——`totalRotationDeg`
  // 保持 180 不变，`popped === 0`。此用例锁定修复后的正确行为。
  const beatmap = singleSpinnerBeatmap()
  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)

  function buildHalfTurnSteps(spinner: { x: number; y: number; startTime: number }) {
    const stepDeg = 20
    const radius = 50
    const totalSteps = Math.ceil((0.5 * 360) / stepDeg)
    const steps: Array<{ kind: 'down' | 'move'; x: number; y: number; timeMs: number }> = []
    for (let i = 0; i <= totalSteps; i++) {
      const angleRad = (i * stepDeg * Math.PI) / 180
      steps.push({
        kind: i === 0 ? 'down' : 'move',
        x: spinner.x + radius * Math.sin(angleRad),
        y: spinner.y - radius * Math.cos(angleRad),
        timeMs: spinner.startTime + i * 8,
      })
    }
    return steps
  }

  const steps = buildHalfTurnSteps(probe.spinnerStates[0]!)
  const midIndex = Math.floor(steps.length / 2)
  const M = steps[midIndex]!.timeMs

  const rsFreshM = new OsuRuleset()
  rsFreshM.loadBeatmap(beatmap)
  for (let i = 0; i <= midIndex; i++) {
    rsFreshM.applyInput(steps[i]!)
    rsFreshM.advance(steps[i]!.timeMs)
  }
  const rotationAtM = rsFreshM.spinnerStates[0]!.totalRotationDeg
  assert.equal(rsFreshM.spinnerStates[0]!.completedFullSpins, 0, '前置条件：M 之前不应该有任何整圈完成')

  const rsT = new OsuRuleset()
  rsT.loadBeatmap(beatmap)
  for (const s of steps) {
    rsT.applyInput(s)
    rsT.advance(s.timeMs)
  }
  assert.equal(rsT.spinnerStates[0]!.completedFullSpins, 0, '前置条件：到 T 也不应该有任何整圈完成——判定栈对这个转盘是空的')

  const popped = rsT.seekTo(M)
  assert.equal(popped, 0, '这个转盘确实没有任何判定条目可弹——回退必须靠"未判定转盘"这条补充规则')
  assert.equal(
    rsT.spinnerStates[0]!.totalRotationDeg,
    rotationAtM,
    '旋转累积必须被重置到"只播放到 M"的值，不能原样保留"回退前推进到的位置"',
  )
})

// 26c 号票：M2 变异守护——`onSpinnerSpinCompleted` 传给 `judgeSpinnerTick` 的 `timeOffsetMs` 必须
// 是"真实完成整圈那次 advance() 的 trackTimeMs - tick.nominalTime"，不能恒传 0（把这个偏移改回
// 恒 0 就是 opus 核实方点名的 M2 变异）——opus 核实方证明此前没有会红的测试（M2 下 159/159 全绿）。
//
// ⚠️ 诚实记录一条走过的弯路：最初想用"回退到真实完成(1144)与名义时刻(1166.67)之间的 M，断言
// tick 仍判定"来验证，但这条不会红——`seekTo()` 末尾的 `advance(targetMs)` 会把受影响的转盘
// accumulator 整体重置、用未被截断的光标采样重新积分,只要重放到的采样还在（`CursorTrack.
// truncateAfter(M)` 只按投递键砍未来）,转盘会在同一批采样上重新转满同一圈、重新触发
// `onSpinnerSpinCompleted`——mutant 与正确实现都会让 tick "自愈"回 judged=true,测不出差异。
// 真正会暴露 M2 的是**转盘之外、被这条错误键污染到的另一条判定**：`deliveryKeyMs()` 是运行时
// 单调不减的最大值，一旦 tick 被错误地记成未来的 1166.67，**这个污染值会持续影响之后所有输入**
// 直到真实时间追上它——包括与转盘无关、没有自愈机制的圆圈点击。
test('seek：转盘 tick 的 judgedAtMs 键错误污染到之后的圆圈点击——回退到污染时刻与真实点击时刻之间的 M 会把圆圈误撤销（26c M2）', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
256,192,1160,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!
  const circle = ruleset.circleStates[0]!
  const nominal0 = spinner.ticks[0]!.nominalTime
  assert.ok(nominal0 > 1160, `前置条件：tick[0] 名义时刻应该晚于圆圈点击时刻 1160（实际 ${nominal0}）`)

  // 19 步 20°/8ms 的转动在真实时刻 1144 转满第一圈（早于 tick[0] 名义时刻 1166.67）。
  for (let i = 0; i <= 19; i++) {
    const angleRad = (i * 20 * Math.PI) / 180
    const step = {
      kind: (i === 0 ? 'down' : 'move') as 'down' | 'move',
      x: spinner.x + 50 * Math.sin(angleRad),
      y: spinner.y - 50 * Math.cos(angleRad),
      timeMs: 1000 + i * 8,
    }
    ruleset.applyInput(step)
    ruleset.advance(step.timeMs)
  }
  assert.equal(spinner.ticks[0]!.judged, true, '前置条件：tick[0] 应该已经真实完成')

  // 松开转盘、点击圆圈——真实发生在 1150（早于 tick[0] 名义时刻 1166.67，晚于圆圈自己的名义
  // 时刻 1160 之前一点点，命中窗口内）。
  ruleset.applyInput({ kind: 'up', x: spinner.x, y: spinner.y, timeMs: 1150 })
  ruleset.applyInput({ kind: 'down', x: circle.x, y: circle.y, timeMs: 1150 })
  assert.equal(circle.judged, true, '前置条件：圆圈应该已经被真实点击命中')

  // 回退到 1160——晚于圆圈真实点击时刻(1150)，早于 tick[0] 的名义时刻(1166.67)。正确实现下
  // 圆圈的 judgedAtMs 就是它自己的真实时刻 1150（或被钳到运行时最大值,但不应该超过真实播放
  // 已经推进到的 1150 附近),不应该被这次回退撤销；M2 变异下 tick[0] 把 `deliveryKeyMs` 的运行时
  // 最大值污染成 1166.67，圆圈随后的 `deliveryKeyMs(1150)` 被错误钳到 1166.67>1160，回退时被
  // 误判"发生在 M 之后"而撤销。
  ruleset.seekTo(1160)
  assert.equal(circle.judged, true, '圆圈真实点击时刻(1150)<=M(1160)——回退不应该把这次真实发生的点击撤销')
})

test('seek 成本：回退跨度只取决于 (M,T] 区间内的物件数，不因为 M 在整曲里的绝对位置靠后而变贵', () => {
  const beatmap = manyCircleBeatmap(200)
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  for (const c of ruleset.circleStates) {
    ruleset.advance(c.time)
    ruleset.applyInput({ x: c.x, y: c.y, timeMs: c.time })
  }
  const lastCircle = ruleset.circleStates[ruleset.circleStates.length - 1]!
  ruleset.advance(lastCircle.time + 1000)
  assert.equal(ruleset.getScoreState().judgedCount, 200, '前置条件：200 个物件全部判定完毕')

  // 只往回退过最后一个物件——即使前面已经judge了 199 个，弹栈成本也应该恒为 1，
  // 不随"这是整曲第 200 个物件、离曲首很远"而膨胀（归档"越往后越慢"的直接反面）。
  const popped = ruleset.seekTo(lastCircle.time - 1)
  assert.equal(popped, 1, '只应该弹出最后一个物件自己的判定')
  assert.equal(ruleset.getScoreState().judgedCount, 199)
})

// 26b 号票验收条第 5 条：上面那条测试只断言了 `popped`（弹栈条目数）——一个"清空重来、从零
// 逐步 `advance()` 重放到目标时刻"的错误实现（归档同款陷阱）一样能报出正确的 `popped`，因为
// `popped` 只取决于判定栈里有多少条目满足 `judgedAtMs > targetMs`，与 `seekTo()` 内部到底
// 干了多少活无关。这里改用注入的工作量计数器（`advance()` 调用次数，不是墙钟）直接测"活干了
// 多少"，且对比"回退到早期物件"与"回退到末尾物件"两种目标位置。
//
// 26d 号票：`<=2` 的硬上限已经删除——26c 号票"seekTo() 内部只调一次 advance(targetMs)"的
// 设计被 opus 核实用 `drainbound.mts` 证伪（前跳/回退跨度内掉血与判定必须按官方
// `FrameStabilityContainer.applyFrameStability` 那样逐 `sixty_frame_time`=1000/60ms 交替生效，
// 单次 `advance(target)` 会把整段掉血堆到判定之后一次算完，见 `OsuRuleset.seekTo` 头注释），
// 改成从"合并回放剩下的最新掉血日志时刻"起分步调用 `advance()`。**归档式"从零整局重放"依然
// 会被这条测试拦住**：那种实现的调用次数正比于 `targetMs` 在整曲里的绝对位置（重放到曲尾比
// 重放到曲首多两个数量级的调用），而本实现的调用次数只取决于"最近一次真实 `updateDrain()`
// 记录"到 `targetMs` 之间的时间跨度（本用例里恒为一个物件间隔 200ms，与 `targetMs` 绝对位置
// 无关）——`callsNearEnd === callsNearStart` 这条相等断言不变，仍然是"归档式整局重放"的直接
// 反面证据；只是把常数上限从"<=2"放宽成"<=一个物件间隔换算出的帧数+安全余量"，为按帧分步的
// 正确实现留出空间，不再要求"O(1) 不管跨度多大"。
test('seek 成本（work counter）：seekTo() 内部 advance() 调用次数只随"最近一次真实掉血记录到目标时刻"的时间跨度变化，不随目标位置的绝对位置增长——只断言 popped 数的测试对"整局重放"式 mutant 会放行,这条不会', () => {
  const beatmap = manyCircleBeatmap(200)
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  for (const c of ruleset.circleStates) {
    ruleset.advance(c.time)
    ruleset.applyInput({ x: c.x, y: c.y, timeMs: c.time })
  }
  const last = ruleset.circleStates[ruleset.circleStates.length - 1]!
  ruleset.advance(last.time + 1000)
  assert.equal(ruleset.getScoreState().judgedCount, 200, '前置条件：200 个物件全部判定完毕')

  let advanceCalls = 0
  const originalAdvance = ruleset.advance.bind(ruleset)
  ruleset.advance = ((t: number) => {
    advanceCalls++
    originalAdvance(t)
  }) as typeof ruleset.advance

  ruleset.seekTo(last.time - 1)
  const callsNearEnd = advanceCalls

  advanceCalls = 0
  const early = ruleset.circleStates[9]!
  ruleset.seekTo(early.time - 1)
  const callsNearStart = advanceCalls

  // 物件间隔恒为 200ms（`manyCircleBeatmap` 的构造），按 1000/60ms 分步覆盖一个物件间隔至多
  // ceil(200/16.667)=12 步；给到 20 留安全余量（不同取整边界可能多一步），远小于物件总数
  // 200——归档式整局重放会让调用次数逼近甚至超过 200。
  const MAX_CALLS_PER_SEEK = 20
  assert.ok(
    callsNearEnd <= MAX_CALLS_PER_SEEK && callsNearStart <= MAX_CALLS_PER_SEEK,
    `seekTo() 内部 advance() 调用次数应恒为"一个物件间隔换算出的帧数"量级（<=${MAX_CALLS_PER_SEEK}），实际 nearEnd=${callsNearEnd} nearStart=${callsNearStart}`,
  )
  assert.equal(
    callsNearEnd,
    callsNearStart,
    'advance() 调用次数不应该因为回退目标在整曲里更靠后/靠前而不同——这是"归档式整局重放"的直接反面证据',
  )
})

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 2/3 条，opus 核实 S2 / live）：跨 break 边界回退时被动掉血必须与"只播放到
// M"逐字段一致——旧实现只在回退区间两端做一次 `updateDrain(reference, target)`,`isWithinNoDrainPeriod`
// 只看终点,一次跨边界的大跳变不等于逐步积分的逆运算。改用 `popDrainLogAbove`+`mergeRevertSteps`
// 精确重放后，这里的断言应该严格相等（不是"在容差内接近"）。
// ---------------------------------------------------------------------------------------------

function breakDrainBeatmap() {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:8
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,2200,6000

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,500,1,0,0:0:0:0:
300,100,1000,1,0,0:0:0:0:
100,300,1500,1,0,0:0:0:0:
300,300,2000,1,0,0:0:0:0:
100,100,6500,1,0,0:0:0:0:
300,100,7000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

interface DrivenInput {
  readonly t: number
  readonly a: { kind: 'down' | 'up'; x: number; y: number; timeMs: number }
}

/** 逐 4ms 网格推进（镜像 `.tmp/26bfix-verify/indep/new.mts` 的 `drive()`），途中到期的输入按
 *  真实时刻单独喂一次 `advance()`——不是把整个网格步长内的输入坍缩成一次。 */
function driveOsu(ruleset: OsuRuleset, inputs: readonly DrivenInput[], from: number, to: number, cursor = { i: 0 }, step = 4): void {
  if (cursor.i === 0) {
    const first = inputs.findIndex((x) => x.t > from)
    cursor.i = first < 0 ? inputs.length : first
  }
  for (let t = from; t <= to; t += step) {
    while (cursor.i < inputs.length && inputs[cursor.i]!.t <= t) {
      ruleset.advance(inputs[cursor.i]!.t)
      ruleset.applyInput(inputs[cursor.i]!.a)
      cursor.i++
    }
    ruleset.advance(t)
  }
}

function osuHealthSnapshot(ruleset: OsuRuleset) {
  const s = ruleset.getScoreState()
  // health 四舍五入到 1e-9——见 `CatchRuleset.seek.test.mts` 同名函数注释，同一个理由。
  return { score: s.totalScore, combo: s.combo, judged: s.judgedCount, health: Number(s.health.toFixed(9)), hasFailed: s.hasFailed }
}

test('seek：跨 break 边界回退时被动掉血逐字段等于"只播放到 M"（26b-fix S2）', () => {
  const beatmap = breakDrainBeatmap()
  const buildInputs = (): DrivenInput[] => {
    const probe = new OsuRuleset()
    probe.loadBeatmap(beatmap)
    const hitAt = [500, 1000, 1500, 1960, 6500, 7000]
    const inputs: DrivenInput[] = []
    probe.circleStates.forEach((c, k) => {
      inputs.push({ t: hitAt[k]!, a: { kind: 'down', x: c.x, y: c.y, timeMs: hitAt[k]! } })
      inputs.push({ t: hitAt[k]! + 30, a: { kind: 'up', x: c.x, y: c.y, timeMs: hitAt[k]! + 30 } })
    })
    return inputs
  }
  const inputs = buildInputs()

  const cases: ReadonlyArray<readonly [number, number]> = [
    [4000, 1992],
    [4000, 1996],
    [6200, 1992],
    [7400, 1992],
    [7400, 3000],
  ]

  for (const [T, M] of cases) {
    const seeked = new OsuRuleset()
    seeked.loadBeatmap(beatmap)
    driveOsu(seeked, inputs, 0, T)
    const snapshotT = osuHealthSnapshot(seeked)

    seeked.seekTo(M)
    const afterSeek = osuHealthSnapshot(seeked)

    const fresh = new OsuRuleset()
    fresh.loadBeatmap(beatmap)
    driveOsu(fresh, inputs, 0, M)
    const freshSnapshot = osuHealthSnapshot(fresh)

    assert.deepEqual(afterSeek, freshSnapshot, `T=${T} M=${M}：回退到 M 应该逐字段等于只播放到 M`)

    // 沿同一网格前进回 T：应该逐字段等于回退前的快照。
    const cursor = { i: 0 }
    const firstAfterM = inputs.findIndex((x) => x.t > M)
    cursor.i = firstAfterM < 0 ? inputs.length : firstAfterM
    driveOsu(seeked, inputs, M + 4, T, cursor)
    assert.deepEqual(osuHealthSnapshot(seeked), snapshotT, `T=${T} M=${M}：前进回 T 应该逐字段等于回退前的快照`)
  }
})

test('seek：现场输入路径（advance 逐 16ms 推进，输入落在两帧之间）跨帧回退，掉血与"只播放到 M"一致（26b-fix S3/live）', () => {
  const beatmap = (() => {
    const lines: string[] = []
    for (let i = 0; i < 8; i++) lines.push(`${100 + i * 40},200,${1000 + i * 350},1,0,0:0:0:0:`)
    return parseBeatmap(
      `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:8
CircleSize:4
OverallDifficulty:5
ApproachRate:9

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`,
      { onWarning: () => {} },
    )
  })()

  const buildInputs = (): DrivenInput[] => {
    const probe = new OsuRuleset()
    probe.loadBeatmap(beatmap)
    const result: DrivenInput[] = []
    probe.circleStates.forEach((c, k) => {
      const t = 1000 + k * 350 + 7 // 落在 16ms 网格的两帧之间
      result.push({ t, a: { kind: 'down', x: c.x, y: c.y, timeMs: t } })
      result.push({ t: t + 20, a: { kind: 'up', x: c.x, y: c.y, timeMs: t + 20 } })
    })
    return result
  }
  const inputs = buildInputs()

  /** 与上面 `driveOsu` 不同：这里模拟真实"先 advance(帧时刻)，输入落在帧之间才喂"的现场时序
   *  （镜像 `.tmp/26bfix-verify/indep/live.mts` 的 `live()`），不是"先喂到期输入再 advance"。 */
  function liveDrive(ruleset: OsuRuleset, from: number, to: number, cursor = { i: 0 }, step = 16): void {
    for (let t = from; t <= to; t += step) {
      ruleset.advance(t)
      while (cursor.i < inputs.length && inputs[cursor.i]!.t <= t + step && inputs[cursor.i]!.t > t) {
        ruleset.applyInput(inputs[cursor.i]!.a)
        cursor.i++
      }
    }
  }

  const seeked = new OsuRuleset()
  seeked.loadBeatmap(beatmap)
  liveDrive(seeked, 0, 3200)
  seeked.seekTo(2000)

  const fresh = new OsuRuleset()
  fresh.loadBeatmap(beatmap)
  liveDrive(fresh, 0, 2000)

  assert.deepEqual(osuHealthSnapshot(seeked), osuHealthSnapshot(fresh), '回退到 2000 应该逐字段等于只播放到 2000（现场输入路径）')
})

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 4 条，M7 变异守护）：seek 回退必须撤销 Adaptive Speed 的速率反馈——用
// `getGameplayRate()` 直接断言，不依赖别处偶然红（opus 核实：去掉 `revertAdaptiveSpeed` 调用后
// 既有 35 条测试全绿）。
// ---------------------------------------------------------------------------------------------

test('seek：Adaptive Speed 的速率反馈必须随判定一起回退（26b-fix M7）', () => {
  // 用连续 8 次提前命中填满 `recentRates` 队列（同 `gameplayRateWiring.test.mts` taiko 用例的
  // 手法，制造一致的趋势——单次孤立命中撤销后 `computeUpdatedTargetRate` 的一致性权重恰好是 0,
  // `targetRate` 数值上纹丝不动，测不出"到底有没有调用 revertAdaptiveSpeed"，见
  // `adaptiveSpeedRate.ts` `revertHitResult` 头注释"已知非对称性"）。
  const spacing = 500
  const objectCount = 9
  const beatmap = manyCircleBeatmap(objectCount)

  const seeked = new OsuRuleset()
  seeked.loadBeatmap(beatmap)
  seeked.enableAdaptiveSpeed(1)

  // 8 次连续提前 45ms 命中（第 0 个物件没有 preceding end time，从第 1 个开始才计入）。
  const hitTimes: number[] = []
  for (let i = 1; i <= 8; i++) {
    const c = seeked.circleStates[i]!
    const t = c.time - 45
    hitTimes.push(t)
    seeked.advance(t)
    seeked.applyInput({ x: c.x, y: c.y, timeMs: t })
  }
  seeked.advance(hitTimes[hitTimes.length - 1]! + 1000) // 收敛
  const rateAfterAllHits = seeked.getGameplayRate()
  assert.notEqual(rateAfterAllHits, 1, '前置条件：连续提前命中应该已经把速率推离 1')

  // 回退到最后一次命中之前——只应该撤销第 8 次命中，前 7 次仍然生效。
  const M = hitTimes[hitTimes.length - 1]! - 1
  seeked.seekTo(M)
  seeked.advance(M + 1000) // 同样的收敛时间
  const convergedAfterRevert = seeked.getGameplayRate()

  // 对照：只做前 7 次命中、从不知道第 8 次命中存在的独立实例，同样收敛 1000ms。
  const reference = new OsuRuleset()
  reference.loadBeatmap(beatmap)
  reference.enableAdaptiveSpeed(1)
  for (let i = 1; i <= 7; i++) {
    const c = reference.circleStates[i]!
    const t = c.time - 45
    reference.advance(t)
    reference.applyInput({ x: c.x, y: c.y, timeMs: t })
  }
  reference.advance(M + 1000)
  const referenceRate = reference.getGameplayRate()

  // M7：去掉 `revertAdaptiveSpeed` 时，`convergedAfterRevert` 会停留在 `rateAfterAllHits`
  // 附近，与"只做了 7 次命中"的 `referenceRate` 相差悬殊；正确实现应该明显更接近 `referenceRate`
  // 而不是 `rateAfterAllHits`（`targetRate` 的已知非对称性只带来很小的残差,不足以让两者混淆）。
  const distToReference = Math.abs(convergedAfterRevert - referenceRate)
  const distToUnrevertedAll = Math.abs(convergedAfterRevert - rateAfterAllHits)
  assert.ok(
    distToReference < distToUnrevertedAll,
    `M7：撤销第 8 次命中后应该更接近"只做了 7 次命中"的对照值——距参照 ${distToReference}，距"8 次全部生效" ${distToUnrevertedAll}`,
  )
  assert.ok(distToReference < 0.01, `距参照值应该在很小的残差内（已知非对称性），实际 ${distToReference}`)
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"drainbound"一条）：前跳 `seekTo()` 跨 noDrain 边界时，掉血与
// 判定必须按同一份 1000/60ms 步进序列交替生效——旧实现（`stepDrainTo()` 把整段掉血单独分步做
// 完，再靠一次 `advance(target)` 一次性判定整段区间里的物件）会把一次本该在掉血过程中触发的
// 失败判定延后到全部掉血完成之后，产出与真实逐帧完全不同的 `hasFailed`（opus 核实原句：osu
// 播到 F0∈{-500,1000,1600,2300,5300} 再 seekTo(5990/6010)：旧实现给 `hasFailed=true`，
// 60fps 逐帧给 `false`）。这里对每个 (F0,M) 组合都与自己独立构造的 1000/60ms 逐帧播放比较，
// 不依赖对 `seekTo()` 内部实现的任何假设——`stepDrainTo`+一次性判定的旧结构复现会让这条测试
// 直接变红（MD/MDc/MDs 变异，见 26d 号票报告"变异证据"）。
// ---------------------------------------------------------------------------------------------
function drainBoundaryBeatmap() {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:7
CircleSize:4
OverallDifficulty:5
ApproachRate:9

[Events]
2,2200,5200

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1500,1,0,0:0:0:0:
300,192,1800,1,0,0:0:0:0:
200,192,2000,1,0,0:0:0:0:
256,100,5500,1,0,0:0:0:0:
256,300,6000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

test('seek：前跳跨 noDrain 边界（1500-1800-2000, break 2200-5200, 5500-6000），hasFailed/health 与逐帧 1000/60ms 播放到同一时刻完全一致（26d drainbound，MD/MDc/MDs 变异靶子）', () => {
  const beatmap = drainBoundaryBeatmap()
  const STEP_MS = 1000 / 60

  for (const F0 of [-500, 1000, 1600, 2300, 5300]) {
    for (const M of [5990, 6010]) {
      const seeked = new OsuRuleset()
      seeked.loadBeatmap(beatmap)
      seeked.advance(F0)
      seeked.seekTo(M)
      const afterSeek = seeked.getScoreState()

      const fresh = new OsuRuleset()
      fresh.loadBeatmap(beatmap)
      for (let t = F0; t < M; t += STEP_MS) fresh.advance(t)
      fresh.advance(M)
      const freshState = fresh.getScoreState()

      assert.equal(afterSeek.hasFailed, freshState.hasFailed, `F0=${F0} M=${M}：hasFailed 应该与逐帧播放一致`)
      assertHealthClose(afterSeek.health, freshState.health, `F0=${F0} M=${M}：health 应该与逐帧播放一致`)
      assert.equal(afterSeek.judgedCount, freshState.judgedCount, `F0=${F0} M=${M}：judgedCount 应该与逐帧播放一致`)
    }
  }
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"emptylog"一条）：`drainLog` 为空（一个全新实例从未真实
// `advance()` 过，直接第一次调用就是 `seekTo()`）时，前跳的分步起点必须是 `drainStartTimeMs`
// 而不是 `targetMs` 自己——旧的 `?? targetMs` 兜底会把 `[drainStartTime, targetMs]` 这一整段
// 被动掉血全部吞掉（`getLastDrainLogAtMs() ?? targetMs` 给出零长度步进）。
// ---------------------------------------------------------------------------------------------
test('seek：全新实例从未 advance() 过，直接 seekTo() 前跳——被动掉血必须补上，不能整段吞掉（26d emptylog）', () => {
  const beatmap = drainBoundaryBeatmap()
  const STEP_MS = 1000 / 60

  const fresh = new OsuRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.seekTo(8000)
  const afterSeek = fresh.getScoreState()

  const reference = new OsuRuleset()
  reference.loadBeatmap(beatmap)
  reference.advance(0)
  for (let t = STEP_MS; t < 8000; t += STEP_MS) reference.advance(t)
  reference.advance(8000)
  const referenceState = reference.getScoreState()

  assertHealthClose(afterSeek.health, referenceState.health, 'health 应该与逐帧播放一致（不能因为 drainLog 是空的就整段免扣血）')
  assert.equal(afterSeek.hasFailed, referenceState.hasFailed)
  assert.notEqual(afterSeek.health, 1, '前置条件：真实逐帧播放到 8000 应该产生可观的被动掉血，不应该恰好是初始值 1')
})

// ---- 39f 段 A：转盘「整圈数最近一次变化的时刻」（bonus 读数动画的起算点，LegacySpinner.cs:119-137）----
test('seek：转盘的整圈变化时刻回退后清零，重新积分后与直接播到同一时刻逐一致（不随 seekTo 的 1000/60ms 步进变）', () => {
  const beatmap = singleSpinnerBeatmap()
  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const spinnerProbe = probe.spinnerStates[0]!

  // 2.5 圈，每步 20°、8 ms：第 1 圈在 ~第 18 步过界，第 2 圈在 ~第 36 步过界
  const stepDeg = 20
  const radius = 50
  const totalSteps = Math.ceil((2.5 * 360) / stepDeg)
  const steps: Array<{ kind: 'down' | 'move'; x: number; y: number; timeMs: number }> = []
  for (let i = 0; i <= totalSteps; i++) {
    const angleRad = (i * stepDeg * Math.PI) / 180
    steps.push({
      kind: i === 0 ? 'down' : 'move',
      x: spinnerProbe.x + radius * Math.sin(angleRad),
      y: spinnerProbe.y - radius * Math.cos(angleRad),
      timeMs: spinnerProbe.startTime + i * 8,
    })
  }
  const midIndex = Math.floor(steps.length / 2) // 约 460°：过了第 1 圈，还没到第 2 圈
  const M = steps[midIndex]!.timeMs
  const T = steps[steps.length - 1]!.timeMs

  function feed(rs: OsuRuleset, upToIndexInclusive: number): void {
    for (let i = 0; i <= upToIndexInclusive; i++) {
      rs.applyInput(steps[i]!)
      rs.advance(steps[i]!.timeMs)
    }
  }

  const rsFreshM = new OsuRuleset()
  rsFreshM.loadBeatmap(beatmap)
  feed(rsFreshM, midIndex)
  const atMFresh = rsFreshM.spinnerStates[0]!.lastFullSpinChangeMs

  const rsT = new OsuRuleset()
  rsT.loadBeatmap(beatmap)
  feed(rsT, steps.length - 1)
  const atTSnapshot = rsT.spinnerStates[0]!.lastFullSpinChangeMs

  assert.ok(atMFresh !== null && atMFresh <= M, '前提：M 之前已过第 1 圈，变化时刻不晚于 M')
  assert.ok(atTSnapshot !== null && atMFresh !== null && atTSnapshot > atMFresh, '前提：T 处最近一次变化是第 2 圈，比 M 处的晚')

  // 回退到 M：必须等于「直接播到 M」的时刻，而不是 T 处残留的第 2 圈时刻（M5 变异：不清零时这里会红）
  rsT.seekTo(M)
  assert.equal(rsT.spinnerStates[0]!.lastFullSpinChangeMs, atMFresh, '回退到 M 后等于直接播到 M 的时刻')

  // 前进回 T：等于回退前的快照
  for (let i = midIndex + 1; i < steps.length; i++) {
    rsT.applyInput(steps[i]!)
    rsT.advance(steps[i]!.timeMs)
  }
  assert.equal(rsT.spinnerStates[0]!.lastFullSpinChangeMs, atTSnapshot, '前进回 T 后等于回退前的快照')

  // 回退到第 1 圈之前（约 200°，还没有任何整圈变化）：必须是 null。若不清零，T 处残留的第 2 圈时刻会留下来——
  // 重新积分覆盖不了它，因为 (这一点, 第 1 圈) 之间没有整圈变化（M5 变异在这里红）。
  rsT.seekTo(steps[10]!.timeMs)
  assert.equal(rsT.spinnerStates[0]!.lastFullSpinChangeMs, null, '回退到第 1 圈之前：没有整圈变化，必须是 null')
})

// ---- 39f 段 C：转盘每个整圈完成的时刻列表（spin 文字按 tick 命中淡出、bonus tick 命中时 glow 闪白，LegacySpinner.cs:206-211、LegacyNewStyleSpinner.cs:127-129）----
test('seek：转盘每个整圈完成的时刻（fullSpinTimesMs）：每过一圈追加一项，末项等于 lastFullSpinChangeMs；回退只留回退点之前的，回到第 1 圈之前为空', () => {
  const beatmap = singleSpinnerBeatmap()
  const probe = new OsuRuleset()
  probe.loadBeatmap(beatmap)
  const spinnerProbe = probe.spinnerStates[0]!

  // 同上一条：2.5 圈，每步 20°、8 ms（第 1 圈约在第 18 步过界，第 2 圈约在第 36 步）
  const stepDeg = 20
  const radius = 50
  const totalSteps = Math.ceil((2.5 * 360) / stepDeg)
  const steps: Array<{ kind: 'down' | 'move'; x: number; y: number; timeMs: number }> = []
  for (let i = 0; i <= totalSteps; i++) {
    const angleRad = (i * stepDeg * Math.PI) / 180
    steps.push({
      kind: i === 0 ? 'down' : 'move',
      x: spinnerProbe.x + radius * Math.sin(angleRad),
      y: spinnerProbe.y - radius * Math.cos(angleRad),
      timeMs: spinnerProbe.startTime + i * 8,
    })
  }
  const midIndex = Math.floor(steps.length / 2)
  const M = steps[midIndex]!.timeMs

  const rs = new OsuRuleset()
  rs.loadBeatmap(beatmap)
  for (let i = 0; i < steps.length; i++) {
    rs.applyInput(steps[i]!)
    rs.advance(steps[i]!.timeMs)
  }
  const sp = rs.spinnerStates[0]!
  assert.equal(sp.completedFullSpins, 2, '前提：转了 2 圈')
  assert.equal(sp.fullSpinTimesMs.length, 2, '每个整圈一项')
  assert.ok(sp.fullSpinTimesMs[0]! < sp.fullSpinTimesMs[1]!, '时刻递增')
  assert.equal(sp.fullSpinTimesMs[1], sp.lastFullSpinChangeMs, '末项就是整圈数最近一次变化的时刻')
  const firstSpinAt = sp.fullSpinTimesMs[0]!

  rs.seekTo(M)
  assert.deepEqual(sp.fullSpinTimesMs, [firstSpinAt], '回退到第 1 圈与第 2 圈之间：只留第 1 圈的时刻（重新积分写回同一个值）')

  rs.seekTo(steps[10]!.timeMs)
  assert.deepEqual(sp.fullSpinTimesMs, [], '回退到第 1 圈之前：空')
})
