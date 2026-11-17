// `ModeRuleset` 接缝的直接单元测试（node --test，纯逻辑，不碰 DOM/pixi）——16 号票验收条件
// 「测在 ModeRuleset 这条接缝上：加载谱面 / 推进时间 / 施加输入 / 读取成绩状态 / 释放」在这里落地。
// 端到端的真实用户流程（导入→选歌→游玩→判定→结算）另见 tests/gameplay-osu-tracer.spec.ts。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'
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

/** note lock 夹具：first 1000 ms、second 1100 ms，间隔 100 ms 短于 first 的 meh 窗（149.5 ms），点中 second 时 first 仍未判定。 */
const TWO_CIRCLE_NOTE_LOCK_BM = [
  'osu file format v14', '', '[General]', 'Mode: 0', 'StackLeniency: 0.7', '', '[Difficulty]', 'HPDrainRate:5', 'CircleSize:5', 'OverallDifficulty:5', 'ApproachRate:5',
  'SliderMultiplier:1.4', 'SliderTickRate:1', '', '[TimingPoints]', '0,500,4,1,1,100,1,0', '', '[HitObjects]',
  '100,100,1000,1,0,0:0:0:0:', '300,100,1100,1,0,0:0:0:0:', '',
].join(String.fromCharCode(10))

