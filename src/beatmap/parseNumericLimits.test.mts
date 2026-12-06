// 08e：.osu 数值字段照官方 Parsing.cs 的上限与 .NET 的数字写法（整行丢弃，其余行照常）。
// 测试只写在解析器的导出入口 parseBeatmap 上（tdd skill）：每个用例给一份最小的 .osu 文本，断言哪些行留下、哪些行丢掉。
// 夹具 src/difficulty/osu/fixtures/ow-parse-limits.osu 的物件数与星级由 src/difficulty/oracle.test.mts 与
// src/modes/oraclePlayable.test.mts 对照官方实跑覆盖，本文件不重复。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from './parser.ts'
import type { Slider } from './types.ts'

const DIFFICULTY_DEFAULT = ['HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:7', 'ApproachRate:9', 'SliderMultiplier:1.4', 'SliderTickRate:1']
const TIMING_DEFAULT = ['0,500,4,2,1,60,1,0']

interface OsuOptions {
  readonly objects: readonly string[]
  readonly difficulty?: readonly string[]
  readonly timing?: readonly string[]
  readonly metadata?: readonly string[]
  readonly editor?: readonly string[]
  readonly colours?: readonly string[]
}

function osu(opts: OsuOptions): string {
  const sections: string[][] = [
    ['osu file format v14', ''],
    ['[General]', 'Mode: 0', ''],
    ['[Difficulty]', ...(opts.difficulty ?? DIFFICULTY_DEFAULT), ''],
    ['[TimingPoints]', ...(opts.timing ?? TIMING_DEFAULT), ''],
  ]
  if (opts.metadata) sections.push(['[Metadata]', ...opts.metadata, ''])
  if (opts.editor) sections.push(['[Editor]', ...opts.editor, ''])
  if (opts.colours) sections.push(['[Colours]', ...opts.colours, ''])
  sections.push(['[HitObjects]', ...opts.objects])
  return sections.flat().join('\n')
}

function parse(text: string) {
  return parseBeatmap(text, { applyOffsets: false, onWarning: () => {} })
}

function hitTimes(text: string): number[] {
  return parse(text).hitObjects.map((o) => o.time)
}

test('x 超出 ±131072 的物件整行丢弃，边界 ±131072 照常保留（官方 Parsing.ParseFloat 的 parseLimit）', () => {
  const text = osu({ objects: ['131073,192,1000,1,0', '-131073,192,2000,1,0', '131072,192,3000,1,0', '-131072,192,4000,1,0'] })
  assert.deepEqual(hitTimes(text), [3000, 4000])
})

test('y 超出 ±131072 的物件整行丢弃', () => {
  const text = osu({ objects: ['256,131073,1000,1,0', '256,-131073,2000,1,0', '256,192,3000,1,0'] })
  assert.deepEqual(hitTimes(text), [3000])
})

test('x、y 带尾随字符整行丢弃（官方 float.Parse 要求整串都是合法数字）', () => {
  const text = osu({ objects: ['256abc,192,1000,1,0', '256,192px,2000,1,0', '256,192,3000,1,0'] })
  assert.deepEqual(hitTimes(text), [3000])
})

test('x、y 不接受十六进制、0b 前缀、Infinity、NaN、空串、指数溢出为无穷（官方 float.Parse 与 Parsing.ParseFloat 的 NaN 检查）', () => {
  const text = osu({
    objects: ['0x10,192,1000,1,0', '0b11,192,2000,1,0', 'Infinity,192,3000,1,0', '256,NaN,4000,1,0', ',192,5000,1,0', '256,1e400,6000,1,0', '256,192,7000,1,0'],
  })
  assert.deepEqual(hitTimes(text), [7000])
})

test('x、y 接受前后空白、正号、指数写法（官方 float.Parse 的 Float 样式）', () => {
  const beatmap = parse(osu({ objects: [' 300 ,192,1000,1,0', '+200,192,2000,1,0', '1.5E2,192,3000,1,0'] }))
  assert.deepEqual(
    beatmap.hitObjects.map((o) => o.time),
    [1000, 2000, 3000],
  )
  // v14 是旧格式，坐标先按 (int) 截断（ConvertHitObjectParser.cs:58-59）。
  assert.deepEqual(
    beatmap.hitObjects.map((o) => o.x),
    [300, 200, 150],
  )
})

test('滑条长度超出 131072 整行丢弃，131072 照常保留（官方 ConvertHitObjectParser.cs:97）', () => {
  const text = osu({ objects: ['256,192,1000,2,0,L|300:192,1,131073', '256,192,2000,2,0,L|300:192,1,131072', '256,192,3000,1,0'] })
  assert.deepEqual(hitTimes(text), [2000, 3000])
})

