// `ModeRuleset` 接缝的直接单元测试（node --test，纯逻辑，不碰 DOM/pixi）——16 号票验收条件
// 「测在 ModeRuleset 这条接缝上：加载谱面 / 推进时间 / 施加输入 / 读取成绩状态 / 释放」在这里落地。
// 端到端的真实用户流程（导入→选歌→游玩→判定→结算）另见 tests/gameplay-osu-tracer.spec.ts。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { odToHitWindows, csToScale } from '../../difficulty/difficultyRanges.ts'
// 24c 号票：回放保真测试专用——只读这三个模块已有的导出，不改动 `src/replay/**` 下任何文件
// （不在本票地盘），与 `src/replay/liveRecordPlaybackFidelity.test.mts` 引用同一套原语。
import { createReplayRecorder } from '../../replay/recorder.ts'
import { attachRecordingPatch, attachPlaybackPatch } from '../../replay/patch.ts'
import { encodeReplay, decodeReplay } from '../../replay/codec.ts'
import { ReplayPlayer } from '../../replay/player.ts'

/** 三个圆圈，等间隔 500ms，OD=AR=CS=5（全部取中点，换算不涉及边界特判）。 */
function threeCircleBeatmap(od = 5, ar = 5, cs = 5) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${cs}
OverallDifficulty:${od}
ApproachRate:${ar}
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

test('完美演奏：逐物件精确时刻+精确坐标点击 ⇒ 全 Great、连击/准确率与真实模块算出的期望值严格相等', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)

  for (const c of ruleset.circleStates) {
    ruleset.advance(c.time)
    ruleset.applyInput({ x: c.x, y: c.y, timeMs: c.time })
  }
  ruleset.advance(2000 + 1000) // 推过最后一个物件的所有窗口，确认状态定型

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 3)
  assert.equal(state.combo, 3)
  assert.equal(state.highestCombo, 3)
  assert.equal(state.accuracy, 1)
  assert.equal(state.rank, ScoreRank.X)
  assert.equal(state.hasFailed, false)
  assert.equal(ruleset.isComplete(), true)
  for (const c of ruleset.circleStates) assert.equal(c.result, HitResult.Great)
})

test('推进时间越过 meh 窗口而不点击 ⇒ 自动判 Miss，连击清零', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const windows = odToHitWindows(5)

  const first = ruleset.circleStates[0]!
  ruleset.advance(first.time + windows.meh + 1) // 刚好越过"还能被判非 Miss"的阈值

  assert.equal(first.judged, true)
  assert.equal(first.result, HitResult.Miss)
  assert.equal(ruleset.getScoreState().combo, 0)
  assert.equal(ruleset.getScoreState().judgedCount, 1)
})

test('点击位置落在圆圈半径之外（whiff）⇒ 不产生任何判定', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const first = ruleset.circleStates[0]!

  ruleset.applyInput({ x: first.x + first.radius * 5, y: first.y, timeMs: first.time })

  assert.equal(first.judged, false)
  assert.equal(ruleset.getScoreState().judgedCount, 0)
})

test('命中窗口边界：Great/Ok/Meh/Miss 四档按 |timeOffset| 精确切换，来源单一（odToHitWindows）', () => {
  const beatmap = threeCircleBeatmap()
  const windows = odToHitWindows(5)

  function resultAtOffset(offsetMs: number): number | null {
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(beatmap)
    const first = ruleset.circleStates[0]!
    ruleset.applyInput({ x: first.x, y: first.y, timeMs: first.time + offsetMs })
    return first.result
  }

  assert.equal(resultAtOffset(windows.great), HitResult.Great, '恰好等于 great 半宽，仍算 Great（<=）')
  assert.equal(resultAtOffset(windows.great + 1), HitResult.Ok, '超过 great 半宽 1ms，降到 Ok')
  assert.equal(resultAtOffset(windows.ok), HitResult.Ok)
  assert.equal(resultAtOffset(windows.ok + 1), HitResult.Meh)
  assert.equal(resultAtOffset(windows.meh), HitResult.Meh)
  assert.equal(resultAtOffset(-windows.meh), HitResult.Meh, '负偏移（提前点击）同样按绝对值分档')
})

