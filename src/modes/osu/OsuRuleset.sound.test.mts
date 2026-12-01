// 28b 号票：osu! 打击音接线的直接单测——`applyAndTrack` 是否真的在命中/miss 时喂出正确的
// `RulesetSoundEvent`（`DrawableHitObject.PlaySamples`：命中才播,miss 不播，见最终报告事实表）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { RulesetSoundEvent } from '../types.ts'
import { isHit } from '../../scoring/hitResult.ts'

function beatmapWith(objectsOsu: string) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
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

function recordSounds(ruleset: OsuRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

/** 28c-A 号：与 `OsuRuleset.test.mts` 的 `spinAround` 同一形状（未导出,这里独立一份）——绕
 *  `(centerX,centerY)` 匀速转圈，每步真实调用 `applyInput('move')`+`advance()`,驱动
 *  `SpinnerRotationTracker.currentRotation` 真正累积（不是"按着不动"）。 */
function spinAround(ruleset: OsuRuleset, centerX: number, centerY: number, startMs: number, turns: number, stepMs = 8) {
  const stepDeg = 20
  const radius = 50
  const totalSteps = Math.ceil((turns * 360) / stepDeg)
  for (let i = 0; i <= totalSteps; i++) {
    const angleRad = (i * stepDeg * Math.PI) / 180
    const x = centerX + radius * Math.sin(angleRad)
    const y = centerY - radius * Math.cos(angleRad)
    const t = startMs + i * stepMs
    ruleset.applyInput({ kind: i === 0 ? 'down' : 'move', x, y, timeMs: t })
    ruleset.advance(t)
  }
  return startMs + totalSteps * stepMs
}

/**
 * 28c-A 号：`spinAround` 的可控版本——按固定"每步转过 `degPerStep` 度、间隔 `stepMs` 毫秒"驱动
 * `steps` 步,不要求转满一圈。用于验证 `updateSpinnerRotationTracker` 的 10° 阈值本身（不是
 * "转没转"这种粗判据）：`currentRotationDeg`/`dampedRotationDeg` 在恒定输入下会收敛到一个稳态
 * 差值 `g_ss = degPerStep / (1 - 0.99^stepMs)`（等比数列极限,推导见本文件同名注释）——选
 * `degPerStep`/`stepMs` 使 `g_ss` 明显小于或明显大于 10,就能分别验证"转得到但没转够快"与
 * "转得够快"两种情形,不依赖踩中浮点意义上的精确边界。
 */
function spinSteps(ruleset: OsuRuleset, centerX: number, centerY: number, startMs: number, degPerStep: number, stepMs: number, steps: number) {
  const radius = 50
  for (let i = 0; i <= steps; i++) {
    const angleRad = (i * degPerStep * Math.PI) / 180
    const x = centerX + radius * Math.sin(angleRad)
    const y = centerY - radius * Math.cos(angleRad)
    const t = startMs + i * stepMs
    ruleset.applyInput({ kind: i === 0 ? 'down' : 'move', x, y, timeMs: t })
    ruleset.advance(t)
  }
  return startMs + steps * stepMs
}

test('命中一个圆圈 ⇒ judgement 事件带该物件自己的采样，position = x/512', () => {
  const beatmap = beatmapWith('256,192,1000,5,8,0:0:0:0:') // x=256, hitSound=8 (clap)
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ x: 256, y: 192, timeMs: 1000 })

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents.length, 1)
  const names = judgementEvents[0]!.samples.map((s) => s.name).sort()
  assert.deepEqual(names, ['hitclap', 'hitnormal'])
  assert.equal(judgementEvents[0]!.position, 256 / 512)
})

test('miss（放任物件过期）⇒ judgement 事件 samples 恒为空数组', () => {
  const beatmap = beatmapWith('256,192,1000,5,8,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(1000 + 500) // 推过 miss 窗口，自动 miss

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents.length, 1)
  assert.deepEqual(judgementEvents[0]!.samples, [])
})