test('滑条路径顶点超出 ±131072 整行丢弃（官方 ConvertHitObjectParser.cs:343-344）', () => {
  const text = osu({ objects: ['256,192,1000,2,0,L|131073:192,1,100', '256,192,2000,2,0,L|-131073:192,1,100', '256,192,3000,2,0,L|300:192,1,100'] })
  assert.deepEqual(hitTimes(text), [3000])
})

test('滑条路径顶点缺第二个分量（没有冒号）整行丢弃（官方 vertexSplit[1] 越界）', () => {
  const text = osu({ objects: ['256,192,1000,2,0,L|300,1,100', '256,192,2000,2,0,L|300:192,1,100'] })
  assert.deepEqual(hitTimes(text), [2000])
})

test('时间超出 int.MaxValue 整行丢弃（官方 ParseDouble 的 parseLimit），2147483647 照常保留', () => {
  const text = osu({ objects: ['256,192,2147483648,1,0', '256,192,2147483647,1,0'] })
  assert.deepEqual(hitTimes(text), [2147483647])
})

test('采样组没有冒号整行丢弃（官方 readCustomSampleBanks 的 split[1] 越界）', () => {
  const text = osu({ objects: ['256,192,1000,1,0,2', '256,192,2000,1,0,2:0'] })
  assert.deepEqual(hitTimes(text), [2000])
})

test('滑条节点音效逐项解析：非法项当 0（官方 int.TryParse 失败取默认 0），不拖垮整行', () => {
  const slider = parse(osu({ objects: ['256,192,1000,2,0,L|300:192,1,100,2abc|4'] })).hitObjects[0] as Slider
  assert.equal(slider.nodeSamples[0].some((s) => s.name === 'hitwhistle'), false)
  assert.equal(slider.nodeSamples[1].some((s) => s.name === 'hitfinish'), true)
})

test('难度字段超出 int.MaxValue 或溢出为无穷的整行丢弃，字段保持默认值', () => {
  const objects = ['256,192,1000,1,0']
  const baseline = parse(osu({ objects, difficulty: ['HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:7', 'ApproachRate:9'] })).difficulty
  const dropped = parse(
    osu({ objects, difficulty: ['HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:7', 'ApproachRate:9', 'SliderMultiplier:1e10', 'SliderTickRate:1e400'] }),
  ).difficulty
  assert.equal(dropped.sliderMultiplier, baseline.sliderMultiplier)
  assert.equal(dropped.sliderTickRate, baseline.sliderTickRate)
})

test('BeatmapID 超出 int32 整行丢弃，字段保持默认；2147483647 照常保留', () => {
  const objects = ['256,192,1000,1,0']
  const baseline = parse(osu({ objects, metadata: [] })).metadata.beatmapId
  const dropped = parse(osu({ objects, metadata: ['BeatmapID:2147483648'] })).metadata.beatmapId
  const kept = parse(osu({ objects, metadata: ['BeatmapID:2147483647'] })).metadata.beatmapId
  assert.equal(dropped, baseline)
  assert.equal(kept, 2147483647)
})

test('TimeSignature 为零或负数时整条定时点丢弃（官方 TimeSignature 构造函数的 ThrowIfNegativeOrZero）', () => {
  const objects = ['256,192,1000,1,0']
  const baseline = parse(osu({ objects })).timingPoints
  const beatmap = parse(osu({ objects, timing: [...TIMING_DEFAULT, '2000,500,-3,2,1,60,1,0', '3000,500,-0,2,1,60,1,0'] })).timingPoints
  assert.equal(beatmap.length, baseline.length)
  assert.ok(beatmap.every((tp) => tp.timeSignature > 0))
})

test('[Colours] 分量超出 0–255 整行丢弃；第四分量不解析（官方 allowAlpha=false，只解析前三个）', () => {
  const beatmap = parse(osu({ objects: ['256,192,1000,1,0'], colours: ['Combo1 : 256,0,0', 'Combo2 : 1,2,3,zzz'] }))
  assert.deepEqual(beatmap.comboColours, [{ r: 1, g: 2, b: 3 }])
})

test('[Editor] Bookmarks 逐项解析：非法项或超 int32 的项单独跳过，其余保留（官方 int.TryParse）', () => {
  const beatmap = parse(osu({ objects: ['256,192,1000,1,0'], editor: ['Bookmarks: 1,2abc,3,99999999999,-5'] }))
  assert.deepEqual(beatmap.editor.bookmarks, [1, 3, -5])
})

// ---- 08e 第二段（D370、D371）：格式版本、B 样条次数、float32 存储 ----

function withVersion(versionLine: string): string {
  return osu({ objects: ['256,192,1000,1,0'] }).replace('osu file format v14', versionLine)
}

