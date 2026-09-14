// 26 号票：seek（逐物件判定回退）—— taiko ruleset 的 `seekTo()` 单元测试。
//
// 验收条第 1 条（回退等于只播放到 M；前进回 T 等于回退前快照）在这里覆盖三类物件：普通音符
// （含大音符第二击这条"批量共享 judgedAtMs 但也可能被从中间劈开"的场景，因为主判定用真实
// 按键偏移、强击子判定固定用 0 偏移——两者的 `judgedAtMs` 不总是相等，与 osu! 滑条头批量
// 追认那种"恒相等因此恒不可分割"的情形不同,这里刻意验证"可以被分割"的另一半）、鼓卷 tick、
// 摇铃（票面点名的"内部进度会累积"的 taiko 特有情形）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset } from './TaikoRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { TaikoHitState, TaikoSwellState } from './TaikoRuleset.ts'

function taikoBeatmap(objectsOsu: string, od = 5): ReturnType<typeof parseBeatmap> {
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

[HitObjects]
${objectsOsu}
`,
    { onWarning: () => {} },
  )
}

function circle(time: number, hitSound: number): string {
  return `256,192,${time},1,${hitSound},0:0:0:0:`
}

const DON = 0
const STRONG_DON = 4

test('seek：普通音符——回退到 M 等于只播放到 M；再前进回 T 等于回退前快照', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, DON), circle(2000, DON)].join('\n'))

  const rsT = new TaikoRuleset()
  rsT.loadBeatmap(beatmap)
  const objsT = rsT.objectStates as TaikoHitState[]
  for (const o of objsT) rsT.applyInput({ type: 'press', action: 'centreLeft', timeMs: o.time })
  rsT.advance(2500)
  const snapshotT = rsT.getScoreState()
  assert.equal(snapshotT.combo, 3)
  assert.equal(snapshotT.judgedCount, 3)

  const M = 1200
  const rsFreshM = new TaikoRuleset()
  rsFreshM.loadBeatmap(beatmap)
  rsFreshM.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  rsFreshM.advance(M)
  const snapshotM = rsFreshM.getScoreState()
  assert.equal(snapshotM.combo, 1)
  assert.equal(snapshotM.judgedCount, 1)

  const popped = rsT.seekTo(M)
  assert.ok(popped >= 2)
  const afterSeek = rsT.getScoreState()
  assert.equal(afterSeek.combo, snapshotM.combo)
  assert.equal(afterSeek.judgedCount, snapshotM.judgedCount)
  assert.equal(afterSeek.totalScore, snapshotM.totalScore)
  assert.equal(afterSeek.health, snapshotM.health)
  assert.equal((rsT.objectStates[0] as TaikoHitState).judged, true)
  assert.equal((rsT.objectStates[1] as TaikoHitState).judged, false)
  assert.equal((rsT.objectStates[2] as TaikoHitState).judged, false)

  for (const o of objsT) {
    if (o.time <= M) continue
    rsT.applyInput({ type: 'press', action: 'centreLeft', timeMs: o.time })
  }
  rsT.advance(2500)
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.combo, snapshotT.combo)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
})

test('seek：大音符主判定与强击子判定可以被分开回退（两者的 judgedAtMs 不总是相等）', () => {
  // 主音符提前 5ms 命中（timeOffsetMs=-5，judgedAtMs=995），第二键在名义时刻按下（strong 子判定
  // 固定用 0 偏移，judgedAtMs=1000）——两者严格不相等，M=999 应该只弹出强击子判定,保留主判定。
  const beatmap = taikoBeatmap(circle(1000, STRONG_DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const target = ruleset.objectStates[0] as TaikoHitState
  assert.equal(target.isStrong, true)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 995 })
  assert.equal(target.judged, true)
  assert.notEqual(target.result, HitResult.Miss)
  assert.equal(target.strongJudged, false, '前置条件：还在等第二击')

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  assert.equal(target.strongJudged, true)
  assert.equal(target.strongResult, HitResult.LargeBonus)

  const popped = ruleset.seekTo(999)
  assert.equal(popped, 1, '只应该弹出强击子判定这一条')
  assert.equal(target.judged, true, '主判定应该被保留')
  assert.equal(target.strongJudged, false, '强击子判定应该被撤销')
  assert.equal(target.strongResult, null)
  assert.equal(target.heldAction, 'centreLeft', '撤销强击子判定后应该恢复"仍在等第二击"的状态')
  assert.equal(target.firstHitTimeMs, 995)

  const fresh = new TaikoRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.applyInput({ type: 'press', action: 'centreLeft', timeMs: 995 })
  fresh.advance(999)
  assert.equal(ruleset.getScoreState().totalScore, fresh.getScoreState().totalScore)
  assert.equal(ruleset.getScoreState().judgedCount, fresh.getScoreState().judgedCount)

  // 再前进：重新按第二键，应该复现回退前的升级结果。
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  assert.equal(target.strongJudged, true)
  assert.equal(target.strongResult, HitResult.LargeBonus)
})

test('seek：鼓卷 tick 回退——只往回退过最后一个 tick，只应该撤销那一个 tick', () => {
  const beatmap = taikoBeatmap(`256,192,1000,2,0,B|300:192,1,200`)
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const roll = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState
  assert.ok(roll.ticks.length >= 2, '本夹具需要至少 2 个 tick 才测得出"只退最后一个"')

  for (const tick of roll.ticks) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: tick.time })
  ruleset.advance(roll.endTime + 100)
  assert.equal(roll.containerJudged, true)

  const lastTick = roll.ticks[roll.ticks.length - 1]!
  const popped = ruleset.seekTo(lastTick.time - 1)
  // 容器判定的真实发生时刻是"最后一个 tick 判完之后那次 `advance()` 调用"，晚于最后一个 tick
  // 自己——回退跨过最后一个 tick 必然也跨过容器（两者都应该被撤销），这不是"多退了一个"，
  // 是这批判定本来就有真实的先后依赖：容器不可能比促成它成立的最后一个 tick 更早发生。
  assert.equal(popped, 2, '最后一个 tick + 依赖它的容器判定应该一起被撤销')
  assert.equal(lastTick.judged, false)
  for (const tick of roll.ticks.slice(0, -1)) assert.equal(tick.judged, true, '更早的 tick 不应该被牵连')
  assert.equal(roll.containerJudged, false, '容器判定依赖全部 tick 判定完毕，最后一个 tick 被撤销后容器也不该成立')

  const fresh = new TaikoRuleset()
  fresh.loadBeatmap(beatmap)
  for (const tick of roll.ticks.slice(0, -1)) fresh.applyInput({ type: 'press', action: 'centreLeft', timeMs: tick.time })
  fresh.advance(lastTick.time - 1)
  assert.equal(ruleset.getScoreState().judgedCount, fresh.getScoreState().judgedCount)
  assert.equal(ruleset.getScoreState().totalScore, fresh.getScoreState().totalScore)
})

test('seek：摇铃回退到"打到一半"的中途——hitsSoFar/lastWasCentre 与从零只播放到同一时刻一致；前进回 T 复现完成结果', () => {
  const beatmap = taikoBeatmap(`256,192,1000,12,0,1600,0:0:0:0:`)

  const presses = [
    { action: 'centreLeft' as const, timeMs: 1000 },
    { action: 'rimLeft' as const, timeMs: 1010 },
    { action: 'centreLeft' as const, timeMs: 1020 },
    { action: 'rimLeft' as const, timeMs: 1030 }, // 第 4 下，requiredHits=4，这一下会完成摇铃
  ]

  const rsT = new TaikoRuleset()
  rsT.loadBeatmap(beatmap)
  const swellT = rsT.objectStates[0] as TaikoSwellState
  assert.equal(swellT.requiredHits, 4)
  for (const p of presses) rsT.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  assert.equal(swellT.judged, true)
  assert.equal(swellT.result, HitResult.LargeBonus)
  const snapshotT = rsT.getScoreState()

  const M = 1015 // 介于第 2 下（1010）与第 3 下（1020）之间
  const rsFreshM = new TaikoRuleset()
  rsFreshM.loadBeatmap(beatmap)
  const swellFreshM = rsFreshM.objectStates[0] as TaikoSwellState
  for (const p of presses) {
    if (p.timeMs > M) break
    rsFreshM.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  }
  rsFreshM.advance(M)
  assert.equal(swellFreshM.hitsSoFar, 2)
  assert.equal(swellFreshM.judged, false)

  const popped = rsT.seekTo(M)
  assert.ok(popped >= 1, '应该至少撤销摇铃的完成判定')
  assert.equal(swellT.judged, false)
  assert.equal(swellT.hitsSoFar, swellFreshM.hitsSoFar, 'hitsSoFar 应该按 pressLog 重新推导到与从零播放一致')
  assert.equal(swellT.lastWasCentre, swellFreshM.lastWasCentre)
  assert.equal(rsT.getScoreState().judgedCount, rsFreshM.getScoreState().judgedCount)

  // 再前进：重新按剩下两下，应该复现回退前"完成摇铃"的结果。
  for (const p of presses) {
    if (p.timeMs <= M) continue
    rsT.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  }
  assert.equal(swellT.judged, true)
  assert.equal(swellT.result, HitResult.LargeBonus)
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
})

test('seek：来回拖动——回退到 M1、重新喂完成、再前进到 T 之后，pressLog 不应该因为重复喂入而把 hitsSoFar 数成两份', () => {
  // 2026-09-13 review 补的回归用例：`seekTo` 若不截断 `pressLog` 里 `timeMs>targetMs` 的旧记录,
  // 重新喂入的按键会追加成重复项——`recomputeSwellProgress` 靠"遇到第一个 timeMs>targetMs 就
  // break"提前退出，只要目标时刻仍然落在原始记录的时间跨度**之内**，扫描总会先在原始记录里撞见
  // 那个边界，重复项因为排在数组更后面而从未被访问到，看起来"侥幸没错"。但一旦 `targetMs`
  // **超出**原始记录的最大时刻（摇铃已经完成之后再往后拖/跳）,没有任何一条记录的 `timeMs`
  // 会大于它,`break` 永远不触发，整条数组（含重复项）会被从头数到尾——`pressLog=[1000,1010,
  // 1020,1030,1020,1030]` 时 `hitsSoFar` 会数出 6 而不是真实的 4。
  const beatmap = taikoBeatmap(`256,192,1000,12,0,1600,0:0:0:0:`)
  const presses = [
    { action: 'centreLeft' as const, timeMs: 1000 },
    { action: 'rimLeft' as const, timeMs: 1010 },
    { action: 'centreLeft' as const, timeMs: 1020 },
    { action: 'rimLeft' as const, timeMs: 1030 },
  ]

  const rsT = new TaikoRuleset()
  rsT.loadBeatmap(beatmap)
  const swellT = rsT.objectStates[0] as TaikoSwellState
  for (const p of presses) rsT.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  assert.equal(swellT.judged, true)
  assert.equal(swellT.hitsSoFar, 4)

  const M1 = 1015
  rsT.seekTo(M1)
  assert.equal(swellT.hitsSoFar, 2)
  // 重新喂 (M1, T] 区间——如果 `pressLog` 没被截断，这里会把 1020/1030 两条再堆一份进去。
  for (const p of presses) {
    if (p.timeMs <= M1) continue
    rsT.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  }
  assert.equal(swellT.judged, true, '前置条件：重新喂完之后应该重新完成摇铃')
  assert.equal(swellT.hitsSoFar, 4, '重新喂完之后应该恢复到真实的 4 下，不是重复计数')

  // 再往后拖到摇铃完成之后（超出原始记录的最大时刻）——这是 break 提前退出保护失效的那一格。
  const M2 = 1035
  rsT.seekTo(M2)
  assert.equal(swellT.hitsSoFar, 4, 'pressLog 重复喂入不应该让 hitsSoFar 数成 6')
})