test('滑条头命中 ⇒ 用 NodeSamples[0]（本实现里默认等同物件自身 samples），滑条尾命中 ⇒ 用最后一个节点采样', () => {
  // 直线滑条：256,192 → 356,192，1 次重复（slides=2 ⇒ 3 个节点：头/repeat/尾）。
  const beatmap = beatmapWith('256,192,1000,2,0,L|356:192,2,100')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  assert.equal(slider.head.samples, beatmap.hitObjects[0]!.kind === 'slider' ? beatmap.hitObjects[0]!.nodeSamples[0] : undefined, '头采样引用应该等于 nodeSamples[0]')
  const tail = slider.nested[slider.nested.length - 1]!
  assert.equal(tail.kind, 'tail')
  const expectedTailSamples = beatmap.hitObjects[0]!.kind === 'slider' ? beatmap.hitObjects[0]!.nodeSamples[beatmap.hitObjects[0]!.nodeSamples.length - 1] : undefined
  assert.equal(tail.samples, expectedTailSamples, '尾采样引用应该等于 nodeSamples 最后一项')
  // 28b-fix 号更正：这份夹具（长度 100、SliderMultiplier 默认时基）恰好不产生任何 `tick` 嵌套
  // 物件（`if (tick)` 从未为真，下面这行此前是一条从未真正执行过的断言——`slidertick` 派生的专门
  // 测试见下方"滑条 tick 音效"一节，用一个确定产出恰好 1 个 tick 的夹具）。这里只保留
  // "如果真有 tick,它现在应该有采样"这条形状检查,不重复断言具体内容。
  const tick = slider.nested.find((n) => n.kind === 'tick')
  if (tick) assert.ok(tick.samples.length > 0, 'slidertick 已接线，不应该再是空数组')
})

test('滑条 tick 音效：`slidertick` 逻辑名派生自物件自己的 hitnormal 采样（Slider.cs:263）', () => {
  // 复用 `OsuRuleset.test.mts` 的 `singleSliderBeatmap` 同款几何：BPM=120、SliderMultiplier=1.4、
  // SliderTickRate=1、长度 200 ⇒ velocity=0.28px/ms、tickDistance=140px ⇒ 恰好 1 个 tick。
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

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
100,100,1000,2,8,L|300:100,1,200
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested.find((n) => n.kind === 'tick')
  assert.ok(tick, '这份夹具应该恰好产出 1 个 tick')
  // hitSound=8（clap）⇒ 物件自己的 samples 是 [hitnormal, hitclap]；`Slider.cs:263` 优先取
  // hitnormal（不是 clap），派生结果只有一条，name 改成 slidertick，其余字段原样继承。
  assert.equal(tick!.samples.length, 1)
  assert.equal(tick!.samples[0]!.name, 'slidertick')
  // 时间点 `0,500,4,2,0,50,1,0` 的 sampleSet=2=Soft（官方 legacy 枚举）——`slidertick` 继承的是
  // 物件自己 hitnormal 采样的 bank,不是写死的 'normal'。
  assert.equal(tick!.samples[0]!.normalSet, 'soft')

  const events = recordSounds(ruleset)
  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time })
  ruleset.applyInput({ kind: 'move', x: tick!.x, y: tick!.y, timeMs: tick!.time })
  ruleset.advance(tick!.time)

  const tickJudgement = events.find((e) => e.kind === 'judgement' && e.result?.hitObject === tick)
  assert.ok(tickJudgement, '应该产出 tick 自己的 judgement 事件')
  assert.deepEqual(
    tickJudgement!.samples.map((s) => s.name),
    ['slidertick'],
    '命中 tick ⇒ judgement 事件带 slidertick 采样（不再是范围缩减之前的空数组）',
  )
})

// ---------------------------------------------------------------------
// 28b-fix 号：`kind:'loop'` 循环音状态——osu! 滑条滑行、转盘旋转。
// ---------------------------------------------------------------------

test("滑条跟踪中 ⇒ 每帧 emit kind:'loop'，active 跟随 tracking；松手后 active 变为 false", () => {
  const beatmap = beatmapWith('256,192,1000,2,8,L|356:192,1,100') // hitSound=8(clap)⇒有 hitnormal,没有 hitwhistle
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const events = recordSounds(ruleset)

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time }) // 'down'（默认）
  ruleset.advance(slider.head.time)

  const loopEventsDuring = events.filter((e) => e.kind === 'loop' && e.loopId === 'slider-0')
  assert.ok(loopEventsDuring.length > 0, '跟踪期间应该至少 emit 过一次 loop 事件')
  assert.equal(loopEventsDuring[loopEventsDuring.length - 1]!.active, true)
  assert.deepEqual(
    loopEventsDuring[loopEventsDuring.length - 1]!.samples.map((s) => s.name),
    ['sliderslide'],
    'hitSound=8（clap）没有 hitwhistle 加成 ⇒ 只有 sliderslide 一条，没有 sliderwhistle',
  )

  events.length = 0
  ruleset.applyInput({ kind: 'up', x: slider.head.x, y: slider.head.y, timeMs: slider.head.time + 1 })
  ruleset.advance(slider.head.time + 2)

  const loopEventsAfterRelease = events.filter((e) => e.kind === 'loop' && e.loopId === 'slider-0')
  assert.ok(loopEventsAfterRelease.length > 0)
  assert.equal(loopEventsAfterRelease[loopEventsAfterRelease.length - 1]!.active, false, '松手后不再跟踪 ⇒ active 必须变回 false')
})

