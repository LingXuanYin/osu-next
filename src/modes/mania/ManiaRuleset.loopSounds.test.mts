// 20c 号票：mania 长条的滑行音（`ManiaRuleset.emitSlidingLoops`）与滑条来的长条的头、尾采样。
// U1–U6 对应 `.tmp/20c/evidence/seg1/notes-03-design.txt` §7.1；另加两条：滑条来的长条尾判定播放尾的采样，类型 128 的尾判定照旧不出声。
// U7、U8 是修复轮 1 加的：派生采样每条长条只算一次（引用相等）；滑行音的列表只含滑行长条。
//
// 每条用例末尾的 `拔线：` 写明改哪一处会让它红（实际拔线结果见 `.tmp/20c/evidence/seg2/mut-*`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, Slider } from '../../beatmap/types.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { RulesetSoundEvent } from '../types.ts'

// CS 4（列宽 128）、节拍 500 ms、SliderMultiplier 1：`L|164:192,1,100` 是一段 100 px 的单程滑条，
// 时长 = 1 × 100 / (100 × 1 × 1 / 500) = 500 ms，止 = 1500。
const SLIDER_ROW = '64,192,1000,2,0,L|164:192,1,100'

function beatmapWith(hitObjectLines: string): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,1,100,1,0',
    '',
    '[HitObjects]',
    hitObjectLines,
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

function recordSounds(ruleset: ManiaRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

function loopEventsFor(events: readonly RulesetSoundEvent[], loopId: string): RulesetSoundEvent[] {
  return events.filter((e) => e.kind === 'loop' && e.loopId === loopId)
}

/** 长条的头、尾判定事件：`hasHitWindows` 为真，`endTimeMs` 头 = 起点、尾 = 止点（身体与长条本身为假，不带采样）。 */
function holdJudgementAt(events: readonly RulesetSoundEvent[], endTimeMs: number): RulesetSoundEvent | undefined {
  return events.find((e) => e.kind === 'judgement' && e.result?.hasHitWindows === true && e.result.endTimeMs === endTimeMs)
}

test('U1：按住滑条来的长条 ⇒ 每次推进都发 loop active:true（sliderslide，居中）；松手那次发一次 active:false', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1100)
  ruleset.advance(1200)
  const during = loopEventsFor(events, 'hold-0')
  assert.ok(during.length >= 3, `按住期间每次推进都应该发一次，实际 ${during.length} 次`)
  assert.ok(during.every((e) => e.active === true), '按住期间每一次都是 active:true')
  assert.deepEqual(during[during.length - 1]!.samples.map((s) => s.name), ['sliderslide'], 'hitnormal ⇒ sliderslide，没有 whistle 就没有 sliderwhistle')
  assert.equal(during[during.length - 1]!.position, 0.5, '官方滑行音不设 Balance：居中')

  events.length = 0
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1300 })
  const afterRelease = loopEventsFor(events, 'hold-0')
  assert.equal(afterRelease.length, 1, '松手那次发且只发一次停止')
  assert.equal(afterRelease[0]!.active, false)
  ruleset.advance(1400)
  assert.equal(loopEventsFor(events, 'hold-0').length, 1, '停止之后推进不再发')
  // 拔线：`emitSlidingLoops` 去掉整个循环 ⇒ 上面两处的 `during.length >= 3` 红。
})

test('U2：类型 128 的长条 ⇒ 不发任何 loop 事件（playSlidingSamples 为假，循环音不进入播放）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith('64,192,1000,128,0,1500:0:0:0:0:'))
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1100)
  ruleset.advance(1200)
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1300 })
  ruleset.advance(1400)
  assert.deepEqual(events.filter((e) => e.kind === 'loop'), [])
  // 拔线：转谱把 `playSlidingSamples` 恒置真（`columnObjects.ts` 类型 128 分支）⇒ 这里红，出现 hold-0 的 loop 事件。
})

test('U3：playSlidingSamples 为真的长条 ⇒ 循环音的采样含 sliderslide（由物件自己的 hitnormal 派生）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
  const events = recordSounds(ruleset)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1100)
  const during = loopEventsFor(events, 'hold-0')
  assert.ok(during.length > 0)
  assert.ok(during.every((e) => e.samples.some((s) => s.name === 'sliderslide')), '每一次按住的事件都带 sliderslide')
  // 拔线：`deriveSlidingSamples` 换成空表 ⇒ 这里红（samples 为空，循环音不进入播放）。
})