test('seek 成本：回退跨度只取决于 (M,T] 区间内的物件数', () => {
  const objects: string[] = []
  for (let i = 0; i < 100; i++) objects.push(circle(1000 + i * 200, DON))
  const beatmap = taikoBeatmap(objects.join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const objs = ruleset.objectStates as TaikoHitState[]
  for (const o of objs) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: o.time })
  ruleset.advance(objs[objs.length - 1]!.time + 1000)
  assert.equal(ruleset.getScoreState().judgedCount, 100)

  const last = objs[objs.length - 1]!
  const popped = ruleset.seekTo(last.time - 1)
  assert.equal(popped, 1, '只应该弹出最后一个物件自己的判定，不随前面 99 个物件的存在而变多')
})

// 26b 号票验收条第 5 条：`popped` 只反映"判定栈里有多少条目满足 judgedAtMs>targetMs"，一个
// "清空重来、从零逐步 advance() 重放到目标时刻"的错误实现（归档同款陷阱）一样能报出正确的
// `popped`。这里用注入的工作量计数器（advance() 调用次数，不是墙钟）直接测"seekTo() 内部干了
// 多少活"，并对比回退到早期物件与末尾物件两种目标位置——归档式重放的调用次数会随目标位置在
// 整曲里的绝对位置线性增长，本实现两者应该相等且是与物件总数无关的小常数。
test('seek 成本（work counter）：seekTo() 内部 advance() 调用次数是 O(1)，不随目标位置的绝对位置增长', () => {
  const objects: string[] = []
  for (let i = 0; i < 100; i++) objects.push(circle(1000 + i * 200, DON))
  const beatmap = taikoBeatmap(objects.join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const objs = ruleset.objectStates as TaikoHitState[]
  for (const o of objs) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: o.time })
  ruleset.advance(objs[objs.length - 1]!.time + 1000)
  assert.equal(ruleset.getScoreState().judgedCount, 100, '前置条件：100 个物件全部判定完毕')

  let advanceCalls = 0
  const originalAdvance = ruleset.advance.bind(ruleset)
  ruleset.advance = ((t: number) => {
    advanceCalls++
    originalAdvance(t)
  }) as typeof ruleset.advance

  const last = objs[objs.length - 1]!
  ruleset.seekTo(last.time - 1)
  const callsNearEnd = advanceCalls

  advanceCalls = 0
  const early = objs[9]!
  ruleset.seekTo(early.time - 1)
  const callsNearStart = advanceCalls

  assert.ok(
    callsNearEnd <= 2 && callsNearStart <= 2,
    `seekTo() 内部 advance() 调用次数应恒为 O(1)（<=2），实际 nearEnd=${callsNearEnd} nearStart=${callsNearStart}`,
  )
  assert.equal(
    callsNearEnd,
    callsNearStart,
    'advance() 调用次数不应该因为回退目标在整曲里更靠后/靠前而不同——这是"归档式整局重放"的直接反面证据',
  )
})

