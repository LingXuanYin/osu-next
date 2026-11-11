// 22l：OsuRuleset 载入谱面时，在开着 SY 的情况下给每个物件算好强调色。
// 官方 `OsuModSynesthesia.cs:41-44`：滑条尾取整条滑条的结束时刻，其余（圆、滑条头、tick、折返）取自己的 StartTime，节拍分数查色；
// 转盘没有强调色的使用者（`DrawableSpinner.cs` 无 AccentColour 引用），不带强调色。不开 SY 时全是 null，渲染器走原有的组合色。
// 期望值是手算的：拍长 500、偏移 0，格点 = 500 / d 的整数倍；色值是 `beatDivisorColour.ts` 色板的字面值（1 白、2 红、3 紫、4 蓝）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const WHITE = { r: 255, g: 255, b: 255 }
const RED = { r: 0xe0, g: 0x43, b: 0x5c }
const PURPLE = { r: 0xb8, g: 0x64, b: 0xe8 }
const BLUE = { r: 0x4d, g: 0x8c, b: 0xff }

const MAP = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
100,100,1000,5,0,0:0:0:0:
100,100,1250,1,0,0:0:0:0:
100,100,1333,1,0,0:0:0:0:
200,100,2000,6,0,L|410:100,1,210
200,200,4000,6,0,L|305:200,2,105
300,300,6000,12,0,7000,0:0:0:0:
`
// 时间线（SliderMultiplier 1.4 ⇒ 每拍 140 px；拍长 500 ms）：
//   圈 1000 = 2 拍整（白）；圈 1250 = 2.5 拍（红）；圈 1333 ≈ 2 + 2/3 拍（1/3，紫）
//   滑条 A：头 2000（白），长 210 px = 1.5 拍 = 750 ms ⇒ 结束 2750 = 5.5 拍（红）；tick 在 2500 = 5 拍（白，每拍一个）
//   滑条 B：头 4000（白），一段 105 px = 375 ms，往返两段 ⇒ 折返在 4375 = 8.75 拍（1/4，蓝）、结束 4750 = 9.5 拍（红）；一段 105 px 不到一个 tick 距离（140 px），没有 tick
//   转盘 6000–7000

function load(mods: readonly string[] | undefined): OsuRuleset {
  const beatmap = parseBeatmap(MAP, { applyOffsets: false, onWarning: () => {} })
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap, mods === undefined ? undefined : { mods })
  return ruleset
}

const rgb = (c: { r: number; g: number; b: number } | null) => (c === null ? null : { r: c.r, g: c.g, b: c.b })

test('开 SY：圈按自己的开始时刻取色', () => {
  const ruleset = load(['SY'])
  const plain = ruleset.circleStates.filter((c) => c.sliderRef === null)
  assert.deepEqual(plain.map((c) => rgb(c.accent)), [WHITE, RED, PURPLE])
})

test('开 SY：滑条头取滑条开始时刻的色，滑条 A 与 B 的头都在整拍上', () => {
  const ruleset = load(['SY'])
  assert.deepEqual(ruleset.sliderStates.map((s) => rgb(s.head.accent)), [WHITE, WHITE])
})

test('开 SY：滑条尾取整条滑条的结束时刻的色，不取头的色', () => {
  const ruleset = load(['SY'])
  for (const s of ruleset.sliderStates) {
    const tail = s.nested.find((n) => n.kind === 'tail')!
    assert.deepEqual(rgb(tail.accent), RED)
  }
  assert.equal(ruleset.sliderStates[0]!.endTime, 2750)
})

test('开 SY：tick 与折返各取自己的时刻（滑条 A 的 tick 在 2500 白；滑条 B 的折返在 4375 蓝）', () => {
  const ruleset = load(['SY'])
  const ticks = ruleset.sliderStates[0]!.nested.filter((n) => n.kind === 'tick')
  assert.deepEqual(ticks.map((n) => [n.time, rgb(n.accent)]), [[2500, WHITE]])
  const repeats = ruleset.sliderStates[1]!.nested.filter((n) => n.kind === 'repeat')
  assert.deepEqual(repeats.map((n) => [n.time, rgb(n.accent)]), [[4375, BLUE]])
})

test('开 SY：同一种颜色是同一个对象（渲染器按引用读，不分配）', () => {
  const ruleset = load(['SY'])
  const [first, , third] = ruleset.circleStates
  assert.equal(first!.accent, ruleset.sliderStates[0]!.head.accent)
  assert.notEqual(first!.accent, third!.accent)
})

test('不开 SY：所有物件的强调色都是 null', () => {
  for (const mods of [undefined, [], ['HD', 'DT']]) {
    const ruleset = load(mods)
    assert.ok(ruleset.circleStates.every((c) => c.accent === null))
    assert.ok(ruleset.sliderStates.every((s) => s.nested.every((n) => n.accent === null)))
  }
})
