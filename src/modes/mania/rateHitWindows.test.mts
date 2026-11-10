// 22d 号票（D115）：mania 的 DT / NC / HT / DC 让判定窗随速率缩放（官方 `IManiaRateAdjustmentMod`）。
//
// **期望值的来源**：官方公式现算（`officialHitWindows.testkit.ts` 的 `officialWindows`，逐行转写
// `ManiaHitWindows.cs:12-17,58,154-159` 与 `IBeatmapDifficultyInfo.cs:57-65,72`），不是官方测试向量——官方仓库里没有
// 带 `SpeedMultiplier` 的 mania 判定窗测试向量（`git grep SpeedMultiplier pinned-b11b274d -- osu.Game.Rulesets.Mania.Tests
// osu.Game.Tests` 无命中）。所以除了「等于官方公式」，还单独钉住接口注释写明的**语义契约**：真实时间里的判定窗与速率无关
// （`IManiaRateAdjustmentMod.cs:16`；`ManiaHitWindows.cs:21-28`），它用的是另一种形状的断言（窗口 / 速率 与 nomod 窗口相差
// 不到一个 floor 量化），不依赖公式本身抄得对不对。
//
// 参照里的速率与乘数常量也是抄的官方值（不 import `rateMods.ts`），好让「实现复用 `rateMods.ts` 单一出处」这件事
// 由 `maniaHitWindowSpeedMultiplierForMods` 的断言去核，而不是被同一份数据自证。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { odToManiaHitWindows } from './hitWindows.ts'
import {
  LEVELS,
  OFFICIAL_DIFFICULTY_MULTIPLIER,
  OFFICIAL_RELEASE_LENIENCE,
  OFFICIAL_SPEED_CHANGE,
  officialMultipliers,
  officialResultFor,
  officialWindows,
} from './officialHitWindows.testkit.ts'
import { ManiaRuleset, type ManiaHoldState, type ManiaTapState } from './ManiaRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { maniaHitWindowDifficultyMultiplierForMods, maniaHitWindowSpeedMultiplierForMods } from '../../mods/applyModsToBeatmap.ts'
import { clockRateForMods } from '../../difficulty/rateMods.ts'

const NAMES: Readonly<Record<number, string>> = {
  [HitResult.Perfect]: 'Perfect',
  [HitResult.Great]: 'Great',
  [HitResult.Good]: 'Good',
  [HitResult.Ok]: 'Ok',
  [HitResult.Meh]: 'Meh',
  [HitResult.Miss]: 'Miss',
  [HitResult.None]: 'None',
}
const name = (r: HitResult | null): string => (r === null ? 'null' : (NAMES[r] ?? String(r)))

// ---------------------------------------------------------------------------------------------- 夹具

function maniaBeatmapText(od: number, hitObjectLines: string): string {
  return `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:${od}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
`
}

function maniaBeatmap(od: number, hitObjectLines: string) {
  return parseBeatmap(maniaBeatmapText(od, hitObjectLines), { onWarning: () => {} })
}

const TAP = '64,192,1000,1,0,0:0:0:0:' // 第 0 列，1000 ms
const HOLD = '64,192,1000,128,0,3000:0:0:0:0:' // 第 0 列，头 1000 ms，尾 3000 ms

function loaded(od: number, lines: string, mods: readonly string[]): ManiaRuleset {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(od, lines), { mods })
  return ruleset
}

const tapOf = (r: ManiaRuleset): ManiaTapState => r.columnObjects[0] as ManiaTapState
const holdOf = (r: ManiaRuleset): ManiaHoldState => r.columnObjects[0] as ManiaHoldState

const MOD_SETS: readonly (readonly string[])[] = [
  [],
  ['DT'],
  ['NC'],
  ['HT'],
  ['DC'],
  ['HR'],
  ['EZ'],
  ['DT', 'HR'],
  ['HR', 'DT'],
  ['NC', 'HR'],
  ['HT', 'EZ'],
  ['EZ', 'HT'],
  ['DC', 'EZ'],
  ['DT', 'EZ'],
  ['EZ', 'NC'],
]
// 4、6、7、8、9 里有 `speedMultiplier / difficultyMultiplier`（官方，一次除法）与 `speedMultiplier * (1 / difficultyMultiplier)`
// 末位不同、floor 之后差 1 ms 的点（DT+EZ 在 OD 4 的 perfect、OD 6 的 miss、OD 7 的 meh 等，`node` 里扫过），
// 所以乘除顺序也被这组 OD 钉住，不只是「乘了没有」。
const ODS = [0, 2.5, 4, 5, 6, 7, 8, Math.fround(8.3), 9, 9.5, 10]
const modsLabel = (mods: readonly string[]): string => (mods.length === 0 ? 'nomod' : mods.join('+'))

