// 22l：Synesthesia（SY）的物件规则。官方出处（`git show pinned-b11b274d:<path>`）：
//   osu!  `osu.Game.Rulesets.Osu/Mods/OsuModSynesthesia.cs:41-44`（滑条尾取 `Slider.GetEndTime()`，其余取 `StartTime`）
//   catch `osu.Game.Rulesets.Catch/Mods/CatchModSynesthesia.cs:40`（香蕉不染）、`:46-49`（`is Droplet` 固定 LightGreen，`TinyDroplet : Droplet`）
// 期望的色值是字面量：时值色板的色值在 `beatDivisorColour.ts`，这里按它的分组（1 白、2 红、3 紫）直接写出，不回调被测的色板函数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { catchSynesthesiaTint, SYNESTHESIA_DROPLET_TINT, synesthesiaRgbAt } from './synesthesia.ts'

const WHITE = 0xffffff
const RED = 0xe0435c
const PURPLE = 0xb864e8

function controlPoints(beatLength: number): ControlPointInfo {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength, timeSignature: 4, omitFirstBarLine: false })
  return cp
}

test('水滴固定色是 osuTK 的 Color4.LightGreen（#90EE90）', () => {
  assert.equal(SYNESTHESIA_DROPLET_TINT, 0x90ee90)
})

test('catch：果实按时值色，1 / 1 白、1 / 2 红、1 / 3 紫', () => {
  const cp = controlPoints(600)
  assert.equal(catchSynesthesiaTint('fruit', 1200, cp), WHITE)
  assert.equal(catchSynesthesiaTint('fruit', 1500, cp), RED)
  assert.equal(catchSynesthesiaTint('fruit', 1400, cp), PURPLE)
})

test('catch：水滴与小水滴（TinyDroplet 是 Droplet 的子类）不按时值，固定一色，落在白 / 红 / 紫格点上也一样', () => {
  const cp = controlPoints(600)
  for (const time of [1200, 1500, 1400]) {
    assert.equal(catchSynesthesiaTint('droplet', time, cp), SYNESTHESIA_DROPLET_TINT)
    assert.equal(catchSynesthesiaTint('tinyDroplet', time, cp), SYNESTHESIA_DROPLET_TINT)
  }
})

test('catch：香蕉不染（返回 null，保留它自己的取色）', () => {
  assert.equal(catchSynesthesiaTint('banana', 1200, controlPoints(600)), null)
})

test('osu!：时刻 → RGB 三元组，与同一时刻的 0xRRGGBB 色一致', () => {
  const cp = controlPoints(600)
  assert.deepEqual({ ...synesthesiaRgbAt(cp, 1500) }, { r: 0xe0, g: 0x43, b: 0x5c })
  assert.deepEqual({ ...synesthesiaRgbAt(cp, 1200) }, { r: 255, g: 255, b: 255 })
})

test('osu!：同一种颜色永远返回同一个对象（渲染循环里按引用读，不在稳态分配）', () => {
  const cp = controlPoints(600)
  assert.equal(synesthesiaRgbAt(cp, 1500), synesthesiaRgbAt(cp, 2100)) // 1500 与 2100 都是 1/2 拍
})
