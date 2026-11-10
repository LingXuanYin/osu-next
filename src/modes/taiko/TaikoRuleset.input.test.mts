// 25e 号票段 0：taiko 的输入事件通知（`ModeRuleset.setInputListener`）。
//
// seam 只取 ModeRuleset 的公开接口（loadBeatmap / applyInput / setInputListener / setSoundListener /
// getScoreState）、replay/patch.ts 的公开函数（attachPlaybackPatch / attachRecordingPatch）、
// ReplayPlayer.advanceTo 与 autoplay 生成器。不 stub 私有方法，不直接调 triggerDrumFeedback。
// "没有声音监听时照样发通知"这一条专门盯住一根拔线：通知若挪进 triggerDrumFeedback，它第一行在没有
// 声音监听时就返回，视觉通知会整段丢失。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset, type TaikoInputEvent } from './TaikoRuleset.ts'
import type { RulesetInputEvent, RulesetSoundEvent } from '../types.ts'
import { generateTaikoAutoplayFrames } from '../../replay/autoplay/taiko.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { attachPlaybackPatch, attachRecordingPatch } from '../../replay/patch.ts'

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

const DON = 0 // hitnormal，centre
const KAT = 2 // whistle，rim

function circle(time: number, hitSound: number): string {
  return `256,192,${time},1,${hitSound},0:0:0:0:`
}

function recordInputs(ruleset: TaikoRuleset): RulesetInputEvent[] {
  const events: RulesetInputEvent[] = []
  ruleset.setInputListener((e) => events.push(e))
  return events
}

function recordSounds(ruleset: TaikoRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('U1 自动游玩：生成的帧经 ReplayPlayer.advanceTo 施加，通知按序收到每个按下的动作与时刻', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap([circle(1000, DON), circle(1500, KAT)].join('\n')))
  const events = recordInputs(ruleset)
  const frames = generateTaikoAutoplayFrames(ruleset)
  assert.equal(frames.length, 2, '两个单击应当各生成一帧按下')

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 2000)

  assert.deepEqual(events, [
    { type: 'press', action: 'centreLeft', timeMs: 1000 },
    { type: 'press', action: 'rimLeft', timeMs: 1500 },
  ])
})

test('按下与松开都发：直接 applyInput，松开的动作与时刻照原样给出', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'release', action: 'centreLeft', timeMs: 1100 })

  assert.deepEqual(events, [
    { type: 'press', action: 'centreLeft', timeMs: 1000 },
    { type: 'release', action: 'centreLeft', timeMs: 1100 },
  ])
})

test('没有声音监听时照样发通知（视觉通知独立于 triggerDrumFeedback 的声音门）', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  const events = recordInputs(ruleset) // 故意不挂 setSoundListener

  ruleset.applyInput({ type: 'press', action: 'rimRight', timeMs: 1000 })

  assert.deepEqual(events, [{ type: 'press', action: 'rimRight', timeMs: 1000 }])
})

test('U3 观战：attachPlaybackPatch 生效时，从外面调 applyInput（模拟用户自己按）不产生通知', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  const events = recordInputs(ruleset)
  attachPlaybackPatch(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'release', action: 'centreLeft', timeMs: 1100 })

  assert.deepEqual(events, [])
})

test('U4 暂停：attachRecordingPatch 的闸门为假时不产生通知，为真时照发一次', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  const events = recordInputs(ruleset)
  let playing = false
  attachRecordingPatch(
    ruleset,
    () => {},
    () => playing,
  )

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  assert.deepEqual(events, [], '闸门为假：整条输入被丢弃，不发通知')

  playing = true
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  assert.deepEqual(events, [{ type: 'press', action: 'centreLeft', timeMs: 1000 }])
})

test('U5 不变量：同一帧序列，挂了通知与没挂通知，getScoreState 与声音事件序列逐项相同', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, KAT), circle(2000, 4)].join('\n'))
  function run(withInputListener: boolean): { state: ReturnType<TaikoRuleset['getScoreState']>; sounds: RulesetSoundEvent[] } {
    const ruleset = new TaikoRuleset()
    ruleset.loadBeatmap(beatmap)
    const sounds = recordSounds(ruleset)
    if (withInputListener) recordInputs(ruleset)
    const frames = generateTaikoAutoplayFrames(ruleset)
    // 不挂回放补丁：补丁把实例的 applyInput 换成空函数，通知路径若误调 applyInput 会被它吞掉，测不出来。
    // 这里施加到原始方法上，让"通知里多施加一次"在状态与声音序列里可见。
    const apply = (action: unknown): void => ruleset.applyInput(action as TaikoInputEvent)
    new ReplayPlayer(frames, apply).advanceTo(ruleset, 3000)
    // 再喂一次没有对应物件的按下（走 LastOrDefault 回退的声音路径），两边都要一致。
    apply({ type: 'press', action: 'rimLeft', timeMs: 2600 })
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
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  recordInputs(ruleset)
  const direct = ruleset.applyInput.bind(ruleset)
  let calls = 0
  ruleset.applyInput = (input: TaikoInputEvent) => {
    calls++
    direct(input)
  }

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'release', action: 'centreLeft', timeMs: 1100 })

  assert.equal(calls, 2, '两次外部调用各一次；通知路径里多出来的回调会让它超过 2')
})