function slider(time: number, hitSound = 0): string {
  return `256,192,${time},2,${hitSound},B|300:192,1,200`
}

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 4 条，M3 变异守护）：大音符第二击迟到，`judgedAtMs` 必须用真实判定时刻
// （而不是恒为物件名义时刻）。26d 号票复核：这条测试本身对"M3p"变异（`resolveStrong` 输入路径
// 恒传 `obj.time`）不敏感——第二击本来就"迟到"（真实 timeMs=1020 > obj.time=1000），M3p 只对
// 提前命中的场景才会与 `timeMs` 分叉（提前时 `Math.max` 会截断到 `timeMs` 更小的一侧，恒传
// `obj.time` 则总是更大）——实测把 `resolveStrong` 改回 `obj.time` 后这条测试仍然全绿。这条
// 测试留着是当"迟到路径"的回归守护，真正覆盖 M3p 的是下面新增的「26d M3p」（两次都提前命中）。
// ---------------------------------------------------------------------------------------------

test('seek：大音符第二击迟到（非名义时刻）——M3 变异（偏移改回 0）的直接靶子', () => {
  const beatmap = taikoBeatmap(circle(1000, STRONG_DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const target = ruleset.objectStates[0] as TaikoHitState

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  assert.equal(target.judged, true)
  // 第二击迟到 20ms（仍在 30ms 窗口内）——真实 judgedAtMs = 1020，M3 变异会把它错算成 1000。
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1020 })
  assert.equal(target.strongJudged, true)
  assert.equal(target.strongResult, HitResult.LargeBonus)

  const M = 1010 // 严格介于 1000（变异值）与 1020（真实值）之间
  const popped = ruleset.seekTo(M)
  assert.equal(popped, 1, '强击子判定应该被弹出（M3 变异下这里会是 0）')
  assert.equal(target.strongJudged, false, 'M3 变异下这里会错误地保持 true')
  assert.equal(target.strongResult, null)

  const fresh = new TaikoRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  fresh.advance(M) // 第二击（1020）晚于 M，fresh 实例不应该看到它
  assert.equal(ruleset.getScoreState().judgedCount, fresh.getScoreState().judgedCount)
  assert.equal(ruleset.getScoreState().totalScore, fresh.getScoreState().totalScore)
})