test('note lock：命中更晚的圆圈会回溯强制 miss 所有更早、仍未判定的圆圈', () => {
  // 若两圆间隔超过 first 的 meh 窗（如 threeCircleBeatmap 的 500 ms），first 在按下之前就已被动判 Miss（规范时刻早于按下），
  // 回溯强制 miss 不会发生；那条路径由 replayFailGate 的 "输入先于 advance" 用例覆盖。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(TWO_CIRCLE_NOTE_LOCK_BM, { onWarning: () => {} }))
  const [first, second] = ruleset.circleStates

  // 点击 second 时 first 仍未判定——按官方 HandleHit，first 被强制 miss。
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

// 51 R1（P1-38）：连击组末端奖励血量，官方 `OsuHealthProcessor.cs:23-69`。连击组的最后一个物件（下一个物件开新连击，
// `OsuHitObject.UpdateComboInformation` :196-204；谱面最后一个物件不是）命中时，在本档血量之外再加
// 全程无瑕 +0.07 / 出过 Ok 或 LargeTickMiss +0.05 / 出过 Meh 或 Miss +0.03；新连击的物件先把这一档重置为无瑕。
// HP 5：Miss −0.125，Great +0.03（`OsuHealthProcessor.cs:87-88,115-116`）。
function healthDeltaOfHit(ruleset: OsuRuleset, x: number, y: number, timeMs: number): number {
  ruleset.advance(timeMs)
  const before = ruleset.getScoreState().health
  ruleset.applyInput({ x, y, timeMs })
  return ruleset.getScoreState().health - before
}

test('连击组末端奖励血量：组内出过 Miss ⇒ 末端 Great 再加 0.03；全 Great 的组 ⇒ 末端再加 0.07；谱面最后一个物件不加', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
100,100,1000,5,0,0:0:0:0:
200,100,1300,1,0,0:0:0:0:
300,100,1600,1,0,0:0:0:0:
100,300,2000,5,0,0:0:0:0:
300,300,2400,5,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  // 前两个物件不点，被动 Miss，把血量压到 1 以下，后面的增量不会被 1 截掉。
  const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}：期望 ${expected}，实际 ${actual}`)
  near(healthDeltaOfHit(ruleset, 300, 100, 1600), 0.03 + 0.03, '第一组末端（组内两个 Miss）')
  near(healthDeltaOfHit(ruleset, 100, 300, 2000), 0.03 + 0.07, '第二组（只有一个 Great）末端')
  near(healthDeltaOfHit(ruleset, 300, 300, 2400), 0.03, '谱面最后一个物件不是 LastInCombo')
})

/** 两个 Miss 压血量，接一条 30 px 的短滑条（没有 tick，只有尾，`L|330:100,1,30`），再接一个圆。
 *  `sliderType` 2 = 滑条、6 = 滑条 + 新连击；`lastType` 5 = 新连击（滑条因此是 LastInCombo）、1 = 不开新连击。 */
function comboEndSliderBeatmap(sliderType: 2 | 6, lastType: 1 | 5, od = 5) {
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

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,100,1000,5,0,0:0:0:0:
200,100,1300,1,0,0:0:0:0:
300,100,1600,${sliderType},0,L|330:100,1,30
100,300,2400,${lastType},0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

test('连击组末端奖励血量：滑条收尾的组由滑条自己的判定发奖励（官方 OsuIgnoreJudgement，任一嵌套物件命中即 IgnoreHit）——尾没接住、头点中也照发', () => {
  // 同样的输入喂给两张只差末尾圆圈新连击位的谱面：掉血拟合不含奖励（IsSimulating），两边掉血相同，血量差就是奖励。
  // 组内两个 Miss ⇒ None ⇒ +0.03（`OsuHealthProcessor.cs:61-62`）。尾没接住只把这一档降到 Good，None 不变。
  const play = (lastType: 1 | 5): number => {
    const r = new OsuRuleset()
    r.loadBeatmap(comboEndSliderBeatmap(2, lastType))
    r.advance(1599)
    r.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 1600 })
    r.applyInput({ kind: 'up', x: 300, y: 100, timeMs: 1601 })
    r.advance(2000)
    assert.equal(r.sliderStates[0]!.head.result, HitResult.Great)
    assert.equal(r.sliderStates[0]!.nested[0]!.result, HitResult.IgnoreMiss, '前提：尾没接住')
    return r.getScoreState().health
  }
  const diff = play(5) - play(1)
  assert.ok(Math.abs(diff - 0.03) < 1e-9, `滑条是 LastInCombo 时多 0.03，实际 ${diff}`)
})

test('连击组末端奖励血量：开新连击的滑条在滑条自己的判定（滑条结束）才重置这一档，头 Meh 不影响奖励 +0.07', () => {
  // OD 0：meh 窗 199.5 ms。1750 点头（迟 150 ms ⇒ Meh），尾（1600 + 30/0.28 − 36 ≈ 1671）已到期，在同一次输入里批量追认命中。
  // 头 Meh +0.002（档降到 None），尾 +0.02，滑条判定：NewCombo ⇒ 重置为无瑕，LastInCombo ⇒ +0.07。
  const r = new OsuRuleset()
  r.loadBeatmap(comboEndSliderBeatmap(6, 5, 0))
  r.advance(1750)
  const before = r.getScoreState().health
  r.applyInput({ x: 300, y: 100, timeMs: 1750 })
  const slider = r.sliderStates[0]!
  assert.equal(slider.head.result, HitResult.Meh)
  assert.equal(slider.nested[0]!.result, HitResult.SliderTailHit)
  const delta = r.getScoreState().health - before
  assert.ok(Math.abs(delta - (0.002 + 0.02 + 0.07)) < 1e-9, `期望 0.092，实际 ${delta}`)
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

// 51 R1（P1-37）：跟随区的迟滞，官方 `SliderInputManager.cs:75` `updateTracking(IsMouseInFollowArea(Tracking))`
// 与 `getFollowRadius(expanded)`（:202-210）——没在追踪时要进 1× 球半径才开始追踪，追踪中才放宽到 2.4×（FOLLOW_AREA）。
// singleSliderBeatmap：CS 4 ⇒ 球半径 64 × 0.57 × 1.00041 ≈ 36.5 px，跟随区 ≈ 87.6 px；球 (100,100)→(300,100)，0.28 px/ms。
// 光标始终在球正下方 60 px（1× 之外、2.4× 之内）。
const BALL_OFFSET_PX = 60

function followBallWithOffset(ruleset: OsuRuleset, fromMs: number, toMs: number, offsetX: number, offsetY: number, stepMs = 16): void {
  for (let t = fromMs; t <= toMs; t += stepMs) {
    const ballX = 100 + 0.28 * Math.min(Math.max(t - 1000, 0), 200 / 0.28)
    ruleset.applyInput({ kind: 'move', x: ballX + offsetX, y: 100 + offsetY, timeMs: t })
    ruleset.advance(t)
  }
}

test('滑条跟随迟滞：没在追踪时光标停在 1× 球半径外（2.4× 内）⇒ 不开始追踪，tick miss、尾 IgnoreMiss', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(singleSliderBeatmap())
  const slider = ruleset.sliderStates[0]!
  // 滑条开始前就按住，按在头外（不点头，头会被动 miss）；之后一直跟在球下方 60 px。
  ruleset.applyInput({ kind: 'down', x: 100, y: 100 + BALL_OFFSET_PX, timeMs: 900 })
  followBallWithOffset(ruleset, 900, slider.endTime + 100, 0, BALL_OFFSET_PX)

  assert.equal(slider.head.result, HitResult.Miss)
  assert.equal(slider.nested[0]!.result, HitResult.LargeTickMiss, '从未进过 1× 球半径，官方不会开始追踪')
  assert.equal(slider.nested[1]!.result, HitResult.IgnoreMiss)
  assert.deepEqual(slider.trackingTransitions, [])
})

test('滑条跟随迟滞：进过 1× 球半径开始追踪之后，退到 1× 外、2.4× 内仍然追踪，tick 与尾命中', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(singleSliderBeatmap())
  const slider = ruleset.sliderStates[0]!
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  followBallWithOffset(ruleset, 1000, 1100, 0, 0)
  followBallWithOffset(ruleset, 1116, slider.endTime + 100, 0, BALL_OFFSET_PX)

  assert.equal(slider.nested[0]!.result, HitResult.LargeTickHit)
  assert.equal(slider.nested[1]!.result, HitResult.SliderTailHit)
  assert.deepEqual(slider.trackingTransitions[0], { timeMs: 1000, tracking: true })
})

test('滑条跟随迟滞：晚按头时光标在 1× 外、2.4× 内且没有到期的 tick ⇒ 打头那一刻就进入追踪（SliderInputManager.cs:139），之后 2.4× 内跟住 tick 命中', () => {
  // OD 0 ⇒ meh 窗 199.5 ms。1180 点在头 (100,100) 上：球已走到 x = 100 + 0.28 × 180 = 150.4，离光标 50.4 px。
  // tick 在 1500，尚未到期 ⇒ allTicksInRange 为真 ⇒ updateTracking(true)。之后光标一直落后球 50.4 px。
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(singleSliderBeatmap(0))
  const slider = ruleset.sliderStates[0]!
  for (let t = 900; t <= 1164; t += 16) {
    ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: t })
    ruleset.advance(t)
  }
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1180 })
  assert.equal(slider.head.result, HitResult.Meh)
  assert.deepEqual(slider.trackingTransitions, [{ timeMs: 1180, tracking: true }])
  followBallWithOffset(ruleset, 1180, slider.endTime + 100, -50.4, 0)

  assert.equal(slider.nested[0]!.result, HitResult.LargeTickHit)
  assert.equal(slider.nested[1]!.result, HitResult.SliderTailHit)
})

// 54：滑条出现以后（StartTime − TimePreempt 起，`DrawableOsuHitObject.cs:124` 的 InitialLifetimeOffset）就每帧更新跟随态。
// 官方 `SliderInputManager.Update`（`:72-76`）每帧 `updateTracking(IsMouseInFollowArea(Tracking))`；`IsMouseInFollowArea` 把跟随进度夹到
// [0, 1]（`:191`），开始之前跟随点就是头；`Tracking` 的条件（`:263-270`）里没有开始时刻门。所以开始前按住、光标在头上 ⇒ 开始前就在追踪，
// 到开始时刻按 2.4× 的扩展半径判。singleSliderBeatmap：AR 9 ⇒ 出现于 1000 − 600 = 400；球半径约 36.5 px，扩展半径约 87.6 px。
const PRE_START_OFFSET_PX = 1.5 * 64 * csToScale(4)

test('54：开始前 100 ms 在头上按住左键 ⇒ 开始前跟随态就为真；之后移到离头 1.5 倍半径处，到开始时刻仍在追踪（扩展半径）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(singleSliderBeatmap())
  const slider = ruleset.sliderStates[0]!
  assert.ok(PRE_START_OFFSET_PX > slider.radius && PRE_START_OFFSET_PX < slider.followRadius, '前提：1.5 倍半径在 1× 之外、2.4× 之内')
  ruleset.applyInput({ kind: 'down', action: 'primary', x: 100, y: 100, timeMs: 900 })
  ruleset.advance(900)
  assert.equal(slider.tracking, true, 'S − 100：光标在头上、左键按着 ⇒ 已在追踪')
  ruleset.applyInput({ kind: 'move', x: 100, y: 100 + PRE_START_OFFSET_PX, timeMs: 950 })
  ruleset.advance(950)
  assert.equal(slider.tracking, true, 'S − 50：离头 1.5 倍半径，追踪中按扩展半径判，仍在追踪')
  ruleset.advance(1000)
  assert.equal(slider.tracking, true, 'S：仍在追踪')
  assert.deepEqual(slider.trackingTransitions, [{ timeMs: 900, tracking: true }])
})

test('54 对照：开始前没有追踪 ⇒ 同样停在离头 1.5 倍半径处，开始时刻按 1× 半径判，不在追踪', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(singleSliderBeatmap())
  const slider = ruleset.sliderStates[0]!
  ruleset.applyInput({ kind: 'move', x: 100, y: 100 + PRE_START_OFFSET_PX, timeMs: 900 })
  ruleset.advance(900)
  ruleset.applyInput({ kind: 'down', action: 'primary', x: 100, y: 100 + PRE_START_OFFSET_PX, timeMs: 1000 })
  ruleset.advance(1000)
  assert.equal(slider.tracking, false)
  assert.deepEqual(slider.trackingTransitions, [])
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

test('转盘：转够 SpinsRequired 圈 ⇒ Great；转动末帧 RPM 约 416.67；判定时刻停转超过 595 ms 后 RPM 归 0', () => {
  const beatmap = singleSpinnerBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.spinsRequired > 0, '3 秒转盘在 OD=5 下应该有正的 SpinsRequired')

  const lastMs = spinAround(ruleset, spinner.x, spinner.y, spinner.startTime, spinner.spinsRequired + 0.5)
  // 17b S1 裁定 1g（官方 SpinnerSpmCalculator 破坏性出队）：spinsRequired=5，最后一步 lastMs=1792（99 步，每步 20°/8 ms，匀速 2.5°/ms）。
  // 该步的窗口：队首 1000 ms 等记录超过 595 ms 被逐条出队，最后出队的是 1192 ms（1792−1192=600>595），record=1192，
  // Δrot=1500°、Δt=600 ms ⇒ 1500/600·1000·60/360 = 416.67。转动期间是这个值（匀速，与窗口长度无关）。
  assert.ok(Math.abs(spinner.rpm - 416.6667) < 1e-3, `转动最后一帧的 rpm 应为 416.67，实际 ${spinner.rpm}`)
  ruleset.advance(Math.max(lastMs, spinner.endTime) + 10)

  assert.equal(spinner.judged, true)
  assert.equal(spinner.result, HitResult.Great)
  assert.ok(spinner.completedFullSpins >= spinner.spinsRequired)
  // 17b S1：判定推进到 3000（endTime）时，队列里剩下的记录（1200–1792）全部超过 595 ms 被出队，最后出队的 1792 ms 那条
  // 与当前累积旋转相同（Δrot=0），rpm 归 0。
  assert.equal(spinner.rpm, 0, `停转超过窗口后 rpm 应为 0，实际 ${spinner.rpm}`)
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
  new ReplayPlayer(scriptFrames, (action) => live.applyInput(action as OsuInputEvent)).advanceTo(live, endMs)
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

// ---------------------------------------------------------------------------------------------
// 24e 号票：滑条头「打头键」规则——官方 `SliderInputManager.cs:231-247`（`timeToAcceptAnyKeyAfter`
// 的赋值/清空）、`:276-290`（`getInitialHitAction`/`isValidTrackingAction`）：头判定时若另一个键
// 已经按着，跟踪只认打头的那个键，直到另一个键从头判定那一刻起第一次变成未按住为止，之后才接受
// 任意键。这里用 `applyInput` 直接构造场景（真实键盘的端到端见
// `tests/24e-slider-head-key-rule.spec.ts`），断言用绝对值（`HitResult.LargeTickMiss`/
// `LargeTickHit`），不是相对比较。
// ---------------------------------------------------------------------------------------------

test('滑条头限定键：头判定时另一键已按着且从未松开 ⇒ 只认打头键，打头键松开后 tick 应 miss', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  assert.ok(tick.time - slider.head.time > 100, '前提不成立：夹具的头到 tick 间隔太短，测不出这条规则')

  // "另一键从滑条开始前就按着"——坐标随便给（不落在任何圆圈半径内，这次按下本身不触发判定）。
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: slider.head.time - 50, action: 'secondary' })
  // 打头：primary 精确命中。
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'primary' })
  assert.equal(slider.head.judged, true)
  assert.equal(slider.headHitAction, 'primary', '前提不成立：头没有被记成 primary 命中')

  // primary 单独松开（secondary 仍按着，从未松开过）——用新的 'actionUp'，不是合并 'up'
  // （合并 'up' 表示"全部动作都松开"，这里只有一个动作松开，语义不同，见 CursorTrack.recordUp
  // 与 recordActionUp 的区别）。
  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: slider.head.time + 50 })
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(tick.judged, true)
  assert.equal(
    tick.result,
    HitResult.LargeTickMiss,
    'secondary 从头判定起从未松开过，规则仍限定 primary；primary 已经松开 ⇒ 没有有效跟踪键 ⇒ 应该 miss（官方行为，非本仓 24e 之前的合并判据）',
  )
})

test('滑条头限定键：另一键在头判定之后有过一次完整的松开/重按 ⇒ 解锁，任意键都算', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  const releaseAt = slider.head.time + 100
  const rePressAt = slider.head.time + 120
  assert.ok(tick.time - rePressAt > 50, '前提不成立：夹具的头到 tick 间隔太短，测不出这条规则')

  ruleset.applyInput({ x: -1000, y: -1000, timeMs: slider.head.time - 50, action: 'secondary' })
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'primary' })
  assert.equal(slider.headHitAction, 'primary')
  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: slider.head.time + 50 })

  // secondary 也松开、再重新按下——制造"从头判定起，另一个键至少变成过一次未按住"的窗口。
  ruleset.applyInput({ kind: 'actionUp', action: 'secondary', x: 0, y: 0, timeMs: releaseAt })
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: rePressAt, action: 'secondary' })
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(tick.judged, true)
  assert.equal(
    tick.result,
    HitResult.LargeTickHit,
    'secondary 曾经完整松开过一次 ⇒ 规则解锁为任意键；secondary 在 tick 时刻正按着 ⇒ 应该 hit',
  )
})

// 168 号票：滑条头键「接管」与「断开」的正反两组。官方规则逐条对照 `SliderInputManager.cs`（pinned-b11b274d）：
//   :231-232 `headCircleHitAction == null` 时 `timeToAcceptAnyKeyAfter = null`；
//   :234-241 头已命中且尚未解锁时，另一个键上一帧没按着 ⇒ `timeToAcceptAnyKeyAfter = Time.Current`（立刻解锁）；
//   :281-290 `isValidTrackingAction`：解锁之后任意左右键都算；
//   :258-261 `Tracking = 位置有效 && 存在有效按键`——没有任何有效键按着就断。
// 这两条测的是「头判定时另一个键没按着」的情形（立刻解锁），与上面「另一键一直按着」的锁定情形互补。
// 夹具：头 1000、tick 1500，所以 tick 判定时刻前后都可以安排按键变化。

test('滑条头键接管：Z 打头、X 在滑条中途按下、Z 随后松开、X 一直按到 tick ⇒ 跟随不断，tick 命中 (SliderInputManager.cs:234-241,281-290)', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  assert.ok(tick.time - slider.head.time > 300, '前提不成立：夹具的头到 tick 间隔太短')

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'primary' })
  assert.equal(slider.headHitAction, 'primary')
  // 另一键在头判定时没按着 ⇒ 立刻解锁（:236-240），之后任意键都算有效跟踪。
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time + 100, action: 'secondary' })
  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: slider.head.time + 200 })
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(tick.judged, true)
  assert.equal(tick.result, HitResult.LargeTickHit, '头键已松开但 secondary 一直按着，且头判定时 secondary 没按着 ⇒ 已解锁 ⇒ 跟随不断')
  assert.equal(slider.tracking, true)
})

test('滑条头键断开：Z 打头后松开，空档里没有任何键，X 在 tick 之后才按下 ⇒ 跟随断，tick miss (SliderInputManager.cs:258-261)', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  assert.ok(tick.time - slider.head.time > 300, '前提不成立：夹具的头到 tick 间隔太短')

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'primary' })
  assert.equal(slider.headHitAction, 'primary')
  // 真实输入流里「最后一个键松开」发的是合并 'up'（`InputCapture`、autoplay 的 toInputEvents 都如此）。
  ruleset.applyInput({ kind: 'up', x: slider.head.x, y: slider.head.y, timeMs: slider.head.time + 100 })
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(tick.judged, true)
  assert.equal(tick.result, HitResult.LargeTickMiss, '头键先松开、另一个键还没按下 ⇒ tick 时刻没有有效按键 ⇒ miss')
  assert.equal(slider.tracking, false)

  // 之后才按下 X：跟随恢复，但已 miss 的 tick 不会追回。
  ruleset.applyInput({ x: tick.x, y: tick.y, timeMs: tick.time + 30, action: 'secondary' })
  assert.equal(tick.result, HitResult.LargeTickMiss, '迟到的按键不能追回已判 miss 的 tick')
})

test('滑条头限定键：seek 回退撤销头判定后重新命中 ⇒ headHitAction/headHitTimeMs 正确随撤销清空、随重判重设', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'primary' })
  assert.equal(slider.headHitAction, 'primary')

  ruleset.seekTo(slider.head.time - 10) // 回退到头判定之前
  assert.equal(slider.head.judged, false, '前提不成立：seek 回退没有撤销头判定')
  assert.equal(slider.headHitAction, null, 'seek 回退应该一并清空 headHitAction')
  assert.equal(slider.headHitTimeMs, null, 'seek 回退应该一并清空 headHitTimeMs')

  // 重新推进，这次换 secondary 命中。
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'secondary' })
  assert.equal(slider.headHitAction, 'secondary', 'seek 回退之后重新判定，应该按这次真实输入重设，不是保留回退前的旧值')
})

test('旧回放兼容：down 帧不带 action 字段 ⇒ headHitAction 恒不设，退化成合并判据（24e 之前的行为不变）', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!

  // 模拟一份 24e 之前录制的回放帧——'down'/'up' 都不带 `action` 字段（24e 之前的 `OsuInputEvent`
  // 形状），只喂合并区间。
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: slider.head.time - 50 }) // 另一路"键"按着，不带 action
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time }) // 打头，不带 action
  assert.equal(slider.head.judged, true)
  assert.equal(slider.headHitAction, null, '旧回放没有 action 字段，headHitAction 应该恒不设')

  ruleset.applyInput({ kind: 'up', x: -1000, y: -1000, timeMs: slider.head.time + 50 }) // 合并 up：全部松开
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: slider.head.time + 60 }) // 立刻重新按下
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(
    tick.result,
    HitResult.LargeTickHit,
    '没有 action 信息时应该退化成合并判据（任意键持续按着就算），与 24e 之前的行为完全一致——旧回放重放结果不应该改变',
  )
})

/** 头 1000ms、两个 tick（1100/1200ms）、尾 1300ms——`.tmp/24e-check-twotick.mjs` 实跑
 *  `buildSliderModel` 核对过（`SliderMultiplier=0.4`/`SliderTickRate=1`/`beatLength=100`/
 *  长度 120px），不是手推。两个 tick 的间距足够放一次"晚按头，批量追认第一个 tick、第二个 tick
 *  走正常判定路径"的场景（advisor 复核指出的缺口：`postProcessHeadJudgement` 的批量追认只看
 *  位置不看按键，是否会跟"打头键"限定逻辑打架，此前零覆盖）。 */
function lateHeadTwoTickSliderBeatmap() {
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
SliderMultiplier:0.4
SliderTickRate:1

[TimingPoints]
0,100,4,2,0,50,1,0

[HitObjects]
100,100,1000,2,0,L|220:100,1,120
`,
    { onWarning: () => {} },
  )
}