test('note lock：更早的圆圈仍未判定且未到其开始时间时，点击更晚的圆圈被吃掉（shake），不产生判定', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const [first, second] = ruleset.circleStates

  // 在 first 的开始时间(1000)之前点击 second(1500) 的位置——StartTimeOrderedHitPolicy 应该拒绝。
  ruleset.applyInput({ x: second!.x, y: second!.y, timeMs: 900 })

  assert.equal(first!.judged, false)
  assert.equal(second!.judged, false)
  assert.equal(ruleset.getScoreState().judgedCount, 0)
})

test('note lock：命中更晚的圆圈会回溯强制 miss 所有更早、仍未判定的圆圈', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const [first, second] = ruleset.circleStates

  // 时间已经过了 first 的开始时间，此时点击 second——按官方 HandleHit，first 被强制 miss。
  ruleset.applyInput({ x: second!.x, y: second!.y, timeMs: second!.time })

  assert.equal(second!.judged, true)
  assert.equal(second!.result, HitResult.Great)
  assert.equal(first!.judged, true)
  assert.equal(first!.result, HitResult.Miss)
  assert.equal(ruleset.getScoreState().judgedCount, 2)
  // 顺序对照官方：先给 target(second) 记 Great（连击 0→1），HandleHit 的回溯 miss 在那之后才发生
  // （对 first 强制 Miss，连击 1→0）——这正是玩家体感"点中了却连击立刻断掉"的 note lock 效应，
  // 不是 bug。highestCombo 应该定格在那次短暂的 1。
  assert.equal(ruleset.getScoreState().combo, 0)
  assert.equal(ruleset.getScoreState().highestCombo, 1)
})

test('叠放：位置/时间挨得足够近的圆圈会按官方公式 stackHeight*scale*-6.4 错开，判定读的是错开后的坐标', () => {
  const beatmap = parseBeatmap(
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
200,200,1000,5,0,0:0:0:0:
200,200,1050,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const [earlier, later] = ruleset.circleStates

  const scale = csToScale(beatmap.difficulty.circleSize)
  // 反向扫描：更晚的物件是链起点（stackHeight=0），更早的被堆到高度 1。
  assert.equal(later!.x, 200)
  assert.equal(later!.y, 200)
  const expectedOffset = 1 * scale * -6.4
  assert.ok(Math.abs(earlier!.x - (200 + expectedOffset)) < 1e-9)
  assert.ok(Math.abs(earlier!.y - (200 + expectedOffset)) < 1e-9)
  assert.notEqual(earlier!.x, 200, '确实被堆偏了，不是退化成 0 的空断言')

  // 点击"exposed 出来的坐标"（circleStates[i].x/y，渲染器会读同一份）应该命中——证明判定与渲染
  // 用的是同一个已经加过堆叠偏移的坐标，不是判定另算一份未偏移的原始坐标。
  ruleset.applyInput({ x: earlier!.x, y: earlier!.y, timeMs: earlier!.time })
  assert.equal(earlier!.judged, true)
  assert.equal(earlier!.result, HitResult.Great)
})

test('HP 血量归零后判定继续推进，且 hasFailed 真的置位（21 号票落地失败流程后的行为）', () => {
  const lines: string[] = []
  for (let i = 0; i < 40; i++) lines.push(`${100 + i},100,${1000 + i * 100},1,0,0:0:0:0:`)
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:10
CircleSize:5
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)

  for (const c of ruleset.circleStates) ruleset.advance(c.time + 1000) // 全部越过窗口，自动 miss

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 40)
  assert.equal(ruleset.isComplete(), true)
  // ⚠️ 本条原先断言 `hasFailed === false`，理由是 16 号票在三个 ruleset 里放了
  // `addFailVeto(() => false)`（等价 NoFail）让曳光弹阶段永不失败。**21 号票落地失败流程后
  // 那三行已移除**，血量归零现在会真的失败——所以这里翻过来断言 true，
  // 而"判定继续推进/全部判完"那两条不变（失败闩锁不该冻结已经算出来的判定进度）。
  assert.equal(state.hasFailed, true, '血量归零应该置位失败闩锁')
  assert.equal(state.combo, 0)
})

test('getRecommendedStartTimeMs()：给第一个物件留出完整 preempt，恒 <= 0', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const first = ruleset.circleStates[0]!

  const start = ruleset.getRecommendedStartTimeMs()
  assert.ok(start <= 0)
  assert.equal(start, Math.min(0, first.time - first.preemptMs))
})

test('getRecommendedStartTimeMs()：没有任何物件时返回 0，不抛错', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(
    parseBeatmap(
      `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1
`,
      { onWarning: () => {} },
    ),
  )
  assert.equal(ruleset.getRecommendedStartTimeMs(), 0)
})

