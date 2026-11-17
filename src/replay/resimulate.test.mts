// 30 号票：成绩详情页的统计由「谱面 + 回放」重新模拟得出（`resimulateReplay`）。
//
// 这里测的是这条接缝本身：给它一份生谱面和一份录下来的 `Replay`，它给出的终局 `ModeRulesetScoreState` 必须与
// 原局（现场打、边打边录）逐项一致——总分、准确率、最大连击、评级、判定计数、命中事件序列。
// 「原局」这一侧按 `Gameplay.svelte` 的现场装配方式（烤 mod 的谱面、`mods`/`rawDifficulty` 选项、按 mod 定的时钟速率）
// 手工驱动，不经过 `resimulateReplay`，所以两边是独立的路径，相等才有意义。
//
// **无渲染上下文**：`node --test` 里没有 `document`、`window`、WebGL。`resimulateReplay` 能在这里跑完，
// 就是 spec「`ModeRuleset` 可无渲染上下文加载」的直接证明（第一个测试单独把这一点钉出来）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap } from '../beatmap/types.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import { getLastObjectTime } from '../beatmap/parser.ts'
import { computeTimeRampBounds, applyTimeRampRate } from '../mods/timeRamp.ts'
import { WIND_UP_DEF, WIND_DOWN_DEF, ADAPTIVE_SPEED_DEF } from '../mods/rateModDefs.ts'
import { createModeRuleset } from '../modes/registry.ts'
import type { ModeRulesetScoreState } from '../modes/types.ts'
import { computeUnstableRate } from '../scoring/unstableRate.ts'
import { HitResult, isHit } from '../scoring/hitResult.ts'
import { createReplayRecorder } from './recorder.ts'
import { attachRecordingPatch } from './patch.ts'
import { ReplayPlayer } from './player.ts'
import { generateAutoplayFrames } from './autoplay/index.ts'
import type { Replay, ReplayFrame } from './types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'
import { resimulateReplay } from './resimulate.ts'

const TAIL_MS = 5000

function parse(text: string): Beatmap {
  return parseBeatmap(text, { onWarning: () => {} })
}

/** 与 `liveRecordPlaybackFidelity.test.mts` 同一个约定：命中事件里 `hitObject`/`lastHitObject` 是各自 ruleset 实例私有的对象引用，
 *  两次模拟之间引用必然不同，比的是「发生了什么」。
 *
 *  **只有「有时间判定窗的命中」比 `timeOffsetMs`**：被动判出的结果（miss、鼓卷末端、滑条尾……）的偏差是「这次 `advance` 把时间推到了哪」减去物件时刻，
 *  取决于推进的步长（官方同样取决于帧间隔）。UR、平均偏差、时间分布直方图只读有判定窗的命中（`affectsUnstableRate`、`resultsHistogram` 的同一条过滤），
 *  没有任何消费者读被动结果的偏差。 */
function normalizeHitEvents(events: ModeRulesetScoreState['hitEvents']) {
  return events.map((e) => ({
    result: e.result,
    timeOffsetMs: e.hasHitWindows && isHit(e.result) ? e.timeOffsetMs : null,
    gameplayRate: e.gameplayRate,
    position: e.position,
    hasHitWindows: e.hasHitWindows,
  }))
}

/**
 * 原局：照 `Gameplay.svelte` 的装配方式现场驱动一局，同时录下回放。`frames === undefined` 时用该模式的 autoplay 生成器出一套满分输入
 * （生成器读的是已装配好的 ruleset，所以先在一台探针 ruleset 上生成，再在真正打的那台上喂）。
 */
