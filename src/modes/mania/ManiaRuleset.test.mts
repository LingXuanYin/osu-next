// `ManiaRuleset` 的验收测试——按 20 号票正文"测在 `ModeRuleset` 这条接缝上"的要求，驱动
// loadBeatmap/advance/applyInput/getScoreState/isComplete/dispose 这五个动作，不设渲染捷径。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function maniaBeatmap(opts: { circleSize: number; od?: number; hitObjectLines: string; sliderMultiplier?: number }) {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${opts.circleSize}
OverallDifficulty:${opts.od ?? 5}
ApproachRate:5
SliderMultiplier:${opts.sliderMultiplier ?? 1.4}
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${opts.hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

// OD=5 六档窗口（hitWindows.test.mts 已核对过同一组数值）：
const W = { perfect: 19.5, great: 49.5, good: 82.5, ok: 112.5, meh: 136.5, miss: 173.5 }

test('4K：单点音符按下即判 Perfect，combo 与 judgedCount 正确推进', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' }) // x=64 → column 0（512/4=128）
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  const state = ruleset.getScoreState()
  assert.equal(state.combo, 1)
  assert.equal(state.judgedCount, 1)
  assert.equal(state.totalCount, 1)
  assert.equal(ruleset.isComplete(), true)
  assert.equal(ruleset.columnObjects[0]!.kind, 'tap')
  assert.equal((ruleset.columnObjects[0] as { result: HitResult }).result, HitResult.Perfect)
})

test('7K：列数正确（单舞台，不拆分），跨列判定互不干扰', () => {
  const beatmap = maniaBeatmap({
    circleSize: 7,
    hitObjectLines: '36,192,1000,1,0,0:0:0:0:\n475,192,1000,1,0,0:0:0:0:', // column 0 与 column 6
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.deepEqual(ruleset.stageSplit, { perStageColumns: 7, stageCount: 1, effectiveTotalColumns: 7 })

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 6, action: 'press', timeMs: 1000 })
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)
  assert.equal(state.combo, 2)
})

test('长条：头尾都在窗口内按下/松开，Perfect + Perfect，不封顶', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,0,2000:0:0:0:0:' }) // column 0，1000..2000
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  let state = ruleset.getScoreState()
  assert.equal(state.combo, 1) // 头命中，连击 +1
  assert.equal(state.judgedCount, 1)
  assert.equal(state.totalCount, 2)
  assert.equal(ruleset.isComplete(), false) // 尾还没判定

  ruleset.applyInput({ column: 0, action: 'release', timeMs: 2000 })
  state = ruleset.getScoreState()
  assert.equal(state.combo, 2)
  assert.equal(state.judgedCount, 2)
  assert.equal(ruleset.isComplete(), true)

  const hold = ruleset.columnObjects[0] as { headResult: HitResult; tailResult: HitResult }
  assert.equal(hold.headResult, HitResult.Perfect)
  assert.equal(hold.tailResult, HitResult.Perfect)
})

test('长条：提前松手打断连击（ComboBreak），重新按住博到的尾判定被封顶到 Meh', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,0,2000:0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 头 Perfect，combo=1
  assert.equal(ruleset.getScoreState().combo, 1)

  // 提前很多松手：scaledOffset 远超 miss 窗口 → 尾维持未判定，body 记一次 ComboBreak。
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1200 })
  let state = ruleset.getScoreState()
  assert.equal(state.combo, 0) // ComboBreak 清零连击
  assert.equal(state.judgedCount, 1) // 尾仍未判定，body 不计入 judgedCount/totalCount
  assert.equal(ruleset.isComplete(), false)

  // 重新按住，在尾窗口内松开——即使命中偏移落在 Perfect 档，也因为长条已经破坏过而封顶到 Meh。
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1995 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 2005 })

  state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)
  assert.equal(ruleset.isComplete(), true)
  const hold = ruleset.columnObjects[0] as { tailResult: HitResult }
  assert.equal(hold.tailResult, HitResult.Meh) // 封顶生效，不是 Perfect
})

test('长条：从头到尾都不按，advance() 到期分别自动 miss 头与尾', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,0,2000:0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.advance(1000 + W.meh + 1) // 头到期未判 → 自动 Miss
  let hold = ruleset.columnObjects[0] as { headJudged: boolean; headResult: HitResult; tailJudged: boolean }
  assert.equal(hold.headJudged, true)
  assert.equal(hold.headResult, HitResult.Miss)
  assert.equal(hold.tailJudged, false)
  assert.equal(ruleset.getScoreState().combo, 0)

  ruleset.advance(2000 + W.meh * 1.5 + 1) // 尾到期未判（scaledOffset 用 1.5 倍宽容）→ 自动 Miss
  hold = ruleset.columnObjects[0] as { headJudged: boolean; headResult: HitResult; tailJudged: boolean }
  assert.equal(hold.tailJudged, true)
  const fullHold = ruleset.columnObjects[0] as { tailResult: HitResult }
  assert.equal(fullHold.tailResult, HitResult.Miss)
  assert.equal(ruleset.getScoreState().judgedCount, 2)
  assert.equal(ruleset.isComplete(), true)
})