test("滑条带 hitwhistle 加成（hitSound=2）⇒ loop 事件同时带 sliderslide 与 sliderwhistle 两条", () => {
  const beatmap = beatmapWith('256,192,1000,2,2,L|356:192,1,100') // hitSound=2=whistle
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const events = recordSounds(ruleset)

  ruleset.applyInput({ x: slider.head.x, y: slider.head.y, timeMs: slider.head.time })
  ruleset.advance(slider.head.time)

  const loopEvents = events.filter((e) => e.kind === 'loop' && e.loopId === 'slider-0' && e.active)
  assert.ok(loopEvents.length > 0)
  assert.deepEqual(loopEvents[loopEvents.length - 1]!.samples.map((s) => s.name).sort(), ['sliderslide', 'sliderwhistle'])
})

test('54：开始前已在追踪 ⇒ 滑动循环音不 active；从开始时刻起 active（DrawableSlider.cs:245 的 Time.Current >= StartTime）', () => {
  // AR 5 ⇒ 出现于 1000 − 1200 = −200。S − 100 在头上按住左键：开始前追踪（SliderInputManager.Update 不看开始时刻），但循环音另有时间门。
  const beatmap = beatmapWith('256,192,1000,2,0,L|356:192,1,100')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  const events = recordSounds(ruleset)
  const lastLoopActive = (): boolean | undefined => {
    const loops = events.filter((e) => e.kind === 'loop' && e.loopId === 'slider-0')
    return loops.length > 0 ? (loops[loops.length - 1] as { active: boolean }).active : undefined
  }
  ruleset.applyInput({ kind: 'down', action: 'primary', x: slider.head.x, y: slider.head.y, timeMs: 900 })
  ruleset.advance(900)
  assert.equal(slider.tracking, true, '前提：开始前已在追踪')
  assert.equal(lastLoopActive(), false, 'S − 100：在追踪但还没开始 ⇒ 不响')
  ruleset.advance(999)
  assert.equal(lastLoopActive(), false, 'S − 1：仍不响')
  ruleset.advance(1000)
  assert.equal(lastLoopActive(), true, 'S：开始响')
})

// ---- 28c-A 号：`updateSpinnerRotationTracker`（`SpinnerRotationTracker.cs:82` 的逐字等价）----
// opus 核实指出 28b-fix 号那份"按着键就算在转"的实现是假的："偏差量级在一帧以内"这句注释与
// Node 探针实测（光标完全不动、`totalRotation=0` 时仍连续 62 帧 `active:true`）矛盾。下面三条
// 分别覆盖票面第 3 条要求的"光标不动（不响）、慢转（阈值边界）、正常转"。

test("转盘：光标按下但从不移动 ⇒ kind:'loop' 从不 emit active:true（旧实现在这里会被戳穿）", () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ x: 306, y: 192, timeMs: 1000 }) // 按下且停在原地，此后不再移动
  for (let t = 1050; t <= 2500; t += 50) ruleset.advance(t)

  const activeEvents = events.filter((e) => e.kind === 'loop' && e.loopId === 'spinner-0' && e.active)
  assert.equal(activeEvents.length, 0, '光标从未移动 ⇒ currentRotationDeg 恒为 0，永远追不上阈值，不应该有任何一帧 active:true')
})

test('转盘：慢转（稳态差值明显小于 10°）⇒ 从不 emit active:true——不是"转了就算"，必须真的超过阈值', () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  // g_ss = degPerStep / (1 - 0.99^stepMs) = 1 / (1 - 0.99^50) ≈ 1.58°，远小于 10° 阈值。
  spinSteps(ruleset, 256, 192, 1000, 1, 50, 40)

  const activeEvents = events.filter((e) => e.kind === 'loop' && e.loopId === 'spinner-0' && e.active)
  assert.equal(activeEvents.length, 0, '稳态差值 ≈1.58°<10° ⇒ 不应该判定为"在转"')
})

