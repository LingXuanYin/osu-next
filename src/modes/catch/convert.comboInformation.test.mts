// 39e 段 2（D378）：catch 转换把官方 CatchHitObject.UpdateComboInformation 的结果写进 comboIndexWithOffsets。
// 48g：它只是谱面层的颜色序号（`LegacyBeatmapSkin.cs:89-90`）；玩家层与内置层用 `indexInBeatmap + 1`（见 CatchPlayfieldRenderer.comboColour.test.mts）。字段原名 comboColourIndex。
// 期望值是 ppy 自己的测试向量：LegacyBeatmapDecoderTest.cs:480-499（TestDecodeBeatmapComboOffsetsCatch，catch）与 :1191-1230
// （TestSpinnerNewComboBetweenObjects 的 "catch" 取值），断言的都是 ComboIndexWithOffsets，与 osu 同一组数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { convertBeatmapToCatchObjects } from './convert.ts'

function fixture(name: string): string {
  return readFileSync(new URL(`../../beatmap/fixtures/legacy-decoder/${name}`, import.meta.url), 'utf8')
}

/** 第 n 个顶层物件（官方 `HitObjects.ElementAt(n)`）产出的物件的 comboIndexWithOffsets。 */
function colourIndexOfTopLevel(text: string, topLevel: number): number {
  const beatmap = parseBeatmap(text, { applyOffsets: false, onWarning: () => {} })
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const hit = objects.find((o) => o.indexInBeatmap === topLevel)
  assert.ok(hit, `顶层物件 ${topLevel} 没有产出任何物件`)
  return hit.comboIndexWithOffsets
}

test('ppy TestDecodeBeatmapComboOffsetsCatch：第 0、2、4、6、8、11 个物件的 ComboIndexWithOffsets = 1、2、3、4、8、9', () => {
  const text = fixture('hitobject-combo-offset.osu')
  for (const [at, expected] of [[0, 1], [2, 2], [4, 3], [6, 4], [8, 8], [11, 9]] as const) {
    assert.equal(colourIndexOfTopLevel(text, at), expected, `第 ${at} 个物件`)
  }
})

test('ppy TestSpinnerNewComboBetweenObjects（catch）：转盘（香蕉雨）带不带新连击位，颜色序号都按官方算', () => {
  const text = fixture('spinner-between-objects.osu')
  for (const [at, expected] of [[0, 1], [2, 2], [3, 2], [5, 3], [6, 3], [8, 4], [9, 4], [11, 5], [12, 6], [14, 7], [15, 8], [17, 9]] as const) {
    assert.equal(colourIndexOfTopLevel(text, at), expected, `第 ${at} 个物件`)
  }
})

test('谱面第一个物件带 ComboOffset 3 → 4（CatchHitObject.cs:169 ComboOffset + 1）', () => {
  const text = `osu file format v14

[General]
Mode: 2

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
100,100,1000,53,0,0:0:0:0:
200,100,1500,1,0,0:0:0:0:
`
  assert.equal(colourIndexOfTopLevel(text, 0), 4)
  assert.equal(colourIndexOfTopLevel(text, 1), 4)
})