// ---------------------------------------------------------------------------------------------- 乘数 helper

test('maniaHitWindowSpeedMultiplierForMods：DT / NC = 1.5，HT / DC = 0.75，其余（含 WU / WD / AS、HR、EZ）= 1', () => {
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['DT']), 1.5)
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['NC']), 1.5)
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['HT']), 0.75)
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['DC']), 0.75)
  assert.equal(maniaHitWindowSpeedMultiplierForMods([]), 1)
  for (const acronym of ['HR', 'EZ', 'WU', 'WD', 'AS']) {
    assert.equal(maniaHitWindowSpeedMultiplierForMods([acronym]), 1, `${acronym} 官方没有实现 IManiaRateAdjustmentMod`)
  }
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['HR', 'DT']), 1.5, 'HR 不影响速度乘数')
})

test('maniaHitWindowSpeedMultiplierForMods（22i）：读选中集合里的 speed_change（官方 `IManiaRateAdjustmentMod.cs:27-32` 赋的是 SpeedChange.Value）', () => {
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['DT'], { DT: { speed_change: 1.2, adjust_pitch: false } }), 1.2)
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['HT'], { HT: { speed_change: 0.6, adjust_pitch: false } }), 0.6)
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['WU'], { WU: { initial_rate: 1.5, final_rate: 1.8, adjust_pitch: true } }), 1, 'WU 不实现 IManiaRateAdjustmentMod')
})

test('maniaHitWindowSpeedMultiplierForMods：取值就是 rateMods.ts 的 clockRateForMods（单一出处），且逐 mod 赋值——后一个覆盖前一个', () => {
  for (const acronym of ['DT', 'NC', 'HT', 'DC']) {
    assert.equal(maniaHitWindowSpeedMultiplierForMods([acronym]), clockRateForMods([acronym]), acronym)
    assert.equal(OFFICIAL_SPEED_CHANGE[acronym], clockRateForMods([acronym]), `本文件抄的官方 SpeedChange 与 rateMods.ts 一致（${acronym}）`)
  }
  // 官方 `SpeedMultiplier = SpeedChange.Value` 是赋值（`IManiaRateAdjustmentMod.cs:27,31,32`）。面板互斥组让这个组合到不了，
  // 但语义要与官方一致：`clockRateForMods` 对 DT+HT 会累乘出 1.125，这里不能。
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['DT', 'HT']), 0.75)
  assert.equal(maniaHitWindowSpeedMultiplierForMods(['HT', 'DT']), 1.5)
  assert.notEqual(clockRateForMods(['DT', 'HT']), 0.75, '前提：clockRateForMods 是累乘，与赋值语义不同——这条断言要有区分力')
})

test('HR / EZ 的 difficultyMultiplier 与官方常量一致（22b 的既有出口，这里与速度乘数并排核对）', () => {
  assert.equal(maniaHitWindowDifficultyMultiplierForMods(['HR']), OFFICIAL_DIFFICULTY_MULTIPLIER.HR)
  assert.equal(maniaHitWindowDifficultyMultiplierForMods(['EZ']), OFFICIAL_DIFFICULTY_MULTIPLIER.EZ)
  assert.equal(maniaHitWindowDifficultyMultiplierForMods(['DT']), 1, '速率类 mod 不影响 difficultyMultiplier')
})

// ---------------------------------------------------------------------------------------------- 纯函数：等于官方公式

test('odToManiaHitWindows：DT / NC / HT / DC 单独、与 HR / EZ 组合，六档逐档等于官方公式（含 floor，含乘除顺序）', () => {
  for (const mods of MOD_SETS) {
    const { speed, difficulty } = officialMultipliers(mods)
    for (const od of ODS) {
      const expected = officialWindows(od, speed, difficulty)
      const actual = odToManiaHitWindows(od, maniaHitWindowDifficultyMultiplierForMods(mods), maniaHitWindowSpeedMultiplierForMods(mods))
      assert.deepEqual(actual, expected, `${modsLabel(mods)} OD=${od}`)
    }
  }
})

