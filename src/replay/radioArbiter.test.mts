// #87 电台自动的裁决（`radioArbiter.ts`）：四个模式用真 ruleset 跑，断言判定本身（谁打的、偏移多少、有没有 Miss），不断言内部状态的替身。
// 真人的一下与自动的一下靠偏移区分：自动恰在物件时刻按（偏移 0），测试里真人故意早按若干毫秒。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { HitResult } from '../scoring/hitResult.ts'
import type { ModeRuleset } from '../modes/types.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { TaikoRuleset } from '../modes/taiko/TaikoRuleset.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { generateOsuAutoplayFrames } from './autoplay/osu.ts'
import { generateTaikoAutoplayFrames } from './autoplay/taiko.ts'
import { generateCatchAutoplayFrames } from './autoplay/catch.ts'
import { generateManiaAutoplayFrames } from './autoplay/mania.ts'
import { attachPlaybackPatch } from './patch.ts'
import { ReplayPlayer } from './player.ts'
import { attachRadioArbiter, type RadioArbiter } from './radioArbiter.ts'
import { createReplayRecorder } from './recorder.ts'
import type { RulesetId } from '../beatmap/types.ts'

const quiet = { onWarning: () => {} }

function osuMap(hp: number, objects: string): string {
  return `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:${hp}
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects}
`
}

const OSU_CIRCLES = osuMap(
  10,
  ['256,192,1000,1,0,0:0:0:0:', '100,100,1500,1,0,0:0:0:0:', '400,300,2000,1,0,0:0:0:0:', '256,192,2500,1,0,0:0:0:0:', '100,300,3000,1,0,0:0:0:0:', '400,100,3500,1,0,0:0:0:0:'].join('\n'),
)

const misses = (r: ModeRuleset): number => r.getScoreState().scoreResultCounts.get(HitResult.Miss) ?? 0

interface Rig {
  ruleset: ModeRuleset
  arbiter: RadioArbiter
  applied: unknown[]
}

function rig(mode: RulesetId, ruleset: ModeRuleset, map: string, generate: (r: ModeRuleset) => readonly { timeMs: number; action: unknown }[]): Rig {
  const applied: unknown[] = []
  let arbiter: RadioArbiter | null = null
  ruleset.loadBeatmap(parseBeatmap(map, quiet), { failVeto: () => arbiter?.mayFail() ?? true })
  const frames = generate(ruleset)
  arbiter = attachRadioArbiter(ruleset, { mode, frames, onApplied: (a) => applied.push(a) })
  return { ruleset, arbiter, applied }
}

const osuRig = (map = OSU_CIRCLES): Rig => rig('osu', new OsuRuleset(), map, (r) => generateOsuAutoplayFrames(r as OsuRuleset))

test('从没切到自动：真人输入原样施加、原样录下，状态始终是 human', () => {
  const { ruleset, arbiter, applied } = osuRig()
  ruleset.advance(990)
  const down = { kind: 'down', x: 256, y: 192, timeMs: 995, action: 'primary' }
  const actionUp = { kind: 'actionUp', x: 0, y: 0, timeMs: 1040, action: 'primary' }
  const up = { kind: 'up', x: 256, y: 192, timeMs: 1040 }
  ruleset.applyInput(down)
  ruleset.advance(1040)
  ruleset.applyInput(actionUp)
  ruleset.applyInput(up)
  assert.deepEqual(applied, [down, actionUp, up])
  assert.equal(arbiter.state, 'human')
  assert.equal(arbiter.everAuto, false)
  assert.equal(ruleset.getScoreState().hitEvents[0]?.timeOffsetMs, -5)
})

test('失败对照：HP 10 的谱面零输入会失败；开局切到自动、零输入打完，没有失败也没有 Miss', () => {
  const control = osuRig()
  control.arbiter.advanceTo(5000)
  assert.equal(control.ruleset.getScoreState().hasFailed, true, '对照组必须真的会失败，否则下一半什么都没测到')

  const { ruleset, arbiter } = osuRig()
  arbiter.advanceTo(0)
  assert.equal(arbiter.engage(0), true)
  assert.equal(arbiter.mayFail(), false)
  arbiter.advanceTo(5000)
  const s = ruleset.getScoreState()
  assert.equal(s.hasFailed, false)
  assert.equal(misses(ruleset), 0)
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(arbiter.everAuto, true)
})

