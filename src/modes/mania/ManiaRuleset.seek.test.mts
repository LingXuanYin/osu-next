// 26 号票：seek（逐物件判定回退）—— mania ruleset 的 `seekTo()` 单元测试。
//
// 验收条第 1 条（回退等于只播放到 M；前进回 T 等于回退前快照）在这里覆盖三类场景：普通 tap、
// 完整长条（头+尾）、"提前松手打断连击后重新博尾"（这条路径同时练到 `applyBodyJudgement` 的
// `atTimeMs` 修正——旧实现固定用 `hold.tailTime` 当 `judgedAtMs`，早松手场景下是错的，见
// `ManiaRuleset.ts` 的 `applyBodyJudgement` 头注释）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function maniaBeatmap(opts: { circleSize: number; hitObjectLines: string }): ReturnType<typeof parseBeatmap> {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${opts.circleSize}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${opts.hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

test('seek：三个 tap（跨两列）——回退到 M 等于只播放到 M；再前进回 T 等于回退前快照', () => {
  // column 0 (x=64) 与 column 1 (x=192)，4K：512/4=128px/列。
  const beatmap = maniaBeatmap({
    circleSize: 4,
    hitObjectLines: ['64,192,1000,1,0,0:0:0:0:', '192,192,1500,1,0,0:0:0:0:', '64,192,2000,1,0,0:0:0:0:'].join('\n'),
  })

  const rsT = new ManiaRuleset()
  rsT.loadBeatmap(beatmap)
  rsT.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  rsT.applyInput({ column: 1, action: 'press', timeMs: 1500 })
  rsT.applyInput({ column: 0, action: 'press', timeMs: 2000 })
  const snapshotT = rsT.getScoreState()
  assert.equal(snapshotT.combo, 3)
  assert.equal(snapshotT.judgedCount, 3)

  const M = 1200
  const rsFreshM = new ManiaRuleset()
  rsFreshM.loadBeatmap(beatmap)
  rsFreshM.applyInput({ column: 0, action: 'press', timeMs: 1000 })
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
  assert.equal(afterSeek.health, snapshotM.health)
  assert.equal((rsT.columnObjects[0] as { judged: boolean }).judged, true)
  assert.equal((rsT.columnObjects[1] as { judged: boolean }).judged, false)
  assert.equal((rsT.columnObjects[2] as { judged: boolean }).judged, false)

  // 再前进回 T：mania 是离散按键判定（同 osu!），调用方必须重新喂 (M,T] 区间的按键。
  rsT.applyInput({ column: 1, action: 'press', timeMs: 1500 })
  rsT.applyInput({ column: 0, action: 'press', timeMs: 2000 })
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.combo, snapshotT.combo)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
})

test('seek：长条头+尾——回退到"头已判、尾未判"的中途，isHolding 正确复原；前进回 T 复现完成结果', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,0,2000:0:0:0:0:' })

  const rsT = new ManiaRuleset()
  rsT.loadBeatmap(beatmap)
  rsT.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  rsT.applyInput({ column: 0, action: 'release', timeMs: 2000 })
  const snapshotT = rsT.getScoreState()
  assert.equal(snapshotT.combo, 2)
  assert.equal(snapshotT.judgedCount, 2)

  const M = 1500
  const popped = rsT.seekTo(M)
  assert.equal(popped, 3, '弹出尾判定，以及与它同一时刻发出的身体与长条本身（IgnoreHit，26 号票判定栈的每条都可撤销）')
  const hold = rsT.columnObjects[0] as {
    headJudged: boolean
    tailJudged: boolean
    isHolding: boolean
  }
  assert.equal(hold.headJudged, true, '头判定应该被保留')
  assert.equal(hold.tailJudged, false, '尾判定应该被撤销')
  assert.equal(hold.isHolding, true, '回退到 M 时应该仍处于按住状态（头按下、尚未松手）')
  assert.equal(rsT.getScoreState().combo, 1)
  assert.equal(rsT.getScoreState().judgedCount, 1)

  // 再前进：重新松手，应该复现回退前的完成结果。
  rsT.applyInput({ column: 0, action: 'release', timeMs: 2000 })
  const afterForward = rsT.getScoreState()
  assert.equal(afterForward.combo, snapshotT.combo)
  assert.equal(afterForward.judgedCount, snapshotT.judgedCount)
  assert.equal(afterForward.totalScore, snapshotT.totalScore)
})