test('odToManiaHitWindows：第三参数 speedMultiplier 真的进了公式——DT 的每一档都比 nomod 宽，HT 的每一档都比 nomod 窄（前提：本组断言有区分力）', () => {
  for (const od of ODS) {
    const nomod = odToManiaHitWindows(od)
    const dt = odToManiaHitWindows(od, 1, 1.5)
    const ht = odToManiaHitWindows(od, 1, 0.75)
    for (const level of LEVELS) {
      assert.ok(dt[level] > nomod[level], `OD=${od} ${level}：DT ${dt[level]} 应宽于 nomod ${nomod[level]}`)
      assert.ok(ht[level] < nomod[level], `OD=${od} ${level}：HT ${ht[level]} 应窄于 nomod ${nomod[level]}`)
    }
  }
})

test('语义契约：真实时间里的判定窗与速率无关——窗口 ÷ 速率 与 nomod 窗口只差一个 floor 量化（< 1 ms），DT / NC / HT / DC、含 HR / EZ', () => {
  // 推导：nomod 窗 = floor(x) + 0.5 ∈ (x - 0.5, x + 0.5]；速率 r 下窗 = floor(x r) + 0.5，除以 r 后 ∈ (x - 0.5 / r, x + 0.5 / r]。
  // 两者之差的绝对值 < 0.5 + 0.5 / r ≤ 1（r ≥ 0.5）。上一版（speedMultiplier 恒 1）这里差的是 x (1 - 1/r)，DT 下 ≫ 1。
  const groups: readonly [readonly string[], readonly string[]][] = [
    [['DT'], []],
    [['NC'], []],
    [['HT'], []],
    [['DC'], []],
    [['DT', 'HR'], ['HR']],
    [['HT', 'EZ'], ['EZ']],
  ]
  for (const [withRate, baseline] of groups) {
    const rate = officialMultipliers(withRate).speed
    for (let od = 0; od <= 10; od += 0.5) {
      const slow = odToManiaHitWindows(od, maniaHitWindowDifficultyMultiplierForMods(withRate), maniaHitWindowSpeedMultiplierForMods(withRate))
      const base = odToManiaHitWindows(od, maniaHitWindowDifficultyMultiplierForMods(baseline), maniaHitWindowSpeedMultiplierForMods(baseline))
      for (const level of LEVELS) {
        const realTime = slow[level] / rate
        assert.ok(Math.abs(realTime - base[level]) < 1, `${modsLabel(withRate)} OD=${od} ${level}：真实时间窗 ${realTime} 与 ${modsLabel(baseline)} 的 ${base[level]} 相差 ≥ 1 ms`)
      }
    }
  }
})

// ---------------------------------------------------------------------------------------------- ManiaRuleset：loadBeatmap 接线

test('ManiaRuleset.loadBeatmap：hitWindowsMs（tap / 头）与 holdTailHitWindowsMs（尾）都等于官方公式——每种 mods 组合', () => {
  for (const mods of MOD_SETS) {
    const { speed, difficulty } = officialMultipliers(mods)
    for (const od of [5, 7, Math.fround(8.3)]) {
      const expected = officialWindows(od, speed, difficulty)
      const ruleset = loaded(od, HOLD, mods)
      assert.deepEqual({ ...ruleset.hitWindowsMs }, expected, `${modsLabel(mods)} OD=${od} 头 / tap`)
      assert.deepEqual({ ...ruleset.holdTailHitWindowsMs }, expected, `${modsLabel(mods)} OD=${od} 尾`)
    }
  }
})

test('ManiaRuleset.loadBeatmap：不传 mods 与传空数组都是 nomod 窗口', () => {
  const a = new ManiaRuleset()
  a.loadBeatmap(maniaBeatmap(7, HOLD))
  assert.deepEqual({ ...a.hitWindowsMs }, officialWindows(7, 1, 1))
  assert.deepEqual({ ...a.holdTailHitWindowsMs }, officialWindows(7, 1, 1))
})

// ---------------------------------------------------------------------------------------------- ManiaRuleset：判定行为