test('自动在手时 HP 归零也不失败（否决），交回真人后照常可以失败', () => {
  // 真人先空过前两个物件（HP 10 两下 Miss 已经很低），再切自动：自动在手的这段不会失败。
  const { ruleset, arbiter } = osuRig()
  arbiter.advanceTo(1300)
  assert.equal(arbiter.engage(1300), true)
  arbiter.advanceTo(2600)
  assert.equal(ruleset.getScoreState().hasFailed, false)
  arbiter.disengage(2600)
  assert.equal(arbiter.mayFail(), true)
  arbiter.advanceTo(5000)
  assert.equal(ruleset.getScoreState().hasFailed, true, '交回真人后零输入，照常失败')
})

test('osu!：鼠标移动从不接手；按下击打键接手，这一下在游玩光标处判定（真人的偏移，不是自动的 0）', () => {
  const { ruleset, arbiter } = osuRig()
  arbiter.engage(0)
  arbiter.advanceTo(1400)
  ruleset.applyInput({ kind: 'move', x: 5, y: 5, timeMs: 1410 })
  assert.equal(arbiter.state, 'auto', '移动不接手')
  arbiter.advanceTo(1480)
  // 真人的鼠标在 (5, 5)，离 1500 的圆很远；接手的这一下照游玩光标（自动此刻的位置）判定。
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 1485, action: 'secondary' })
  assert.equal(arbiter.state, 'human')
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 1530, action: 'secondary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 1530 })
  arbiter.advanceTo(1600)
  const events = ruleset.getScoreState().hitEvents
  assert.equal(events.length, 2)
  assert.equal(events[0]!.timeOffsetMs, 0, '1000 的圆是自动打的')
  assert.equal(events[1]!.timeOffsetMs, -15, '1500 的圆是接手的那一下打的')
  assert.notEqual(events[1]!.result, HitResult.Miss)
  assert.equal(arbiter.mayFail(), true)
})

test('osu!：接手后光标继续跟着自动走，直到真人第一次动鼠标', () => {
  const { ruleset, arbiter } = osuRig()
  arbiter.engage(0)
  arbiter.advanceTo(1480)
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 1485, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 1520, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 1520 })
  assert.equal(arbiter.driving(), true, '光标还跟着自动')
  // 不动鼠标，2000 的圆照样在光标下：按一下就中。
  arbiter.advanceTo(1990)
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 1990, action: 'primary' })
  assert.equal(ruleset.getScoreState().hitEvents.at(-1)!.timeOffsetMs, -10)
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 2020, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 2020 })
  // 一动鼠标，光标归真人：(5, 5) 处按不中 2500 的圆。
  ruleset.applyInput({ kind: 'move', x: 5, y: 5, timeMs: 2100 })
  assert.equal(arbiter.driving(), false)
  arbiter.advanceTo(2490)
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 2490, action: 'primary' })
  arbiter.advanceTo(2800)
  assert.equal(ruleset.getScoreState().hitEvents.at(-1)!.result, HitResult.Miss)
})

test('osu!：滑条中段接手，按的是自动按着的键：移交不重按，滑条在真人手里打完', () => {
  const map = osuMap(5, ['100,100,1000,2,0,L|400:100,1,300', '256,300,3500,1,0,0:0:0:0:'].join('\n'))
  const { ruleset, arbiter, applied } = osuRig(map)
  arbiter.engage(0)
  arbiter.advanceTo(1300)
  const before = applied.length
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 1300, action: 'primary' })
  assert.equal(arbiter.state, 'human')
  assert.equal(applied.slice(before).some((a) => (a as { kind?: string }).kind === 'down'), false, '同一个键：不再发按下')
  // 真人按着不动鼠标，光标跟着自动滑完全程；滑条结束后松开。
  arbiter.advanceTo(3000)
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 3000, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 3000 })
  arbiter.advanceTo(3300)
  const counts = ruleset.getScoreState().scoreResultCounts
  assert.equal(counts.get(HitResult.Miss) ?? 0, 0)
  assert.equal(counts.get(HitResult.LargeTickMiss) ?? 0, 0)
  assert.equal(counts.get(HitResult.SliderTailHit) ?? 0, 1, "滑条尾是真人按着打到的")
})

