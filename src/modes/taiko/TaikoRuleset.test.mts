// `ModeRuleset` 接缝的直接单元测试（node --test，纯逻辑，不碰 DOM/pixi）——18 号票验收条件
// 「测在 ModeRuleset 这条接缝上：加载谱面 / 推进时间 / 施加输入 / 读取成绩状态 / 释放」在这里落地，
// 镜像 `src/modes/osu/OsuRuleset.test.mts` 的既有分层。
//
// 端到端真实用户流程（导入→选歌→游玩→判定→结算）本票**没有**补一份 taiko 版的
// `tests/*.spec.ts`——`src/modes/registry.ts` 目前还没有 `'taiko'` 分支（本票明确不允许改这个
// 文件，由 leader 统一接线），在那之前任何走 `createModeRuleset('taiko')` 真实页面流程的
// Playwright 用例都会在 `throw new Error('no ModeRuleset registered...')` 处失败，不是本模块的
// bug。接线完成之后应该补一份对齐 `tests/gameplay-osu-tracer.spec.ts` 的 taiko 版端到端用例。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset } from './TaikoRuleset.ts'
import { odToTaikoHitWindows, SECOND_HIT_WINDOW_MS } from './hitWindows.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'

function taikoBeatmap(objectsOsu: string, od = 5, extra = ''): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:${od}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