// 25e 段 1：被 Single Tap 拦下的按下（官方拦截器排在计数触发器之后、鼓面之前，`TaikoModSingleTap.cs:56`、`RulesetInputManager.cs:174-184`）。
// 渲染器的 SG 门把它标成 `blocked` 再交给 applyInput：通知照发（计数器要数，带 blocked 让鼓面不亮），判定与发声一概不做，
// 回放录下的就是这一帧，重放时同样只通知。
test('blocked 按下：通知带 blocked 照发一次；不判定、不发声、不影响之后的判定', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  const events = recordInputs(ruleset)
  const sounds = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000, blocked: true })

  assert.deepEqual(events, [{ type: 'press', action: 'centreLeft', timeMs: 1000, blocked: true }])
  assert.deepEqual(sounds, [], '被拦下的按下不发鼓面反馈音')
  assert.equal(ruleset.getScoreState().judgedCount, 0, '被拦下的按下不判定（对照：下面同一时刻的普通按下判出 Great）')

  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 })
  assert.equal(ruleset.getScoreState().judgedCount, 1, '对照：不带 blocked 的同一类按下照常判定')
  assert.ok(sounds.length > 0, '对照：普通按下发声')
})

test('blocked 按下经回放：录制闸门录下它，重放时照样只通知（回放的成绩状态与实况一致）', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, KAT)].join('\n'))
  const recorded: unknown[] = []
  const live = new TaikoRuleset()
  live.loadBeatmap(beatmap)
  attachRecordingPatch(
    live,
    (a) => recorded.push(a),
    () => true,
  )
  live.applyInput({ type: 'press', action: 'rimLeft', timeMs: 900, blocked: true })
  live.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  live.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1010, blocked: true })
  live.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1500 })
  live.advance(3000)
  assert.equal(recorded.length, 4, '四次按下（含两次被拦下的）都进录制')

  const replay = new TaikoRuleset()
  replay.loadBeatmap(beatmap)
  const events = recordInputs(replay)
  const sounds = recordSounds(replay)
  const patch = attachPlaybackPatch(replay)
  new ReplayPlayer(
    recorded.map((a) => ({ timeMs: (a as { timeMs: number }).timeMs, action: a })),
    patch.originalApplyInput,
  ).advanceTo(replay, 3000)

  assert.deepEqual(
    events.map((e) => [e.action, e.timeMs, e.blocked === true]),
    [
      ['rimLeft', 900, true],
      ['centreLeft', 1000, false],
      ['centreLeft', 1010, true],
      ['rimLeft', 1500, false],
    ],
  )
  assert.deepEqual(replay.getScoreState(), live.getScoreState(), '重放的成绩状态与实况逐项相同')
  assert.equal(sounds.filter((e) => e.kind === 'press').length, 2, '鼓面反馈音只有两次没被拦下的按下发')
})

// 25e 修复：回放期间真实按键不发声。e2e（T1）读的是游玩屏的打击音日志里 `kind: 'press'` 的条数，这一条在 ruleset 的声音事件上盯同一个量：
// 回放帧各发一次鼓面反馈音，外面按的 d / f / j / k 一次都不发。
const REAL_KEYS: readonly TaikoInputEvent['action'][] = ['centreLeft', 'rimLeft', 'centreRight', 'rimRight']

function pressSoundCount(sounds: readonly RulesetSoundEvent[]): number {
  return sounds.filter((e) => e.kind === 'press').length
}

test('U6 观战静音（发声面）：回放期间真实按键不发任何声音事件，回放帧照常各发一次鼓面反馈音', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(8000, DON)))
  const sounds = recordSounds(ruleset)
  const frames = [
    { timeMs: 2000, action: { type: 'press', action: 'centreLeft', timeMs: 2000 } },
    { timeMs: 3000, action: { type: 'press', action: 'rimRight', timeMs: 3000 } },
  ]
  const patch = attachPlaybackPatch(ruleset) // 游玩屏观战时装的补丁：真实输入的 applyInput 变空函数，回放帧走 originalApplyInput
  new ReplayPlayer(frames, patch.originalApplyInput).advanceTo(ruleset, 3500)
  assert.equal(pressSoundCount(sounds), 2, '回放帧该有的次数：两下按下各一次')
  const before = sounds.length

  REAL_KEYS.forEach((action, i) => {
    ruleset.applyInput({ type: 'press', action, timeMs: 3600 + i * 100 })
    ruleset.applyInput({ type: 'release', action, timeMs: 3650 + i * 100 })
  })

  assert.equal(pressSoundCount(sounds), 2, '真实按键贡献 0 次鼓面反馈音')
  assert.equal(sounds.length, before, '真实按键不产生任何声音事件')
})

test('setInputListener(null) 之后不再收到通知', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.setInputListener(null)
  ruleset.applyInput({ type: 'release', action: 'centreLeft', timeMs: 1100 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1200 })

  assert.deepEqual(events, [{ type: 'press', action: 'centreLeft', timeMs: 1000 }])
})
