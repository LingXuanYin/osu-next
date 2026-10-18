// 25 号票验收条第 1 条："打完一局后能立刻重看这一局，判定结果与原局逐条一致"——本文件是这条的
// 直接落地：四个模式各跑一遍"真实录制 → 编码 → 解码 → 回放"的完整闭环，断言两侧的最终成绩状态、
// 判定分布、命中事件序列逐字段相等，而不是只看"总分差不多"这种弱断言（CLAUDE.md 点名过的陷阱）。
//
// 输入脚本直接复用各模式已经验证过的 autoplay 生成器（`autoplay/*.ts`）——这不是抄近路：
// `attachRecordingPatch` 补丁的是 `ruleset.applyInput` 这个方法本身（见 `patch.ts` 头注释），
// 不关心调用者是谁，所以"喂给它的输入是真人点击、autoplay 生成、还是这里的测试脚本"对这条录制通路
// 完全透明——用 autoplay 帧当输入源，测的正是"录制↔真实输入管线"这层接缝本身，不是在验证 autoplay
// 算法（那部分已经在 `autoplay/*.test.mts` 里单独测过）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { createReplayRecorder } from './recorder.ts'
import { attachRecordingPatch, attachPlaybackPatch } from './patch.ts'
import { encodeReplay, decodeReplay } from './codec.ts'
import { ReplayPlayer } from './player.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../modes/types.ts'
import type { RulesetId } from '../beatmap/types.ts'

import { OsuRuleset, type OsuInputEvent } from '../modes/osu/OsuRuleset.ts'
import { generateOsuAutoplayFrames } from './autoplay/osu.ts'
import { TaikoRuleset } from '../modes/taiko/TaikoRuleset.ts'
import { generateTaikoAutoplayFrames } from './autoplay/taiko.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { generateCatchAutoplayFrames } from './autoplay/catch.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { generateManiaAutoplayFrames } from './autoplay/mania.ts'

/** 抹掉两次判定结果里"引用不同、内容相同"的部分——`hitObject`/`lastHitObject` 是各自 ruleset
 *  实例私有的物件状态对象引用（`rulesetA`/`rulesetB` 是两个独立实例，物件对象天然不是同一个引用），
 *  直接 `deepEqual` 两个 `HitEvent[]` 会因为这两个字段的循环结构/身份差异而失真。真正要比较的是
 *  "发生了什么"（结果档位/时间偏移/位置/是否有历史窗口），不是"哪个对象实例"。 */
function normalizeHitEvents(events: ModeRulesetScoreState['hitEvents']) {
  return events.map((e) => ({
    result: e.result,
    timeOffsetMs: e.timeOffsetMs,
    gameplayRate: e.gameplayRate,
    position: e.position,
    hasHitWindows: e.hasHitWindows,
  }))
}

function roundtrip(mode: RulesetId, makeRuleset: () => ModeRuleset, generateFrames: (r: ModeRuleset) => ReturnType<typeof generateOsuAutoplayFrames>, beatmap: ReturnType<typeof parseBeatmap>) {
  const rulesetA = makeRuleset()
  rulesetA.loadBeatmap(beatmap)
  const scriptFrames = generateFrames(rulesetA)
  assert.ok(scriptFrames.length > 0, `${mode}: 脚本必须至少产生一帧输入，否则本测试没有测到任何东西`)

  const recorder = createReplayRecorder(mode, [])
  attachRecordingPatch(rulesetA, recorder.record, () => true)
  const scriptPlayer = new ReplayPlayer(scriptFrames, rulesetA.applyInput.bind(rulesetA))
  const endMs = scriptFrames[scriptFrames.length - 1]!.timeMs + 300
  scriptPlayer.advanceTo(rulesetA, endMs)
  const liveState = rulesetA.getScoreState()

  const replay = recorder.finish()
  assert.equal(replay.mode, mode)
  assert.equal(replay.frames.length, scriptFrames.length, '录制到的帧数必须与实际喂入的输入次数一致，不多不少')

  const decoded = decodeReplay(encodeReplay(replay))

  const rulesetB = makeRuleset()
  rulesetB.loadBeatmap(beatmap)
  const patch = attachPlaybackPatch(rulesetB)
  const playbackPlayer = new ReplayPlayer(decoded.frames, patch.originalApplyInput)
  playbackPlayer.advanceTo(rulesetB, endMs)
  const replayedState = rulesetB.getScoreState()

  assert.equal(replayedState.totalScore, liveState.totalScore, `${mode}: 总分必须逐位相等`)
  assert.equal(replayedState.accuracy, liveState.accuracy, `${mode}: 准确率必须逐位相等`)
  assert.equal(replayedState.combo, liveState.combo, `${mode}: 结束时连击必须相等`)
  assert.equal(replayedState.highestCombo, liveState.highestCombo, `${mode}: 最高连击必须相等`)
  assert.equal(replayedState.health, liveState.health, `${mode}: 结束时血量必须相等`)
  assert.equal(replayedState.hasFailed, liveState.hasFailed, `${mode}: 失败标志必须相等`)
  assert.equal(replayedState.rank, liveState.rank, `${mode}: 评级必须相等`)
  assert.equal(replayedState.judgedCount, liveState.judgedCount, `${mode}: 已判定数必须相等`)
  assert.equal(replayedState.totalCount, liveState.totalCount, `${mode}: 总可判定数必须相等`)
  assert.deepEqual(
    [...replayedState.scoreResultCounts.entries()].sort(),
    [...liveState.scoreResultCounts.entries()].sort(),
    `${mode}: 每个判定档次的计数必须逐一相等`,
  )
  assert.deepEqual(normalizeHitEvents(replayedState.hitEvents), normalizeHitEvents(liveState.hitEvents), `${mode}: 命中事件序列必须逐条一致（判定结果与原局逐条一致）`)
}