test('seek：早松手打断连击（ComboBreak 发生在 tailTime 之前）——回退到"早松手之后、尾判定之前"的 M 应保留 ComboBreak', () => {
  // 这条用例专门核实 `applyBodyJudgement` 的 `atTimeMs` 修正：早松手发生在 1200，远早于
  // `tailTime=2000`；M=1600 严格晚于 1200、严格早于 2000——如果 `judgedAtMs` 仍然错误地钉在
  // `tailTime`（旧实现），`popAbove(1600)` 会把这条已经发生的 ComboBreak 也撤销掉，
  // 与"从零只播放到 1600"的状态（ComboBreak 已发生）不符。
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,0,2000:0:0:0:0:' })

  const rsT = new ManiaRuleset()
  rsT.loadBeatmap(beatmap)
  rsT.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 头 Perfect，combo=1
  rsT.applyInput({ column: 0, action: 'release', timeMs: 1200 }) // 远早于 tailTime，ComboBreak
  assert.equal(rsT.getScoreState().combo, 0, '前置条件：ComboBreak 已清零连击')
  const hold = rsT.columnObjects[0] as { bodyJudged: boolean; bodyBroken: boolean; tailJudged: boolean }
  assert.equal(hold.bodyJudged, true)
  assert.equal(hold.bodyBroken, true)

  const M = 1600
  const rsFreshM = new ManiaRuleset()
  rsFreshM.loadBeatmap(beatmap)
  rsFreshM.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  rsFreshM.applyInput({ column: 0, action: 'release', timeMs: 1200 })
  rsFreshM.advance(M)
  const snapshotM = rsFreshM.getScoreState()
  assert.equal(snapshotM.combo, 0, '前置条件：fresh-to-M 也应该已经发生过 ComboBreak')

  const popped = rsT.seekTo(M)
  assert.equal(popped, 0, 'ComboBreak 的 judgedAtMs=1200 < M=1600，不应该被弹出')
  assert.equal(hold.bodyJudged, true, 'ComboBreak 应该被保留——它已经真实发生过')
  assert.equal(hold.bodyBroken, true)
  assert.equal(hold.tailJudged, false)
  assert.equal(rsT.getScoreState().combo, snapshotM.combo)
  assert.equal(rsT.getScoreState().judgedCount, snapshotM.judgedCount)
})

test('seek 成本：回退跨度只取决于 (M,T] 区间内的物件数', () => {
  const lines: string[] = []
  for (let i = 0; i < 100; i++) lines.push(`64,192,${1000 + i * 200},1,0,0:0:0:0:`)
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: lines.join('\n') })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const objs = ruleset.columnObjects as readonly { time: number }[]
  for (const o of objs) ruleset.applyInput({ column: 0, action: 'press', timeMs: o.time })
  assert.equal(ruleset.getScoreState().judgedCount, 100)

  const last = objs[objs.length - 1]!
  const popped = ruleset.seekTo(last.time - 1)
  assert.equal(popped, 1, '只应该弹出最后一个物件自己的判定')
})

// 26b 号票验收条第 5 条：`popped` 只反映"判定栈里有多少条目满足 judgedAtMs>targetMs"，一个
// "清空重来、从零逐步 advance() 重放到目标时刻"的错误实现（归档同款陷阱）一样能报出正确的
// `popped`。这里用注入的工作量计数器（advance() 调用次数，不是墙钟）直接测"seekTo() 内部干了
// 多少活"，并对比回退到早期物件与末尾物件两种目标位置——归档式重放的调用次数会随目标位置在
// 整曲里的绝对位置线性增长，本实现两者应该相等且是与物件总数无关的小常数。
test('seek 成本（work counter）：seekTo() 内部 advance() 调用次数是 O(1)，不随目标位置的绝对位置增长', () => {
  const lines: string[] = []
  for (let i = 0; i < 100; i++) lines.push(`64,192,${1000 + i * 200},1,0,0:0:0:0:`)
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: lines.join('\n') })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const objs = ruleset.columnObjects as readonly { time: number }[]
  for (const o of objs) ruleset.applyInput({ column: 0, action: 'press', timeMs: o.time })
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