test('dispose() 清空内部状态', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(threeCircleBeatmap())
  ruleset.dispose()

  assert.equal(ruleset.circleStates.length, 0)
  assert.equal(ruleset.getScoreState().totalCount, 0)
  assert.equal(ruleset.isComplete(), true, '没有任何物件时视为已完成（0 个可判定物件的谱面见票面追加一节，由开局路径拒绝而非本类判断）')
})

// =================================================================================================
// 17 号票：滑条
// =================================================================================================

/** 一条直线滑条：(100,100)→(300,100)，BPM=120（beatLength=500），SliderMultiplier=1.4，
 *  SliderTickRate=1 ⇒ velocity=0.28px/ms，duration=200/0.28≈714.29ms，tickDistance=140px
 *  ⇒ 恰好 1 个 tick（d=140<length-minDistanceFromEnd=197.2，下一个候选 d=280 超出 length=200）。
 *  没有折返（slides=1）。 */
function singleSliderBeatmap(od = 5, ar = 9, cs = 4) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${cs}
OverallDifficulty:${od}
ApproachRate:${ar}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,2,0,L|300:100,1,200
`,
    { onWarning: () => {} },
  )
}

test('滑条完美演奏：头点中 + 全程跟随 ⇒ 头/tick/尾全部命中，combo/accuracy 与真实模块严格相等', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  assert.equal(slider.nested.length, 2, '本夹具应该恰好是 1 个 tick + 1 个 tail')
  assert.equal(slider.nested[0]!.kind, 'tick')
  assert.equal(slider.nested[1]!.kind, 'tail')

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time })
  assert.equal(slider.head.judged, true)
  assert.equal(slider.head.result, HitResult.Great)

  for (const n of slider.nested) {
    ruleset.applyInput({ kind: 'move', x: n.x, y: n.y, timeMs: n.time })
    ruleset.advance(n.time)
  }

  const tick = slider.nested[0]!
  const tail = slider.nested[1]!
  assert.equal(tick.judged, true)
  assert.equal(tick.result, HitResult.LargeTickHit)
  assert.equal(tail.judged, true)
  assert.equal(tail.result, HitResult.SliderTailHit)

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 3)
  assert.equal(state.totalCount, 3)
  assert.equal(state.combo, 3, 'head/tick/tail 三者都 affectsCombo && isHit')
  assert.equal(state.accuracy, 1)
  assert.equal(ruleset.isComplete(), true)
})

test('滑条：头点中但从未按住跟随 ⇒ tick/尾全部 miss（tail 是 IgnoreMiss，不是 Miss）', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!

  ruleset.applyInput({ kind: 'down', x: slider.head.x, y: slider.head.y, timeMs: slider.head.time })
  ruleset.applyInput({ kind: 'up', x: slider.head.x, y: slider.head.y, timeMs: slider.head.time + 1 }) // 立即松手，此后不再跟踪
  ruleset.advance(slider.endTime + 100)

  const tick = slider.nested[0]!
  const tail = slider.nested[1]!
  assert.equal(tick.result, HitResult.LargeTickMiss)
  assert.equal(tail.result, HitResult.IgnoreMiss, '滑条尾未接住的现代判定是 IgnoreMiss，不计分也不计准确率')
  assert.equal(ruleset.getScoreState().combo, 0, 'LargeTickMiss/IgnoreMiss 都不增加连击（IgnoreMiss 甚至不 affectsCombo）')
  assert.equal(ruleset.isComplete(), true)
})

test('滑条：头未被点击（自动 miss）也不阻止 tick/尾按跟踪状态正常判定——只需要头"已判定"不需要"命中"', () => {
  const od = 5
  const beatmap = singleSliderBeatmap(od)
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!

  // 从头开始就按住并全程跟随，但从不点击头本身——头会在越过 meh 窗口后自动判 Miss。
  const windows = odToHitWindows(od)
  ruleset.applyInput({ kind: 'down', x: slider.head.x, y: slider.head.y, timeMs: slider.head.time - 500 })
  ruleset.advance(slider.head.time + windows.meh + 1) // 刚越过头的命中窗口自动 miss，不越过 tick/tail 的到期时刻
  assert.equal(slider.head.judged, true)
  assert.equal(slider.head.result, HitResult.Miss)

  for (const n of slider.nested) {
    ruleset.applyInput({ kind: 'move', x: n.x, y: n.y, timeMs: n.time })
    ruleset.advance(n.time)
  }

  assert.equal(slider.nested[0]!.result, HitResult.LargeTickHit, '头 miss 不影响 tick 按跟踪状态命中')
  assert.equal(slider.nested[1]!.result, HitResult.SliderTailHit)
})

test('滑条头参与 note lock：滑条头继承 HitCircle 的阻挡语义（=DrawableHitCircle 集合的一员）', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,2,0,L|300:100,1,200
500,100,2500,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const laterCircle = ruleset.circleStates.find((c) => c.sliderRef === null)!

  // 滑条头(1000)还没到、也没判定——此时点击更晚的普通圆圈(2500)应该被 note lock 吃掉。
  ruleset.applyInput({ x: laterCircle.x, y: laterCircle.y, timeMs: 900 })
  assert.equal(slider.head.judged, false)
  assert.equal(laterCircle.judged, false)

  // 时间已经过了滑条头的开始时间，点击更晚的圆圈——滑条头应该被回溯强制 miss（HandleHit）。
  ruleset.applyInput({ x: laterCircle.x, y: laterCircle.y, timeMs: laterCircle.time })
  assert.equal(laterCircle.judged, true)
  assert.equal(laterCircle.result, HitResult.Great)
  assert.equal(slider.head.judged, true)
  assert.equal(slider.head.result, HitResult.Miss)
})

/** 短滑条（长 30px）+ 最大 TickRate(8，`clamp(v,0.5,8)`——谱面写的 10 会被夹到 8，见
 *  `parser.ts`) ⇒ tickDistance=17.5px，恰好产出 1 个 tick，到期时刻只比头晚 ~62.5ms，落在
 *  OD=0 最宽的 meh 窗口(199.5ms)内——专门用来测"迟按头，但按下瞬间已经过了 tick 的到期时刻"
 *  这个批量追认场景。 */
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

test('滑条：晚按头批量追认（PostProcessHeadJudgement）——命中时光标已经跟到了 tick 之后，且全程都在扩大跟随区域内', () => {
  const beatmap = lateHeadSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  const tail = slider.nested[1]!
  const windows = odToHitWindows(0)
  assert.equal(slider.nested.length, 2, '本夹具应该恰好是 1 个 tick + 1 个 tail')

  // 头点晚了（但仍在其 meh 窗口内），点击瞬间已经过了 tick 的到期时刻、但还没到 tail——过程中
  // 经过的 tick 应该被批量追认为命中（PostProcessHeadJudgement：allTicksInRange ⇒ 全部
  // HitForcefully），点击位置就用头本身的坐标（跟随圈半径足够宽，覆盖滑条这么短的位移）。
  const lateClickTime = tick.time + 1
  assert.ok(lateClickTime < tail.time, '这次迟按必须早于 tail 的到期时刻，否则测的就是另一个场景')
  assert.ok(lateClickTime - slider.head.time <= windows.meh, '这次迟按必须仍落在头自己的命中窗口内')
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: lateClickTime })

  assert.equal(slider.head.judged, true)
  assert.notEqual(slider.head.result, HitResult.Miss)
  assert.equal(tick.judged, true, 'PostProcessHeadJudgement 应该在头判定的同一次调用里追认已到期的 tick')
  assert.equal(tick.result, HitResult.LargeTickHit)
  assert.equal(tail.judged, false, 'tail 还没到期，不受批量追认影响，留给 advance() 正常判定')
})

// =================================================================================================
// 17 号票：转盘
// =================================================================================================

function singleSpinnerBeatmap(od = 5) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:${od}
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

/** 用一串 'move' 采样模拟围绕转盘中心匀速转 `turns` 整圈——每步转 `stepDeg` 度，足够小以避免
 *  触发 ±180 的换向裁剪误判成反向。每一步都同时调用一次 `advance()`（模拟真实主循环"每帧
 *  推进一次"），不是攒够全部采样后只 `advance()` 一次——`SpmCalculator` 的窗口平均需要跨越
 *  多个 `advance()` 调用才能积累出两个以上的采样点，单次大批量 `advance()` 只会在窗口里留下
 *  一个点，RPM 会恒为 0（这不是判定 bug，是"RPM 展示值"这个特定读数依赖的输入节奏）。 */
function spinAround(ruleset: OsuRuleset, centerX: number, centerY: number, startMs: number, turns: number, stepMs = 8) {
  const stepDeg = 20 // 每步 20°，360/20=18 步一圈，远小于 180° 的裁剪阈值
  const radius = 50
  const totalSteps = Math.ceil((turns * 360) / stepDeg)
  for (let i = 0; i <= totalSteps; i++) {
    const angleRad = (i * stepDeg * Math.PI) / 180
    const x = centerX + radius * Math.sin(angleRad)
    const y = centerY - radius * Math.cos(angleRad)
    const t = startMs + i * stepMs
    ruleset.applyInput({ kind: i === 0 ? 'down' : 'move', x, y, timeMs: t })
    ruleset.advance(t)
  }
  return startMs + totalSteps * stepMs
}

test('转盘：转够 SpinsRequired 圈 ⇒ Great，RPM 为正数', () => {
  const beatmap = singleSpinnerBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.spinsRequired > 0, '3 秒转盘在 OD=5 下应该有正的 SpinsRequired')

  const lastMs = spinAround(ruleset, spinner.x, spinner.y, spinner.startTime, spinner.spinsRequired + 0.5)
  ruleset.advance(Math.max(lastMs, spinner.endTime) + 10)

  assert.equal(spinner.judged, true)
  assert.equal(spinner.result, HitResult.Great)
  assert.ok(spinner.completedFullSpins >= spinner.spinsRequired)
  assert.ok(spinner.rpm > 0, `rpm 应该是正数，实际 ${spinner.rpm}`)
  assert.equal(ruleset.isComplete(), true)
})

test('转盘：完全不转 ⇒ 结束时判 Miss，所有 tick 都是 IgnoreMiss', () => {
  const beatmap = singleSpinnerBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!

  ruleset.advance(spinner.endTime + 10)

  assert.equal(spinner.judged, true)
  assert.equal(spinner.result, HitResult.Miss)
  assert.equal(spinner.totalRotationDeg, 0)
  for (const t of spinner.ticks) assert.equal(t.result, HitResult.IgnoreMiss)
  assert.equal(ruleset.getScoreState().judgedCount, spinner.ticks.length + 1)
  assert.equal(ruleset.isComplete(), true)
})

test('转盘：转过一部分但不够 SpinsRequired ⇒ 按 Progress 落到 Ok/Meh/Miss 分档，不会是 Great', () => {
  const beatmap = singleSpinnerBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!

  // 只转半圈——远不够 SpinsRequired，Progress 应该很低，落在 Meh 或 Miss。
  const lastMs = spinAround(ruleset, spinner.x, spinner.y, spinner.startTime, 0.5)
  ruleset.advance(Math.max(lastMs, spinner.endTime) + 10)

  assert.notEqual(spinner.result, HitResult.Great)
  assert.ok(spinner.completedFullSpins < spinner.spinsRequired)
})

// 回归（2026-09-12）：转盘的旋转积分下界一度被弄丢过，后果是**转盘开始之前**按住鼠标划一圈
// 就能白拿 360° 与一个 bonus tick。这条测试刻意不走"现场 vs 回放"的对比式断言——那种断言两边
// 同时错就照样绿（当时 976 个单测与 20 条端到端全部没红）。它断的是绝对值：转盘活起来之前，
// 旋转恒为 0、tick 一个都不能判。
test('转盘：开始时刻之前的光标旋转一概不计入（既不攒角度也不判 tick）', () => {
  const beatmap = singleSpinnerBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.startTime > 600, '本测试需要转盘开始前有一段可以乱划的时间')

  // 按住并绕转盘中心整整转一圈，全程落在 startTime 之前。
  const preStart = spinner.startTime - 600
  ruleset.applyInput({ kind: 'down', x: spinner.x + 100, y: spinner.y, timeMs: preStart })
  for (let i = 1; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2
    ruleset.applyInput({ kind: 'move', x: spinner.x + 100 * Math.cos(a), y: spinner.y + 100 * Math.sin(a), timeMs: preStart + i * 15 })
  }
  ruleset.applyInput({ kind: 'up', x: spinner.x + 100, y: spinner.y, timeMs: spinner.startTime - 10 })
  ruleset.advance(spinner.startTime - 1)

  assert.equal(spinner.totalRotationDeg, 0, '转盘开始前的旋转被计入了——积分下界丢了')
  assert.equal(spinner.ticks.filter((t) => t.judged).length, 0, '转盘开始前就判出了 tick')
  assert.equal(ruleset.getScoreState().judgedCount, 0)

  // 而且它不该把"已经转过了"的假象留给正式时段：全程不再动，结束时仍然是 Miss。
  ruleset.advance(spinner.endTime + 10)
  assert.equal(spinner.result, HitResult.Miss)
})

test('dispose() 同时清空滑条与转盘状态', () => {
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

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,2,0,L|300:100,1,200
256,192,3000,12,0,5000,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.ok(ruleset.sliderStates.length > 0)
  assert.ok(ruleset.spinnerStates.length > 0)

  ruleset.dispose()
  assert.equal(ruleset.sliderStates.length, 0)
  assert.equal(ruleset.spinnerStates.length, 0)
  assert.equal(ruleset.circleStates.length, 0)
})

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 1 条）：现场输入路径——`applyInput` 收到的 `timeMs` 可能早于上一次
// `advance()` 的帧时刻（`InputCapture.ts` 的 `correctedTrackTimeMs` 排队延迟回推，见该文件头
// 注释），复现顺序是"先 advance(F)（期间产生被动判定），再 applyInput(t < F)"——修之前这里会在
// `JudgementStack.push()` 里抛出"单调性被违反"，且抛出时 health/score/`circle.judged` 已经被
// 这次输入改动过（`healthProcessor.applyResult`/`scoreProcessor.applyResult` 排在 `push()`
// 之前），状态已经写坏（26b-fix 号票报告 S1）。
// ---------------------------------------------------------------------------------------------

test('现场输入：advance(F) 期间产生被动 miss 之后，applyInput 收到 timeMs < F 不应该抛错（26b-fix S1）', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)

  // 推进到 1500：circle@1000 未被点击，按 OD=5 的 miss 窗口早就过期，这里被动判 Miss，
  // `judgedAtMs` 精确等于这次 `advance()` 的 1500。
  ruleset.advance(1500)
  assert.equal(ruleset.circleStates[0]!.judged, true, '前置条件：circle@1000 已经被动判定')
  assert.equal(ruleset.circleStates[0]!.result, HitResult.Miss)

  // circle@1500 的输入时刻是 1497（< 上一次 advance() 的 1500）——修之前这里会抛出
  // "JudgementStack 单调性被违反"。
  assert.doesNotThrow(() => {
    ruleset.applyInput({ x: 300, y: 100, timeMs: 1497 })
  }, 'S1：现场输入撞单调性检查不应该抛错')

  const circle2 = ruleset.circleStates[1]!
  assert.equal(circle2.judged, true, 'circle@1500 应该被这次输入判定')
  assert.notEqual(circle2.result, null)
  // `timeOffsetMs`（命中窗判定/准确率统计）继续用真实的 -3（不被钳位污染）——1497-1500=-3，
  // 在 OD=5 的 Great 窗口内，应该判 Great，不因为记账时刻被钳到 1500 而算错命中判定本身。
  assert.equal(circle2.result, HitResult.Great, 'timeOffsetMs 必须保持真实值 -3，不受 judgedAtMs 钳位影响')

  // 状态没有被写坏：分数/血量/物件字段与"这两次判定按顺序真的发生过"一致。
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)
  assert.equal(state.combo, 1, 'Miss 打断连击，随后 Great 重新起一个连击')

  // seek 仍然可用（栈没有被抛错留在中间态）：回退到 circle@1000 判定之前应该完全复原。
  const popped = ruleset.seekTo(999)
  assert.equal(popped, 2)
  assert.equal(ruleset.circleStates[0]!.judged, false)
  assert.equal(ruleset.circleStates[1]!.judged, false)
  assert.equal(ruleset.getScoreState().judgedCount, 0)
})

// 26c 号票：S1 只修了一半——`stackTimeMs` 曾经只钳到 `lastAdvanceTimeMs`（"不早于上一帧"），
// 没钳到"上一次真正入栈的判定"，同一个帧间隙里先后到达的两次输入（都晚于上一帧、但互相倒序）
// 仍然会抛错并丢掉第二次输入（opus 核实 a986f71/a1bc6ba 独立复现，见 26c 号票报告）。改用
// `deliveryKeyMs()`（运行时单调不减最大值，见该方法头注释）后不应该再抛。
test('现场输入：同一帧间隙内两次输入的修正时间戳互相倒序（都晚于上一帧）不应该抛错（26c）', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,1,0,0:0:0:0:
300,300,1020,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const seeked = new OsuRuleset()
  seeked.loadBeatmap(beatmap)
  const [a, b] = seeked.circleStates
  seeked.advance(990)
  // 两次按下都晚于上一帧（990），但互相倒序：A@1010 先到，B@1008 后到。
  assert.doesNotThrow(() => {
    seeked.applyInput({ x: a!.x, y: a!.y, timeMs: 1010 })
    seeked.applyInput({ x: b!.x, y: b!.y, timeMs: 1008 })
  }, '同一帧间隙内倒序输入不应该抛错')
  assert.equal(a!.judged, true)
  assert.equal(b!.judged, true, '第二次输入不应该被静默丢掉')
  assert.equal(seeked.getScoreState().judgedCount, 2)
  // 不比较"按原始时间戳顺序送达"的对照实例——note lock（`StartTimeOrderedHitPolicy`）的回溯
  // miss 级联本身就是按**到达顺序**而不是按最终时间戳生效的（先到的 B 会把仍未判定的 A 强制
  // miss 掉，这与 A 先到时两者都命中是两种合法但不同的结果，是官方架构下的真实分支，不是本票
  // 要抹平的差异）——这里只断言"不抛错、不丢输入"，不断言两种到达顺序的最终分数相等。
})

// ---------------------------------------------------------------------------------------------
// 24c 号票：AL/SG 门拦下的按下（`heldOnly`）——仍应计入按住状态，不进入 circle 命中/note lock。
// 官方出处：`KeyBindingContainer.PropagatePressed`（`pinned-framework-2026.629.0:
// osu.Framework/Input/Bindings/KeyBindingContainer.cs:329`）在分发之前就把动作加入
// `pressedActions`；`InputInterceptor.OnPressed`（`pinned-b11b274d:
// osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:111-113`）只挡分发本身（进而挡住 circle 命中），
// 不挡 `pressedActions`——`SliderInputManager.updateTracking`/`DrawableSpinner` 读的正是
// `pressedActions`。滑条 tick 侧的端到端见 `tests/24c-blocked-press-held-state.spec.ts`；这里补
// circle 命中侧与转盘旋转侧的直接单测证据（票面「要建什么」第 2 条允许单测守护转盘，不强制端到端）。
// ---------------------------------------------------------------------------------------------