// 26b-fix 号：鼓卷 tick 被动过期 miss 的回退——**不是 M4 变异的有效靶子，已经用变异沙箱核实过
// 并如实改了标题/断言**。原始 opus M4 变异（把 `resolveTick` 的 `judgedAtMs` 改算成 tick 名义
// 时刻）在这条被动路径上被结构性掩蔽了两层，两处都各自单独验证过会保持全绿：
//   1. 直接改 `advance()` 里调 `resolveTick(obj, tick, false, trackTimeMs)` 的实参为
//      `tick.time`——`resolveTick` 内部 `stackTimeMs(atTimeMs)` 用 `Math.max(atTimeMs,
//      lastAdvanceTimeMs)` 钳位，而 `lastAdvanceTimeMs` 在 `advance()` 顶部已经被设成这次调用
//      的 `trackTimeMs`（严格晚于 `tick.time`），钳位会把它自动纠正回真实时刻。
//   2. 把 `stackTimeMs()` 的钳位机制整个移除（直接返回 `rawJudgedAtMs`）——因为这条被动路径
//      传进来的 `atTimeMs` 参数本来就已经是真实的 `trackTimeMs`（不依赖钳位纠正），移不移除
//      钳位对这条路径毫无影响。
// 两层验证见本票最终报告"M2/M3-passive/M4-passive 结构性掩蔽"一节。这条测试仍然有保留价值——
// 它验证的是"seekTo() 能正确用真实判定时刻把一次被动 tick miss 弹回去"这条行为本身没有回归，
// 只是不再声称自己是哪个具体变异编号的靶子。
test('seek：鼓卷 tick 被动过期 miss（真实发生时刻晚于名义时刻一个 hitWindowMs）——纯回归测试，不是任何变异编号的靶子', () => {
  const beatmap = taikoBeatmap(slider(1000))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const roll = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState
  const tick = roll.ticks[0]!

  // 一次都不敲，一口气推过第一个 tick 的过期点——真实 judgedAtMs = tick.time + hitWindowMs + 50。
  ruleset.advance(tick.time + tick.hitWindowMs + 50)
  assert.equal(tick.judged, true, '前置条件：tick 已经被动判 miss')
  assert.equal(tick.result, HitResult.IgnoreMiss)

  const M = tick.time + 1 // 严格早于真实判定时刻
  const popped = ruleset.seekTo(M)
  assert.equal(popped, 1, 'tick miss 应该被弹出')
  assert.equal(tick.judged, false, 'tick 在 M 时刻其实还没过期')

  const fresh = new TaikoRuleset()
  fresh.loadBeatmap(beatmap)
  fresh.advance(M)
  const freshTick = (fresh.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState).ticks[0]!
  assert.equal(freshTick.judged, false, '前置条件：fresh 实例在 M 时刻这个 tick 确实还没过期')
  assert.equal(ruleset.getScoreState().judgedCount, fresh.getScoreState().judgedCount)
})

