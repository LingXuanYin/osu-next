// 25e 号票段 0：mania 的输入事件通知（`ModeRuleset.setInputListener`）。
//
// seam 只取 ModeRuleset 的公开接口（loadBeatmap / applyInput / setInputListener / setSoundListener /
// getScoreState）、replay/patch.ts 的公开函数、ReplayPlayer.advanceTo 与 autoplay 生成器。
// mania 的通知 action 是列号（`ManiaInputEvent.column`），type 是 press / release。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, type ManiaInputEvent } from './ManiaRuleset.ts'
import type { RulesetInputEvent, RulesetSoundEvent } from '../types.ts'
import { generateManiaAutoplayFrames } from '../../replay/autoplay/mania.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { attachPlaybackPatch, attachRecordingPatch } from '../../replay/patch.ts'

// 4K：x=64 落在列 0，x=192 落在列 1，x=448 落在列 3。
function maniaBeatmap(hitObjectLines: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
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
${hitObjectLines}
`,
    { onWarning: () => {} },
  )
}

const TAP_COL0_AT_1000 = '64,192,1000,1,0,0:0:0:0:'
const TAP_COL3_AT_1200 = '448,192,1200,1,0,0:0:0:0:'
const HOLD_COL1_1400_TO_1800 = '192,192,1400,128,0,1800:0:0:0:0:'

function recordInputs(ruleset: ManiaRuleset): RulesetInputEvent[] {
  const events: RulesetInputEvent[] = []
  ruleset.setInputListener((e) => events.push(e))
  return events
}

function recordSounds(ruleset: ManiaRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('U1 自动游玩：生成的帧经 ReplayPlayer.advanceTo 施加，通知按序收到每个按下与松开的列与时刻（含长条）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap([TAP_COL0_AT_1000, TAP_COL3_AT_1200, HOLD_COL1_1400_TO_1800].join('\n')))
  const events = recordInputs(ruleset)
  const frames = generateManiaAutoplayFrames(ruleset)
  assert.equal(frames.length, 6, '两个单点各一对按下/松开，一个长条一对头/尾')

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 2000)

  assert.deepEqual(events, [
    { type: 'press', action: 0, timeMs: 1000 },
    { type: 'release', action: 0, timeMs: 1001 },
    { type: 'press', action: 3, timeMs: 1200 },
    { type: 'release', action: 3, timeMs: 1201 },
    { type: 'press', action: 1, timeMs: 1400 },
    { type: 'release', action: 1, timeMs: 1800 },
  ])
})

test('按下与松开都发：直接 applyInput，action 是列号；松开即使该列此刻没有物件也照发', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(TAP_COL0_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ column: 2, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 2, action: 'release', timeMs: 1100 })

  assert.deepEqual(events, [
    { type: 'press', action: 2, timeMs: 1000 },
    { type: 'release', action: 2, timeMs: 1100 },
  ])
})

test('列号越界（applyInput 的早退）不发通知，按下与松开都一样', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(TAP_COL0_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ column: 4, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: -1, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 4, action: 'release', timeMs: 1100 })

  assert.deepEqual(events, [])
})

test('U3 观战：attachPlaybackPatch 生效时，从外面调 applyInput（模拟用户自己按）不产生通知', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(TAP_COL0_AT_1000))
  const events = recordInputs(ruleset)
  attachPlaybackPatch(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1100 })

  assert.deepEqual(events, [])
})

test('U4 暂停：attachRecordingPatch 的闸门为假时不产生通知，为真时照发一次', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(TAP_COL0_AT_1000))
  const events = recordInputs(ruleset)
  let playing = false
  attachRecordingPatch(
    ruleset,
    () => {},
    () => playing,
  )

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  assert.deepEqual(events, [], '闸门为假：整条输入被丢弃，不发通知')

  playing = true
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  assert.deepEqual(events, [{ type: 'press', action: 0, timeMs: 1000 }])
})

test('U5 不变量：同一帧序列，挂了通知与没挂通知，getScoreState 与声音事件序列逐项相同', () => {
  const beatmap = maniaBeatmap([TAP_COL0_AT_1000, TAP_COL3_AT_1200, HOLD_COL1_1400_TO_1800].join('\n'))
  function run(withInputListener: boolean): { state: ReturnType<ManiaRuleset['getScoreState']>; sounds: RulesetSoundEvent[] } {
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(beatmap)
    const sounds = recordSounds(ruleset)
    if (withInputListener) recordInputs(ruleset)
    const frames = generateManiaAutoplayFrames(ruleset)
    // 不挂回放补丁的理由见 TaikoRuleset.input.test.mts 的 U5：补丁会吞掉通知路径里的重入施加。
    const apply = (action: unknown): void => ruleset.applyInput(action as ManiaInputEvent)
    new ReplayPlayer(frames, apply).advanceTo(ruleset, 2500)
    // 再喂一次没有对应物件的按下（列反馈音与判定结果无关），两边都要一致。
    apply({ column: 2, action: 'press', timeMs: 2600 })
    return { state: ruleset.getScoreState(), sounds }
  }

  const without = run(false)
  const withListener = run(true)

  assert.ok(without.sounds.length > 0, '声音事件不能是空的，否则这条比较没有意义')
  assert.ok(without.state.judgedCount > 0, '判定不能是空的，否则这条比较没有意义')
  assert.deepEqual(withListener.state, without.state)
  assert.deepEqual(withListener.sounds, without.sounds)
})

test('U5b 不变量：挂着通知监听时，外面的两次 applyInput 只让 applyInput 被调用两次（通知路径不回调 applyInput，I1 的结构面）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(TAP_COL0_AT_1000))
  recordInputs(ruleset)
  const direct = ruleset.applyInput.bind(ruleset)
  let calls = 0
  ruleset.applyInput = (input: ManiaInputEvent) => {
    calls++
    direct(input)
  }

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1100 })

  assert.equal(calls, 2, '两次外部调用各一次；通知路径里多出来的回调会让它超过 2')
})

test('setInputListener(null) 之后不再收到通知', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(TAP_COL0_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.setInputListener(null)
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1100 })
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1200 })

  assert.deepEqual(events, [{ type: 'press', action: 0, timeMs: 1000 }])
})