function playLive(
  beatmap: Beatmap,
  mods: readonly string[],
  frames?: readonly ReplayFrame[],
  playUntilMs?: number,
  modSettings: SelectedModSettings = {},
): { state: ModeRulesetScoreState; replay: Replay } {
  const mode = beatmap.general.mode
  const played = applyModsToBeatmap(beatmap, mods)
  const options = { mods, modSettings, rawDifficulty: beatmap.difficulty }

  const script =
    frames ??
    (() => {
      const probe = createModeRuleset(mode)
      probe.loadBeatmap(played, options)
      return generateAutoplayFrames(mode, probe)
    })()

  const ruleset = createModeRuleset(mode)
  ruleset.loadBeatmap(played, options)
  const recorder = createReplayRecorder(mode, mods, modSettings)
  attachRecordingPatch(ruleset, recorder.record, () => true)
  const player = new ReplayPlayer(script, (action) => ruleset.applyInput(action))

  // 速率：三簇速率 mod 各走各的（`Gameplay.svelte` 的 `determineRateMode`），这里直接用底层的纯函数写一遍作为「原局」。
  // 现场每个渲染帧同步一次速率；这里每个输入帧同步一次（输入帧的时刻就是判定发生的时刻）。
  const firstMs = played.hitObjects[0]!.time
  const bounds = computeTimeRampBounds(firstMs, getLastObjectTime(played))
  const rampDef = mods.includes('WU') ? WIND_UP_DEF : mods.includes('WD') ? WIND_DOWN_DEF : null
  const adaptive = mods.includes('AS')
  const rateAt = (t: number): number => (rampDef ? applyTimeRampRate(t, rampDef.initialRate.default, rampDef.finalRate.default, bounds) : clockRateForMods(mods, modSettings))
  if (adaptive) ruleset.enableAdaptiveSpeed?.(ADAPTIVE_SPEED_DEF.initialRate.default)
  else ruleset.setGameplayRate(rateAt(script[0]!.timeMs))
  for (const frame of script) {
    if (!adaptive) ruleset.setGameplayRate(rateAt(frame.timeMs))
    player.advanceTo(ruleset, frame.timeMs)
  }
  player.advanceTo(ruleset, Math.max(script[script.length - 1]!.timeMs, playUntilMs ?? 0) + TAIL_MS)
  return { state: ruleset.getScoreState(), replay: recorder.finish() }
}

/** 逐项断言两份终局状态一致。 */
function assertSameOutcome(actual: ModeRulesetScoreState, expected: ModeRulesetScoreState, label: string): void {
  assert.equal(actual.totalScore, expected.totalScore, `${label}: 总分`)
  assert.equal(actual.accuracy, expected.accuracy, `${label}: 准确率`)
  assert.equal(actual.highestCombo, expected.highestCombo, `${label}: 最大连击`)
  assert.equal(actual.rank, expected.rank, `${label}: 评级`)
  assert.equal(actual.hasFailed, expected.hasFailed, `${label}: 失败标志`)
  assert.equal(actual.judgedCount, expected.judgedCount, `${label}: 已判定数`)
  assert.equal(actual.totalCount, expected.totalCount, `${label}: 总可判定数`)
  assert.deepEqual([...actual.scoreResultCounts.entries()].sort(), [...expected.scoreResultCounts.entries()].sort(), `${label}: 判定计数`)
  assert.deepEqual([...actual.maximumResultCounts.entries()].sort(), [...expected.maximumResultCounts.entries()].sort(), `${label}: 满分计数`)
  assert.deepEqual(normalizeHitEvents(actual.hitEvents), normalizeHitEvents(expected.hitEvents), `${label}: 命中事件序列`)
}

const OSU_THREE_CIRCLES = `osu file format v14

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
256,192,1000,1,0,0:0:0:0:
100,100,1500,1,0,0:0:0:0:
300,300,2000,1,0,0:0:0:0:
`

/** 三个圆圈各按在 +12 / −9 / +4 ms：圆圈 (x, y) 与 `OSU_THREE_CIRCLES` 一致，每次按下 1 ms 后松开。 */
function jitteredOsuFrames(offsets: readonly number[]): ReplayFrame[] {
  const circles = [
    { x: 256, y: 192, t: 1000 },
    { x: 100, y: 100, t: 1500 },
    { x: 300, y: 300, t: 2000 },
  ]
  const frames: ReplayFrame[] = []
  circles.forEach((c, i) => {
    const t = c.t + offsets[i]!
    frames.push({ timeMs: t, action: { kind: 'down', x: c.x, y: c.y, timeMs: t } })
    frames.push({ timeMs: t + 1, action: { kind: 'up', x: c.x, y: c.y, timeMs: t + 1 } })
  })
  return frames
}

test('无渲染上下文：node 里没有 document / window，重新模拟照样跑完', () => {
  assert.equal(typeof document, 'undefined')
  assert.equal(typeof window, 'undefined')
  const beatmap = parse(OSU_THREE_CIRCLES)
  const { replay } = playLive(beatmap, [], jitteredOsuFrames([12, -9, 4]))
  const state = resimulateReplay(beatmap, replay)
  assert.equal(state.judgedCount, 3)
})