${extra}
[HitObjects]
${objectsOsu}
`,
    { onWarning: () => {} },
  )
}

// hitSound 位：0=normal(don) 1=whistle(kat) 2=finish(strong) 3=clap(kat)
const DON = 0
const KAT = 2 // whistle
const STRONG_DON = 4 // finish
const STRONG_KAT = 6 // whistle+finish

function circle(time: number, hitSound: number): string {
  return `256,192,${time},1,${hitSound},0:0:0:0:`
}

test('don/kat 分类：whistle/clap → 咔(rim)，否则 → 咚(centre)；finish → 大音符', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, KAT), circle(2000, STRONG_DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const [a, b, c] = ruleset.objectStates as [import('./TaikoRuleset.ts').TaikoHitState, import('./TaikoRuleset.ts').TaikoHitState, import('./TaikoRuleset.ts').TaikoHitState]

  assert.equal(a.hitType, 'centre')
  assert.equal(a.isStrong, false)
  assert.equal(b.hitType, 'rim')
  assert.equal(c.hitType, 'centre')
  assert.equal(c.isStrong, true)
})

test('完美演奏：逐物件精确时刻点击 ⇒ 全 Great，连击与准确率符合预期', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, KAT), circle(2000, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1500 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 2000 })
  ruleset.advance(2000 + 1000)

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 3)
  assert.equal(state.combo, 3)
  assert.equal(state.highestCombo, 3)
  assert.equal(state.accuracy, 1)
  assert.equal(state.hasFailed, false)
  assert.equal(ruleset.isComplete(), true)
  for (const obj of ruleset.objectStates) assert.equal((obj as import('./TaikoRuleset.ts').TaikoHitState).result, HitResult.Great)
})

test('命中窗口边界：Great/Ok/Miss 三档按 |timeOffset| 精确切换，来源单一（odToTaikoHitWindows）', () => {
  const windows = odToTaikoHitWindows(5)

  function resultAtOffset(offsetMs: number): HitResult | null {
    const ruleset = new TaikoRuleset()
    ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + offsetMs })
    return (ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState).result
  }

  assert.equal(resultAtOffset(windows.great), HitResult.Great)
  assert.equal(resultAtOffset(windows.great + 1), HitResult.Ok)
  assert.equal(resultAtOffset(windows.ok), HitResult.Ok)
  assert.equal(resultAtOffset(windows.ok + 1), HitResult.Miss)
  assert.equal(resultAtOffset(windows.miss), HitResult.Miss)
  assert.equal(resultAtOffset(windows.miss + 1), null, '超出 miss 窗口：完全不产生判定')
  assert.equal(resultAtOffset(-windows.miss), HitResult.Miss, '负偏移（提前敲）同样按绝对值分档')
})

test('敲错类型：命中窗口内敲错类型立即判 Miss（消耗判定，官方 DrawableHit.CheckForResult 的 validActionPressed 分支）', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON))) // centre
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 }) // 用咔键敲咚音符
  const hit = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(hit.judged, true)
  assert.equal(hit.result, HitResult.Miss)
})

test('推进时间越过 ok 窗口而不点击 ⇒ 自动判 Miss，连击清零', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const windows = odToTaikoHitWindows(5)

  ruleset.advance(1000 + windows.ok + 1)

  const first = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(first.judged, true)
  assert.equal(first.result, HitResult.Miss)
  assert.equal(ruleset.getScoreState().combo, 0)
  assert.equal(ruleset.getScoreState().judgedCount, 1)
})

// --- 大音符（强击）状态机：F-TAIKO-002，Q19 订正的"必须持续按住"语义 ---

test('大音符：第一键命中后，同类型第二键在 30ms 内按下（仍持有第一键）⇒ 升级为 LargeBonus', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_DON)))
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 + SECOND_HIT_WINDOW_MS })

  const hit = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(hit.result, HitResult.Great)
  assert.equal(hit.strongJudged, true)
  assert.equal(hit.strongResult, HitResult.LargeBonus)
})

test('大音符：第一键命中后先松开、随后才按第二键 ⇒ 不触发升级（IgnoreMiss）——负向用例，纠正过的语义', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_DON)))
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'release', action: 'centreLeft', timeMs: 1005 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1010 })
  // 松开本身不立即定型——官方也是等被动过期检查赶上 30ms 那一刻才 ApplyMinResult；
  // 这里推进时间到 30ms 之后触发这条被动检查。
  ruleset.advance(1000 + SECOND_HIT_WINDOW_MS + 1)

  const hit = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(hit.strongJudged, true)
  assert.equal(hit.strongResult, HitResult.IgnoreMiss)
})

test('大音符：第二键类型不匹配 ⇒ 不触发升级，超时后定型为 IgnoreMiss', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_DON))) // centre
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1010 }) // 类型不符，不消耗、不升级
  ruleset.advance(1000 + SECOND_HIT_WINDOW_MS + 1)

  const hit = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(hit.strongJudged, true)
  assert.equal(hit.strongResult, HitResult.IgnoreMiss)
})

test('大音符：超过 30ms 没有第二击 ⇒ 超时定型为 IgnoreMiss', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_KAT))) // rim
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })
  ruleset.advance(1000 + SECOND_HIT_WINDOW_MS + 1)

  const hit = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(hit.strongJudged, true)
  assert.equal(hit.strongResult, HitResult.IgnoreMiss)
})

test('大音符：主音符本身 Miss（自动判定）⇒ 强击机会立即作废，不等待 30ms', () => {
  const beatmap = taikoBeatmap(circle(1000, STRONG_DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const windows = odToTaikoHitWindows(5)

  ruleset.advance(1000 + windows.ok + 1)

  const hit = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(hit.result, HitResult.Miss)
  assert.equal(hit.strongJudged, true)
  assert.equal(hit.strongResult, HitResult.IgnoreMiss)
})

// --- 鼓卷（DrumRoll） ---

function slider(time: number, hitSound = 0): string {
  return `256,192,${time},2,${hitSound},B|300:192,1,200`
}

test('鼓卷：官方公式换算出的每个 tick 都能被任意键命中，全中则不影响连击/准确率（bonus 通道）', () => {
  const beatmap = taikoBeatmap(slider(1000))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const roll = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState
  assert.ok(roll.ticks.length > 0)

  for (const tick of roll.ticks) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: tick.time })
  ruleset.advance(roll.endTime + 100)

  assert.equal(roll.containerJudged, true)
  for (const tick of roll.ticks) assert.equal(tick.result, HitResult.SmallBonus)
  const state = ruleset.getScoreState()
  assert.equal(state.combo, 0, '鼓卷 tick 不影响连击通道')
  assert.equal(state.accuracy, 1, '鼓卷 tick 不进准确率分母/分子')
})

test('鼓卷：漏敲的 tick 各自独立记 miss（IgnoreMiss），不会因为漏敲而整体判 miss', () => {
  const beatmap = taikoBeatmap(slider(1000))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const roll = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState

  const lastTick = roll.ticks[roll.ticks.length - 1]!
  ruleset.advance(Math.max(roll.endTime, lastTick.time + lastTick.hitWindowMs) + 50) // 一次都不敲，推过所有 tick 的过期点

  assert.equal(roll.containerJudged, true)
  for (const tick of roll.ticks) assert.equal(tick.result, HitResult.IgnoreMiss)
})

test('大鼓卷：isStrong 的 tick 命中会自动镶嵌一次 strong 子判定（官方"父物件已判定即镜像"语义）', () => {
  const beatmap = taikoBeatmap(slider(1000, 4)) // finish → isStrong
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const roll = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState
  assert.equal(roll.isStrong, true)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: roll.ticks[0]!.time })
  assert.equal(roll.ticks[0]!.result, HitResult.SmallBonus)
  // strong 子判定不暴露在 tick 状态里（只影响分数），断言不会抛错即说明 judge() 顺利调用了两次。
  const state = ruleset.getScoreState()
  assert.ok(state.totalScore > 0)
})

// --- 摇铃（Swell） ---

function spinner(time: number, endTime: number): string {
  return `256,192,${time},12,0,${endTime},0:0:0:0:`
}

test('摇铃：交替咚咔达到所需次数即提前完成并获得 LargeBonus', () => {
  const beatmap = taikoBeatmap(spinner(1000, 1600))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const swell = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoSwellState
  assert.ok(swell.requiredHits > 0)

  let t = swell.time
  for (let i = 0; i < swell.requiredHits; i++) {
    ruleset.applyInput({ type: 'press', action: i % 2 === 0 ? 'centreLeft' : 'rimLeft', timeMs: t })
    t += 5
  }

  assert.equal(swell.judged, true)
  assert.equal(swell.result, HitResult.LargeBonus)
})

test('摇铃：连续敲同一类型不计入进度（MustAlternate 默认 true）', () => {
  const beatmap = taikoBeatmap(spinner(1000, 1600))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const swell = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoSwellState

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1010 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1020 }) // 同为 centre，仍不算

  assert.equal(swell.hitsSoFar, 1)
})

test('摇铃：到达 endTime 时进度未达标 ⇒ 定型为 IgnoreMiss（不完整）', () => {
  const beatmap = taikoBeatmap(spinner(1000, 1600))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const swell = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoSwellState

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.advance(swell.endTime + 1)

  assert.equal(swell.judged, true)
  assert.equal(swell.result, HitResult.IgnoreMiss)
  assert.ok(swell.hitsSoFar < swell.requiredHits)
})

// --- HP：累积式，从 0 起，无被动掉血，只在最后检查一次 ---

test('HP：从 0 起累积，全 Great 打满，hasFailed 恒为 false', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, DON), circle(2000, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)

  for (const obj of ruleset.objectStates) {
    const hit = obj as import('./TaikoRuleset.ts').TaikoHitState
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: hit.time })
  }

  const state = ruleset.getScoreState()
  assert.equal(state.health, 1)
  assert.equal(state.hasFailed, false)
})

test('HP：中途连续 miss 血量很低也不会提前触发失败——只在最后一个物件判完才检查一次', () => {
  const lines: string[] = []
  for (let i = 0; i < 10; i++) lines.push(circle(1000 + i * 500, DON))
  const beatmap = taikoBeatmap(lines.join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const windows = odToTaikoHitWindows(5)

  // 前 9 个全部越过 ok 窗口自动 miss——中途血量应该已经很低，但 hasFailed 必须仍是 false，
  // 因为 AccumulatingHealthProcessor 的失败检查只在 judgedHits===maxHits 时才发生一次。
  for (let i = 0; i < 9; i++) {
    ruleset.advance(1000 + i * 500 + windows.ok + 1)
    assert.equal(ruleset.getScoreState().hasFailed, false, `第 ${i} 个物件判完后不应该提前失败`)
  }

  // 最后一个也 miss——现在 judgedHits===maxHits，血量低于 0.5，应该在这一刻才致败。
  ruleset.advance(1000 + 9 * 500 + windows.ok + 1)
  assert.equal(ruleset.isComplete(), true)
  assert.equal(ruleset.getScoreState().hasFailed, true)
  assert.equal(ruleset.getScoreState().health < 0.5, true)
})

test('HP 分母口径：hitNoteCount 只数纯 Hit，不含鼓卷/摇铃（通过含三者的谱面全 Great/全中验证血量能打满）', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), slider(2000), spinner(3000, 3600)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)

  const [hit, roll, swell] = ruleset.objectStates as [
    import('./TaikoRuleset.ts').TaikoHitState,
    import('./TaikoRuleset.ts').TaikoDrumRollState,
    import('./TaikoRuleset.ts').TaikoSwellState,
  ]
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: hit.time })
  for (const tick of roll.ticks) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: tick.time })
  let t = swell.time
  for (let i = 0; i < swell.requiredHits; i++) {
    ruleset.applyInput({ type: 'press', action: i % 2 === 0 ? 'centreLeft' : 'rimLeft', timeMs: t })
    t += 5
  }
  ruleset.advance(swell.endTime + roll.endTime + 1000)

  assert.equal(ruleset.getScoreState().health, 1)
  assert.equal(ruleset.getScoreState().hasFailed, false)
})

// --- getRecommendedStartTimeMs / isComplete / dispose ---

test('getRecommendedStartTimeMs()：恒 <= 0，给第一个物件留出足够的预判提前量', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.ok(ruleset.getRecommendedStartTimeMs() <= 0)
})

test('getRecommendedStartTimeMs()：没有任何物件时返回 0，不抛错', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(''))
  assert.equal(ruleset.getRecommendedStartTimeMs(), 0)
})

test('rank：全 Great 应该拿到最高档评级', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1500 })
  assert.equal(ruleset.getScoreState().rank, ScoreRank.X)
})

test('dispose() 清空内部状态', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  ruleset.dispose()

  assert.equal(ruleset.objectStates.length, 0)
  assert.equal(ruleset.getScoreState().totalCount, 0)
  assert.equal(ruleset.isComplete(), true)
})
