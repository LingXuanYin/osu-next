// 20c 号票：mania 列物件转谱（`columnObjects.ts`）的单测。
//
// 数值验收对照 ppy 的夹具：`src/difficulty/mania/fixtures/mania-slider.osu` 与本目录 `fixtures/mania-slider-expected-conversion.json`
// 都是官方 `osu.Game.Rulesets.Mania.Tests/Resources/Testing/Beatmaps/` 下的文件，逐字节照搬（sha256 与进度记录见
// `.tmp/20c/evidence/seg2/progress.txt`）。比较口径照官方 `ManiaBeatmapSampleConversionTest.cs` 与其 `SampleConvertValue.Equals`：
// 起止时刻允许 2 ms（`conversion_lenience`），列与 `PlaySlidingSamples` 精确相等，采样名取 `LookupNames.First()`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, HitSample, Slider } from '../../beatmap/types.ts'
import { LegacyRandom } from '../catch/legacyRandom.ts'
import { toColumnObjects, maniaConversionSeed, type ColumnHoldObject } from './columnObjects.ts'

const MANIA_SLIDER = fileURLToPath(new URL('../../difficulty/mania/fixtures/mania-slider.osu', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./fixtures/mania-slider-expected-conversion.json', import.meta.url))

/** 官方 `SampleConvertValue` 的 JSON 形状（`mania-slider-expected-conversion.json`），只列本测试用到的字段。 */
interface ExpectedObject {
  StartTime: number
  EndTime: number
  Column: number
  PlaySlidingSamples: boolean
  NodeSamples: string[][]
  Samples: string[]
}
interface ExpectedJson {
  Mappings: Array<{ StartTime: number; Objects: ExpectedObject[] }>
}

/**
 * 官方 `HitSampleInfo.LookupNames.First()`（`osu.Game/Audio/HitSampleInfo.cs:87-96`，pinned-b11b274d）：有后缀先取
 * `Gameplay/{Bank}-{Name}{Suffix}`，否则 `Gameplay/{Bank}-{Name}`。本仓 `HitSample.normalSet` 对应官方的 Bank
 * （normal 采样取 `bankForNormal`），`name` 对应官方的 Name（都是 `hitnormal` 这一套字符串）。夹具用默认采样索引，
 * 没有后缀；遇到索引大于 1 的采样就报错，免得静默对不上。
 */
function officialLookupName(sample: HitSample): string {
  assert.ok(sample.index <= 1, '夹具用默认采样索引，没有后缀；遇到自定义索引先补映射')
  return `Gameplay/${sample.normalSet}-${sample.name}`
}

function beatmapWith(hitObjectLines: string, opts: { circleSize?: number; sliderMultiplier?: number } = {}): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    `CircleSize:${opts.circleSize ?? 4}`,
    'OverallDifficulty:5',
    'ApproachRate:5',
    `SliderMultiplier:${opts.sliderMultiplier ?? 1}`,
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,1,100,1,0',
    '',
    '[HitObjects]',
    hitObjectLines,
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('mania-slider：逐字段对照 ppy 的期望 JSON（起止、列、PlaySlidingSamples、采样名、节点采样名）', () => {
  const beatmap = parseBeatmap(readFileSync(MANIA_SLIDER, 'utf8'), { onWarning: () => {} })
  const expected = JSON.parse(readFileSync(EXPECTED, 'utf8')) as ExpectedJson
  const exp = expected.Mappings[0]!.Objects[0]!

  // 夹具 CS 5：列 = ⌊256 / (512/5)⌋ = 2（官方 `LegacyPatternGenerator.GetColumn`，与本仓 `columnFromX` 同一式）。
  const columns = toColumnObjects(beatmap, 5)
  assert.equal(columns.length, 1)
  const hold = columns[0] as ColumnHoldObject
  assert.equal(hold.kind, 'hold')

  assert.ok(Math.abs(hold.headTime - exp.StartTime) <= 2, `起点 ${hold.headTime} 对官方 ${exp.StartTime}`)
  assert.ok(Math.abs(hold.tailTime - exp.EndTime) <= 2, `止点 ${hold.tailTime} 对官方 ${exp.EndTime}`)
  assert.equal(hold.column, exp.Column)
  assert.equal(hold.playSlidingSamples, exp.PlaySlidingSamples)
  assert.deepEqual(hold.samples.map(officialLookupName), exp.Samples)

  // 节点采样：列物件只露出头与尾，中间节点从解析结果取全表，逐组对官方 NodeSamples（长度 4 = 三段滑动的节点数）。
  const slider = beatmap.hitObjects[0] as Slider
  assert.deepEqual(slider.nodeSamples.map((group) => group.map(officialLookupName)), exp.NodeSamples)
  assert.deepEqual(hold.headSamples, slider.nodeSamples[0])
  assert.deepEqual(hold.tailSamples, slider.nodeSamples[slider.nodeSamples.length - 1])
})

test('类型 128 长条：playSlidingSamples 为假，头采样 = 物件采样，尾采样为空（官方 HoldNote.CreateDefaultNodeSamples，HoldNote.cs:140-144）', () => {
  const [hold] = toColumnObjects(beatmapWith('64,192,1000,128,8,1600:0:0:0:0:'), 4) as ColumnHoldObject[]
  assert.equal(hold!.kind, 'hold')
  assert.equal(hold!.column, 0)
  assert.equal(hold!.headTime, 1000)
  assert.equal(hold!.tailTime, 1600)
  assert.equal(hold!.playSlidingSamples, false)
  assert.deepEqual(hold!.headSamples, hold!.samples)
  assert.deepEqual(hold!.tailSamples, [])
})

test('滑条行的止 = 起 + SpanCount × Distance / Velocity（官方 ConvertSlider.cs:41-46、66-73）', () => {
  // SliderMultiplier 1、节拍 500 ms、SV 1 ⇒ Velocity = 100 × 1 × 1 / 500 = 0.2；长 100 ⇒ 1 × 100 / 0.2 = 500 ms。
  const [hold] = toColumnObjects(beatmapWith('64,192,1000,2,0,L|164:192,1,100', { sliderMultiplier: 1 }), 4) as ColumnHoldObject[]
  assert.equal(hold!.kind, 'hold')
  assert.equal(hold!.playSlidingSamples, true)
  assert.ok(Math.abs(hold!.tailTime - 1500) < 1e-6, `止点 ${hold!.tailTime} 应为 1500`)
})

test('零长度滑条行：止 = 起（官方 ConvertHitObjectParser.cs:491-495 把次数归零后时长为 0），仍是长条且 playSlidingSamples 为真', () => {
  const [hold] = toColumnObjects(beatmapWith('64,192,1000,2,0,L|64:192,1,0'), 4) as ColumnHoldObject[]
  assert.equal(hold!.kind, 'hold')
  assert.equal(hold!.headTime, 1000)
  assert.equal(hold!.tailTime, 1000)
  assert.equal(hold!.playSlidingSamples, true)
})

test('圆圈与转盘：圆圈单点；时长 ≥ 100 ms 的转盘转成长条，顺序与谱面一致（20i：转盘的列见 spinnerLines.test.mts）', () => {
  const beatmap = beatmapWith(['64,192,1000,1,0', '256,192,1200,8,0,1500', '64,192,1600,128,0,2000:0:0:0:0:'].join('\n'))
  const columns = toColumnObjects(beatmap, 4)
  assert.deepEqual(columns.map((c) => c.kind), ['tap', 'hold', 'hold'])
  const [circle, spinner] = columns
  assert.equal(circle!.kind === 'tap' ? circle!.time : -1, 1000)
  assert.equal(circle!.column, 0)
  // 转盘 1200→1500（300 ms）转成长条；圆圈不消耗随机数，所以转盘的列是种子的第一次 Next(0, 4)（官方 RandomStart = 0，4 键）。
  assert.equal(spinner!.kind === 'hold' ? spinner!.headTime : -1, 1200)
  assert.equal(spinner!.kind === 'hold' ? spinner!.tailTime : -1, 1500)
  assert.equal(spinner!.column, new LegacyRandom(maniaConversionSeed(beatmap.difficulty)).nextRange(0, 4))
})

test('滑条的头与尾采样不同时：头取首组（normal），尾取末组（clap），不互换（官方 NodeSamples 首、末，HoldNote.cs:102-115）', () => {
  // 边缘音 `0|8`：节点 0 = normal，节点 1（尾）= clap。夹具里首、末两组相同，只有这一条能分辨头、尾的取法。
  const beatmap = beatmapWith('64,192,1000,2,0,L|164:192,1,100,0|8,0:0|0:0')
  const [hold] = toColumnObjects(beatmap, 4) as ColumnHoldObject[]
  const slider = beatmap.hitObjects[0] as Slider
  assert.equal(hold!.kind, 'hold')
  assert.deepEqual(hold!.headSamples.map(officialLookupName), slider.nodeSamples[0]!.map(officialLookupName))
  assert.deepEqual(hold!.tailSamples.map(officialLookupName), slider.nodeSamples[1]!.map(officialLookupName))
  assert.ok(hold!.tailSamples.some((s) => s.name === 'hitclap'), '尾是 clap')
  assert.ok(hold!.headSamples.every((s) => s.name !== 'hitclap'), '头不是 clap')
})