test('osu!：按键有早有晚的一局，重新模拟的终局与原局逐项一致，命中偏差与 UR 与手算一致', () => {
  const beatmap = parse(OSU_THREE_CIRCLES)
  const live = playLive(beatmap, [], jitteredOsuFrames([12, -9, 4]))
  const resim = resimulateReplay(beatmap, live.replay)

  assertSameOutcome(resim, live.state, 'osu! 无 mod')
  // 手算锚点（与被测代码无关）：三次按下的偏差是 +12、−9、+4 ms，全部在 OD5 的 Great 窗内。
  assert.deepEqual(
    resim.hitEvents.map((e) => e.timeOffsetMs),
    [12, -9, 4],
  )
  assert.equal(resim.scoreResultCounts.get(HitResult.Great), 3)
  // UR = 10 × 偏差的标准差；偏差 {12, −9, 4} 的均值 7/3，方差 (93.44 + 128.44 + 2.78) / 3 = 74.89（总体标准差 8.654）。
  const ur = computeUnstableRate(resim.hitEvents)
  assert.ok(ur !== null)
  assert.ok(Math.abs(ur - 86.54) < 0.05, `UR 实得 ${ur}`)
})

/** autoplay 帧里的按下 / 松开（每个圆圈一对）按圆圈整体平移：第 i 个圆圈的两帧都平移 `offsets[i]`；153 起 autoplay 还带物件之间的移动帧，不是这一局要平移的东西，先滤掉。 */
function shiftedPairs(frames: readonly ReplayFrame[], offsets: readonly number[]): ReplayFrame[] {
  return frames.filter((f) => (f.action as { kind: string }).kind !== 'move').map((f, i) => {
    const t = f.timeMs + offsets[Math.floor(i / 2)]!
    return { timeMs: t, action: { ...(f.action as object), timeMs: t } }
  })
}

test('osu! HR+DT：mods 跟着回放重新施加，命中事件带 DT 的 1.5 倍速率，UR 按速率换算，终局与原局一致', () => {
  const beatmap = parse(OSU_THREE_CIRCLES)
  const mods = ['HR', 'DT']
  const probe = createModeRuleset('osu')
  probe.loadBeatmap(applyModsToBeatmap(beatmap, mods), { mods, rawDifficulty: beatmap.difficulty })
  const frames = shiftedPairs(generateAutoplayFrames('osu', probe), [12, -9, 4])
  const live = playLive(beatmap, mods, frames)
  const resim = resimulateReplay(beatmap, live.replay)

  assertSameOutcome(resim, live.state, 'osu! HR+DT')
  assert.deepEqual(
    resim.hitEvents.map((e) => e.gameplayRate),
    [1.5, 1.5, 1.5],
  )
  // 同一组偏差 {12, −9, 4} 的 UR 是 86.54；DT 下逐事件除以 1.5。
  const ur = computeUnstableRate(resim.hitEvents)
  assert.ok(ur !== null && Math.abs(ur - 86.54 / 1.5) < 0.05, `UR 实得 ${ur}`)
})

test('osu! DT 速率改成 1.2（22i）：重新模拟读回放携带的设置值，命中事件带 1.2 倍速率，终局与原局一致', () => {
  const beatmap = parse(OSU_THREE_CIRCLES)
  const mods = ['DT']
  const settings: SelectedModSettings = { DT: { speed_change: 1.2 } }
  const probe = createModeRuleset('osu')
  probe.loadBeatmap(applyModsToBeatmap(beatmap, mods), { mods, modSettings: settings, rawDifficulty: beatmap.difficulty })
  const frames = shiftedPairs(generateAutoplayFrames('osu', probe), [12, -9, 4])
  const live = playLive(beatmap, mods, frames, undefined, settings)
  assert.deepEqual(live.replay.modSettings, { DT: { speed_change: 1.2 } }, '回放带上了非默认的设置值')
  const resim = resimulateReplay(beatmap, live.replay)

  assertSameOutcome(resim, live.state, 'osu! DT 1.2')
  assert.deepEqual(
    resim.hitEvents.map((e) => e.gameplayRate),
    [1.2, 1.2, 1.2],
  )
})

test('osu! Wind Up：命中事件的速率随谱面时间爬升（1000→1.00、1500→1.33、2000→1.50），与原局一致', () => {
  const beatmap = parse(OSU_THREE_CIRCLES)
  const live = playLive(beatmap, ['WU'], undefined)
  const resim = resimulateReplay(beatmap, live.replay)

  assertSameOutcome(resim, live.state, 'osu! WU')
  // 手算：爬升从第一个物件（1000）开始，到 1000 + 0.75 × (2000 − 1000) = 1750 到达 1.5；`Math.Round(·, 2)`。
  assert.deepEqual(
    resim.hitEvents.map((e) => e.gameplayRate),
    [1, 1.33, 1.5],
  )
})