test('osu!：录制 → 编解码 → 回放，最终成绩状态与命中事件逐条一致', () => {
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
256,192,1000,1,0,0:0:0:0:
100,100,2000,2,0,L|300:100,1,200
256,192,3500,12,0,5500,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  roundtrip('osu', () => new OsuRuleset(), (r) => generateOsuAutoplayFrames(r as OsuRuleset), beatmap)
})

// **转盘为什么必须单独再断言一次**：上面的 `roundtrip` 比的是成绩状态与命中事件，
// 而转盘最致命的那次分叉（2026-09-12：现场 SS / 5976°，回放 F / 0°，见 `cursorTrack.ts`
// `samplesAfterSeq` 注释）**恰好可以在判定档次全对的情况下只体现在累计旋转量上**——
// 旋转量是 `spinnerProgress` 的输入，差一点就会翻掉一个 bonus tick。这条直接盯住那个量。
test('osu!：转盘的累计旋转量在录制回放两侧逐位相等', () => {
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
256,192,2000,12,0,4000,0:0:0:0:
`,
    { onWarning: () => {} },
  )

  const live = new OsuRuleset()
  live.loadBeatmap(beatmap)
  const frames = generateOsuAutoplayFrames(live)
  const recorder = createReplayRecorder('osu', [])
  attachRecordingPatch(live, recorder.record, () => true)
  const endMs = frames[frames.length - 1]!.timeMs + 300
  new ReplayPlayer(frames, (action) => live.applyInput(action as OsuInputEvent)).advanceTo(live, endMs)

  const replayed = new OsuRuleset()
  replayed.loadBeatmap(beatmap)
  const patch = attachPlaybackPatch(replayed)
  const decoded = decodeReplay(encodeReplay(recorder.finish()))
  new ReplayPlayer(decoded.frames, patch.originalApplyInput).advanceTo(replayed, endMs)

  const liveRotation = live.spinnerStates[0]!.totalRotationDeg
  assert.ok(liveRotation > 360, `现场这一局本身就得真的转起来，否则这条测试什么都没测到（实得 ${liveRotation}°）`)
  assert.equal(
    replayed.spinnerStates[0]!.totalRotationDeg,
    liveRotation,
    '回放的累计旋转量与原局不符——光标采样在转盘积分里被吞了',
  )
})

test('taiko：录制 → 编解码 → 回放，最终成绩状态与命中事件逐条一致', () => {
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

[HitObjects]
256,192,1000,1,0,0:0:0:0:
256,192,1500,1,2,0:0:0:0:
256,192,2000,2,0,B|300:192,1,200
`,
    { onWarning: () => {} },
  )
  roundtrip('taiko', () => new TaikoRuleset(), (r) => generateTaikoAutoplayFrames(r as TaikoRuleset), beatmap)
})

test('catch：录制 → 编解码 → 回放，最终成绩状态一致（无时间判定窗，命中事件恒为空）', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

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
`,
    { onWarning: () => {} },
  )
  roundtrip('catch', () => new CatchRuleset(), (r) => generateCatchAutoplayFrames(r as CatchRuleset), beatmap)
})

test('mania：录制 → 编解码 → 回放，最终成绩状态与命中事件逐条一致', () => {
  const beatmap = parseBeatmap(
    `osu file format v14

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
`,
    { onWarning: () => {} },
  )
  roundtrip('mania', () => new ManiaRuleset(), (r) => generateManiaAutoplayFrames(r as ManiaRuleset), beatmap)
})