function firstPathType(curve: string): unknown {
  const hit = parse(osu({ objects: [`256,192,1000,2,0,${curve},1,200`] })).hitObjects[0]
  assert.equal(hit.kind, 'slider')
  return (hit as Slider).controlPoints[0].type
}

test('格式版本头不合格（尾随字符、超出 int32）整个谱面解析失败（官方 GetDecoder 调用工厂时 ParseInt 不在逐行 try 里）', () => {
  assert.throws(() => parse(withVersion('osu file format v128abc')))
  assert.throws(() => parse(withVersion('osu file format v99999999999')))
})

test('格式版本头：前后空白与正号照官方 ParseInt 接受（LegacyBeatmapDecoder.cs:54，取最后一个 v 之后的部分）', () => {
  assert.equal(parse(withVersion('osu file format v14 ')).formatVersion, 14)
  assert.equal(parse(withVersion('osu file format v+5')).formatVersion, 5)
})

test('B 样条次数：官方 int.TryParse 接受正号；尾随字符与超出 int32 的次数都落回 BEZIER（ConvertHitObjectParser.cs:245-249）', () => {
  assert.deepEqual(firstPathType('B+2|300:192|300:100'), { kind: 'bSpline', degree: 2 })
  assert.deepEqual(firstPathType('B2abc|300:192|300:100'), { kind: 'bezier' })
  assert.deepEqual(firstPathType('B99999999999|300:192|300:100'), { kind: 'bezier' })
})

test('v128 起物件位置存 float32（官方 Vector2 是 float，ConvertHitObjectParser.cs:58）', () => {
  const text = osu({ objects: ['100.1,192,1000,1,0'] }).replace('osu file format v14', 'osu file format v128')
  assert.equal(parse(text).hitObjects[0].x, Math.fround(100.1))
})

test('StackLeniency 存 float32：默认值是 0.7f，写出的值也是 float（Beatmap.cs:125，LegacyBeatmapDecoder.cs:273）', () => {
  assert.equal(parse(osu({ objects: ['256,192,1000,1,0'] })).general.stackLeniency, Math.fround(0.7))
  const text = osu({ objects: ['256,192,1000,1,0'] }).replace('Mode: 0', 'Mode: 0\nStackLeniency: 0.1')
  assert.equal(parse(text).general.stackLeniency, Math.fround(0.1))
})

test('v128 滑条顶点存 float32，相对头部的差也按 float 舍入（ConvertHitObjectParser.cs:342-345）', () => {
  const text = osu({ objects: ['100,100,1000,2,0,L|100.1:100,1,200'] }).replace('osu file format v14', 'osu file format v128')
  const slider = parse(text).hitObjects[0] as Slider
  assert.equal(slider.controlPoints[1].position.x, Math.fround(Math.fround(100.1) - 100))
})

// A10：官方 2026.1117.0-lazer 起物件位置先 Math.Clamp(…, 0, 512)，再按格式版本决定是否 (int) 截断
// （`git show 2026.1117.0-lazer:osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs` 的 57-62 行；对照 stable 的
// HitObjectManager_LoadSave.cs:837-838）。滑条路径顶点不夹，相对夹过的头部取差（同文件 convertPathString(…, pos)）。
const CLAMP_OBJECTS = ['-40,192,1000,1,0', '600,192,2000,1,0', '256,-1.5,3000,1,0', '256,700.9,4000,1,0', '511.9,0.9,5000,1,0', '131072,-131072,6000,1,0', '-0.5,512.5,7000,1,0']

test('物件位置先夹到 [0, 512]，v128 之前再截断为整数（官方 ConvertHitObjectParser.cs:57-62，2026.1117.0-lazer）', () => {
  const positions = parse(osu({ objects: CLAMP_OBJECTS })).hitObjects.map((o) => [o.x, o.y])
  assert.deepEqual(positions, [[0, 192], [512, 192], [256, 0], [256, 512], [511, 0], [512, 0], [0, 512]])
})

test('v128 起物件位置夹到 [0, 512] 后保留 float32 小数', () => {
  const text = osu({ objects: CLAMP_OBJECTS }).replace('osu file format v14', 'osu file format v128')
  const positions = parse(text).hitObjects.map((o) => [o.x, o.y])
  assert.deepEqual(positions, [[0, 192], [512, 192], [256, 0], [256, 512], [Math.fround(511.9), Math.fround(0.9)], [512, 0], [0, 512]])
})

test('滑条头被夹时路径顶点不夹，顶点相对夹过的头部取差（官方 convertPathString(pointString, pos)）', () => {
  const text = osu({ objects: ['-50,192,1000,2,0,L|600:192,1,150'] })
  const slider = parse(text).hitObjects[0] as Slider
  assert.deepEqual([slider.x, slider.y], [0, 192])
  assert.deepEqual([slider.controlPoints[1].position.x, slider.controlPoints[1].position.y], [600, 0])
})