// 26c 号票：M7m 变异守护——mania 也有 Adaptive Speed 回退（`revertAdaptiveSpeed`），去掉调用会
// 让弹栈后 `speedChange` 继续停留在"撤销前"的值。手法同 `OsuRuleset.seek.test.mts`/
// `TaikoRuleset.seek.test.mts` 的 M7/M7t 测试：连续 8 次提前命中把 `recentRates` 队列填满制造
// 一致趋势，回退最后一次、收敛后应该更接近"只做了 7 次命中"的对照值。opus 核实方证明此前没有
// 会红的测试（M7m 全绿）。
test('seek：Adaptive Speed 的速率反馈必须随判定一起回退（26c M7m）', () => {
  const objectCount = 9
  const spacing = 500
  const lines: string[] = []
  for (let i = 0; i < objectCount; i++) lines.push(`64,192,${1000 + i * spacing},1,0,0:0:0:0:`)
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: lines.join('\n') })

  const seeked = new ManiaRuleset()
  seeked.loadBeatmap(beatmap)
  seeked.enableAdaptiveSpeed(1)

  const hitTimes: number[] = []
  for (let i = 1; i <= 8; i++) {
    const t = 1000 + i * spacing - 10
    hitTimes.push(t)
    seeked.advance(t)
    seeked.applyInput({ column: 0, action: 'press', timeMs: t })
  }
  seeked.advance(hitTimes[hitTimes.length - 1]! + 1000)
  const rateAfterAllHits = seeked.getGameplayRate()
  assert.notEqual(rateAfterAllHits, 1, '前置条件：连续提前命中应该已经把速率推离 1')

  const M = hitTimes[hitTimes.length - 1]! - 1
  seeked.seekTo(M)
  seeked.advance(M + 1000)
  const convergedAfterRevert = seeked.getGameplayRate()

  const reference = new ManiaRuleset()
  reference.loadBeatmap(beatmap)
  reference.enableAdaptiveSpeed(1)
  for (let i = 1; i <= 7; i++) {
    const t = 1000 + i * spacing - 10
    reference.advance(t)
    reference.applyInput({ column: 0, action: 'press', timeMs: t })
  }
  reference.advance(M + 1000)
  const referenceRate = reference.getGameplayRate()

  const distToReference = Math.abs(convergedAfterRevert - referenceRate)
  const distToUnrevertedAll = Math.abs(convergedAfterRevert - rateAfterAllHits)
  assert.ok(
    distToReference < distToUnrevertedAll,
    `M7m：撤销第 8 次命中后应该更接近"只做了 7 次命中"的对照值——距参照 ${distToReference}，距"8 次全部生效" ${distToUnrevertedAll}`,
  )
  assert.ok(distToReference < 0.01, `距参照值应该在很小的残差内，实际 ${distToReference}`)
})

// ---------------------------------------------------------------------------------------------
// 26d 号票（opus 核实 26c 号票"MLm"一条）：`holdInputLog` 必须按 `deliveredAtMs`（投递键）截断/
// 排序，不能退回原始 `timeMs`——MLm 变异模拟"退回原始 timeMs"。用回溯松手（原始时刻 1990，
// 但因为 8ms 逐帧推进,直到 2008 帧才真正被 `applyInput` 处理）构造场景：`recomputeHoldingState`
// 用 `timeMs` 排序会把这次松手排在 M=2000 之前（1990<=2000）,误判成"已经松手"；用
// `deliveredAtMs`（现行实现,=2008）才会正确保留在 M=2000 时仍在按住的状态。
// ---------------------------------------------------------------------------------------------
test('seek：长条松手回溯投递（原始时刻早于投递帧 18ms）——MLm 变异（holdInputLog 退回 timeMs）的直接靶子', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,0,2000:0:0:0:0:' })

  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  for (let t = 0; t <= 1008; t += 8) ruleset.advance(t)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  for (let t = 1016; t <= 2008; t += 8) ruleset.advance(t)
  // 原始时刻 1990（早于 M=2000），但要到 2008 这一帧的 advance() 之后才真正被投递——
  // `deliveredAtMs` 因此是 2008，晚于 M。
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1990 })
  for (let t = 2016; t <= 3000; t += 8) ruleset.advance(t)

  const M = 2000
  ruleset.seekTo(M)
  const hold = ruleset.columnObjects[0] as { isHolding: boolean }
  assert.equal(hold.isHolding, true, `seek(${M}) 时松手(原始 1990，投递 2008)还没被真正投递——MLm 变异下这里会是 false`)

  const fresh = new ManiaRuleset()
  fresh.loadBeatmap(beatmap)
  for (let t = 0; t <= 1008; t += 8) fresh.advance(t)
  fresh.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  for (let t = 1016; t <= M; t += 8) fresh.advance(t)
  const freshHold = fresh.columnObjects[0] as { isHolding: boolean }
  assert.equal(freshHold.isHolding, true, '前置条件：fresh 实例只播放到 M(2000)，松手(投递帧 2008)还没发生')
  assert.equal(hold.isHolding, freshHold.isHolding)
})