test('U7：滑行音的派生采样每条长条只算一次：每次推进发出的 samples 都是构造时列好的那一个数组（引用相等）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
  const listed = ruleset.slidingHolds
  assert.equal(listed.length, 1)
  const events = recordSounds(ruleset)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1100)
  ruleset.advance(1200)
  const during = loopEventsFor(events, 'hold-0')
  assert.ok(during.length >= 2, `按住期间应该每次推进都发，实际 ${during.length} 次`)
  for (const e of during) assert.ok(e.samples === listed[0]!.samples, '每一次发出的都是同一个数组，不是每次重新派生')
  // 拔线：`emitSlidingLoops` 里 `samples` 换回 `deriveSlidingSamples(hold.samples)` ⇒ 这里红（每次都是新数组）。
})

test('U8：滑行音的列表只含滑行长条：类型 128 与单点不在内，列表项的派生采样就是长条自己的 hitnormal 派生的', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith(['64,192,1000,1,0,0:0:0:0:', '192,192,1500,128,0,2350:0:0:0:0:', '320,192,2000,2,0,L|320:100,1,100'].join('\n')))
  assert.deepEqual(
    ruleset.slidingHolds.map((e) => e.hold.index),
    [2],
    '物件顺序：0 单点、1 类型 128、2 滑条行',
  )
  assert.deepEqual(ruleset.slidingHolds[0]!.samples.map((s) => s.name), ['sliderslide'])
  // 拔线：`loadBeatmap` 里的过滤去掉 `playSlidingSamples` ⇒ 列表含 index 1，这里红（U2 也红）。
})

test('U4：长条判完之后只发一次停止，之后不再发（松手判尾 ⇒ 一次；按住到窗口关、被动判尾 ⇒ 也是一次）', () => {
  // (a) 在尾的判定窗里松手：尾判定，停止一次。
  {
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
    const events = recordSounds(ruleset)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
    ruleset.advance(1200)
    ruleset.applyInput({ column: 0, action: 'release', timeMs: 1500 })
    assert.ok(holdJudgementAt(events, 1500), '松手在尾的窗口里，尾判定应该发生')
    const stops = loopEventsFor(events, 'hold-0').filter((e) => e.active === false)
    assert.equal(stops.length, 1, '判完之后发且只发一次停止')
    events.length = 0
    ruleset.advance(1600)
    ruleset.advance(1700)
    assert.deepEqual(loopEventsFor(events, 'hold-0'), [], '停止之后推进不再发')
  }
  // (b) 一直按着，尾的窗口关掉（被动判尾）：停止一次。
  {
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
    const events = recordSounds(ruleset)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
    ruleset.advance(1100)
    ruleset.advance(2000)
    const loop = loopEventsFor(events, 'hold-0')
    assert.equal(loop[loop.length - 1]!.active, false, '被动判尾后最后一次必须是停止')
    assert.equal(loop.filter((e) => e.active === false).length, 1, '被动判尾的停止只发一次')
    events.length = 0
    ruleset.advance(2100)
    assert.deepEqual(loopEventsFor(events, 'hold-0'), [])
  }
  // 拔线：`emitSlidingLoops` 的 `slidingLoopOn.delete` 去掉 ⇒ 停止每次推进都发 ⇒ 两处 `stops.length`/`filter` 与 `deepEqual` 红。
})

test('U5：seekTo 之后 loop 状态与 isHolding 一致：向前跳到仍按住 ⇒ 循环音发 active:true；向后跳到按下之前 ⇒ 停', () => {
  // (a) 向前跳，按着的长条仍按着（按下记录在 holdInputLog 里，`seekTo` 不截掉它）：seek 内部的推进就发 active:true。
  {
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
    const events = recordSounds(ruleset)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
    ruleset.advance(1100)

    events.length = 0
    ruleset.seekTo(1300)
    const stillHeld = loopEventsFor(events, 'hold-0')
    assert.ok(stillHeld.length > 0, 'seek 到仍按住的时刻，循环音要（重新）发起')
    assert.ok(stillHeld.every((e) => e.active === true), '仍按住 ⇒ 全部是 active:true，没有中途的 stop')
    events.length = 0
    ruleset.advance(1350)
    assert.equal(loopEventsFor(events, 'hold-0').at(-1)!.active, true, '之后的推进继续 active:true')
  }
  // (b) 向后跳到按下之前：`seekTo` 把 holdInputLog 截到 900，按下记录被丢掉，isHolding 为假，循环音停。
  {
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(beatmapWith(SLIDER_ROW))
    const events = recordSounds(ruleset)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
    ruleset.advance(1100)

    events.length = 0
    ruleset.seekTo(900)
    const beforePress = loopEventsFor(events, 'hold-0')
    assert.ok(beforePress.length > 0, 'seek 之后的推进要把循环音停掉')
    assert.equal(beforePress.at(-1)!.active, false)
  }
  // 拔线：`seekTo` 的 `recomputeHoldingState` 去掉 ⇒ 第 (b) 段 isHolding 残留为真，停止发不出来 ⇒ 这里红。
})