test('双舞台：CS=12 时列 0 与列 11 都能正确判定（渲染层的舞台分组不影响判定坐标）', () => {
  const beatmap = maniaBeatmap({
    circleSize: 12,
    hitObjectLines: '21,192,1000,1,0,0:0:0:0:\n490,192,1000,1,0,0:0:0:0:', // 官方 12K golden 夹具同款 x 值：column 0 与 11
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.deepEqual(ruleset.stageSplit, { perStageColumns: 6, stageCount: 2, effectiveTotalColumns: 12 })

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 11, action: 'press', timeMs: 1000 })
  assert.equal(ruleset.getScoreState().judgedCount, 2)
  assert.equal(ruleset.isComplete(), true)
})

test('双舞台：CS=18（官方 18K golden 夹具）9+9 拆分，两端列都能判定', () => {
  const beatmap = maniaBeatmap({
    circleSize: 18,
    hitObjectLines: '14,192,1000,1,0,0:0:0:0:', // 官方 18K golden 夹具第一个音符：x=14 → column 0
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.deepEqual(ruleset.stageSplit, { perStageColumns: 9, stageCount: 2, effectiveTotalColumns: 18 })

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  assert.equal(ruleset.getScoreState().judgedCount, 1)
  assert.equal(ruleset.isComplete(), true)
})

test('绿线/SV 相关的谱面属性不影响判定结果（架构上不可能——判定核心从不 import scrollAlgorithm.ts）', () => {
  const source = readFileSync(new URL('./ManiaRuleset.ts', import.meta.url), 'utf8')
  assert.ok(!/from ['"].\/scrollAlgorithm\.ts['"]/.test(source), 'ManiaRuleset.ts 不应该 import scrollAlgorithm.ts（允许在注释里提它）')

  // 行为层面再核一遍：SliderMultiplier（驱动 mania 滚动速度的那个字段）不同，判定结果必须完全相同。
  const slow = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:', sliderMultiplier: 0.5 })
  const fast = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:', sliderMultiplier: 3.0 })

  const rSlow = new ManiaRuleset()
  rSlow.loadBeatmap(slow)
  rSlow.applyInput({ column: 0, action: 'press', timeMs: 1023 }) // 偏移 23ms，落在 Great 档

  const rFast = new ManiaRuleset()
  rFast.loadBeatmap(fast)
  rFast.applyInput({ column: 0, action: 'press', timeMs: 1023 })

  assert.deepEqual(rSlow.getScoreState(), rFast.getScoreState())
})

test('mania 没有被动掉血：空闲等待不掉血，血量只在真正 Miss 时一次性下降', () => {
  const beatmap = maniaBeatmap({
    circleSize: 4,
    hitObjectLines: '64,192,1000,1,0,0:0:0:0:\n64,192,20000,1,0,0:0:0:0:',
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.advance(1000 + W.meh + 1) // 第一个音符自动 miss
  const healthAfterMiss = ruleset.getScoreState().health
  assert.ok(healthAfterMiss < 1, 'Miss 之后血量应该下降')

  // 接下来很长一段空闲时间（第二个音符还远未到自己的窗口），血量不应该继续下降。
  ruleset.advance(1000 + W.meh + 5000)
  assert.equal(ruleset.getScoreState().health, healthAfterMiss)
  ruleset.advance(1000 + W.meh + 15000)
  assert.equal(ruleset.getScoreState().health, healthAfterMiss)
})

test('dispose 清空内部状态', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.dispose()
  assert.equal(ruleset.columnObjects.length, 0)
  assert.equal(ruleset.getScoreState().totalCount, 0)
  assert.equal(ruleset.beatmap, null)
})

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 1 条）：现场输入路径——见 `OsuRuleset.test.mts` 同名测试头注释,同一个根因
// （票面点名的 mania 复现场景：`.tmp/verify-26b/indep/new.mts` S1）。
// ---------------------------------------------------------------------------------------------

test('现场输入：advance(F) 期间产生被动 miss 之后，applyInput 收到 timeMs < F 不应该抛错（26b-fix S1）', () => {
  const beatmap = maniaBeatmap({
    circleSize: 4,
    hitObjectLines: '64,192,1000,1,0,0:0:0:0:\n192,192,1500,1,0,0:0:0:0:', // column 0@1000, column 1@1500
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)

  // 推进到 1500：col0@1000 未被按下，过期后被动判定（defaultMinResultFor），`judgedAtMs`
  // 精确等于这次 advance() 的 1500。
  ruleset.advance(1500)
  assert.equal(ruleset.columnObjects[0]!.kind, 'tap')
  assert.equal((ruleset.columnObjects[0] as { judged: boolean }).judged, true, '前置条件：col0@1000 已经被动判定')

  // col1@1500 的按键时刻是 1497（< 上一次 advance() 的 1500）——修之前这里会抛出
  // "JudgementStack 单调性被违反"。
  assert.doesNotThrow(() => {
    ruleset.applyInput({ column: 1, action: 'press', timeMs: 1497 })
  }, 'S1：现场输入撞单调性检查不应该抛错')

  assert.equal((ruleset.columnObjects[1] as { judged: boolean }).judged, true, 'col1@1500 应该被这次输入判定')
  assert.equal(
    (ruleset.columnObjects[1] as { result: HitResult }).result,
    HitResult.Perfect,
    'timeOffsetMs 必须保持真实值 -3，不受 judgedAtMs 钳位影响',
  )

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)

  const popped = ruleset.seekTo(999)
  assert.equal(popped, 2)
  assert.equal((ruleset.columnObjects[0] as { judged: boolean }).judged, false)
  assert.equal((ruleset.columnObjects[1] as { judged: boolean }).judged, false)
})

// 26c 号票：S1 只修了一半——`stackTimeMs` 曾经只钳到 `lastAdvanceTimeMs`，同一个帧间隙里先后
// 到达、都晚于上一帧但互相倒序的两次按键仍然会抛错并丢掉后到的那次（mania 和弦是这个 bug 的
// 常规触发形状——两根手指几乎同时按下，两次事件的修正时间戳受 AudioContext.currentTime 阶梯
// 跳变影响完全可能倒序）。改用 `deliveryKeyMs()` 后不应该再抛，且两列互不干扰（note lock 退化
// 成"每列独立"，见类头注释），到达顺序不影响最终判定结果。
test('现场输入：mania 和弦（同一时刻、不同列）两次按键的修正时间戳互相倒序不应该抛错，且与按序送达结果一致（26c）', () => {
  const beatmap = maniaBeatmap({
    circleSize: 4,
    hitObjectLines: '64,192,1010,1,0,0:0:0:0:\n192,192,1010,1,0,0:0:0:0:', // column 0/1 都在 1010
  })

  const outOfOrder = new ManiaRuleset()
  outOfOrder.loadBeatmap(beatmap)
  outOfOrder.advance(1000)
  assert.doesNotThrow(() => {
    outOfOrder.applyInput({ column: 0, action: 'press', timeMs: 1010 })
    outOfOrder.applyInput({ column: 1, action: 'press', timeMs: 1008 }) // 晚到但时间戳更早
  }, '同一帧间隙内倒序按键不应该抛错')
  assert.equal((outOfOrder.columnObjects[0] as { judged: boolean }).judged, true)
  assert.equal((outOfOrder.columnObjects[1] as { judged: boolean }).judged, true, '第二次按键不应该被静默丢掉')

  const inOrder = new ManiaRuleset()
  inOrder.loadBeatmap(beatmap)
  inOrder.advance(1000)
  inOrder.applyInput({ column: 1, action: 'press', timeMs: 1008 })
  inOrder.applyInput({ column: 0, action: 'press', timeMs: 1010 })

  // 两列互不干扰（note lock 退化成"每列独立"）——到达顺序不影响最终分数/连击。
  assert.equal(outOfOrder.getScoreState().totalScore, inOrder.getScoreState().totalScore)
  assert.equal(outOfOrder.getScoreState().combo, inOrder.getScoreState().combo)
  assert.equal(outOfOrder.getScoreState().judgedCount, 2)
})

// ---------------------------------------------------------------------------------------------
// 331：NR 长条尾在输入扫除里判定，与同一批的被动 miss 入栈倒序，判定栈的键倒退，于是抛错、丢掉这次输入。
// 批内按规范时刻入栈；NR 尾的记账键原先取尾的时刻（比检测时刻早），miss 的键取检测时刻，两者不同序。
// ---------------------------------------------------------------------------------------------

const LONG_THEN_TAP_OD8 = '64,192,1000,128,0,1400:0:0:0:0:\n192,192,1200,1,0,0:0:0:0:' // 列 0：长条 1000–1400；列 1：点击 1200

function scoreOf(r: ManiaRuleset): Record<string, unknown> {
  const s = r.getScoreState()
  return {
    totalScore: s.totalScore,
    accuracy: s.accuracy,
    combo: s.combo,
    highestCombo: s.highestCombo,
    health: s.health,
    judgedCount: s.judgedCount,
    scoreResultCounts: [...s.scoreResultCounts],
  }
}

test('331：NR 下长条尾由输入扫除判定，同批的被动 miss 不倒序入栈（最小复现：不抛，判定栈 5 条，hitEvents 5 条）', () => {
  // 按下列 0 于 1000，advance(1300)，再在 1410 松开列 0。
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap({ circleSize: 4, od: 8, hitObjectLines: LONG_THEN_TAP_OD8 }), { mods: ['NR'] })
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1300)
  assert.doesNotThrow(
    () => ruleset.applyInput({ column: 0, action: 'release', timeMs: 1410 }),
    '输入扫除判定的尾与同批的 miss 不应该倒序入栈（"JudgementStack 单调性被违反"）',
  )
  assert.equal(ruleset.judgementCount, 5, '判定栈：长条头、列 1 的 miss、尾、身体、长条本身')
  assert.equal(ruleset.getScoreState().hitEvents.length, 5, 'hitEvents 与判定栈一致')
})

test('331 对照：NR 下在尾时刻 1400 松手，不抛，判定栈 5 条', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap({ circleSize: 4, od: 8, hitObjectLines: LONG_THEN_TAP_OD8 }), { mods: ['NR'] })
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1300)
  assert.doesNotThrow(() => ruleset.applyInput({ column: 0, action: 'release', timeMs: 1400 }))
  assert.equal(ruleset.judgementCount, 5)
})

