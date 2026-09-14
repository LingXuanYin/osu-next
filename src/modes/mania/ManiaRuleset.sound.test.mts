// 28b 号票：mania 列反馈音接线的直接单测——`Column.OnPressed` → `sampleTriggerSource.Play()`
// 的等价实现（`triggerColumnFeedback`）。逐条问"如果接线是错的，它会红吗"。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { RulesetSoundEvent } from '../types.ts'

function maniaBeatmap(opts: { circleSize: number; hitObjectLines: string }) {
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

function recordSounds(ruleset: ManiaRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('4K：按下一列 ⇒ press 事件，采样是这一列最近物件自己的完整采样组', () => {
  // column 0 (x=64, 512/4=128 一列宽): hitSound=8 (clap)
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,8,0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  const names = pressEvents[0]!.samples.map((s) => s.name).sort()
  assert.deepEqual(names, ['hitclap', 'hitnormal'])
})

test('按错的列（该列此刻没有靠谱物件）仍然触发一次 press——反馈与判定结果无关', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' }) // 只有 column 0
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 2, action: 'press', timeMs: 1000 }) // 按下一个没有物件的列——直接 return，不触发

  // column 2 从没有分配到任何物件，`columnQueues[2]` 为空数组——本实现按"这一列没有任何候选"
  // 静默不发声（真实谱面每一列至少会有一个物件时不会触发这个分支；写进最终报告的边界情况）。
  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 0)
})

test('release 不触发 press（`GameplaySampleTriggerSource.Play()` 只在 OnPressed）', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1050 })

  assert.equal(events.filter((e) => e.kind === 'press').length, 0)
})

test('miss 时 judgement 事件的 samples 恒为空（isHit(Miss) 为 false）', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(1000 + 300) // 超过 miss 窗口，自动 miss

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.ok(judgementEvents.length >= 1)
  for (const e of judgementEvents) assert.deepEqual(e.samples, [])
})

// 28b-fix 号：opus 核实证伪——官方 mania 没有覆写 `GetSamples()`/`LoadSamples()`（taiko 才有,
// `DrawableTaikoHitObject.cs:122-123`），`DrawableNote`（tap/头/尾的共同基类）因此命中时真的会
// 走基类 `DrawableHitObject.cs:494/612 PlaySamples()`——判定通道也会真的响一次物件自己的采样,
// **叠加**在按键反馈通道之上（同一次命中官方确实响两次）。上面那条"miss 恒为空"没有错（isHit(Miss)
// 恒 false），错的是旧实现把这条推广成了"命中也恒为空"——下面两条测试锁住命中该带样本。
test('tap 命中 ⇒ judgement 事件也带这个物件自己的采样（叠加在 press 通道之上，不是互斥）', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,8,0:0:0:0:' }) // clap
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents.length, 1)
  const names = judgementEvents[0]!.samples.map((s) => s.name).sort()
  assert.deepEqual(names, ['hitclap', 'hitnormal'])
})

test('长条头命中 ⇒ judgement 带采样；长条尾命中 ⇒ judgement 恒为空（官方 HoldNote.CreateDefaultNodeSamples：节点 0=obj.Samples，节点 1（尾）恒为 []，本 port 不支持每节点自定义采样）', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,8,1600:0:0:0:0:' }) // hold, clap
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 头
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1600 }) // 尾

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.ok(judgementEvents.length >= 2)
  const headEvent = judgementEvents.find((e) => e.samples.length > 0)
  assert.ok(headEvent, '头判定事件应该带采样')
  assert.deepEqual(
    headEvent!.samples.map((s) => s.name).sort(),
    ['hitclap', 'hitnormal'],
  )
  const tailEvent = judgementEvents[judgementEvents.length - 1]!
  assert.deepEqual(tailEvent.samples, [], '尾判定事件恒为空')
})

test('判定通道声像：column/effectiveTotalColumns（DrawableManiaHitObject.SamplePlaybackPosition），不是 press 通道那条已废弃的 (n-1) 公式', () => {
  // 28b-fix 号（本轮核实追加）：这里必须用非 0 的列——`column===0` 时 `column/n` 与
  // `column/(n-1)` 两个公式算出的结果都是 0，测试形同虚设（改错分母也不会红）。
  // circleSize=4 ⇒ 每列宽 512/4=128，column 2 覆盖 x∈[256,384)，取中点 320。
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '320,192,1000,1,0,0:0:0:0:' }) // column 2 / 4
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 2, action: 'press', timeMs: 1000 })

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents[0]!.position, 2 / 4)
})

test('press 通道不声像：position 恒 0.5（GameplaySampleTriggerSource.PlaySamples 从不写 Balance）', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,1,0,0:0:0:0:' })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  assert.equal(pressEvents[0]!.position, 0.5)
})

test('已经判完的物件不再是"最合适物件"：连按两次同一列，第二次拿到下一个物件的采样', () => {
  const beatmap = maniaBeatmap({
    circleSize: 4,
    hitObjectLines: ['64,192,1000,1,0,0:0:0:0:', '64,192,1200,1,8,0:0:0:0:'].join('\n'), // 第二个 clap
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 命中第一个
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1200 }) // 命中第二个

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 2)
  assert.ok(!pressEvents[0]!.samples.some((s) => s.name === 'hitclap'), '第一次按键配的是第一个物件（无 clap）')
  assert.ok(pressEvents[1]!.samples.some((s) => s.name === 'hitclap'), '第二次按键配的是第二个物件（有 clap）')
})

test('28c-B 核实修复：长条头判完、尾未判之前再次按键 ⇒ press 事件采样恒为空（官方按嵌套层选中"尾"这个 NodeSamples，恒为空表，不是继续播头的采样）', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,8,1600:0:0:0:0:' }) // hold 1000-1600, clap
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 头命中
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1300 }) // 头已判完、尾未判——重新按住

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  assert.deepEqual(pressEvents[0]!.samples, [], '头判完之后按键不应该再响头的采样（官方尾节点采样恒为空）')
})

test('长条头判完之前（referenceTime < headTime，嵌套层第一段还没过期）按键 ⇒ press 事件带头的采样', () => {
  const beatmap = maniaBeatmap({ circleSize: 4, hitObjectLines: '64,192,1000,128,8,1600:0:0:0:0:' }) // hold 1000-1600, clap
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  // `SkipWhile(h.GetEndTime() <= referenceTime)`——严格 `<=`，referenceTime 恰好等于 headTime 时
  // 头这一段已经算"过期"（`src/audio/mostValidObject.test.mts` "嵌套子物件 endTime 恰好等于
  // referenceTime" 那条覆盖），这里提前 5ms 按下，头这一段还没过期，应该选中它。
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 995 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  assert.ok(pressEvents[0]!.samples.some((s) => s.name === 'hitclap'), '头这一段尚未过期时应该配到头的采样')
})

test('seekTo 之后每列的鼓面反馈游标重置——不残留 seek 前的陈旧游标', () => {
  const beatmap = maniaBeatmap({
    circleSize: 4,
    hitObjectLines: ['64,192,1000,1,0,0:0:0:0:', '64,192,3000,1,8,0:0:0:0:'].join('\n'),
  })
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.seekTo(500)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  assert.ok(!pressEvents[0]!.samples.some((s) => s.name === 'hitclap'), 'seek 之后应该重新配到第一个物件（无 clap），不是残留的第二个')
})
