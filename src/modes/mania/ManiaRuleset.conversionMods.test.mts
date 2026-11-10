// 22k：Hold Off / Invert / No Release 在 `ManiaRuleset`（`ModeRuleset` 接缝）上的行为。
// 驱动 loadBeatmap / advance / applyInput / getScoreState，读 `columnObjects`、`beatmap`（渲染器读的可玩谱面）。
//
// 期望值手写，出处：ManiaModHoldOff.cs:32-62、ManiaModInvert.cs:32-77、ManiaModNoRelease.cs:62-72、
// DrawableHoldNoteTail.cs:62-71（`GetCappedResult`）、TailNote.cs:14-26（放宽 1.5）、
// ManiaScoreMultiplierCalculator.cs:23、:51（NR、HO 各 0.9）。纯函数层的逐值核对在 `holdConversionMods.test.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'

function maniaBeatmap(hitObjectLines: string, timingLines = '0,500,4,1,1,100,1,0') {
  const text = `osu file format v14

[General]
Mode: 3

[Events]
2,40000,41000

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timingLines}

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

// 4K：x = 64、192、320、448 分别是第 0–3 列（512 / 4 = 128 一列）。
const COL = [64, 192, 320, 448]

function load(lines: string, mods: readonly string[], timing?: string): ManiaRuleset {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(lines, timing), { mods })
  return ruleset
}

// ---- Hold Off ---------------------------------------------------------------------------------------------------

test('HO：游玩里没有任何长条；原长条变成头部时刻的单点，连击总数按新物件数（长条 2 → 单点 1）', () => {
  const lines = [`${COL[0]},192,1000,1,0,0:0:0:0:`, `${COL[1]},192,2000,128,0,3000:0:0:0:0:`, `${COL[2]},192,2000,128,0,4000:0:0:0:0:`].join('\n')
  const ruleset = load(lines, ['HO'])
  assert.equal(ruleset.columnObjects.filter((o) => o.kind === 'hold').length, 0)
  assert.deepEqual(
    ruleset.columnObjects.map((o) => [o.column, (o as { time: number }).time]),
    [
      [0, 1000],
      [1, 2000],
      [2, 2000],
    ],
  )
  assert.equal(ruleset.getScoreState().totalCount, 3)

  // 不开 HO 时同一张谱面：两个长条各两次判定 ⇒ 5。
  assert.equal(load(lines, []).getScoreState().totalCount, 5)
})

test('HO：换出来的单点按普通单点判定——头部时刻按下即 Perfect，之后不再有尾', () => {
  const ruleset = load(`${COL[1]},192,2000,128,0,3000:0:0:0:0:`, ['HO'])
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 2000 })
  assert.equal(ruleset.isComplete(), true)
  assert.equal(ruleset.getScoreState().combo, 1)
  assert.equal((ruleset.columnObjects[0] as { result: HitResult }).result, HitResult.Perfect)
})

// 绿线缩放：TP 0 → 500、3000 → 250；SV 2 的绿线在 4000；长条 1000..9000 + 同一时刻的单点。
// 换前最常见拍长 250（TP1 生效 6000 > TP0 的 3000）、换后 500（只剩 1000 的单点，TP1 计 0）⇒ 乘 0.5：4000 处 2 → 1。
test('HO：渲染器读的可玩谱面里，绿线 ScrollSpeed 已乘 换前/换后 最常见拍长；原谱不变', () => {
  const timing = ['0,500,4,1,1,100,1,0', '3000,250,4,1,1,100,1,0', '4000,-50,4,1,1,100,0,0'].join('\n')
  const lines = [`${COL[0]},192,1000,1,0,0:0:0:0:`, `${COL[1]},192,1000,128,0,9000:0:0:0:0:`].join('\n')
  const beatmap = maniaBeatmap(lines, timing)
  assert.deepEqual(beatmap.controlPoints.effectPoints.map((p) => [p.time, p.scrollSpeed]), [[4000, 2]], '前提：谱面里只有这一个 effect 点')

  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap, { mods: ['HO'] })
  assert.deepEqual(ruleset.beatmap!.controlPoints.effectPoints.map((p) => [p.time, p.scrollSpeed]), [[4000, 1]])
  assert.deepEqual(beatmap.controlPoints.effectPoints.map((p) => [p.time, p.scrollSpeed]), [[4000, 2]], '传入的谱面没被改')

  // 渲染器读的最后物件时刻是换后的 1000，不是原长条的尾 9000（`getLastObjectTime(ruleset.beatmap)`）。
  const playable = ruleset.beatmap!
  assert.deepEqual(playable.hitObjects.map((o) => [o.kind, o.time]), [['circle', 1000], ['circle', 1000]])
})

test('不带 HO / IN 时，ruleset.beatmap 就是传入的那份谱面（不分配新对象）', () => {
  const beatmap = maniaBeatmap(`${COL[0]},192,1000,1,0,0:0:0:0:`)
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap, { mods: ['NR'] })
  assert.equal(ruleset.beatmap, beatmap)
})

// ---- Invert -----------------------------------------------------------------------------------------------------

test('IN：列 0 的 1000、2000、3000 三个单点 ⇒ 两个长条 1000..1875 + 2000..2875（间隔 1000，拍长 500 ⇒ max(500, 875) = 875）；最后一个丢掉', () => {
  // 拍长 500、间隔 1000：官方 duration = max(1000 / 2, 1000 − 500 / 4) = 875。
  const lines = [1000, 2000, 3000].map((t) => `${COL[0]},192,${t},1,0,0:0:0:0:`).join('\n')
  const ruleset = load(lines, ['IN'])
  assert.deepEqual(
    ruleset.columnObjects.map((o) => [o.kind, o.column, (o as { headTime: number }).headTime, (o as { tailTime: number }).tailTime]),
    [
      ['hold', 0, 1000, 1875],
      ['hold', 0, 2000, 2875],
    ],
  )
  assert.equal(ruleset.getScoreState().totalCount, 4, '两个长条，头尾各一次判定')
  assert.equal((ruleset.columnObjects[0] as { playSlidingSamples: boolean }).playSlidingSamples, false)
})

test('IN：Breaks 清空（ManiaModInvert.cs:76），原谱不变', () => {
  const beatmap = maniaBeatmap([1000, 5000].map((t) => `${COL[0]},192,${t},1,0,0:0:0:0:`).join('\n'))
  assert.equal(beatmap.breaks.length, 1, '前提：谱面里有一段休息')
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap, { mods: ['IN'] })
  assert.deepEqual(ruleset.beatmap!.breaks, [])
  assert.equal(beatmap.breaks.length, 1)
})

test('IN：渲染器读的可玩谱面的物件是换出来的长条（最后物件时刻 = 最后一个长条的尾）', () => {
  const lines = [1000, 2000].map((t) => `${COL[0]},192,${t},1,0,0:0:0:0:`).join('\n')
  const ruleset = load(lines, ['IN'])
  assert.deepEqual(ruleset.beatmap!.hitObjects.map((o) => [o.kind, o.time, (o as { endTime?: number }).endTime]), [['maniaHold', 1000, 1875]])
})

// ---- No Release -------------------------------------------------------------------------------------------------

// OD 5 的 mania 窗口（`rateHitWindows.test.mts` 同一组数）：Perfect 19.5 / Great 49.5 / Good 82.5 / Ok 112.5 / Meh 136.5 / Miss 173.5；
// 尾的偏移除以 1.5（TailNote.cs:14-26）。长条 1000..2000，列 0。
const HOLD = `${COL[0]},192,1000,128,0,2000:0:0:0:0:`

function tailResultOf(ruleset: ManiaRuleset): HitResult | null {
  return (ruleset.columnObjects[0] as { tailResult: HitResult | null }).tailResult
}

test('NR：按住到尾的时刻，尾直接判 Perfect，不需要松手（ManiaModNoRelease.cs:66-68）', () => {
  const ruleset = load(HOLD, ['NR'])
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  assert.equal(tailResultOf(ruleset), null, '尾还没到')
  ruleset.advance(2000)
  assert.equal(tailResultOf(ruleset), HitResult.Perfect)
  assert.equal(ruleset.isComplete(), true)
  // 不开 NR：同样按住不松手，尾要等判定窗过去才判 Miss。
  const plain = load(HOLD, [])
  plain.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  plain.advance(2000)
  assert.equal(tailResultOf(plain), null)
})

test('NR：松手比尾早（offset < 0）走正常窗口：早松 100 ms（÷1.5 = 66.7，Good 窗内）判 Good，不是 Perfect', () => {
  const ruleset = load(HOLD, ['NR'])
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1900 })
  assert.equal(tailResultOf(ruleset), HitResult.Good)
})

test('NR：松手比尾晚也是 Perfect（到尾那一刻已经判了）', () => {
  const ruleset = load(HOLD, ['NR'])
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 2300 })
  assert.equal(tailResultOf(ruleset), HitResult.Perfect)
})

test('NR：头没打中（Miss）时，即使之后按住到尾，Perfect 也被 GetCappedResult 封顶成 Meh（DrawableHoldNoteTail.cs:62-71）', () => {
  const ruleset = load(HOLD, ['NR'])
  // 头在 1000 处窗口 Miss（173.5）之外才按下：先让头被动判 Miss，再在尾之前重新按住。
  ruleset.advance(1300)
  assert.equal((ruleset.columnObjects[0] as { headResult: HitResult | null }).headResult, HitResult.Miss)
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1500 })
  ruleset.advance(2000)
  assert.equal(tailResultOf(ruleset), HitResult.Meh)
})

test('NR：断过的长条（中途松手过）到尾仍按住，Perfect 封顶成 Meh', () => {
  const ruleset = load(HOLD, ['NR'])
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1200 }) // 太早，退不出结果，记一次断
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1400 }) // 重新按住
  ruleset.advance(2000)
  assert.equal(tailResultOf(ruleset), HitResult.Meh)
})

test('NR：不松手也一直不松手，没按住就不给——一直没按的长条到窗口过去判 Miss', () => {
  const ruleset = load(HOLD, ['NR'])
  ruleset.advance(2500)
  assert.equal(tailResultOf(ruleset), HitResult.Miss)
})

test('NR：不改变长条的数量与形状（只改尾的判定），采样与滑行音保留', () => {
  const slider = `${COL[0]},192,1000,2,0,L|64:292,1,100,2|0,0:0|0:0,0:0:0:0:` // 滑条行 ⇒ 带滑行音的长条
  const withNr = load(slider, ['NR'])
  const plain = load(slider, [])
  const a = withNr.columnObjects[0] as { kind: string; playSlidingSamples: boolean; headTime: number; tailTime: number; headSamples: unknown; tailSamples: unknown }
  const b = plain.columnObjects[0] as typeof a
  assert.equal(a.kind, 'hold')
  assert.equal(a.playSlidingSamples, true)
  assert.deepEqual([a.playSlidingSamples, a.headTime, a.tailTime, a.headSamples, a.tailSamples], [b.playSlidingSamples, b.headTime, b.tailTime, b.headSamples, b.tailSamples])
})

// ---- Constant Speed ---------------------------------------------------------------------------------------------

test('CS：渲染器读 constantSpeed 来选滚动算法；只有 CS 开着才为真，且不改谱面、不改任何判定物件（ManiaModConstantSpeed.cs:27-31 纯显示）', () => {
  const lines = `${COL[0]},192,1000,128,0,2000:0:0:0:0:`
  const plain = load(lines, [])
  const withCs = load(lines, ['CS'])
  assert.equal(plain.constantSpeed, false)
  assert.equal(withCs.constantSpeed, true)
  assert.deepEqual(withCs.columnObjects.map((o) => ({ ...o })), plain.columnObjects.map((o) => ({ ...o })))
  assert.equal(withCs.getScoreState().totalCount, plain.getScoreState().totalCount)
})

// ---- 分数倍率（ManiaScoreMultiplierCalculator.cs:23、:50、:51；IN 无条目 ⇒ 1）----------------------------------------

test('分数倍率：同一局全 Perfect，NR / HO / CS 的总分是无 mod 的 0.9 倍，IN 与无 mod 同倍率（HO 与无 mod 的物件数不同，用单点谱面比）', () => {
  const lines = [1000, 2000, 3000].map((t, i) => `${COL[i]},192,${t},1,0,0:0:0:0:`).join('\n')
  const scoreOf = (mods: readonly string[]): number => {
    const ruleset = load(lines, mods)
    for (let i = 0; i < 3; i++) ruleset.applyInput({ column: i, action: 'press', timeMs: 1000 * (i + 1) })
    return ruleset.getScoreState().totalScore
  }
  const base = scoreOf([])
  assert.ok(base > 0)
  assert.equal(scoreOf(['NR']), Math.round(base * 0.9))
  assert.equal(scoreOf(['CS']), Math.round(base * 0.9))
  assert.equal(scoreOf(['HO']), Math.round(base * 0.9), '纯单点谱面 HO 不改物件，只乘 0.9')
})