test('U6：hitwhistle 的滑条行 ⇒ loop 同时带 sliderslide 与 sliderwhistle 两条', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith('64,192,1000,2,3,L|164:192,1,100')) // hitSound 3 = normal | whistle
  const events = recordSounds(ruleset)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.advance(1100)
  const during = loopEventsFor(events, 'hold-0')
  assert.ok(during.length > 0)
  assert.deepEqual(during[during.length - 1]!.samples.map((s) => s.name).sort(), ['sliderslide', 'sliderwhistle'])
  // 拔线：`deriveSlidingSamples` 只派生 sliderslide ⇒ 这里红。
})

test('滑条来的长条：尾判定播放尾的采样（nodeSamples 末组），头判定播放首组', () => {
  // 边缘音 `0|8`：节点 0 = normal，节点 1（尾）= clap。两组的名字不同，才能证明尾判定用的是尾的采样。
  const ruleset = new ManiaRuleset()
  const beatmap = beatmapWith('64,192,1000,2,0,L|164:192,1,100,0|8,0:0|0:0')
  ruleset.loadBeatmap(beatmap)
  const slider = beatmap.hitObjects[0] as Slider
  const events = recordSounds(ruleset)

  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  const head = holdJudgementAt(events, 1000)
  assert.ok(head, '头判定应该发生')
  assert.deepEqual(head!.samples.map((s) => s.name).sort(), slider.nodeSamples[0]!.map((s) => s.name).sort(), '头判定播放节点 0 的采样')

  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1500 })
  const tail = holdJudgementAt(events, 1500)
  assert.ok(tail, '尾判定应该发生')
  const tailNames = tail!.samples.map((s) => s.name).sort()
  assert.deepEqual(tailNames, slider.nodeSamples[1]!.map((s) => s.name).sort(), '尾判定播放末组（节点 1）的采样')
  assert.ok(tailNames.includes('hitclap'), '尾的采样是 clap，与头（normal）不同')
  // 拔线：`judgeTailAndBody` 里把 `hold.tailSamples` 换回 `[]` ⇒ 这里红（tail.samples 为空）。
})

test('类型 128 的长条：头判定照旧带采样，尾判定照旧不出声（tailSamples 为空）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith('64,192,1000,128,8,1500:0:0:0:0:')) // hitSound 8 = clap
  const events = recordSounds(ruleset)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1500 })
  const head = holdJudgementAt(events, 1000)
  const tail = holdJudgementAt(events, 1500)
  assert.ok(head && tail, '头、尾判定都应该发生')
  assert.ok(head!.samples.some((s) => s.name === 'hitclap'), '头判定带物件自己的采样')
  assert.deepEqual(tail!.samples, [], '尾判定恒为空（官方 HoldNote.CreateDefaultNodeSamples）')
  // 拔线：转谱给类型 128 的尾填上物件采样 ⇒ 这里红（tail.samples 非空）。
})

test('零长度滑条行：按下与松开都照常判定，头、尾各一次，不抛错', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapWith('64,192,1000,2,0,L|64:192,1,0'))
  const events = recordSounds(ruleset)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1000 })
  const holdJudgements = events.filter((e) => e.kind === 'judgement' && e.result?.hasHitWindows === true && e.result.endTimeMs === 1000)
  assert.equal(holdJudgements.length, 2, '头与尾各一次')
  const loop = loopEventsFor(events, 'hold-0')
  assert.equal(loop[loop.length - 1]!.active, false, '松开之后循环音停止')
})