test('osu!：切到自动时真人按着、自动不按的键当场松开一次；真人随后的松开吞掉', () => {
  const { ruleset, arbiter, applied } = osuRig()
  ruleset.advance(500)
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 500, action: 'primary' })
  arbiter.advanceTo(600)
  arbiter.engage(600)
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 700, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 700 })
  const releases = applied.filter((a) => (a as { kind?: string }).kind === 'actionUp' || (a as { kind?: string }).kind === 'up')
  assert.deepEqual(
    releases.map((a) => [(a as { kind: string }).kind, (a as { timeMs: number }).timeMs]),
    [
      ['actionUp', 600],
      ['up', 600],
    ],
  )
  arbiter.advanceTo(4000)
  assert.equal(misses(ruleset), 0, '之后自动照常打完')
})

test('osu!：混合的一局录下来，原样回放出同一个成绩', () => {
  const { ruleset, arbiter, applied } = osuRig()
  arbiter.advanceTo(1000)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1003, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 1050, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 256, y: 192, timeMs: 1050 })
  arbiter.advanceTo(1200)
  arbiter.engage(1200)
  arbiter.advanceTo(2280)
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 2480, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 2520, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 2520 })
  arbiter.advanceTo(5000)
  const live = ruleset.getScoreState()

  const recorded = applied.map((action) => ({ timeMs: (action as { timeMs: number }).timeMs, action }))
  const replayed = new OsuRuleset()
  replayed.loadBeatmap(parseBeatmap(OSU_CIRCLES, quiet))
  const patch = attachPlaybackPatch(replayed)
  new ReplayPlayer(recorded, patch.originalApplyInput).advanceTo(replayed, 5000)
  const again = replayed.getScoreState()
  assert.equal(again.totalScore, live.totalScore)
  assert.deepEqual(
    again.hitEvents.map((e) => [e.result, e.timeOffsetMs]),
    live.hitEvents.map((e) => [e.result, e.timeOffsetMs]),
  )
})

test('追帧：自动在手时一次推进 30 秒，所有物件按各自的时刻判定（没有 Miss，偏移全是 0）', () => {
  const objects: string[] = []
  for (let t = 1000; t <= 30000; t += 500) objects.push(`${t % 2000 === 0 ? 100 : 400},192,${t},1,0,0:0:0:0:`)
  const { ruleset, arbiter } = osuRig(osuMap(5, objects.join('\n')))
  arbiter.engage(0)
  arbiter.advanceTo(31000)
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, objects.length)
  assert.equal(misses(ruleset), 0)
  assert.ok(s.hitEvents.every((e) => e.timeOffsetMs === 0))
})

// ---- taiko ----

const TAIKO_MAP = `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:10
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,1,0,0:0:0:0:
256,192,1500,1,2,0:0:0:0:
256,192,2000,1,0,0:0:0:0:
256,192,2500,1,0,0:0:0:0:
`

test('taiko：自动零输入打完不失败；敲一下接手，这一下照常判定', () => {
  const { ruleset, arbiter } = rig('taiko', new TaikoRuleset(), TAIKO_MAP, (r) => generateTaikoAutoplayFrames(r as TaikoRuleset))
  arbiter.engage(0)
  arbiter.advanceTo(1800)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1985 })
  assert.equal(arbiter.state, 'human', '自动不长按，没有要放的')
  ruleset.applyInput({ type: 'release', action: 'centreLeft', timeMs: 2030 })
  arbiter.advanceTo(2200)
  const events = ruleset.getScoreState().hitEvents
  assert.deepEqual(
    events.map((e) => e.timeOffsetMs),
    [0, 0, -15],
  )
  assert.notEqual(events[2]!.result, HitResult.Miss)
  // 对照：零输入切自动打完，没有失败。
  const auto = rig('taiko', new TaikoRuleset(), TAIKO_MAP, (r) => generateTaikoAutoplayFrames(r as TaikoRuleset))
  auto.arbiter.engage(0)
  auto.arbiter.advanceTo(4000)
  assert.equal(auto.ruleset.getScoreState().hasFailed, false)
  assert.equal(misses(auto.ruleset), 0)
})