// 26c 号票：M7t 变异守护——taiko 也有 Adaptive Speed 回退（`revertAdaptiveSpeed`），去掉调用会
// 让弹栈后 `speedChange` 继续停留在"撤销前"的值。手法与 `OsuRuleset.seek.test.mts` 的 M7 测试
// 同款：连续 8 次提前命中把 `recentRates` 队列填满制造一致趋势，回退最后一次、收敛后应该更
// 接近"只做了 7 次命中"的对照值。opus 核实方证明此前没有会红的测试（M7t 全绿）。
test('seek：Adaptive Speed 的速率反馈必须随判定一起回退（26c M7t）', () => {
  const objectCount = 9
  const spacing = 500
  const lines: string[] = []
  for (let i = 0; i < objectCount; i++) lines.push(circle(1000 + i * spacing, DON))
  const beatmap = taikoBeatmap(lines.join('\n'))

  const seeked = new TaikoRuleset()
  seeked.loadBeatmap(beatmap)
  seeked.enableAdaptiveSpeed(1)

  const hitTimes: number[] = []
  for (let i = 1; i <= 8; i++) {
    const t = 1000 + i * spacing - 10
    hitTimes.push(t)
    seeked.advance(t)
    seeked.applyInput({ type: 'press', action: 'centreLeft', timeMs: t })
  }
  seeked.advance(hitTimes[hitTimes.length - 1]! + 1000)
  const rateAfterAllHits = seeked.getGameplayRate()
  assert.notEqual(rateAfterAllHits, 1, '前置条件：连续提前命中应该已经把速率推离 1')

  const M = hitTimes[hitTimes.length - 1]! - 1
  seeked.seekTo(M)
  seeked.advance(M + 1000)
  const convergedAfterRevert = seeked.getGameplayRate()

  const reference = new TaikoRuleset()
  reference.loadBeatmap(beatmap)
  reference.enableAdaptiveSpeed(1)
  for (let i = 1; i <= 7; i++) {
    const t = 1000 + i * spacing - 10
    reference.advance(t)
    reference.applyInput({ type: 'press', action: 'centreLeft', timeMs: t })
  }
  reference.advance(M + 1000)
  const referenceRate = reference.getGameplayRate()

  const distToReference = Math.abs(convergedAfterRevert - referenceRate)
  const distToUnrevertedAll = Math.abs(convergedAfterRevert - rateAfterAllHits)
  assert.ok(
    distToReference < distToUnrevertedAll,
    `M7t：撤销第 8 次命中后应该更接近"只做了 7 次命中"的对照值——距参照 ${distToReference}，距"8 次全部生效" ${distToUnrevertedAll}`,
  )
  assert.ok(distToReference < 0.01, `距参照值应该在很小的残差内，实际 ${distToReference}`)
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"M3p"一条）：`TaikoRuleset.seek.test.mts` 已有的 M3 测试（上方
// "大音符第二击迟到"）只覆盖了"第二击晚到（timeMs>=obj.time）"这一种情形——`deliveryKeyMs`
// 在这种情形下会把 M3 变异的效果结构性掩蔽（26c 号票"item4"发现）。这里补上"第二击提前"的
// 情形：两只手都在 `obj.time` 之前完成大音符（975/976，obj.time=1000），此时 `deliveryKeyMs`
// 不会掩蔽 M3 变异，`seekTo(990)` 必须精确复原到"真的只播放到 990"的结果（此刻两次按键都已经
// 发生，强击应该已经判完）。
// ---------------------------------------------------------------------------------------------
test('seek：大音符两次提前命中（均早于名义时刻）——M3p 变异（resolveStrong 恒传 obj.time）的直接靶子', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,1,4,0:0:0:0:
256,192,2000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const target = ruleset.objectStates[0] as TaikoHitState

  ruleset.advance(960)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 975 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 976 })
  ruleset.advance(1100)
  assert.equal(target.strongJudged, true, '前置条件：两次提前命中应该已经真实完成强击判定')
  assert.equal(target.strongResult, HitResult.LargeBonus)

  const M = 990 // 晚于两次真实命中(975/976)，早于物件名义时刻(1000)——M3p 变异会把两次命中的
  // `judgedAtMs` 都错算成 1000（恒传 `obj.time`），本该保留的强击判定会被误判"发生在 M 之后"
  // 而被撤销。
  const popped = ruleset.seekTo(M)
  assert.equal(popped, 0, '真实判定(975/976)都早于 M(990)，不应该有任何条目被弹栈——M3p 变异下这里会是>0')
  assert.equal(target.strongJudged, true, 'M3p 变异下这里会被错误地撤销成 false')
  assert.equal(target.strongResult, HitResult.LargeBonus)
  assert.equal(ruleset.getScoreState().totalScore, 500350)
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"M4i"一条）：现有的"鼓卷 tick 被动过期 miss"测试只覆盖了 tick
// 的被动（过期）判定路径——`resolveTick` 的输入路径（真实按键提前命中 tick）没有专门的 seek
// 回归。构造一次提前命中（1230，tick.time=1250），`seekTo(1248)`（晚于真实命中,早于 tick 名义
// 时刻）：M4i 变异会把这次命中的 `judgedAtMs` 错算成 tick.time(1250)，导致回退到 1248 时把它
// 误判"发生在 M 之后"而撤销。
// ---------------------------------------------------------------------------------------------
test('seek：鼓卷 tick 提前命中（真实发生时刻早于 tick 名义时刻）——M4i 变异（输入路径 resolveTick 传 tick.time）的直接靶子', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,2,0,L|456:192,1,280
256,192,3000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const roll = ruleset.objectStates[0] as import('./TaikoRuleset.ts').TaikoDrumRollState
  const tick = roll.ticks[2]!
  assert.equal(tick.time, 1250, '前置条件：与已核实的复现脚本对齐,tick[2].time 应该是 1250')

  const hit = tick.time - 20 // 1230，提前命中
  ruleset.advance(hit - 8)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: hit })
  ruleset.advance(tick.time + 100) // 推过 tick 名义时刻，确认这次命中确实是"提前"而不是"被动过期"

  const M = tick.time - 2 // 1248：晚于真实命中(1230)，早于 tick 名义时刻(1250)
  const popped = ruleset.seekTo(M)
  assert.equal(popped, 0, '真实命中(1230)早于 M(1248)，不应该被弹栈——M4i 变异下这里会是>0')
  assert.equal(ruleset.getScoreState().totalScore, 10, 'M4i 变异下这里会是 0（这次命中被误撤销）')
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"MLt"一条）：`pressLog` 必须按 `deliveredAtMs`（投递键）截断/
// 排序，不能退回原始 `timeMs`——MLt 变异模拟"退回原始 timeMs"。用回溯按键（每次按键的原始时刻
// 都比"投递帧"早 15ms）构造场景：`recomputeSwellProgress` 用 `timeMs` 排序会把按键顺序算错，
// 用 `deliveredAtMs`（现行实现）才会得到与"真的只播放到 M"一致的 `hitsSoFar`/`lastWasCentre`。
// ---------------------------------------------------------------------------------------------
test('seek：摇铃按键全部回溯投递（原始时刻早于投递帧 15ms）——MLt 变异（pressLog 退回 timeMs）的直接靶子', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
256,192,4000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const swell = ruleset.objectStates[0] as TaikoSwellState

  // 6 次交替左右敲击，每次原始时刻都比"投递帧"（下一次 advance() 的时刻）早 15ms。
  let alternateCentre = true
  for (let i = 0; i < 6; i++) {
    const deliverFrame = 1100 + i * 100
    const raw = deliverFrame - 15
    if (deliverFrame > 1700) break
    ruleset.advance(deliverFrame)
    ruleset.applyInput({ type: 'press', action: alternateCentre ? 'centreLeft' : 'rimLeft', timeMs: raw })
    alternateCentre = !alternateCentre
  }
  ruleset.advance(1800)

  const M = 1390 // 严格介于第 3 次投递帧(1300)与第 4 次投递帧(1400)之间
  ruleset.seekTo(M)

  const fresh = new TaikoRuleset()
  fresh.loadBeatmap(beatmap)
  let freshAlternate = true
  for (let i = 0; i < 3; i++) {
    const deliverFrame = 1100 + i * 100
    const raw = deliverFrame - 15
    fresh.advance(deliverFrame)
    fresh.applyInput({ type: 'press', action: freshAlternate ? 'centreLeft' : 'rimLeft', timeMs: raw })
    freshAlternate = !freshAlternate
  }
  fresh.advance(M)
  const freshSwell = fresh.objectStates[0] as TaikoSwellState

  assert.equal(swell.hitsSoFar, freshSwell.hitsSoFar, `seek(${M}) 应该与"只播放到 M"一致——MLt 变异下这里会不一致`)
  assert.equal(swell.lastWasCentre, freshSwell.lastWasCentre)
  assert.equal(swell.hitsSoFar, 3, '前置条件：前 3 次投递帧(1100/1200/1300)都<=M(1390)，第 4 次(1400)>M')
  assert.equal(swell.lastWasCentre, true)
})
