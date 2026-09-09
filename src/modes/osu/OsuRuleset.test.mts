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

test('HP 血量归零不冻结分数（NoFail 等价否决，真正失败流程属于 21 号票）：长串 miss 后 hasFailed 仍为 false 且判定继续推进', () => {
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
  assert.equal(state.hasFailed, false, 'addFailVeto 应该挡掉真正的失败闩锁')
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
