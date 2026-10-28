// 20c 号票：mania 难度模型里滑条行是长条（与游玩共用转谱函数 `modes/mania/columnObjects.ts`）。
// 夹具 `mania-slider.osu` 是 ppy 的合成谱（逐字节照搬，见 `src/difficulty/mania/fixtures/`）。
// 止点的期望值照官方 `ConvertSlider.cs:41-46` 与 ppy 的 `mania-slider-expected-conversion.json`（EndTime 2500，允许 2 ms）。
// 最大连击与逐物件的起止不在这里硬写：它们由 `oracle.test.mts` 对照官方实跑的输出比（见 seg2 报告）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { buildManiaBeatmapModel } from './objectModel.ts'
import { ManiaRuleset } from '../../modes/mania/ManiaRuleset.ts'

const MANIA_SLIDER = fileURLToPath(new URL('./fixtures/mania-slider.osu', import.meta.url))
const CS11 = fileURLToPath(new URL('./fixtures/mania-dual-stage-cs11.osu', import.meta.url))

test('mania-slider：滑条行在难度模型里是长条，起 500、止约 2500，列 2（CS 5）', () => {
  const beatmap = parseBeatmap(readFileSync(MANIA_SLIDER, 'utf8'), { onWarning: () => {} })
  const model = buildManiaBeatmapModel(beatmap)
  assert.equal(model.totalColumns, 5)
  assert.equal(model.objects.length, 1)
  const [object] = model.objects
  assert.equal(object!.kind, 'hold')
  assert.equal(object!.column, 2)
  assert.ok(Math.abs(object!.startTime - 500) < 1e-6)
  assert.ok(Math.abs(object!.endTime - 2500) <= 2, `止 ${object!.endTime} 应在官方 2500 的 2 ms 之内`)
})

test('CS 11 双舞台（手写合成夹具）：难度模型与游玩都是 10 列，且对每个物件给出同一个列号（种类、起点、列）；拔线：难度退回 CS（11 列）⇒ 这里红', () => {
  const beatmap = parseBeatmap(readFileSync(CS11, 'utf8'), { onWarning: () => {} })
  const model = buildManiaBeatmapModel(beatmap)
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.equal(model.totalColumns, 10)
  assert.equal(ruleset.stageSplit.effectiveTotalColumns, 10)
  const fromDifficulty = model.objects.map((object) => `${object.kind}@${object.startTime}:${object.column}`).sort()
  const fromGameplay = ruleset.columnObjects
    .map((object) => (object.kind === 'hold' ? `hold@${object.headTime}:${object.column}` : `note@${object.time}:${object.column}`))
    .sort()
  assert.deepEqual(fromDifficulty, fromGameplay)
})