test('osu! Adaptive Speed：速率由 ruleset 内部随判定演进，重新模拟与原局一致', () => {
  const beatmap = parse(OSU_THREE_CIRCLES)
  const live = playLive(beatmap, ['AS'], jitteredOsuFrames([12, -9, 4]))
  const resim = resimulateReplay(beatmap, live.replay)

  assertSameOutcome(resim, live.state, 'osu! AS')
  const rates = resim.hitEvents.map((e) => e.gameplayRate)
  assert.equal(rates[0], 1, '起始速率是官方默认的 1')
  assert.ok(rates[2]! > 1, `前两次命中之后速率应该已经被拉高，实得 ${rates.join(', ')}`)
})

test('回放在最后一个物件之前就停了：没有输入的物件照样被判完（miss），与原局一致', () => {
  // 在 12 s 处加第四个圆圈：它离回放最后一帧（~1 s）远超过任何「最后一帧之后再推进一小段」的尾巴。
  const beatmap = parse(OSU_THREE_CIRCLES + '256,192,12000,1,0,0:0:0:0:\n')
  // 只按第一个圆圈，之后再没有任何输入：后三个圆圈（1500、2000、12000）要靠时间流逝自动判 miss。
  // 原局那一侧推进到谱面末尾之后（`playLive` 的 `playUntilMs`），与现场游玩一直打到谱面结束一致。
  const live = playLive(beatmap, [], jitteredOsuFrames([0, 0, 0]).slice(0, 2), 12000)
  assert.equal(live.replay.frames.length, 2, '前置条件：录下来的回放只有第一个圆圈的两帧')
  const resim = resimulateReplay(beatmap, live.replay)

  assertSameOutcome(resim, live.state, '后三个圆圈无输入')
  assert.equal(resim.judgedCount, 4)
  assert.equal(resim.scoreResultCounts.get(HitResult.Great), 1)
  assert.equal(resim.scoreResultCounts.get(HitResult.Miss), 3)
})

// ---- 其余三个模式：autoplay 出一套满分输入，原局现场打并录制，重新模拟与之逐项一致 ----

test('taiko：重新模拟的终局与原局逐项一致（含鼓卷）', () => {
  const beatmap = parse(`osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1000,1,0,0:0:0:0:
256,192,1500,1,2,0:0:0:0:
256,192,2000,2,0,B|300:192,1,200
`)
  const live = playLive(beatmap, [])
  const resim = resimulateReplay(beatmap, live.replay)
  assertSameOutcome(resim, live.state, 'taiko')
  assert.ok(live.state.judgedCount > 0 && live.replay.frames.length > 0, '前置条件：原局确实打了东西')
})

test('catch：重新模拟的终局与原局逐项一致，命中事件没有时间判定窗', () => {
  const beatmap = parse(`osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
100,200,1000,1,0,0:0:0:0:
400,200,2500,1,0,0:0:0:0:
`)
  const live = playLive(beatmap, [])
  const resim = resimulateReplay(beatmap, live.replay)
  assertSameOutcome(resim, live.state, 'catch')
  assert.ok(live.replay.frames.length > 0, '前置条件：原局确实有输入')
  assert.equal(resim.scoreResultCounts.get(HitResult.Great), 2)
  assert.equal(computeUnstableRate(resim.hitEvents), null, 'catch 没有时间判定窗，UR 无意义')
})

test('mania：重新模拟的终局与原局逐项一致（含长条）', () => {
  const beatmap = parse(`osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
64,192,1000,1,0,0:0:0:0:
192,192,1500,1,0,0:0:0:0:
320,192,2000,128,0,2600:0:0:0:0:
`)
  const live = playLive(beatmap, [])
  const resim = resimulateReplay(beatmap, live.replay)
  assertSameOutcome(resim, live.state, 'mania')
  assert.ok(live.replay.frames.length > 0, '前置条件：原局确实有输入')
})

test('回放失败门：没有帧的非 autoplay 回放永不失败，满谱 miss 也不会 hasFailed（27-2）', () => {
  const beatmap = parse(OSU_THREE_CIRCLES)
  const empty: Replay = { formatVersion: 1, mode: 'osu', mods: [], frames: [] }
  const resim = resimulateReplay(beatmap, empty)
  assert.equal(resim.judgedCount, 3)
  assert.equal(resim.scoreResultCounts.get(HitResult.Miss), 3)
  assert.equal(resim.hasFailed, false)
})