test('转盘：正常转速（稳态差值明显大于 10°）⇒ 会 emit active:true，采样是 spinnerspin', () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  // g_ss = 20 / (1 - 0.99^8) ≈ 258°，远大于 10° 阈值——与 `OsuRuleset.test.mts` 的
  // `spinAround` 同一转速（真实"转够 SpinsRequired 圈"用例已经证明这个转速能通关）。
  spinAround(ruleset, 256, 192, 1000, 1)

  const activeEvents = events.filter((e) => e.kind === 'loop' && e.loopId === 'spinner-0' && e.active)
  assert.ok(activeEvents.length > 0, '正常转速 ⇒ 应该 emit 至少一次 active:true')
  assert.deepEqual(activeEvents[activeEvents.length - 1]!.samples.map((s) => s.name), ['spinnerspin'])
})

test("转盘：停止转动后经过阻尼追赶 ⇒ active 最终变回 false（不是永远卡在 true）", () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  const lastMs = spinAround(ruleset, 256, 192, 1000, 1)
  const activeDuring = events.filter((e) => e.kind === 'loop' && e.loopId === 'spinner-0' && e.active)
  assert.ok(activeDuring.length > 0, '前提自检：快转期间应该已经在响')

  events.length = 0
  // 光标停在最后位置不再移动——`currentRotationDeg` 不再增长,`dampedRotationDeg` 逐帧阻尼追赶,
  // 差值最终会跌回 10° 以下。
  for (let t = lastMs + 20; t <= lastMs + 2000; t += 20) ruleset.advance(t)
  const afterStop = events.filter((e) => e.kind === 'loop' && e.loopId === 'spinner-0')
  assert.ok(afterStop.length > 0)
  assert.equal(afterStop[afterStop.length - 1]!.active, false, '停止转动足够久之后应该停止旋转循环音')
})

test('转盘完成（未转，miss）⇒ judgement 事件带转盘自己的采样；miss 不带采样', () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(3000 + 500) // 推过转盘结束时间，触发完成判定

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.ok(judgementEvents.length >= 1)
  // 最后一条判定（转盘完成本体）应该带采样（若判成 miss 则应为空——这里没有真正转，必然是 miss）。
  const last = judgementEvents[judgementEvents.length - 1]!
  assert.deepEqual(last.samples, [], '没有真正旋转 ⇒ 转盘自动判 miss ⇒ 不带采样')
})

// 28c-A 号：opus 核实指出上面这条测试的旧标题"轮次 tick 恒不带采样（范围缩减）"是空测——全程没有
// 真正转过，`judgeSpinnerTick` 从未被真正命中过（tick 只在"完全没转"分支里被批量 `IgnoreMiss`），
// 断言只覆盖了转盘本体这一条判定,从没检查过任何一个 tick 自己的 `samples`。真相与这条空测的
// 标题相反：官方 `Spinner.cs:92-94` 给 `SpinnerBonusTick` 赋了 `Samples=[CreateHitSampleInfo(
// "spinnerbonus")]`，加分 tick 命中会响；必需的 `SpinnerTick` 才是"官方从未赋值 Samples,恒不
// 发声"的那一半。下面这条测试真的转够圈数、真的让至少一个必需 tick 与一个加分 tick 被命中判定，
// 逐个检查两者各自的 `samples`。
test('转盘 tick 命中：加分 tick 播放 spinnerbonus，必需 tick 恒不发声（Spinner.cs:92-94 + DrawableHitObject.cs:493-494）', () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.maximumBonusSpins > 0, '前提自检：这份夹具的转盘要留出加分圈数，否则测不到加分 tick')
  const events = recordSounds(ruleset)

  // 转够"必需圈数 + 加分圈数 + 1"——确保 `ticks` 数组里 normal 段与 bonus 段各至少命中一个。
  const turnsNeeded = spinner.spinsRequired + spinner.maximumBonusSpins + 1
  spinAround(ruleset, spinner.x, spinner.y, spinner.startTime, turnsNeeded)
  ruleset.advance(spinner.endTime + 10)

  const normalTick = spinner.ticks.find((t) => t.kind === 'normal' && t.judged)
  const bonusTick = spinner.ticks.find((t) => t.kind === 'bonus' && t.judged)
  assert.ok(normalTick, '前提自检：应该至少命中一个必需 tick')
  assert.ok(bonusTick, '前提自检：应该至少命中一个加分 tick——否则下面的断言测不到 Spinner.cs:92-94 这条')

  const tickJudgementFor = (tick: unknown) => events.find((e) => e.kind === 'judgement' && e.result?.hitObject === tick)
  const normalEvent = tickJudgementFor(normalTick)
  const bonusEvent = tickJudgementFor(bonusTick)
  assert.ok(normalEvent, '必需 tick 命中也应该 emit 一条 judgement 事件（只是 samples 恒为空）')
  assert.ok(bonusEvent, '加分 tick 命中应该 emit 一条 judgement 事件')
  assert.deepEqual(normalEvent!.samples, [], '必需 SpinnerTick 官方从未被赋值 Samples，命中恒不发声')
  assert.deepEqual(
    bonusEvent!.samples.map((s) => s.name),
    ['spinnerbonus'],
    'SpinnerBonusTick.Samples = [CreateHitSampleInfo("spinnerbonus")]，命中应该带这一条采样',
  )
})

