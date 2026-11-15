// 39e 段 2（D375、D378）：OsuRuleset 把连击信息带到每个物件的状态上。
// 期望值来自 ppy 的测试向量（LegacyBeatmapDecoderTest.cs:455-476、:1191-1230）与官方算法手算，不从实现倒推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'

function load(text: string): OsuRuleset {
  const beatmap = parseBeatmap(text, { applyOffsets: false, onWarning: () => {} })
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  return ruleset
}

function fixture(name: string): string {
  return readFileSync(new URL(`../../beatmap/fixtures/legacy-decoder/${name}`, import.meta.url), 'utf8')
}

const HEADER = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
`

test('连击内序号：同一连击里第 n 个圈是 n - 1，新连击重新从 0 起，超过 9 个不回绕（D375）', () => {
  // 12 个圈同一连击，再一个新连击的圈
  const lines = Array.from({ length: 12 }, (_, i) => `${50 + i * 20},100,${1000 + i * 100},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  lines.push('400,200,3000,5,0,0:0:0:0:')
  const ruleset = load(HEADER + lines.join('\n') + '\n')
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.indexInCurrentCombo),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0],
  )
})

test('滑条头带着滑条的连击内序号（它是同一个谱面物件）', () => {
  // 圈(新连击) 滑条 圈：连击内序号 0、1、2；滑条头与滑条是同一个谱面物件
  const ruleset = load(HEADER + '100,100,1000,5,0,0:0:0:0:\n200,100,1500,2,0,L|300:100,1,100\n300,200,2500,1,0,0:0:0:0:\n')
  assert.equal(ruleset.sliderStates[0]!.head.indexInCurrentCombo, 1)
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.indexInCurrentCombo),
    [0, 1, 2],
  )
})

// 48g：状态上带两种序号。`comboIndexWithOffsets` 是谱面层用的（`LegacyBeatmapSkin.cs:89-90`），断言 ppy 的向量；`comboIndex` 是玩家层与内置层用的
// （`IHasComboInformation.cs:70`），每开一次新连击加 1、不看偏移。原值 → 新值：48g 之前 `comboIndex` 存的是带偏移的序号，这里断言的 1、2、3、4、8、9 改挂到 `comboIndexWithOffsets`。
test('连击色序号（ppy hitobject-combo-offset.osu）：圈与转盘的 comboIndexWithOffsets = 官方 ComboIndexWithOffsets；comboIndex 不跳号', () => {
  const ruleset = load(fixture('hitobject-combo-offset.osu'))
  // 物件 0 圈、1 转盘、2 圈、3 转盘、4 圈、5 转盘、6 圈、7 转盘、8 圈、9 转盘、10 转盘、11 圈；官方值见 LegacyBeatmapDecoderTest.cs:468-473
  const withOffsets = new Map<number, number>()
  const plain = new Map<number, number>()
  for (const c of ruleset.circleStates) {
    withOffsets.set(c.time, c.comboIndexWithOffsets)
    plain.set(c.time, c.comboIndex)
  }
  for (const s of ruleset.spinnerStates) {
    withOffsets.set(s.startTime, s.comboIndexWithOffsets)
    plain.set(s.startTime, s.comboIndex)
  }
  assert.equal(withOffsets.get(1000), 1)
  assert.equal(withOffsets.get(3000), 2)
  assert.equal(withOffsets.get(6000), 3)
  assert.equal(withOffsets.get(9000), 4)
  assert.equal(withOffsets.get(12000), 8)
  assert.equal(withOffsets.get(17000), 9)
  // 转盘不推进：2000 的转盘沿用前一个物件的 1
  assert.equal(withOffsets.get(2000), 1)
  // 不带偏移：六个圈各开一次新连击（转盘之后强制新连击），1、2、3、4、5、6
  assert.deepEqual([1000, 3000, 6000, 9000, 12000, 17000].map((t) => plain.get(t)), [1, 2, 3, 4, 5, 6])
  assert.equal(plain.get(2000), 1)
})

test('连击色序号：转盘带新连击位不再把颜色往后推一格（D378）', () => {
  // 圈(新连击) 圈 转盘(新连击位) 圈(新连击位)：官方 ComboIndexWithOffsets = 1, 1, 1, 2
  const ruleset = load(HEADER + '100,100,1000,5,0,0:0:0:0:\n200,100,1500,1,0,0:0:0:0:\n256,192,2000,12,0,2500,0:0:0:0:\n300,100,3000,5,0,0:0:0:0:\n')
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.comboIndex),
    [1, 1, 2],
  )
  assert.equal(ruleset.spinnerStates[0]!.comboIndex, 1)
})

test('连击色序号：谱面第一个物件带 ComboOffset 3 → comboIndexWithOffsets 4（OsuHitObject.cs:200 ComboOffset + 1），comboIndex 仍是 1', () => {
  // type 53 = 圈 + 新连击(4) + 偏移 3 (3 << 4 = 48)
  const ruleset = load(HEADER + '100,100,1000,53,0,0:0:0:0:\n200,100,1500,1,0,0:0:0:0:\n')
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.comboIndexWithOffsets),
    [4, 4],
  )
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.comboIndex),
    [1, 1],
  )
})