// ---- catch ----

const CATCH_MAP = `osu file format v14

[General]
Mode: 2

[Difficulty]
HPDrainRate:10
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
50,200,1000,1,0,0:0:0:0:
460,200,2000,1,0,0:0:0:0:
50,200,3000,1,0,0:0:0:0:
`

test('catch：自动零输入接完；按移动键接手，接盘停在自动此刻的位置（不瞬移），再按键从这里移动', () => {
  const { ruleset, arbiter } = rig('catch', new CatchRuleset(), CATCH_MAP, (r) => generateCatchAutoplayFrames(r as CatchRuleset))
  const catcher = ruleset as unknown as CatchRuleset
  arbiter.engage(0)
  arbiter.advanceTo(1500)
  const x = catcher.catcherX
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 1500 })
  assert.equal(arbiter.state, 'human')
  assert.equal(catcher.catcherX, x, '接手的那一刻不跳')
  arbiter.advanceTo(1600)
  assert.ok(catcher.catcherX < x, `按着左移，接盘向左走（${x} → ${catcher.catcherX}），不再滑向自动的下一帧`)
  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 1600 })

  const auto = rig('catch', new CatchRuleset(), CATCH_MAP, (r) => generateCatchAutoplayFrames(r as CatchRuleset))
  auto.arbiter.engage(0)
  auto.arbiter.advanceTo(4000)
  const s = auto.ruleset.getScoreState()
  assert.equal(s.hasFailed, false)
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(auto.ruleset), 0)
})

// ---- mania ----

