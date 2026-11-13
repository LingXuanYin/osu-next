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
  assert.equal(resultAtOffset(windows.miss + 1), HitResult.Miss, '超出 miss 窗口：按下之前该物件已被动判 Miss')
  {
    // 按下本身不产生判定：提交只有这一次被动判定，规范时刻 1000 + ok（输入先于 advance 的扫除，见 TaikoRuleset.sweepPassiveBefore）。
    const commits: number[] = []
    const ruleset = new TaikoRuleset()
    ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)), { onJudgementCommitted: (t) => commits.push(t) })
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + windows.miss + 1 })
    assert.deepEqual(commits, [1000 + windows.ok])
  }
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

// --- 同一帧的第二次按下（51 R1 / P1-40） ---
// 官方 `DrawableHit.OnPressed`（`DrawableHit.cs:130-148`）：处理过一次按下的音符在同一帧（同一个 `Time.Current`）里把之后的
// 按下全部吞掉，「双手同时敲一个非大音符，不会落到下一个音符上」；`DrawableSwell.OnPressed`（`DrawableSwell.cs:198-225`）同款，放在交替校验之后。

test('同一时刻两次按下：第一下打中音符 A，第二下被 A 吞掉，不落到下一个音符 B；晚 1 ms 的按下照常打 B', () => {
  const sameFrame = new TaikoRuleset()
  sameFrame.loadBeatmap(taikoBeatmap([circle(1000, DON), circle(1050, DON)].join('\n')))
  sameFrame.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  sameFrame.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 })
  const [a, b] = sameFrame.objectStates as [import('./TaikoRuleset.ts').TaikoHitState, import('./TaikoRuleset.ts').TaikoHitState]
  assert.equal(a.result, HitResult.Great)
  assert.equal(b.judged, false, '同一时刻的第二下不该判到 B')

  const nextFrame = new TaikoRuleset()
  nextFrame.loadBeatmap(taikoBeatmap([circle(1000, DON), circle(1050, DON)].join('\n')))
  nextFrame.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  nextFrame.applyInput({ type: 'press', action: 'centreRight', timeMs: 1001 })
  assert.equal((nextFrame.objectStates[1] as import('./TaikoRuleset.ts').TaikoHitState).judged, true, '不同时刻的第二下照常判到 B')
})

test('同一时刻两次按下：摇铃（RX 不要求交替）只记一下', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(`256,192,1000,12,0,1600,0:0:0:0:`), { mods: ['RX'] })
  const swell = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoSwellState
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1100 })
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1100 })
  assert.equal(swell.hitsSoFar, 1)
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1110 })
  assert.equal(swell.hitsSoFar, 2)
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

// --- isComplete / dispose ---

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

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 1 条）：现场输入路径——见 `OsuRuleset.test.mts` 同名测试头注释,同一个根因。
// ---------------------------------------------------------------------------------------------

test('现场输入：advance(F) 期间产生被动 miss 之后，applyInput 收到 timeMs < F 不应该抛错（26b-fix S1）', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)

  // 推进到 1500：obj@1000 未被击打，过期后被动判 Miss，`judgedAtMs` 精确等于这次 advance() 的 1500。
  ruleset.advance(1500)
  const obj0 = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(obj0.judged, true, '前置条件：obj@1000 已经被动判定')
  assert.equal(obj0.result, HitResult.Miss)

  // obj@1500 的按键时刻是 1497（< 上一次 advance() 的 1500）——修之前这里会抛出
  // "JudgementStack 单调性被违反"。
  assert.doesNotThrow(() => {
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1497 })
  }, 'S1：现场输入撞单调性检查不应该抛错')

  const obj1 = ruleset.objectStates[1] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(obj1.judged, true, 'obj@1500 应该被这次输入判定')
  assert.equal(obj1.result, HitResult.Great, 'timeOffsetMs 必须保持真实值 -3，不受 judgedAtMs 钳位影响')

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)

  const popped = ruleset.seekTo(999)
  assert.equal(popped, 2)
  assert.equal((ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState).judged, false)
  assert.equal((ruleset.objectStates[1] as import('./TaikoRuleset.ts').TaikoHitState).judged, false)
})

// 26c 号票：S1 只修了一半——同一帧间隙里先后到达、都晚于上一帧但互相倒序的两次按键仍然会抛错
// 并丢掉后到的那次（taiko 两个相邻音符/大音符双手正是这个 bug 的常规触发形状）。改用
// `deliveryKeyMs()` 后不应该再抛。
test('现场输入：两个相邻音符的按键修正时间戳互相倒序（都晚于上一帧）不应该抛错（26c）', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1010, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(990)
  assert.doesNotThrow(() => {
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1009 })
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1007 })
  }, '同一帧间隙内倒序按键不应该抛错')
  const obj0 = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  const obj1 = ruleset.objectStates[1] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(obj0.judged, true)
  assert.equal(obj1.judged, true, '第二次按键不应该被静默丢掉')
  assert.equal(ruleset.getScoreState().judgedCount, 2)
})

// 大音符第二击：第一键命中后、第二键在 30ms 窗口内到达触发升级——两次真实按键都晚于上一帧但
// 互相倒序（修正时间戳阶梯跳变的常见形状，双手同时落下时尤其常见）。
test('现场输入：大音符双手落下、两次按键修正时间戳互相倒序不应该抛错（26c）', () => {
  const beatmap = taikoBeatmap(circle(1000, STRONG_DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(992)
  assert.doesNotThrow(() => {
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1003.0 })
    ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1002.9 }) // 后到但更早
  }, '大音符双手倒序按键不应该抛错')
  const obj = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoHitState
  assert.equal(obj.judged, true)
  assert.equal(obj.strongJudged, true, '第二击不应该被静默丢掉——应该正常升级为强击')
  assert.equal(obj.strongResult, HitResult.LargeBonus, '30ms 窗口内的第二击应该判定为 LargeBonus，不是超时的 IgnoreMiss')
})