test('331 对照：不开 NR，在 1410 松手，不抛，判定栈 5 条', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap({ circleSize: 4, od: 8, hitObjectLines: LONG_THEN_TAP_OD8 }))
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1300)
  assert.doesNotThrow(() => ruleset.applyInput({ column: 0, action: 'release', timeMs: 1410 }))
  assert.equal(ruleset.judgementCount, 5)
})

test('331：最小复现的播放里往回 seek 到尾前（1395）或尾后（1405），再喂回松手、前进，分数与血量和不回跳的播放一致', () => {
  const play = (): ManiaRuleset => {
    const r = new ManiaRuleset()
    r.loadBeatmap(maniaBeatmap({ circleSize: 4, od: 8, hitObjectLines: LONG_THEN_TAP_OD8 }), { mods: ['NR'] })
    r.applyInput({ column: 0, action: 'press', timeMs: 1000 })
    r.advance(1300)
    r.applyInput({ column: 0, action: 'release', timeMs: 1410 })
    r.advance(1500)
    return r
  }
  const straight = scoreOf(play())
  for (const targetMs of [1395, 1405]) {
    const r = play()
    r.seekTo(targetMs)
    // 松手在回跳点之后，要重新喂回（与 `gameplaySeek` 的做法一致）。
    r.applyInput({ column: 0, action: 'release', timeMs: 1410 })
    r.advance(1500)
    assert.deepEqual(scoreOf(r), straight, `回跳到 ${targetMs} 再前进之后，分数与血量应与不回跳的播放一致`)
  }
})

// 22b 号票：`loadBeatmap` 第二参把 mods 真正接进判定窗——用一次"同一按键延迟量、只改 mods"的
// 对照组直接证明：不接线的话这条测试会红（nomod 与 HR 得到相同判定）。
test('22b：HR 收紧判定窗——迟到 40ms 在 nomod 下仍是 Great，在 HR 下已经掉到 Good', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' })

  const nomod = new ManiaRuleset()
  nomod.loadBeatmap(beatmap)
  nomod.advance(1000)
  nomod.applyInput({ column: 0, action: 'press', timeMs: 1040 })
  assert.equal((nomod.columnObjects[0] as { result: HitResult }).result, HitResult.Great, 'nomod great 窗口=49.5，40ms 应判 Great')

  const withHr = new ManiaRuleset()
  withHr.loadBeatmap(beatmap, { mods: ['HR'] })
  withHr.advance(1000)
  withHr.applyInput({ column: 0, action: 'press', timeMs: 1040 })
  assert.equal(
    (withHr.columnObjects[0] as { result: HitResult }).result,
    HitResult.Good,
    'HR great 窗口收紧到 35.5（<40），good 窗口 58.5（>=40）——应该掉到 Good，而不是仍然 Great',
  )
})
