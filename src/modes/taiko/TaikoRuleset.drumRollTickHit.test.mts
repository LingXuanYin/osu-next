// 18g（D246）：鼓卷 tick 的判定时刻（`TaikoDrumRollTickState.judgedAtMs`，官方 `HitStateUpdateTime`）——ruleset 层的单测。
//
// **测的是哪一层**：`TaikoRuleset` 的 tick 状态（`objectStates` 里鼓卷的 `ticks[i]`）。命中时 `judgedAtMs` 等于那一下按键的时刻；
// 倒回到它之前时清回 null；从零播放与倒回再前进逐项相同。渲染器读的就是这份字段，所以这里是它的源头。
//
// 期望值来自夹具：tick 的时刻取谱面里的 tick，按键时刻取发给 `applyInput` 的那一次按键，不手抄。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset, type TaikoDrumRollState } from './TaikoRuleset.ts'

function taikoBeatmap(objectsOsu: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objectsOsu}
`,
    { onWarning: () => {} },
  )
}

/** 一条鼓卷的 tick 夹具：头在 1000 ms，长 1000 ms（`B|300:192,1,200` 是滑条型鼓卷；tick 的时刻由谱面的 tickRate 决定，不手写）。 */
const ROLL_OSU = `256,192,1000,2,0,B|300:192,1,200`

function rollOf(ruleset: TaikoRuleset): TaikoDrumRollState {
  const roll = ruleset.objectStates.find((o) => o.kind === 'drumroll') as TaikoDrumRollState | undefined
  assert.ok(roll, '夹具里应当有一条鼓卷')
  return roll
}

test('18g（D246）：tick 命中后，判定时刻等于那一下按键的时刻（不是 tick 的时刻，也不是投递键）', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(ROLL_OSU))
  const roll = rollOf(ruleset)
  const tick = roll.ticks[0]!
  assert.equal(tick.judgedAtMs, null, '判定前为空')

  const pressAt = tick.time + 7 // 比 tick 晚 7 ms，仍在判定窗口之内
  assert.ok(Math.abs(pressAt - tick.time) <= tick.hitWindowMs, '按键要在判定窗口之内')
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: pressAt })

  assert.equal(tick.judged, true, '按键判出了这个 tick')
  assert.equal(tick.result !== null, true, '判了结果')
  assert.equal(tick.judgedAtMs, pressAt, '判定时刻 = 那一下按键的时刻（官方 HitStateUpdateTime）')
})

test('18g（D246）：判定时刻与 tick 的时刻不同，且两次命中各自记下自己的按键时刻', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(ROLL_OSU))
  const roll = rollOf(ruleset)
  const [t0, t1] = [roll.ticks[0]!, roll.ticks[1]!]
  // 两次都要落在各自的判定窗口之内（窗口 ±125 ms）：若第一次晚于窗口，tick 0 会被被动判成 miss，那是另一条路径。
  const p0 = t0.time + 3
  const p1 = t1.time + 5
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: p0 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: p1 })
  assert.equal(t0.result !== null && t0.judgedAtMs === p0, true, 'tick 0 是命中，判定时刻为它的按键时刻')
  assert.equal(t1.result !== null && t1.judgedAtMs === p1, true, 'tick 1 是命中，判定时刻为它的按键时刻')
  assert.notEqual(t0.judgedAtMs, t0.time, '判定时刻不等于 tick 的时刻（按键晚于它）')
})

test('18g（D246）：倒回到 tick 判定之前，判定时刻回到空，与 judged / result 同步', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(ROLL_OSU))
  const roll = rollOf(ruleset)
  for (const tick of roll.ticks) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: tick.time })
  ruleset.advance(roll.endTime + 100)
  const tick = roll.ticks[roll.ticks.length - 1]!
  assert.notEqual(tick.judgedAtMs, null, '命中后有判定时刻')

  ruleset.seekTo(tick.time - 1)
  assert.equal(tick.judged, false, '判定被撤销')
  assert.equal(tick.result, null)
  assert.equal(tick.judgedAtMs, null, '判定时刻也回到空（m4 拔线的目标：倒回时不清 → 本用例红）')
})

test('18g（D246）：从零播放与倒回再前进，所有 tick 的判定时刻逐项相同', () => {
  const beatmap = taikoBeatmap(ROLL_OSU)
  // 每个 tick 之后 4 ms 按一下（在判定窗口之内），时刻取自谱面导出的 tick，不手写。
  const probe = new TaikoRuleset()
  probe.loadBeatmap(beatmap)
  const presses = rollOf(probe).ticks.map((t) => ({ action: 'centreLeft' as const, timeMs: t.time + 4 }))
  assert.ok(presses.length >= 3, '夹具需要至少 3 个 tick，才有"倒回到中间"的意义')

  const a = new TaikoRuleset()
  a.loadBeatmap(beatmap)
  for (const p of presses) a.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  a.advance(rollOf(a).endTime + 100)
  const fromZero = rollOf(a).ticks.map((t) => ({ judged: t.judged, result: t.result, judgedAtMs: t.judgedAtMs }))

  const b = new TaikoRuleset()
  b.loadBeatmap(beatmap)
  for (const p of presses) b.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  b.advance(rollOf(b).endTime + 100)
  const mid = presses[1]!.timeMs + 1
  b.seekTo(mid)
  // seek 约定：`seekTo(M)` 之后重新喂 (M, 原进度] 区间的真实按键（见 `types.ts` 头注释）。
  for (const p of presses) if (p.timeMs > mid) b.applyInput({ type: 'press', action: p.action, timeMs: p.timeMs })
  b.advance(rollOf(b).endTime + 100)
  const rewound = rollOf(b).ticks.map((t) => ({ judged: t.judged, result: t.result, judgedAtMs: t.judgedAtMs }))

  assert.deepEqual(rewound, fromZero, '倒回再前进的 tick 判定（含判定时刻）与从零播放逐项相同')
  assert.deepEqual(
    fromZero.map((t) => t.judgedAtMs),
    presses.map((p) => p.timeMs),
    '从零播放时，每个 tick 的判定时刻都是那一下按键的时刻',
  )
})

// 18b（D341）：命中 tick 的按键类型（官方 `DrawableDrumRollTick.cs:90`：咔键 → Rim，其余 → Centre），飞出的小音符按它定类型。

test('18b（D341）：tick 被咚键命中记 centre、被咔键命中记 rim；漏判与撤销时为 null', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(ROLL_OSU))
  const roll = rollOf(ruleset)
  const [t0, t1] = [roll.ticks[0]!, roll.ticks[1]!]
  assert.equal(t0.pressType ?? null, null, '判定前为 null')
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: t0.time + 3 })
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: t1.time + 4 })
  assert.equal(t0.pressType, 'centre', '咚键命中 → centre')
  assert.equal(t1.pressType, 'rim', '咔键命中 → rim')
  // 其余 tick 不按，推进到鼓卷结束之后被动漏判：漏判的 tick 不带按键类型。
  ruleset.advance(roll.endTime + 500)
  const missed = roll.ticks.find((t) => t.judged && t.result !== null && t !== t0 && t !== t1)
  assert.ok(missed, '至少一个漏判的 tick')
  assert.equal(missed.pressType ?? null, null, '漏判的 tick 没有按键类型')
  // 倒回到第一次按键之前：撤销时清回 null。
  ruleset.seekTo(t0.time - 50)
  assert.equal(t0.pressType ?? null, null, '撤销后清回 null')
  assert.equal(t1.pressType ?? null, null, '撤销后清回 null')
})

// 18b（D240）：鼓卷容器判定时刻（`containerJudgedAtMs`，官方 `HitStateUpdateTime = Result.TimeAbsolute`），鼓卷的 100 ms 淡出从它起算。

test('18b（D240）：容器判定要等所有 tick 定型；判定时刻 = 检测到它的那一帧，撤销时清回 null', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(ROLL_OSU))
  const roll = rollOf(ruleset)
  const last = roll.ticks[roll.ticks.length - 1]!
  assert.equal(roll.containerJudgedAtMs ?? null, null, '判定前为 null')
  for (const tick of roll.ticks.slice(0, -1)) ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: tick.time })
  // 过了 endTime，但最后一个 tick 的判定窗口还没走完：容器未判定。
  const early = Math.max(roll.endTime + 1, last.time + 1)
  assert.ok(early - last.time <= last.hitWindowMs, '夹具：这一刻仍在最后一个 tick 的窗口之内')
  ruleset.advance(early)
  assert.equal(roll.containerJudged, false, '最后一个 tick 未定型，容器未判定')
  assert.equal(roll.containerJudgedAtMs ?? null, null)
  const later = last.time + last.hitWindowMs + 3
  ruleset.advance(later)
  assert.equal(roll.containerJudged, true, '窗口走完，tick 被动漏判，容器判定')
  assert.equal(roll.containerJudgedAtMs, later, '容器判定时刻 = 检测到它的那一帧的轨道时间，不是 endTime')
  assert.notEqual(roll.containerJudgedAtMs, roll.endTime)
  ruleset.seekTo(roll.endTime - 100)
  assert.equal(roll.containerJudged, false, '倒回：容器判定撤销')
  assert.equal(roll.containerJudgedAtMs ?? null, null, '倒回：判定时刻清回 null')
})