test('heldOnly 按下：只登记按住状态，不进入 circle 命中——即使坐标/时刻精确命中一个未判定的圆圈', () => {
  const beatmap = threeCircleBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const first = ruleset.circleStates[0]!

  ruleset.applyInput({ x: first.x, y: first.y, timeMs: first.time, heldOnly: true })

  assert.equal(first.judged, false, 'heldOnly 的按下不应该判定这个圆圈——即使坐标/时刻精确命中')
  assert.equal(ruleset.getScoreState().judgedCount, 0)
  assert.equal(ruleset.isCursorDownAt(first.time), true, 'heldOnly 的按下仍然应该打开按住区间')
})

test('转盘：heldOnly 的按下仍然计入按住状态，DrawableSpinner 等价机制（isDownAt）正常累积旋转', () => {
  const beatmap = singleSpinnerBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!

  // 起手用 heldOnly:true 模拟"这次按下被 AL/SG 门拦下"——之后的 'move' 采样与真实光标移动完全
  // 一样（`OsuRuleset.applyInput` 对 'move' 不看 `heldOnly`，只有 'down' 分支需要它）。这里的
  // 起手坐标必须落在下面循环同一参数化的 i=0 点上（角度 0 ⇒ 正上方 `(spinner.x, spinner.y -
  // radius)`），否则起手点与 i=1 之间会跳出一个不属于"匀速转圈"的杂散夹角，把这条测试变成
  // "测夹具算错了"而不是"测 heldOnly"。
  const stepDeg = 20 // 与 spinAround() 同一步长，18 步一圈，远小于 180° 的裁剪阈值
  const radius = 50
  ruleset.applyInput({ kind: 'down', x: spinner.x, y: spinner.y - radius, timeMs: spinner.startTime, heldOnly: true })
  assert.equal(ruleset.isCursorDownAt(spinner.startTime), true, 'heldOnly 的按下仍然应该打开按住区间')

  const totalSteps = Math.ceil(360 / stepDeg)
  let lastMs = spinner.startTime
  for (let i = 1; i <= totalSteps; i++) {
    const angleRad = (i * stepDeg * Math.PI) / 180
    const x = spinner.x + radius * Math.sin(angleRad)
    const y = spinner.y - radius * Math.cos(angleRad)
    lastMs = spinner.startTime + i * 8
    ruleset.applyInput({ kind: 'move', x, y, timeMs: lastMs })
    ruleset.advance(lastMs)
  }
  ruleset.advance(lastMs + 10)

  assert.ok(
    spinner.totalRotationDeg > 300,
    `heldOnly 按下之后转一整圈应该积累接近 360° 的旋转（DrawableSpinner 读 PressedActions，不受拦截影响），实际 ${spinner.totalRotationDeg}`,
  )
})