const MANIA_MAP = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:10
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
320,192,2000,128,0,3000:0:0:0:0:
448,192,2500,1,0,0:0:0:0:
`

const maniaRig = (): Rig => rig('mania', new ManiaRuleset(), MANIA_MAP, (r) => generateManiaAutoplayFrames(r as ManiaRuleset))

test('mania：长条中段按下自动按着的那一列：移交、不重判头；真人在尾部松开，尾判定照常', () => {
  const { ruleset, arbiter, applied } = maniaRig()
  arbiter.engage(0)
  arbiter.advanceTo(2300)
  const judgedBefore = ruleset.getScoreState().judgedCount
  const appliedBefore = applied.length
  ruleset.applyInput({ column: 2, action: 'press', timeMs: 2300 })
  assert.equal(arbiter.state, 'human')
  assert.equal(ruleset.getScoreState().judgedCount, judgedBefore, '移交不产生判定')
  assert.equal(applied.length, appliedBefore, '移交不施加、不录下第二次按下')
  arbiter.advanceTo(2490)
  ruleset.applyInput({ column: 3, action: 'press', timeMs: 2490 })
  ruleset.applyInput({ column: 3, action: 'release', timeMs: 2520 })
  arbiter.advanceTo(2995)
  ruleset.applyInput({ column: 2, action: 'release', timeMs: 2995 })
  arbiter.advanceTo(3500)
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(ruleset), 0)
  assert.ok(s.hitEvents.some((e) => e.timeOffsetMs === -10), '2500 的那一下是真人打的')
})

test('mania：按自动没按着的列接手，自动按着的长条照自己的松开帧放完（hold-out），期间不会失败', () => {
  const { ruleset, arbiter } = maniaRig()
  arbiter.engage(0)
  arbiter.advanceTo(2300)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 2300 })
  assert.equal(arbiter.state, 'handingOver')
  assert.equal(arbiter.mayFail(), false)
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 2320 })
  arbiter.advanceTo(3100)
  assert.equal(arbiter.state, 'human', '长条尾到了，自动放开，全部交回')
  assert.equal(arbiter.mayFail(), true)
  const s = ruleset.getScoreState()
  assert.equal(misses(ruleset), 1, '只有 2500 那个真人没打的 Miss；长条由自动放完')
  assert.equal(s.hasFailed, false)
})

test('mania：零输入切自动打完不失败；F8 再按一次（不经按键）交回，之后照常可以失败', () => {
  const { ruleset, arbiter } = maniaRig()
  arbiter.engage(0)
  arbiter.advanceTo(1200)
  assert.equal(arbiter.disengage(1200), true)
  assert.equal(arbiter.state, 'human')
  assert.equal(arbiter.engage(1200), true, '再切回来')
  arbiter.advanceTo(4000)
  assert.equal(misses(ruleset), 0)
  assert.equal(ruleset.getScoreState().hasFailed, false)
  assert.deepEqual(
    arbiter.timeline.map((s) => s.owner),
    ['auto', 'human', 'auto'],
  )
})

test('mania：真人按着长条时切到自动，长条移交给自动（不松开、不断），由自动在尾部放开', () => {
  const { ruleset, arbiter, applied } = maniaRig()
  arbiter.advanceTo(2000)
  ruleset.applyInput({ column: 2, action: 'press', timeMs: 2000 })
  arbiter.advanceTo(2300)
  const before = applied.length
  arbiter.engage(2300)
  assert.equal(applied.length, before, '移交不发松开')
  ruleset.applyInput({ column: 2, action: 'release', timeMs: 2400 })
  arbiter.advanceTo(3500)
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(ruleset), 2, '只有切换之前真人空过的 1000、1500 两个 Miss；长条没断')
})

test('切换时刻不早于已经施加的输入：同一帧里先按下（事件时刻 t+5）、再 F8 / 失焦（ruleset 只推进到 t），施加顺序仍按时间不减', () => {
  for (const [mode, rigOf, press] of [
    ['osu', () => osuRig(), { kind: 'down', x: 5, y: 5, timeMs: 805, action: 'primary' }],
    ['mania', () => maniaRig(), { column: 1, action: 'press', timeMs: 805 }],
  ] as const) {
    const { ruleset, arbiter, applied } = rigOf()
    arbiter.advanceTo(800)
    ruleset.applyInput(press)
    arbiter.engage(800)
    arbiter.advanceTo(4000)
    const times = applied.map((a) => (a as { timeMs: number }).timeMs)
    for (let i = 1; i < times.length; i++) assert.ok(times[i]! >= times[i - 1]!, `${mode}：第 ${i} 次施加的时刻 ${times[i]} 早于上一次 ${times[i - 1]}`)
    assert.equal(arbiter.disengage(900), true)
    const last = (applied.at(-1) as { timeMs: number }).timeMs
    ruleset.applyInput(mode === 'osu' ? { kind: 'down', x: 5, y: 5, timeMs: last, action: 'primary' } : { column: 0, action: 'press', timeMs: last })
    assert.ok((applied.at(-1) as { timeMs: number }).timeMs >= last)
  }
})

test('#87 D5 打标：自动的帧打的判定带 autoAssisted；接手的那一下、真人在手时到期的 Miss 不带；HitEvent 与判定同一个标记', () => {
  const ruleset = new OsuRuleset()
  let arbiter: RadioArbiter | null = null
  const tagged: { offset: number; type: HitResult; assisted: boolean }[] = []
  ruleset.loadBeatmap(parseBeatmap(OSU_CIRCLES, quiet), {
    failVeto: () => arbiter?.mayFail() ?? true,
    tagJudgement: (r) => {
      r.autoAssisted = arbiter?.judgementAssisted() ?? false
      tagged.push({ offset: r.timeOffsetMs, type: r.type, assisted: r.autoAssisted })
    },
  })
  arbiter = attachRadioArbiter(ruleset, { mode: 'osu', frames: generateOsuAutoplayFrames(ruleset) })
  // 1000 的圆：真人零输入，到期 Miss（真人在手）。
  arbiter.advanceTo(1300)
  arbiter.engage(1300)
  // 1500、2000：自动打。
  arbiter.advanceTo(2480)
  // 2500：接手的这一下（状态此刻还是 auto，判定在施加期间发生）。
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 2485, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 2530, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 2530 })
  arbiter.advanceTo(2600)
  assert.deepEqual(
    tagged.map((j) => j.assisted),
    [false, true, true, false],
  )
  assert.equal(tagged[0]!.type, HitResult.Miss)
  assert.equal(tagged[3]!.offset, -15)
  assert.deepEqual(
    ruleset.getScoreState().hitEvents.map((e) => e.autoAssisted === true),
    [false, true, true, false],
  )
})

// ---- #121：seek 与回退之后重新推导（调用方先 `ruleset.seekTo(落点)`，再 `arbiter.seekTo(落点)`） ----

/** 带打标与录制器的装配：录制器就是 `Gameplay.svelte` 的那一个（`onApplied` → `record`），倒回时先截到落点。 */
function seekRig(mode: RulesetId, ruleset: ModeRuleset, map: string, generate: (r: ModeRuleset) => readonly { timeMs: number; action: unknown }[]) {
  const recorder = createReplayRecorder(mode, [])
  const tagged: { offset: number; type: HitResult; assisted: boolean }[] = []
  let arbiter: RadioArbiter | null = null
  ruleset.loadBeatmap(parseBeatmap(map, quiet), {
    failVeto: () => arbiter?.mayFail() ?? true,
    tagJudgement: (r) => {
      if (arbiter?.judgementAssisted()) r.autoAssisted = true
      tagged.push({ offset: r.timeOffsetMs, type: r.type, assisted: r.autoAssisted === true })
    },
  })
  const frames = generate(ruleset)
  arbiter = attachRadioArbiter(ruleset, { mode, frames, onApplied: (a) => recorder.record(a) })
  /** `Gameplay.svelte` 的倒回顺序：ruleset 退回、手打段统计截掉撤销的判定、录制截到落点、裁决重新推导。 */
  const seekBack = (targetMs: number): void => {
    const popped = ruleset.seekTo(targetMs)
    tagged.splice(tagged.length - popped)
    recorder.truncateAfter(targetMs)
    arbiter!.seekTo(targetMs)
  }
  return { ruleset, arbiter, recorder, tagged, seekBack }
}

const appliedAfter = (recorder: ReturnType<typeof createReplayRecorder>, fromIndex: number) => recorder.finish().frames.slice(fromIndex)

/** 录下的回放没有自相矛盾的输入：时刻不减；同一个键不会没松开又按、没按着又松（osu! 的合并松开 `up` 清空全部）。 */
function assertConsistent(mode: RulesetId, frames: readonly { timeMs: number; action: unknown }[]): void {
  const held = new Set<string>()
  for (let i = 0; i < frames.length; i++) {
    if (i > 0) assert.ok(frames[i]!.timeMs >= frames[i - 1]!.timeMs, `第 ${i} 帧时刻倒退`)
    const a = frames[i]!.action as Record<string, unknown>
    let press: string | null = null
    let release: string | null = null
    if (mode === 'osu') {
      if (a.kind === 'up') {
        held.clear()
        continue
      }
      if (a.kind === 'down') press = String(a.action ?? 'primary')
      if (a.kind === 'actionUp') release = String(a.action)
    } else if (mode === 'mania') {
      if (a.action === 'press') press = String(a.column)
      else release = String(a.column)
    } else if (mode === 'catch') {
      if (a.action === 'position') continue
      if (a.pressed === true) press = String(a.action)
      else release = String(a.action)
    }
    if (press !== null) {
      assert.ok(!held.has(press), `第 ${i} 帧（${frames[i]!.timeMs} ms）：${press} 没松开又按下`)
      held.add(press)
    }
    if (release !== null) {
      assert.ok(held.has(release), `第 ${i} 帧（${frames[i]!.timeMs} ms）：${release} 没按着却松开`)
      held.delete(release)
    }
  }
}

test('#121 osu!：自动在手时往回 seek：落点之前的帧不重放成按下，之后自动从落点接着打完（没有 Miss，偏移全是 0），判定照旧打成自动的', () => {
  const { ruleset, arbiter, recorder, tagged, seekBack } = seekRig('osu', new OsuRuleset(), OSU_CIRCLES, (r) => generateOsuAutoplayFrames(r as OsuRuleset))
  arbiter.engage(0)
  arbiter.advanceTo(2600)
  assert.equal(ruleset.getScoreState().judgedCount, 4)
  seekBack(1200)
  assert.equal(arbiter.state, 'auto', 'seek 之后还是自动在手')
  assert.equal(ruleset.getScoreState().judgedCount, 1)
  assert.equal(tagged.length, 1, '手打段统计截掉了撤销的三条判定')
  const mark = recorder.finish().frames.length
  arbiter.advanceTo(4000)
  const fed = appliedAfter(recorder, mark)
  assert.ok(fed.length > 0)
  assert.ok(
    fed.every((f) => f.timeMs > 1200 || (f.action as { kind?: string }).kind === 'move' || (f.action as { kind?: string }).kind === 'actionUp' || (f.action as { kind?: string }).kind === 'up'),
    '落点之前的帧不再当按下重放',
  )
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(ruleset), 0)
  assert.deepEqual(
    s.hitEvents.map((e) => e.timeOffsetMs),
    [0, 0, 0, 0, 0, 0],
  )
  assert.deepEqual(
    tagged.map((j) => j.assisted),
    [true, true, true, true, true, true],
  )
  assertConsistent('osu', recorder.finish().frames)
})

test('#121 osu!：往回 seek 之后按下击打键照常接手，这一下是真人判定', () => {
  const { ruleset, arbiter, seekBack } = seekRig('osu', new OsuRuleset(), OSU_CIRCLES, (r) => generateOsuAutoplayFrames(r as OsuRuleset))
  arbiter.engage(0)
  arbiter.advanceTo(3200)
  seekBack(1200)
  arbiter.advanceTo(1480)
  ruleset.applyInput({ kind: 'down', x: 5, y: 5, timeMs: 1485, action: 'primary' })
  assert.equal(arbiter.state, 'human')
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 1520, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 5, y: 5, timeMs: 1520 })
  arbiter.advanceTo(1600)
  const events = ruleset.getScoreState().hitEvents
  assert.deepEqual(
    events.map((e) => e.timeOffsetMs),
    [0, -15],
  )
  assert.notEqual(events[1]!.result, HitResult.Miss)
  assert.equal(arbiter.mayFail(), true)
})

test('#121 归属时间线：倒回到切换之前，时间线截到落点，此刻的归属从落点算起', () => {
  const { arbiter, seekBack } = seekRig('osu', new OsuRuleset(), OSU_CIRCLES, (r) => generateOsuAutoplayFrames(r as OsuRuleset))
  arbiter.advanceTo(1200)
  arbiter.engage(1200)
  arbiter.advanceTo(2600)
  seekBack(800)
  assert.deepEqual(arbiter.timeline, [{ fromMs: 800, owner: 'auto' }])
  assert.equal(arbiter.judgementAssisted(), true)
})

test('#121 mania：自动在手时 seek 回长条中段：长条直接归自动（不重按头、不发松开），自动在尾部放开，没有 Miss', () => {
  const { ruleset, arbiter, recorder, seekBack } = seekRig('mania', new ManiaRuleset(), MANIA_MAP, (r) => generateManiaAutoplayFrames(r as ManiaRuleset))
  arbiter.engage(0)
  arbiter.advanceTo(3500)
  seekBack(2500)
  const mark = recorder.finish().frames.length
  assert.equal(mark, recorder.finish().frames.filter((f) => f.timeMs <= 2500).length, '录制截到了落点')
  arbiter.advanceTo(3500)
  const fed = appliedAfter(recorder, mark)
  assert.deepEqual(
    fed.map((f) => [f.timeMs, (f.action as { column: number }).column, (f.action as { action: string }).action]),
    [
      [2501, 3, 'release'],
      [3000, 2, 'release'],
    ],
    '落点之后只有两次松开：2500 那个单键的按下恰在落点上（已施加、归自动），长条尾由自动放开',
  )
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(ruleset), 0)
  assertConsistent('mania', recorder.finish().frames)
})

test('#121 catch：自动在手时往回 seek，接盘从自动在落点的位置接着走，接完没有 Miss', () => {
  const { ruleset, arbiter, recorder, seekBack } = seekRig('catch', new CatchRuleset(), CATCH_MAP, (r) => generateCatchAutoplayFrames(r as CatchRuleset))
  arbiter.engage(0)
  arbiter.advanceTo(2500)
  seekBack(1500)
  arbiter.advanceTo(4000)
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(ruleset), 0)
  assertConsistent('catch', recorder.finish().frames)
})

test('#121 taiko：自动在手时往回 seek，自动从落点接着敲完', () => {
  const { ruleset, arbiter, seekBack } = seekRig('taiko', new TaikoRuleset(), TAIKO_MAP, (r) => generateTaikoAutoplayFrames(r as TaikoRuleset))
  arbiter.engage(0)
  arbiter.advanceTo(2300)
  seekBack(1200)
  arbiter.advanceTo(4000)
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, s.totalCount)
  assert.equal(misses(ruleset), 0)
  assert.ok(s.hitEvents.every((e) => e.timeOffsetMs === 0))
})

test('#121 真人回退（从没切到自动）：落点上按着、之后才松开的键在落点补一次松开；玩家随后真的松开被吞掉；录下的回放不自相矛盾、原样回放出同一个成绩', () => {
  const { ruleset, arbiter, recorder, seekBack } = seekRig('mania', new ManiaRuleset(), MANIA_MAP, (r) => generateManiaAutoplayFrames(r as ManiaRuleset))
  arbiter.advanceTo(1990)
  ruleset.applyInput({ column: 2, action: 'press', timeMs: 1995 })
  arbiter.advanceTo(2995)
  ruleset.applyInput({ column: 2, action: 'release', timeMs: 2995 })
  arbiter.advanceTo(3300)
  seekBack(2500)
  assert.equal(arbiter.state, 'human')
  const frames = recorder.finish().frames
  assert.deepEqual(
    frames.map((f) => [f.timeMs, (f.action as { action: string }).action]),
    [
      [1995, 'press'],
      [2500, 'release'],
    ],
    '落点之后的松开截掉，落点补一次松开',
  )
  // 玩家手上其实早就松开了；输入层还以为按着、之后补来的松开不施加。
  ruleset.applyInput({ column: 2, action: 'release', timeMs: 2600 })
  assert.equal(recorder.finish().frames.length, 2, '没按着的键的松开吞掉')
  // 再按下去照常判定（2500 的单键已经在落点之前判过 Miss，这里按 2500 之后没有新物件；只核对施加）。
  ruleset.applyInput({ column: 2, action: 'press', timeMs: 2700 })
  ruleset.applyInput({ column: 2, action: 'release', timeMs: 2750 })
  arbiter.advanceTo(3500)
  const live = ruleset.getScoreState()
  assertConsistent('mania', recorder.finish().frames)

  const replayed = new ManiaRuleset()
  replayed.loadBeatmap(parseBeatmap(MANIA_MAP, quiet))
  const patch = attachPlaybackPatch(replayed)
  new ReplayPlayer(recorder.finish().frames, patch.originalApplyInput).advanceTo(replayed, 3500)
  const again = replayed.getScoreState()
  assert.equal(again.totalScore, live.totalScore)
  // 被动 Miss 的偏移取发现它的那一帧（实况与回放的帧不同），只比结果。
  assert.deepEqual(
    again.hitEvents.map((e) => e.result),
    live.hitEvents.map((e) => e.result),
  )
})

test('#121 osu!：真人回退时按着的键在落点补松开（含合并松开 up），之后的 up 吞掉；录下的回放不自相矛盾', () => {
  const { ruleset, arbiter, recorder, seekBack } = seekRig('osu', new OsuRuleset(), OSU_CIRCLES, (r) => generateOsuAutoplayFrames(r as OsuRuleset))
  arbiter.advanceTo(990)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 995, action: 'primary' })
  arbiter.advanceTo(1800)
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 1800, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 256, y: 192, timeMs: 1800 })
  arbiter.advanceTo(2200)
  seekBack(1200)
  const tail = recorder.finish().frames.filter((f) => f.timeMs === 1200).map((f) => (f.action as { kind: string }).kind)
  assert.deepEqual(tail, ['actionUp', 'up'])
  ruleset.applyInput({ kind: 'actionUp', x: 0, y: 0, timeMs: 1300, action: 'primary' })
  ruleset.applyInput({ kind: 'up', x: 256, y: 192, timeMs: 1300 })
  assert.equal(recorder.finish().frames.filter((f) => f.timeMs > 1200).length, 0, '之后补来的松开吞掉')
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1490, action: 'primary' })
  arbiter.advanceTo(1600)
  assert.notEqual(ruleset.getScoreState().hitEvents.at(-1)!.result, HitResult.Miss, '回退之后真人照常能打')
  assertConsistent('osu', recorder.finish().frames)
})