test('滑条头限定键 × 晚按头批量追认：批量追认的 tick 只看位置不看按键，紧接着走正常判定路径的下一个 tick 仍受限定键约束', () => {
  const beatmap = lateHeadTwoTickSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick1 = slider.nested[0]!
  const tick2 = slider.nested[1]!
  assert.equal(slider.nested.length, 3, '前提不成立：本夹具应该是 2 个 tick + 1 个 tail')
  assert.equal(tick1.time, 1100)
  assert.equal(tick2.time, 1200)

  const lateClickTime = 1120 // 晚按头：已经过了 tick1（1100）的到期时刻，但还没到 tick2（1200）
  assert.ok(lateClickTime > tick1.time && lateClickTime < tick2.time, '前提不成立：迟按时刻必须夹在两个 tick 之间')

  // "另一键从滑条开始前就按着"——真实点击（头判定）时刻 1120 它仍然按着，不是名义时刻 1000。
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: 900, action: 'secondary' })
  // 晚按头：primary 精确落在头坐标，触发 PostProcessHeadJudgement 批量追认。
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: lateClickTime, action: 'primary' })
  assert.equal(slider.head.judged, true)
  assert.notEqual(slider.head.result, HitResult.Miss, '前提不成立：头判成了 Miss，测不出批量追认')
  assert.equal(slider.headHitAction, 'primary')
  assert.equal(slider.headHitTimeMs, lateClickTime, 'headHitTimeMs 应该是真实点击时刻，不是滑条头的名义时刻')

  // tick1 应该被批量追认为命中——`postProcessHeadJudgement` 只看点击位置是否覆盖它，不看是哪个
  // 键触发的（官方 `PostProcessHeadJudgement` 同构，见 `OsuRuleset.ts`"打头键"设计段落）。
  assert.equal(tick1.judged, true, 'tick1 应该被批量追认判定')
  assert.equal(tick1.result, HitResult.LargeTickHit)

  // primary 单独松开——secondary 仍按着，从头判定那一刻（1120）起从未松开过 ⇒ 规则仍限定 primary。
  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: lateClickTime + 10 })

  // tick2（1200）晚于头判定时刻（1120），不在批量追认范围内，走 advanceSlider 的正常判定路径——
  // 这条才是真正被"打头键"限定逻辑接管的路径。
  ruleset.applyInput({ kind: 'move', x: tick2.x, y: tick2.y, timeMs: tick2.time })
  ruleset.advance(tick2.time)
  assert.equal(tick2.judged, true)
  assert.equal(
    tick2.result,
    HitResult.LargeTickMiss,
    'tick2 不在批量追认范围内，走正常判定路径；secondary 从头判定起从未松开过，规则仍限定 primary，primary 已经松开 ⇒ 应该 miss',
  )
})