/** 取一个让 nomod / DT / HT 三者判到不同档位的偏移：用官方窗口现算，不手写毫秒。 */
function offsetSeparating(od: number, factor: number): number {
  // 偏移取 nomod 的 great 与 good 窗口之间的一点再乘 factor——DT 下该点落进 Great，nomod 下是 Good，HT 下更差。
  const w = officialWindows(od, 1, 1)
  return Math.round(((w.great + w.good) / 2) * factor)
}

test('tap：同一按键偏移，DT 的判定比 nomod 宽、HT 的判定比 nomod 窄——档位等于官方窗口给出的档位', () => {
  const od = 5
  const offset = offsetSeparating(od, 1) // nomod 窗口 great=49.5、good=82.5 → 取 66
  const results: Record<string, HitResult> = {}
  for (const mods of [[], ['DT'], ['NC'], ['HT'], ['DC']] as const) {
    const ruleset = loaded(od, TAP, mods)
    ruleset.advance(1000)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 + offset })
    const { speed, difficulty } = officialMultipliers(mods)
    const expected = officialResultFor(offset, officialWindows(od, speed, difficulty))
    const actual = tapOf(ruleset).result as HitResult
    assert.equal(actual, expected, `${modsLabel(mods)}：偏移 ${offset} ms 应判 ${name(expected)}，实际 ${name(actual)}`)
    results[modsLabel(mods)] = actual
  }
  assert.equal(results.nomod, HitResult.Good, '前提：nomod 在这个偏移上是 Good')
  assert.equal(results.DT, HitResult.Great, 'DT 窗口 ×1.5：同一偏移变成 Great')
  assert.equal(results.NC, HitResult.Great)
  assert.equal(results.HT, HitResult.Ok, 'HT 窗口 ×0.75：同一偏移掉到 Ok')
  assert.equal(results.DC, HitResult.Ok)
})

test('tap：自动 miss 的时机随速率缩放——正好在官方 meh 窗口上不判，晚 0.01 ms 才判 Miss', () => {
  const od = 5
  for (const mods of [[], ['DT'], ['HT']] as const) {
    const { speed, difficulty } = officialMultipliers(mods)
    const meh = officialWindows(od, speed, difficulty).meh
    const ruleset = loaded(od, TAP, mods)
    ruleset.advance(1000 + meh)
    assert.equal(tapOf(ruleset).judged, false, `${modsLabel(mods)}：offset == meh（${meh}）时 CanBeHit 仍为真，不应已判`)
    ruleset.advance(1000 + meh + 0.01)
    assert.equal(tapOf(ruleset).judged, true, `${modsLabel(mods)}：offset > meh 之后应自动 Miss`)
    assert.equal(tapOf(ruleset).result, HitResult.Miss)
  }
  // 三种速率的截止点互不相同（前提：不是三个都落在同一个点上）。
  const mehs = [[], ['DT'], ['HT']].map((m) => officialWindows(od, officialMultipliers(m).speed, 1).meh)
  assert.equal(new Set(mehs).size, 3)
})

test('长条头：判定窗与自动 miss 同样随速率缩放', () => {
  const od = 5
  const offset = offsetSeparating(od, 1)
  for (const mods of [[], ['DT'], ['HT']] as const) {
    const { speed, difficulty } = officialMultipliers(mods)
    const windows = officialWindows(od, speed, difficulty)

    const pressed = loaded(od, HOLD, mods)
    pressed.advance(1000)
    pressed.applyInput({ column: 0, action: 'press', timeMs: 1000 + offset })
    assert.equal(holdOf(pressed).headResult, officialResultFor(offset, windows), `${modsLabel(mods)}：头，偏移 ${offset}`)

    const idle = loaded(od, HOLD, mods)
    idle.advance(1000 + windows.meh)
    assert.equal(holdOf(idle).headJudged, false, `${modsLabel(mods)}：头 offset == meh 不判`)
    idle.advance(1000 + windows.meh + 0.01)
    assert.equal(holdOf(idle).headResult, HitResult.Miss, `${modsLabel(mods)}：头 offset > meh 自动 Miss`)
  }
})

