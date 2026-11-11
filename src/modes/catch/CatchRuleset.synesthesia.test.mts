// 22l：CatchRuleset 载入谱面时，在开着 SY 的情况下给每个物件算好强调色（`accentTint`，0xRRGGBB）。
// 官方 `CatchModSynesthesia.cs:40-49`：香蕉不染；水滴与小水滴（`TinyDroplet : Droplet`）固定 `Color4.LightGreen`；其余（果实）取 `StartTime` 的节拍分数色。
// 期望值是手算的：拍长 500、偏移 0；色值是 `beatDivisorColour.ts` 色板的字面值（1 白、2 红、3 紫）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'

const WHITE = 0xffffff
const RED = 0xe0435c
const PURPLE = 0xb864e8
const LIGHT_GREEN = 0x90ee90

const MAP = `osu file format v14

[General]
Mode: 2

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
200,100,1250,1,0,0:0:0:0:
300,100,1333,1,0,0:0:0:0:
200,200,2000,6,0,L|410:200,1,210
400,300,6000,12,0,6600,0:0:0:0:
`
// 果实 1000（2 拍整，白）、1250（2.5 拍，红）、1333（1/3，紫）；果汁流：头果 2000（白）、水滴 2500 与一串小水滴、尾果 2750 = 5.5 拍（红）；香蕉雨 6000–6600。

function load(mods: readonly string[] | undefined): CatchRuleset {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { applyOffsets: false, onWarning: () => {} }), mods === undefined ? undefined : { mods })
  return ruleset
}

test('开 SY：果实按自己的开始时刻取色，头果与尾果各取各的', () => {
  const fruits = load(['SY']).objectStates.filter((o) => o.kind === 'fruit')
  assert.deepEqual(fruits.map((o) => [o.time, o.accentTint]), [
    [1000, WHITE],
    [1250, RED],
    [1333, PURPLE],
    [2000, WHITE],
    [2750, RED],
  ])
})

test('开 SY：水滴与小水滴不按时值，固定 LightGreen（2500 的水滴落在整拍上，小水滴落在各种格点上，都是同一色）', () => {
  const drops = load(['SY']).objectStates.filter((o) => o.kind === 'droplet' || o.kind === 'tinyDroplet')
  assert.ok(drops.length > 5)
  assert.ok(drops.some((o) => o.kind === 'droplet'))
  assert.ok(drops.some((o) => o.kind === 'tinyDroplet'))
  assert.ok(drops.every((o) => o.accentTint === LIGHT_GREEN))
})

test('开 SY：香蕉不染（accentTint 为 null，渲染器沿用香蕉自己的取色）', () => {
  const bananas = load(['SY']).objectStates.filter((o) => o.kind === 'banana')
  assert.equal(bananas.length, 9)
  assert.ok(bananas.every((o) => o.accentTint === null))
})

test('不开 SY：所有物件的 accentTint 都是 null', () => {
  for (const mods of [undefined, [], ['HD', 'DT']]) {
    assert.ok(load(mods).objectStates.every((o) => o.accentTint === null))
  }
})