// ---------------------------------------------------------------------------------------------
// 24e 号票修复轮 2：headHitAction 的记录时机——核实方 opus 核实 `.tmp/24e-verify-r1.md` 的 E3
// 探针在单测层面的等价物 + seek 差异化用例（advisor 复核指出：round 1 那种"记录直接绑在
// judgeCircle 的 undo 闭包上"的方案，在"记录"与"判定"脱钩之后会让"seek 到 T 再续播"与"从头播到
// T"分叉——这条测试专门证伪这一点，不能只测"平铺不 seek"的版本）。
// ---------------------------------------------------------------------------------------------

test('E3：头存活期内超出 miss 窗的悬停按下（None，未判定）也要记 headHitAction——与判定结果无关（官方 HitAction ??= e.Action 在 Hit() 之后无条件执行）', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!
  const preemptMs = slider.head.preemptMs
  assert.ok(preemptMs > 550, '前提不成立：preempt 不够长，下面的早按会落在头存活期之前')

  const hoverAt = slider.head.time - 550 // 偏移 -550，超出 400ms miss 窗 ⇒ None，但仍在头存活期内（preempt=600）
  const otherActionAt = slider.head.time - 300 // 晚于 hoverAt，早于真实命中——这个动作全程不碰头
  const realHitAt = slider.head.time // 真正命中：同一个键（primary）
  const releaseAt = slider.head.time + 50

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: hoverAt, action: 'primary' })
  assert.equal(slider.head.judged, false, '前提不成立：偏移 -550 应该是 None（超出 miss 窗），不该产生判定')
  assert.equal(slider.headHitAction, 'primary', 'round 1 的缺陷：只在 judgeCircle 里设，这次不产生判定的悬停按下会被漏记')
  assert.equal(slider.headHitTimeMs, hoverAt, 'headHitTimeMs 应该是这次悬停按下的真实时刻，不是之后真正命中的时刻')

  ruleset.applyInput({ x: -1000, y: -1000, timeMs: otherActionAt, action: 'secondary' }) // 头外按住，从未松开
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: realHitAt, action: 'primary' })
  assert.equal(slider.head.judged, true)
  assert.equal(slider.head.result, HitResult.Great)
  assert.equal(slider.headHitAction, 'primary', '首次生效不覆盖——真正命中不应该改写 hoverAt 时已经记好的值')
  assert.equal(slider.headHitTimeMs, hoverAt, '同上：headHitTimeMs 应该仍然是 hoverAt，不是 realHitAt')

  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: releaseAt })
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(tick.judged, true)
  assert.equal(
    tick.result,
    HitResult.LargeTickHit,
    'secondary 在 headHitTimeMs（hoverAt）那一刻还没按下 ⇒ 官方语义"另一个键当时不在按下集合里"⇒ 立即解锁，' +
      'tick 时刻任意键都算，secondary 全程按着 ⇒ 应该 hit。若 headHitTimeMs 错记成 realHitAt，' +
      'secondary 那时已经按下且从未松开 ⇒ 会被误判限定，tick 变成 miss（这正是核实方 E3 在 24e round 1 上 5/5 复现的缺陷）。',
  )
})