test('长条尾：松手的判定窗随速率缩放，并与 1.5 倍释放宽容叠加——偏移先除 1.5、再进缩放后的窗口（TailNote.cs:19、DrawableHoldNoteTail.cs:58-60）', () => {
  const od = 5
  // 偏移取 DT 的 perfect 窗口的 1.5 倍（= 释放宽容后正好落在 DT 的 perfect 窗口边上）。
  const dtPerfect = officialWindows(od, 1.5, 1).perfect
  const offsets = [Math.floor(dtPerfect * OFFICIAL_RELEASE_LENIENCE), Math.floor(dtPerfect * OFFICIAL_RELEASE_LENIENCE) + 3, 60, 100]
  for (const mods of [[], ['DT'], ['HT']] as const) {
    const { speed, difficulty } = officialMultipliers(mods)
    const windows = officialWindows(od, speed, difficulty)
    for (const offset of offsets) {
      const ruleset = loaded(od, HOLD, mods)
      ruleset.advance(1000)
      ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
      assert.equal(holdOf(ruleset).headResult, HitResult.Perfect)
      ruleset.applyInput({ column: 0, action: 'release', timeMs: 3000 + offset })
      const expected = officialResultFor(offset / OFFICIAL_RELEASE_LENIENCE, windows)
      assert.equal(holdOf(ruleset).tailResult, expected, `${modsLabel(mods)}：尾，释放偏移 ${offset} ms 应判 ${name(expected)}，实际 ${name(holdOf(ruleset).tailResult)}`)
    }
  }
  // 前提：这组偏移在 nomod / DT / HT 三者之间确实分出了不同的档位（否则断言没有区分力，也抓不到「尾没有缩放」）。
  const grade = (mods: readonly string[], offset: number) => {
    const { speed, difficulty } = officialMultipliers(mods)
    return officialResultFor(offset / OFFICIAL_RELEASE_LENIENCE, officialWindows(od, speed, difficulty))
  }
  const separatingOffset = Math.floor(dtPerfect * OFFICIAL_RELEASE_LENIENCE)
  assert.equal(grade(['DT'], separatingOffset), HitResult.Perfect)
  assert.equal(grade([], separatingOffset), HitResult.Great, 'nomod 在同一偏移上只有 Great——尾没缩放时这里会是 Great')
})

test('长条尾：自动 miss 的截止点 = 缩放后的 meh 窗口 × 1.5——正好在截止点上不判，晚 0.01 ms 才判', () => {
  const od = 5
  const cutoffs: number[] = []
  for (const mods of [[], ['DT'], ['HT']] as const) {
    const { speed, difficulty } = officialMultipliers(mods)
    const cutoff = officialWindows(od, speed, difficulty).meh * OFFICIAL_RELEASE_LENIENCE
    cutoffs.push(cutoff)
    const ruleset = loaded(od, HOLD, mods)
    ruleset.advance(2000) // 头（1000 ms）早已过期 → 自动 Miss；这里只关心尾，尾（3000 ms）远未到期
    assert.equal(holdOf(ruleset).headJudged, true)
    assert.equal(holdOf(ruleset).tailJudged, false)
    ruleset.advance(3000 + cutoff)
    assert.equal(holdOf(ruleset).tailJudged, false, `${modsLabel(mods)}：尾 offset == meh×1.5（${cutoff}）时不应已判`)
    ruleset.advance(3000 + cutoff + 0.01)
    assert.equal(holdOf(ruleset).tailJudged, true, `${modsLabel(mods)}：尾 offset > meh×1.5 之后应自动判定`)
  }
  assert.equal(new Set(cutoffs).size, 3, '前提：三种速率的尾截止点互不相同')
})

test('HR + DT：两个乘数相乘（totalMultiplier = 1.5 / 1.4），一次 floor——判定档位等于官方', () => {
  const od = 7
  const mods = ['DT', 'HR'] as const
  const windows = officialWindows(od, 1.5, 1.4)
  // 取 HR+DT 的 great 窗口边缘附近两侧各一点，核对档位跳变正好落在官方窗口上。
  for (const offset of [windows.great - 0.4, windows.great + 0.4]) {
    const ruleset = loaded(od, TAP, mods)
    ruleset.advance(1000)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 + offset })
    assert.equal(tapOf(ruleset).result, officialResultFor(offset, windows), `偏移 ${offset}`)
  }
  assert.equal(officialResultFor(windows.great - 0.4, windows), HitResult.Great)
  assert.equal(officialResultFor(windows.great + 0.4, windows), HitResult.Good)
})