// advisor 复核指出的缺口：`heldOnly` 特意选择走 `applyInput()`/`recordingPatch`（而不是绕开这两者
// 的独立方法）的唯一理由是"现场与回放必须看到同一份输入序列"（见 `OsuInputEvent.heldOnly` 头
// 注释）——但改之前没有任何一条测试真的录一段含 `heldOnly:true` 的帧再重放比对过，
// `src/replay/liveRecordPlaybackFidelity.test.mts` 现有的两条 osu 用例只喂 autoplay 帧，从不产生
// `heldOnly` 字段。这里手写一段包含"打头 → 全部松开 → 门拦下的按下（heldOnly）→ 滑条身体跟随"的
// 帧序列，走真实的 录制→编解码→回放 全流程，断言两侧 `scoreResultCounts`/`LargeTickHit` 计数
// 逐档相等——只 `import` `../../replay/*.ts` 里已有的导出，不改动那个目录下任何文件（不在本票
// 地盘）。
test('回放保真：heldOnly 帧经录制→编解码→回放，现场与回放的 tick 判定逐档一致', () => {
  const beatmap = singleSliderBeatmap()

  const live = new OsuRuleset()
  live.loadBeatmap(beatmap)
  const slider = live.sliderStates[0]!
  const tick = slider.nested[0]!
  const tail = slider.nested[1]!
  assert.equal(tick.kind, 'tick')
  assert.equal(tail.kind, 'tail')

  // 时间点全部相对夹具自身的物件时刻算，不硬编码具体毫秒数——夹具改了这条测试也不会跟着漂移。
  const headTime = slider.head.time
  const heldOnlyDownMs = headTime + (tick.time - headTime) / 2
  const headUpMs = headTime + Math.min(20, (heldOnlyDownMs - headTime) / 2)

  const scriptFrames: { timeMs: number; action: unknown }[] = [
    { timeMs: headTime, action: { kind: 'down', x: slider.head.x, y: slider.head.y, timeMs: headTime } },
    { timeMs: headUpMs, action: { kind: 'up', x: slider.head.x, y: slider.head.y, timeMs: headUpMs } },
    // 24c 号票场景：全部松开之后，被 AL/SG 门拦下的按下——仍然经过 applyInput()/recordingPatch，
    // 带 heldOnly:true。
    { timeMs: heldOnlyDownMs, action: { kind: 'down', x: tick.x, y: tick.y, timeMs: heldOnlyDownMs, heldOnly: true } },
    { timeMs: tick.time, action: { kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time } },
    { timeMs: tail.time, action: { kind: 'move', x: tail.x, y: tail.y, timeMs: tail.time } },
  ]

  const recorder = createReplayRecorder('osu', [])
  attachRecordingPatch(live, recorder.record, () => true)
  const endMs = tail.time + 300
  new ReplayPlayer(scriptFrames, live.applyInput.bind(live)).advanceTo(live, endMs)
  const liveState = live.getScoreState()

  assert.equal(tick.result, HitResult.LargeTickHit, '前提不成立：现场这一局本身就没有靠 heldOnly 命中 tick，测不出重放保真')

  const replay = recorder.finish()
  assert.equal(replay.frames.length, scriptFrames.length, '录制到的帧数必须与实际喂入的输入次数一致——heldOnly 的那一帧不应该被丢弃')

  const decoded = decodeReplay(encodeReplay(replay))

  const replayed = new OsuRuleset()
  replayed.loadBeatmap(beatmap)
  const patch = attachPlaybackPatch(replayed)
  new ReplayPlayer(decoded.frames, patch.originalApplyInput).advanceTo(replayed, endMs)
  const replayedState = replayed.getScoreState()

  assert.deepEqual(
    [...replayedState.scoreResultCounts.entries()].sort(),
    [...liveState.scoreResultCounts.entries()].sort(),
    'heldOnly 帧经编解码回放之后，每个判定档次的计数必须与现场逐一相等',
  )
  assert.equal(replayed.sliderStates[0]!.nested[0]!.result, HitResult.LargeTickHit, '回放侧的 tick 判定必须与现场一致，不能因为 heldOnly 字段丢失而退化成 miss')
})