test('转盘 tick miss：加分 tick 被判 miss 时不发声（isHit 过滤，与命中分支的区别）', () => {
  const beatmap = beatmapWith('256,192,1000,12,0,3000,0:0:0:0:')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const spinner = ruleset.spinnerStates[0]!
  const events = recordSounds(ruleset)

  // 完全不转——`advanceSpinner` 到达 `endTime` 时把所有未判定 tick（含加分 tick）批量按
  // `defaultMinResultFor(...)` 判定，必然是 miss。
  ruleset.advance(spinner.endTime + 10)

  const bonusTick = spinner.ticks.find((t) => t.kind === 'bonus')!
  const bonusEvent = events.find((e) => e.kind === 'judgement' && e.result?.hitObject === bonusTick)
  assert.ok(bonusEvent, '加分 tick miss 也应该 emit 一条 judgement 事件')
  assert.equal(isHit(bonusEvent!.result!.type), false, '前提自检：这条判定确实是 miss')
  assert.deepEqual(bonusEvent!.samples, [], 'miss 的加分 tick 不应该带 spinnerbonus 采样')
})

// ---- 变异测试：把 isHit 过滤条件拿掉，确认"miss 不带采样"这条用例会红 ----
test('（记录用）miss 断言依赖 isHit 过滤——见最终报告的变异记录', () => {
  // 本测试文件顶部两条 miss 用例、以及上面"加分 tick miss"那条，已经覆盖这条不变量；这里不重复
  // 断言，只是标注变异点位置：`OsuRuleset.ts` 的 `judgeCircle`/`judgeSliderNested`/`judgeSpinner`/
  // `judgeSpinnerTick`（28c-A 号新增）四处 `isHit(result) ? xxx.samples : []` 三元表达式。
})

// ---- 39f 段 A：转盘音的皮肤开关（ruleset 选项 `spinnerFrequencyModulate`，缺省 true）----
// 官方 `DrawableSpinner.cs:226`（latest-20261126）缺省 `?? true`；`:286-287` 为真时
// `Frequency = min(100000/44100, 20000/44100 + progressUnclamped × 40000/44100)`（完成度，不夹，不是转速）；
// 为假时恒为 1。起播初值 `:117`、`:149` 为 20000/44100。

function spinnerLoopEvents(events: RulesetSoundEvent[]): RulesetSoundEvent[] {
  return events.filter((e) => e.kind === 'loop' && e.loopId === 'spinner-0')
}

const SPIN_BASE = 20000 / 44100
const SPIN_SLOPE = 40000 / 44100
const SPIN_MAX = 100000 / 44100

test('转盘频率调制（缺省开）：选项缺省为真；loop 事件的 frequencyRatio = 20000/44100 + 未夹完成度 × 40000/44100（DrawableSpinner.cs:226、:286-287）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith('256,192,1000,12,0,3000,0:0:0:0:'))
  assert.equal(ruleset.spinnerFrequencyModulate, true, '缺省 true（:226 的 ?? true）')
  const events = recordSounds(ruleset)
  spinAround(ruleset, 256, 192, 1000, 1.5)
  const spinner = ruleset.spinnerStates[0]!
  // OD5 的转盘需要 5 圈：转 1.5 圈 ⇒ 完成度 = 540/360/5 = 0.3
  const progress = spinner.totalRotationDeg / 360 / spinner.spinsRequired
  assert.ok(progress > 0 && progress < 1, '前提：转过一部分、没转够')
  const loops = spinnerLoopEvents(events)
  assert.ok(loops.length > 0, '前提：转盘音的 loop 事件存在')
  const last = loops[loops.length - 1]!
  const expected = SPIN_BASE + progress * SPIN_SLOPE
  assert.ok(Math.abs((last.frequencyRatio ?? Number.NaN) - expected) < 1e-9, `frequencyRatio=${last.frequencyRatio} 期望 ${expected}`)
})