test('E3 + seek：seekTo 回退到"悬停按下之后、其余输入之前"再续播，结果必须与不 seek 完全相同——记录不能靠 judgeCircle 的 undo 撤销来维护', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested[0]!

  const hoverAt = slider.head.time - 550
  const otherActionAt = slider.head.time - 300
  const seekTargetMs = slider.head.time - 400 // 夹在 hoverAt 与 otherActionAt 之间
  const realHitAt = slider.head.time
  const releaseAt = slider.head.time + 50
  assert.ok(hoverAt < seekTargetMs && seekTargetMs < otherActionAt, '前提不成立：seek 目标点应该正好夹在两次输入之间')

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: hoverAt, action: 'primary' })
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: otherActionAt, action: 'secondary' })
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: realHitAt, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: releaseAt })
  assert.equal(slider.head.judged, true, '前提：这次真实命中应该已经产生判定（下面 seek 要撤销的正是它）')

  // 回退到 hoverAt 与 otherActionAt 之间——这一刻悬停按下（hoverAt）已经"发生过"（<= targetMs），
  // 而真实命中（realHitAt）与它产生的判定都晚于 targetMs，应该被撤销。round 1 式的方案（记录直接
  // 绑在头判定的 undo 闭包上）会把 headHitAction 连同头判定一起清空——但 hoverAt 这次记录本身
  // 并不该被撤销（它 <= targetMs，从"只播放到 targetMs"的角度看已经合法发生），这正是本测试要
  // 证伪的分叉点。
  ruleset.seekTo(seekTargetMs)
  assert.equal(slider.head.judged, false, '前提：seek 应该撤销真实命中产生的判定')
  assert.equal(
    slider.headHitAction,
    'primary',
    'seek 回退不应该清空 hoverAt 那次悬停按下的记录——它发生在 targetMs 之前，从"只播放到 targetMs"的角度看合法存在',
  )
  assert.equal(slider.headHitTimeMs, hoverAt)

  // 续播：重新喂入 targetMs 之后的输入（与 seek 之前完全相同的时刻与内容——真实场景里这是
  // "回退后从原样继续播放"，不是"回退后走一条不同的分支"）。
  ruleset.applyInput({ x: -1000, y: -1000, timeMs: otherActionAt, action: 'secondary' })
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: realHitAt, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: releaseAt })
  ruleset.applyInput({ kind: 'move', x: tick.x, y: tick.y, timeMs: tick.time })
  ruleset.advance(tick.time)

  assert.equal(
    tick.result,
    HitResult.LargeTickHit,
    'seek 到 T 再续播回同样的输入，结果必须与从头不间断播放完全相同（seekProperty 那类不变量）——' +
      '如果 headHitTimeMs 被 seek 错误地清空、又被续播里的 realHitAt 重新设定，这里会变成 miss',
  )
})