test('转盘频率调制：超额转不夹进度，继续升调，直到 100000/44100 封顶（DrawableSpinner.cs:286-287 用 progressUnclamped）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith('256,192,1000,12,0,3000,0:0:0:0:'))
  const events = recordSounds(ruleset)
  // 需要 5 圈：先转 6 圈（完成度 1.2，已转够），频率应仍在封顶之下且高于「刚转够」的值
  spinAround(ruleset, 256, 192, 1000, 6)
  const spinner = ruleset.spinnerStates[0]!
  const progress = spinner.totalRotationDeg / 360 / spinner.spinsRequired
  assert.ok(progress > 1.05 && progress < 1.5, `前提：转够后仍在超额转（完成度 ${progress}）`)
  const last = spinnerLoopEvents(events).at(-1)!
  const expected = SPIN_BASE + progress * SPIN_SLOPE
  assert.ok(expected < SPIN_MAX && expected > SPIN_BASE + SPIN_SLOPE, '前提：期望值在「刚转够」与封顶之间')
  assert.ok(Math.abs((last.frequencyRatio ?? Number.NaN) - expected) < 1e-9, `frequencyRatio=${last.frequencyRatio} 期望 ${expected}`)
})

test('转盘频率调制：起播初值（完成度 0）是 20000/44100，不是 1.0（DrawableSpinner.cs:117、:149、:286）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith('256,192,1000,12,0,3000,0:0:0:0:'))
  const events = recordSounds(ruleset)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  ruleset.advance(1100)
  const loops = spinnerLoopEvents(events)
  assert.ok(loops.length > 0, '前提：转盘音的 loop 事件存在')
  for (const e of loops) assert.ok(Math.abs((e.frequencyRatio ?? Number.NaN) - SPIN_BASE) < 1e-9, `frequencyRatio=${e.frequencyRatio}`)
})

test('转盘频率调制：需要圈数为 0 的短转盘，转与不转进度都取 1（夹过 1，不夹也 1），频率恒为 20000/44100 + 40000/44100（DrawableSpinner.cs:262-266）', () => {
  for (const spun of [false, true]) {
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(beatmapWith('256,192,1000,12,0,1100,0:0:0:0:'))
    const spinner = ruleset.spinnerStates[0]!
    assert.equal(spinner.spinsRequired, 0, '前提：100 ms 的转盘需要圈数为 0')
    const events = recordSounds(ruleset)
    if (spun) {
      spinAround(ruleset, 256, 192, 1000, 3, 8)
      assert.ok(spinner.totalRotationDeg > 0, '前提：确实转过')
    } else {
      ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
      ruleset.advance(1050)
      assert.equal(spinner.totalRotationDeg, 0, '前提：没转')
    }
    const internal = ruleset as unknown as { spinnerProgress(s: unknown): number; spinnerProgressUnclamped(s: unknown): number }
    assert.equal(internal.spinnerProgress(spinner), 1, `夹过的进度（spun=${spun}）：官方取 1，不是 NaN / Infinity`)
    assert.equal(internal.spinnerProgressUnclamped(spinner), 1, `不夹的进度（spun=${spun}）：官方取 1`)
    const loops = spinnerLoopEvents(events)
    assert.ok(loops.length > 0, '前提：转盘音的 loop 事件存在')
    for (const e of loops) {
      assert.ok(Math.abs((e.frequencyRatio ?? Number.NaN) - (SPIN_BASE + SPIN_SLOPE)) < 1e-9, `spun=${spun} frequencyRatio=${e.frequencyRatio}，官方 ≈ 1.3605，不是封顶的 2.268 或 NaN`)
    }
  }
})

test('转盘频率调制（皮肤声明为假）：frequencyRatio 恒为 1，不随完成度变（DrawableSpinner.cs:286-287 的 `: 1`）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith('256,192,1000,12,0,3000,0:0:0:0:'))
  ruleset.spinnerFrequencyModulate = false
  const events = recordSounds(ruleset)
  spinAround(ruleset, 256, 192, 1000, 1.5)
  const loops = spinnerLoopEvents(events)
  assert.ok(loops.length > 0, '前提：转盘音的 loop 事件存在')
  assert.ok(loops.some((e) => e.active), '前提：确实在转（有 active 事件），频率才有意义')
  for (const e of loops) assert.equal(e.frequencyRatio, 1, '开关为假时频率恒为 1')
})