test('heldOnly 按下悬停在未判定的头上不应该记 headHitAction（官方拦截器挡在 OnPressed 之前，24c 已核）', () => {
  const beatmap = singleSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time - 50, action: 'secondary', heldOnly: true })
  assert.equal(slider.head.judged, false)
  assert.equal(slider.headHitAction, null, 'heldOnly 的按下不应该记 headHitAction，即使坐标/时刻精确悬停在未判定的头上')
  assert.equal(slider.headHitPresses.length, 0)

  // 紧接着一次正常（非 heldOnly）按下应该能正常记录——确认上面为空不是因为记录逻辑整体失效。
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time, action: 'primary' })
  assert.equal(slider.head.judged, true)
  assert.equal(slider.headHitAction, 'primary')
})

/** 圆圈 A（远离滑条头的位置）晚于滑条头名义时刻更早，滑条头 B 紧随其后——两者时间差刚好能放下
 *  "在 A 判定之前按滑条头位置，被 note lock 挡住"这个场景。 */
function circleThenSliderBeatmap(ar = 9) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:${ar}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
50,50,1000,1,0,0:0:0:0:
300,300,1300,2,0,L|400:300,1,120
`,
    { onWarning: () => {} },
  )
}

test('note lock 挡住的按下也要记 headHitAction——官方 Hit() 先跑、note lock 让 CheckForResult 不产生判定是之后的事', () => {
  const beatmap = circleThenSliderBeatmap()
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const circleA = ruleset.circleStates[0]!
  const slider = ruleset.sliderStates[0]!
  assert.equal(slider.head, ruleset.circleStates[1], '前提不成立：夹具顺序应该是圆圈 A 在前、滑条头在后')
  assert.ok(circleA.time < slider.head.time, '前提不成立：note lock 需要 A 的时刻早于滑条头')

  const noteLockPressAt = circleA.time - 50 // 早于 A 自己的时刻——落在滑条头位置上的按下会被 note lock（shake）挡住
  assert.ok(
    noteLockPressAt >= slider.head.time - slider.head.preemptMs,
    '前提不成立：这次按下应该仍在滑条头的存活期内，否则测的不是 note lock 这条路径',
  )

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: noteLockPressAt, action: 'secondary' })
  assert.equal(circleA.judged, false)
  assert.equal(slider.head.judged, false, '前提不成立：note lock 应该挡住这次按下，不产生判定')
  assert.equal(slider.headHitAction, 'secondary', 'note lock 拦下的按下也应该记 headHitAction——官方同一行为（先 Hit() 再 HitAction ??=，与是否产生判定无关）')
  assert.equal(slider.headHitTimeMs, noteLockPressAt)
})
