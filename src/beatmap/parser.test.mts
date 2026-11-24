// 移植自 ppy/osu 官方合成测试 osu.Game.Tests/Beatmaps/Formats/LegacyBeatmapDecoderTest.cs。
//
// 范围裁剪（在 issues/08-osu-parser.md 与 CLAUDE.md 的边界内做出，理由逐条写在对应测试旁）：
// - 依赖 Soleily 真实谱面的用例整体放弃（TestDecodeBeatmapGeneral/Editor/Metadata/Difficulty/
//   Events/HitObjects/TimingPoints、TestDecodeBeatmapColours）——线上拿不到 ppy 测试用的那个版本，
//   见 08 号票"夹具策略"。
// - 需要完整按模式转换物件（OsuBeatmapConverter/CatchBeatmapConverter/TaikoRuleset/ManiaRuleset）
//   才能算出 ComboIndexWithOffsets / 转换后 EndTime 的用例不属于本票（那是每个模式自己的转换管线，
//   本票只产出模式无关的结构化数据）：TestDecodeBeatmapComboOffsetsOsu/Catch、
//   TestSpinnerNewComboBetweenObjects、TestSliderConversionWithCustomDistance。
//   其中前二者的"原始层"部分（NewCombo/comboColourSkip 是否解析对）改用本文件末尾的独立断言覆盖。
// - 依赖可插拔 Decoder 注册表的用例没有对应物（本仓库只有一种 `.osu` 解析器，不做多格式派发）：
//   TestFallbackDecoderForCorruptedHeader/MissingHeader 的"用哪个 Decoder 类"部分、
//   TestAllowFallbackDecoderOverwrite、TestDecodeEmptyFile（其"总函数"精神由 TestLegacyDefaultsPreserved
//   的空输入用例覆盖，行为改成"返回默认值"而不是抛异常，见 parser.ts 头注释）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { parseBeatmap, getLastObjectTime, sliderDurationMs } from './parser.ts'
import type { Beatmap, Slider } from './types.ts'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'legacy-decoder')

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), 'utf8')
}

function parseFixture(name: string, applyOffsets = true) {
  return parseBeatmap(fixture(name), { applyOffsets, onWarning: () => {} })
}

test('TestDecodeBeatmapVersion: 版本号 v6', () => {
  const beatmap = parseFixture('beatmap-version-6.osu')
  assert.equal(beatmap.formatVersion, 6)
})

test('TestPreviewPointWithOffsets: v4 谱面 PreviewTime=-1 不受 applyOffsets 影响', () => {
  for (const applyOffsets of [false, true]) {
    const beatmap = parseFixture('beatmap-version-4.osu', applyOffsets)
    assert.equal(beatmap.formatVersion, 4)
    assert.equal(beatmap.metadata ? beatmap.general.previewTime : undefined, -1)
  }
})

test('TestDecodeVideoWithLowercaseExtension: 真视频扩展名不覆盖 backgroundFile', () => {
  const beatmap = parseFixture('video-with-lowercase-extension.osb', false)
  assert.equal(beatmap.backgroundFile, 'BG.jpg')
  assert.equal(beatmap.videoFile, 'Video.avi')
})

test('TestDecodeVideoWithUppercaseExtension: 扩展名大小写不敏感', () => {
  const beatmap = parseFixture('video-with-uppercase-extension.osb', false)
  assert.equal(beatmap.backgroundFile, 'BG.jpg')
  assert.equal(beatmap.videoFile, 'Video.AVI')
})

test('TestDecodeImageSpecifiedAsVideo: 非视频扩展名的 Video 事件按背景处理', () => {
  const beatmap = parseFixture('image-specified-as-video.osb', false)
  assert.equal(beatmap.backgroundFile, 'BG.jpg')
  assert.equal(beatmap.videoFile, null)
})

test('TestDecodeOverlappingTimingPoints: 同一时刻先后写 uninherited/inherited 结果一致', () => {
  const beatmap = parseFixture('overlapping-control-points.osu', false)
  const cp = beatmap.controlPoints

  assert.equal(cp.timingPoints.length, 4)
  assert.equal(cp.difficultyPoints.length, 3)
  assert.equal(cp.effectPoints.length, 3)
  assert.equal(cp.samplePoints.length, 3)

  assert.ok(Math.abs(cp.difficultyPointAt(500).sliderVelocity - 1.5) < 0.1)
  assert.ok(Math.abs(cp.difficultyPointAt(1500).sliderVelocity - 1.5) < 0.1)
  assert.ok(Math.abs(cp.difficultyPointAt(2500).sliderVelocity - 0.75) < 0.1)
  assert.ok(Math.abs(cp.difficultyPointAt(3500).sliderVelocity - 1.5) < 0.1)

  assert.equal(cp.effectPointAt(500).kiaiMode, true)
  assert.equal(cp.effectPointAt(1500).kiaiMode, true)
  assert.equal(cp.effectPointAt(2500).kiaiMode, false)
  assert.equal(cp.effectPointAt(3500).kiaiMode, true)

  assert.equal(cp.samplePointAt(500).sampleBank, 'drum')
  assert.equal(cp.samplePointAt(1500).sampleBank, 'drum')
  assert.equal(cp.samplePointAt(2500).sampleBank, 'normal')
  assert.equal(cp.samplePointAt(3500).sampleBank, 'drum')

  assert.ok(Math.abs(cp.timingPointAt(500).beatLength - 500) < 0.1)
  assert.ok(Math.abs(cp.timingPointAt(1500).beatLength - 500) < 0.1)
  assert.ok(Math.abs(cp.timingPointAt(2500).beatLength - 250) < 0.1)
  assert.ok(Math.abs(cp.timingPointAt(3500).beatLength - 500) < 0.1)
})

test('TestDecodeOmitBarLineEffect: 只有 uninherited 点能 omit 首小节线', () => {
  const beatmap = parseFixture('omit-barline-control-points.osu', false)
  const cp = beatmap.controlPoints

  assert.equal(cp.timingPoints.length, 6)
  assert.equal(cp.effectPoints.length, 0)

  assert.equal(cp.timingPointAt(500).omitFirstBarLine, false)
  assert.equal(cp.timingPointAt(1500).omitFirstBarLine, true)
  assert.equal(cp.timingPointAt(2500).omitFirstBarLine, false)
  assert.equal(cp.timingPointAt(3500).omitFirstBarLine, false)
  assert.equal(cp.timingPointAt(4500).omitFirstBarLine, false)
  assert.equal(cp.timingPointAt(5500).omitFirstBarLine, true)
})

test('TestTimingPointResetsSpeedMultiplier: uninherited 点把速度乘率重置回 1', () => {
  const beatmap = parseFixture('timingpoint-speedmultiplier-reset.osu', false)
  const cp = beatmap.controlPoints
  assert.ok(Math.abs(cp.difficultyPointAt(0).sliderVelocity - 0.5) < 0.1)
  assert.ok(Math.abs(cp.difficultyPointAt(2000).sliderVelocity - 1) < 0.1)
})

test('TestComboColourCountIsLimitedToEight: 只认 Combo1..Combo8', () => {
  const beatmap = parseFixture('too-many-combo-colours.osu', false)
  const expected = [
    [142, 199, 255],
    [255, 128, 128],
    [128, 255, 255],
    [128, 255, 128],
    [255, 187, 255],
    [255, 177, 140],
    [100, 100, 100],
    [142, 199, 255],
  ]
  assert.equal(beatmap.comboColours.length, expected.length)
  for (let i = 0; i < expected.length; i++) {
    assert.deepEqual([beatmap.comboColours[i].r, beatmap.comboColours[i].g, beatmap.comboColours[i].b], expected[i])
  }
})

test('TestGetLastObjectTime: 文件里最后一个物件不一定最晚结束', () => {
  const beatmap = parseFixture('mania-last-object-not-latest.osu')
  const last = beatmap.hitObjects[beatmap.hitObjects.length - 1]
  assert.equal(last.time, 2494)
  const lastEnd = last.kind === 'spinner' || last.kind === 'maniaHold' ? last.endTime : last.time
  assert.equal(lastEnd, 2494)
  assert.equal(getLastObjectTime(beatmap), 2582)
})

// 官方 `IBeatmap.GetLastObjectTime()` = `Max(GetEndTime)`（`IBeatmap.cs:179`）：滑条的结束是起点加一次行程，不是起点。
test('getLastObjectTime：mania 原生谱面里的滑条行止 = 起点 + sliderDurationMs（mania-slider.osu：500 → 2500；官方可玩谱面止 2499.999999999999，oracle 逐项相等）', () => {
  const maniaSlider = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'difficulty', 'mania', 'fixtures', 'mania-slider.osu')
  const beatmap = parseBeatmap(readFileSync(maniaSlider, 'utf8'), { onWarning: () => {} })
  assert.ok(Math.abs(getLastObjectTime(beatmap) - 2500) < 1e-6, `实际 ${getLastObjectTime(beatmap)}`)
})

test('getLastObjectTime：osu 滑条同样取 起点 + 行程（SliderMultiplier 1.4、节拍 500 ms、100 px 单程 ⇒ 时长 100 / 0.28 ms）', () => {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 0',
    '',
    '[Difficulty]',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,50,1,0',
    '',
    '[HitObjects]',
    '256,192,1000,2,0,L|356:192,1,100',
    '',
  ].join('\n')
  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  assert.ok(Math.abs(getLastObjectTime(beatmap) - (1000 + 100 / 0.28)) < 1e-6, `实际 ${getLastObjectTime(beatmap)}`)
})

test('getLastObjectTime：物件全在负时刻时返回真最大值（负数），不从 0 起算（官方 Max(GetEndTime)，IBeatmap.cs:179）；拔线：起算改回 0 ⇒ 这里得 0，红', () => {
  const beatmap = parseBeatmap('osu file format v14\n[General]\nMode:3\n[Difficulty]\nCircleSize:4\n[TimingPoints]\n0,500,4,2,0,50,1,0\n[HitObjects]\n64,192,-500,1,0,0:0:0:0:\n192,192,-200,1,0,0:0:0:0:\n', { onWarning: () => {} })
  assert.equal(getLastObjectTime(beatmap), -200)
})

test('getLastObjectTime：没有物件时为 0', () => {
  const beatmap = parseBeatmap('osu file format v14\n[General]\nMode:3\n[Difficulty]\nCircleSize:4\n[TimingPoints]\n0,500,4,2,0,50,1,0\n[HitObjects]\n', { onWarning: () => {} })
  assert.equal(getLastObjectTime(beatmap), 0)
})

// 并入时补（20c-3，2026-10-31；协调人定：保留 12c 夹具，测试里改声明长度）。
// 夹具 ow-catmull-bulb.osu 的五根滑条里，只有 5000 ms 那根（末端两点重合的鼓泡滑条）能分开开与关。它的声明长度（120）短于路径（171.3 px），
// 开不开 OptimiseCatmull 都会截到声明长度，两边分不出来；这里把它的声明长度改成 1000（大于路径）：开时行程 685.4 ms（路径 171.3 px，不延伸），关时行程 4000 ms（延伸到 1000 px）。
// 拔线：getLastObjectTime 的开关写死成关 ⇒ 这里的 osu 断言红（实际 9000，期望 5685.38）。
test('getLastObjectTime：osu 模式按官方开 OptimiseCatmull（12c 夹具 ow-catmull-bulb.osu 的 5000 ms 鼓泡滑条，声明长度改为 1000）；同一份谱面改成 catch 模式取不开的值；拔线：开关写死成关 ⇒ 这里的 osu 断言红', () => {
  const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'difficulty', 'osu', 'fixtures', 'ow-catmull-bulb.osu')
  const text = readFileSync(fixture, 'utf8')
  const bulbAt5000 = (beatmap: Beatmap): Slider => {
    const found = beatmap.hitObjects.filter((o): o is Slider => o.kind === 'slider' && o.time === 5000)
    assert.equal(found.length, 1)
    return { ...found[0], expectedDistance: 1000 }
  }
  const osu = parseBeatmap(text, { onWarning: () => {} })
  const bulb = bulbAt5000(osu)
  osu.hitObjects = [bulb]
  const on = sliderDurationMs(osu, bulb, { optimiseCatmull: true })
  const off = sliderDurationMs(osu, bulb)
  assert.ok(Math.abs(on - off) > 1e-3, `夹具分不开：开 ${on}，关 ${off}`)
  assert.equal(getLastObjectTime(osu), bulb.time + on)
  const catchMode = parseBeatmap(text.replace('Mode: 0', 'Mode: 2'), { onWarning: () => {} })
  const catchBulb = bulbAt5000(catchMode)
  catchMode.hitObjects = [catchBulb]
  assert.equal(getLastObjectTime(catchMode), catchBulb.time + sliderDurationMs(catchMode, catchBulb, { optimiseCatmull: false }))
})

test('TestDecodeBeatmapHitObjectCoordinatesLegacy: 旧格式坐标截断为整数', () => {
  const beatmap = parseFixture('hitobject-coordinates-legacy.osu')
  assert.deepEqual([beatmap.hitObjects[0].x, beatmap.hitObjects[0].y], [256, 256])
})

test('TestDecodeBeatmapHitObjectCoordinatesLazer: v128 坐标保留浮点', () => {
  const beatmap = parseFixture('hitobject-coordinates-lazer.osu')
  assert.equal(beatmap.formatVersion, 128)
  assert.ok(Math.abs(beatmap.hitObjects[0].x - 256.99853) < 1e-4)
  assert.ok(Math.abs(beatmap.hitObjects[0].y - 256.001) < 1e-4)
})

test('TestDecodeControlPointDifficultyChange: SV 倍率随控制点变化', () => {
  const beatmap = parseFixture('controlpoint-difficulty-multiplier.osu', false)
  const cp = beatmap.controlPoints
  assert.equal(cp.difficultyPointAt(5).sliderVelocity, 1)
  assert.equal(cp.difficultyPointAt(1000).sliderVelocity, 10)
  assert.ok(Math.abs(cp.difficultyPointAt(2000).sliderVelocity - 1.8518518518518519) < 1e-9)
  assert.equal(cp.difficultyPointAt(3000).sliderVelocity, 0.5)
})

test('TestDecodeControlPointCustomSampleBank: 音色组按查询时刻各自解析，滑条 Samples 与 NodeSamples 查询时刻不同', () => {
  const beatmap = parseFixture('controlpoint-custom-samplebank.osu', false)
  const objs = beatmap.hitObjects

  assert.deepEqual([objs[0].samples[0].normalSet, objs[0].samples[0].index], ['normal', 0])
  assert.deepEqual([objs[1].samples[0].normalSet, objs[1].samples[0].index], ['normal', 1])
  assert.deepEqual([objs[2].samples[0].normalSet, objs[2].samples[0].index], ['normal', 2])
  assert.deepEqual([objs[3].samples[0].normalSet, objs[3].samples[0].index], ['normal', 0])

  const slider = objs[4] as Slider
  assert.equal(slider.kind, 'slider')
  assert.deepEqual([slider.samples[0].normalSet, slider.samples[0].index], ['soft', 11])
  assert.deepEqual([slider.nodeSamples[0][0].normalSet, slider.nodeSamples[0][0].index], ['soft', 11])
  assert.deepEqual([slider.nodeSamples[1][0].normalSet, slider.nodeSamples[1][0].index], ['soft', 8])
})

test('TestDecodeHitObjectCustomSampleBank: 物件自带音色组优先于控制点', () => {
  const beatmap = parseFixture('hitobject-custom-samplebank.osu', false)
  const objs = beatmap.hitObjects
  assert.equal(objs[0].samples[0].index, 0)
  assert.equal(objs[1].samples[0].index, 2)
  assert.equal(objs[2].samples[0].index, 3)
})

test('TestDecodeHitObjectFileSamples: 自带音效文件名覆盖音色组解析', () => {
  const beatmap = parseFixture('hitobject-file-samples.osu', false)
  const objs = beatmap.hitObjects
  assert.equal(objs[0].samples[0].filename, 'hit_1.wav')
  assert.equal(objs[1].samples[0].filename, 'hit_2.wav')
  assert.equal(objs[2].samples[0].filename, '')
  assert.equal(objs[2].samples[0].index, 2)
  assert.equal(objs[3].samples[0].filename, 'hit_1.wav')
  assert.equal(objs[3].samples[0].volume, 70)
})

test('51 R2 P3-51：自带文件名的采样照官方 FileHitSampleInfo——bank 固定 normal、音色组序号固定 1，不沿用控制点的 bank 与序号', () => {
  // 控制点：soft bank、音色组 3。官方 `FileHitSampleInfo`（`ConvertHitObjectParser.cs:686-697`）
  // 构造时 `base(HIT_NORMAL, SampleControlPoint.DEFAULT_BANK, customSampleBank: 1, ...)`。
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'SampleSet: Soft',
    '',
    '[TimingPoints]',
    '0,500,4,2,3,60,1,0',
    '',
    '[HitObjects]',
    '100,100,1000,1,0,0:0:0:0:x.wav',
    // 同一行没有文件名：照旧沿用控制点的 bank 与序号。
    '150,100,1500,1,0,0:0:0:0:',
    // 文件名 + whistle：附加音（hitwhistle）仍走自己的 bank 与序号，不受 FileHitSampleInfo 影响。
    '200,100,2000,1,2,0:0:0:0:x.wav',
  ].join('\n')
  const objs = parseBeatmap(text, { onWarning: () => {} }).hitObjects

  const file = objs[0]!.samples[0]!
  assert.equal(file.filename, 'x.wav')
  assert.equal(file.normalSet, 'normal')
  assert.equal(file.index, 1)

  const plain = objs[1]!.samples[0]!
  assert.deepEqual([plain.filename, plain.normalSet, plain.index], ['', 'soft', 3])

  const whistle = objs[2]!.samples[1]!
  assert.deepEqual([whistle.name, whistle.normalSet, whistle.index], ['hitwhistle', 'soft', 3])
})

test('TestDecodeSliderSamples: 统一音效 vs 逐节点音效，逐节点覆盖统一 clap', () => {
  const beatmap = parseFixture('slider-samples.osu', false)
  const objs = beatmap.hitObjects as Slider[]

  const names = (samples: { index: number }[]) => samples.map((s) => s.index) // 占位避免未使用告警

  const slider1 = objs[0]
  assert.equal(slider1.nodeSamples[0].length, 1)
  assert.equal(slider1.nodeSamples[1].length, 1)
  assert.equal(slider1.nodeSamples[2].length, 1)

  const slider2 = objs[1]
  assert.equal(slider2.nodeSamples[0].length, 2) // Normal + Clap
  assert.equal(slider2.nodeSamples[1].length, 2)
  assert.equal(slider2.nodeSamples[2].length, 2)

  const slider3 = objs[2]
  assert.equal(slider3.nodeSamples[0].length, 2) // Normal + Whistle（逐节点覆盖统一 clap）
  assert.equal(slider3.nodeSamples[1].length, 1) // Normal 单独
  assert.equal(slider3.nodeSamples[2].length, 2) // Normal + Clap
  void names
})

test('TestDecodeHitObjectNullAdditionBank: additions 声明为 None 时回退成与 normal 相同的音色组', () => {
  const beatmap = parseFixture('hitobject-no-addition-bank.osu', false)
  const samples = beatmap.hitObjects[0].samples
  assert.equal(samples[0].normalSet, samples[1].normalSet)
})

test('TestInvalidEventStillPasses: 一行坏事件不影响其余解析（总函数）', () => {
  const beatmap = parseFixture('invalid-events.osu', false)
  assert.equal(beatmap.backgroundFile, 'machinetop_background.jpg')
  assert.equal(beatmap.breaks.length, 1)
})

test('TestInvalidBankDefaultsToNormal: 非法/超范围音色组回退到 Normal', () => {
  const beatmap = parseFixture('invalid-bank.osu', false)
  const objs = beatmap.hitObjects

  assert.equal(objs[0].samples[0].normalSet, 'drum')
  assert.equal(objs[1].samples[0].normalSet, 'normal')
  assert.equal(objs[2].samples[0].normalSet, 'soft')
  assert.equal(objs[3].samples[0].normalSet, 'drum')
  assert.equal(objs[4].samples[0].normalSet, 'normal') // bank=42，超出枚举范围回退 Normal

  assert.equal(objs[5].samples[0].normalSet, 'drum')
  assert.equal(objs[5].samples[1].normalSet, 'drum')
  assert.equal(objs[6].samples[0].normalSet, 'drum')
  assert.equal(objs[6].samples[1].normalSet, 'normal')
  assert.equal(objs[7].samples[0].normalSet, 'drum')
  assert.equal(objs[7].samples[1].normalSet, 'soft')
  assert.equal(objs[8].samples[0].normalSet, 'drum')
  assert.equal(objs[8].samples[1].normalSet, 'drum')
  assert.equal(objs[9].samples[0].normalSet, 'drum')
  assert.equal(objs[9].samples[1].normalSet, 'normal')
})

test('TestFallbackDecoderForCorruptedHeader: 损坏的魔术行不阻止后续内容解析', () => {
  const beatmap = parseFixture('corrupted-header.osu', false)
  assert.equal(beatmap.metadata.title, 'Beatmap with corrupted header')
  assert.equal(beatmap.metadata.creator, 'Evil Hacker')
})

test('TestFallbackDecoderForMissingHeader: 完全没有魔术行也能解析', () => {
  const beatmap = parseFixture('missing-header.osu', false)
  assert.equal(beatmap.metadata.title, 'Beatmap with no header')
  assert.equal(beatmap.metadata.creator, 'Incredibly Evil Hacker')
})

test('TestDecodeFileWithEmptyLinesAtStart', () => {
  const beatmap = parseFixture('empty-lines-at-start.osu', false)
  assert.equal(beatmap.metadata.title, 'Empty lines at start')
  assert.equal(beatmap.metadata.creator, 'Edge Case Hunter')
})

test('TestDecodeFileWithEmptyLinesAndNoHeader', () => {
  const beatmap = parseFixture('empty-line-instead-of-header.osu', false)
  assert.equal(beatmap.metadata.title, 'The dog ate the file header')
  assert.equal(beatmap.metadata.creator, 'Why does this keep happening')
})

test('TestDecodeFileWithContentImmediatelyAfterHeader', () => {
  const beatmap = parseFixture('no-empty-line-after-header.osu', false)
  assert.equal(beatmap.metadata.title, 'No empty line delimiting header from contents')
  assert.equal(beatmap.metadata.creator, 'Edge Case Hunter')
})

test('TestLegacyDefaultsPreserved: 空文件解析成默认值而不是抛异常（本项目的总函数选择）', () => {
  for (const applyOffsets of [false, true]) {
    const beatmap = parseBeatmap('', { applyOffsets, onWarning: () => {} })
    assert.equal(beatmap.general.audioLeadIn, 0)
    // StackLeniency 默认值是官方的 0.7f（Beatmap.cs:125），按 float32 存（D370）：断言改为 Math.fround(0.7)，原先的 0.7 是 double。
    assert.equal(beatmap.general.stackLeniency, Math.fround(0.7))
    assert.equal(beatmap.general.specialStyle, false)
    assert.equal(beatmap.general.letterboxInBreaks, false)
    assert.equal(beatmap.general.widescreenStoryboard, false)
    assert.equal(beatmap.general.epilepsyWarning, false)
    assert.equal(beatmap.general.samplesMatchPlaybackRate, false)
    assert.equal(beatmap.general.countdown, 'none')
    assert.equal(beatmap.general.countdownOffset, 0)
    // previewTime 只挂在 general 上：MetadataSection 没有这个字段，解析器也只写 general。
    assert.equal(beatmap.general.previewTime, -1)
    assert.equal(beatmap.general.mode, 'osu')
  }
})

test('341：LetterboxInBreaks 按官方 ParseInt(...) == 1 读：1 为真，0 为假（LegacyBeatmapDecoder.cs:280-281）', () => {
  for (const [value, expected] of [['1', true], ['0', false]] as const) {
    const beatmap = parseBeatmap(`osu file format v14\n\n[General]\nLetterboxInBreaks: ${value}\n`, { applyOffsets: false, onWarning: () => {} })
    assert.equal(beatmap.general.letterboxInBreaks, expected, `LetterboxInBreaks: ${value}`)
  }
})

test('TestUndefinedApproachRateInheritsOverallDifficulty', () => {
  const beatmap = parseFixture('undefined-approach-rate.osu', false)
  assert.equal(beatmap.difficulty.approachRate, 1)
  assert.equal(beatmap.difficulty.overallDifficulty, 1)
})

test('TestApproachRateDefinedBeforeOverallDifficulty', () => {
  const beatmap = parseFixture('approach-rate-before-overall-difficulty.osu', false)
  assert.equal(beatmap.difficulty.approachRate, 9)
  assert.equal(beatmap.difficulty.overallDifficulty, 1)
})

test('TestApproachRateDefinedAfterOverallDifficulty', () => {
  const beatmap = parseFixture('approach-rate-after-overall-difficulty.osu', false)
  assert.equal(beatmap.difficulty.approachRate, 9)
  assert.equal(beatmap.difficulty.overallDifficulty, 1)
})

test('51 R3 / R1 交回 3：红线拍长夹到 [6, 60000]（TimingControlPoint.cs:65-68 BeatLengthBindable 的 MinValue / MaxValue），边界值不动，滑条速度仍取原值', () => {
  const text = [
    'osu file format v14',
    '',
    '[TimingPoints]',
    '0,3,4,1,0,100,1,0', // 太短 → 6
    '1000,120000,4,1,0,100,1,0', // 太长 → 60000
    '2000,6,4,1,0,100,1,0', // 下界本身
    '3000,60000,4,1,0,100,1,0', // 上界本身
    '4000,-100,4,1,0,100,1,0', // 红线写成负数：官方 BeatLength setter 同样夹到下界 6
    '5000,500,4,1,0,100,1,0', // 普通值不动
    '',
  ].join('\n')
  const cp = parseBeatmap(text, { onWarning: () => {} }).controlPoints
  assert.deepEqual(
    cp.timingPoints.map((p) => [p.time, p.beatLength]),
    [
      [0, 6],
      [1000, 60000],
      [2000, 6],
      [3000, 60000],
      [4000, 6],
      [5000, 500],
    ],
  )
  // 滑条速度那条路径读的是未夹的原始拍长（官方 `speedMultiplier = beatLength < 0 ? 100 / -beatLength : 1`，LegacyBeatmapDecoder.cs），不受这次夹紧影响：-100 → 1。
  assert.equal(cp.difficultyPointAt(4000).sliderVelocity, 1)
})

test('TestNaNControlPoints: NaN 计时点被拒绝、NaN 滑条速度被接受但不生成 tick', () => {
  const beatmap = parseFixture('nan-control-points.osu', false)
  const cp = beatmap.controlPoints

  assert.equal(cp.timingPoints.length, 1)
  assert.equal(cp.difficultyPoints.length, 2)

  assert.equal(cp.timingPointAt(1000).beatLength, 500)

  assert.equal(cp.difficultyPointAt(2000).sliderVelocity, 1)
  assert.equal(cp.difficultyPointAt(3000).sliderVelocity, 1)

  assert.equal(cp.difficultyPointAt(2000).generateTicks, false)
  assert.equal(cp.difficultyPointAt(3000).generateTicks, true)
})

test('TestSamplePointLeniency: 采样点查询要加 5ms 容差', () => {
  const beatmap = parseFixture('sample-point-leniency.osu', false)
  const hitObject = beatmap.hitObjects[0]
  for (const s of hitObject.samples) assert.equal(s.volume, 70)
})

test('TestNewComboAfterBreak: 断点后第一个物件被强制新连击', () => {
  const beatmap = parseFixture('break-between-objects.osu', false)
  assert.equal(beatmap.hitObjects[0].newCombo, true)
  assert.equal(beatmap.hitObjects[1].newCombo, true)
  assert.equal(beatmap.hitObjects[2].newCombo, false)
})

test('TestBeatmapDifficultyIsClamped', () => {
  const beatmap = parseFixture('out-of-range-difficulties.osu', false)
  assert.equal(beatmap.difficulty.hpDrainRate, 10)
  assert.equal(beatmap.difficulty.circleSize, 10)
  assert.equal(beatmap.difficulty.overallDifficulty, 10)
  assert.equal(beatmap.difficulty.approachRate, 10)
  assert.equal(beatmap.difficulty.sliderMultiplier, 3.6)
  assert.equal(beatmap.difficulty.sliderTickRate, 8)
})

test('TestManiaBeatmapDifficultyCircleSizeClamp: mania 的 CircleSize(键数) 上限是 18 不是 10', () => {
  const beatmap = parseFixture('out-of-range-difficulties-mania.osu', false)
  assert.equal(beatmap.difficulty.circleSize, 14)
})

test('难度四字段按官方 float32 存储建模：AR/OD/CS/HP 存成 Math.fround 后的值，不是原始双精度输入', () => {
  // 16 号票《追加》一节核实：官方 BeatmapDifficulty.{DrainRate,CircleSize,OverallDifficulty,
  // ApproachRate} 是 C# float（32 位），谱面写的 9.3 存进去就变成 9.300000190734863。
  // SliderMultiplier/SliderTickRate 是 double，不受影响——本用例顺带断言这一点没有被误伤。
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:9.3
CircleSize:9.3
OverallDifficulty:9.3
ApproachRate:9.3
SliderMultiplier:1.4
SliderTickRate:1
`,
    { applyOffsets: false, onWarning: () => {} },
  )
  assert.equal(beatmap.difficulty.hpDrainRate, Math.fround(9.3))
  assert.equal(beatmap.difficulty.circleSize, Math.fround(9.3))
  assert.equal(beatmap.difficulty.overallDifficulty, Math.fround(9.3))
  assert.equal(beatmap.difficulty.approachRate, Math.fround(9.3))
  // float32 截断确实改变了这个值——不是巧合地等于原始输入（回归测试要能在有人删掉 fround 时红）。
  assert.notEqual(beatmap.difficulty.approachRate, 9.3)
  // 双精度字段原样保留，未被误套 fround。
  assert.equal(beatmap.difficulty.sliderMultiplier, 1.4)
  assert.equal(beatmap.difficulty.sliderTickRate, 1)
})

// ---------------------------------------------------------------------------
// 原始层的 NewCombo/comboColourSkip 断言，替代需要完整模式转换才能验证的
// TestDecodeBeatmapComboOffsetsOsu/Catch 与 TestSpinnerNewComboBetweenObjects
// （理由见文件头）。
// ---------------------------------------------------------------------------

test('原始层：new combo 标记与 comboOffset（对应 TestDecodeBeatmapComboOffsetsOsu/Catch 的解析前半段）', () => {
  const beatmap = parseFixture('hitobject-combo-offset.osu', false)
  const objs = beatmap.hitObjects
  // 255,193,1000,49,0,... : type=49 = Circle(1) + comboOffset 位(3<<4=48)，**不含** NewCombo(4) 位——
  // 官方 ComboOffset 只在"这个物件自己的 NewCombo 位被设置"时才生效（createHitCircle 的
  // `ComboOffset = newCombo ? comboOffset : 0` 用的是原始标志位，不是"是否首物件"算出来的最终值），
  // 这里 newCombo 位没设置，所以尽管编码了 offset=3，最终 comboColourSkip 仍是 0；
  // 该物件是文件里第一个物件，靠"首物件恒新连击"这条规则单独得到 newCombo=true。
  assert.equal(objs[0].newCombo, true)
  assert.equal(objs[0].comboColourSkip, 0)

  // 256,192,2000,12,0,2000,...: type=12=Spinner(8)|NewCombo(4)，转盘不吃 comboOffset。
  assert.equal(objs[1].kind, 'spinner')
  assert.equal(objs[1].newCombo, true)
  assert.equal(objs[1].comboColourSkip, 0)

  // 255,193,3000,1,0,...: 纯 Circle，无 NewCombo 位，但紧跟在转盘后面 —— 圆圈/滑条会被强制 newCombo。
  assert.equal(objs[2].newCombo, true)
  assert.equal(objs[2].comboColourSkip, 0)
})

test('原始层：转盘之间的 newCombo 组合（对应 TestSpinnerNewComboBetweenObjects 的解析前半段）', () => {
  const beatmap = parseFixture('spinner-between-objects.osu', false)
  const objs = beatmap.hitObjects
  // 第一组："+C -> +C -> +C"：104,95,0,5(Circle+NewCombo,首物件本来就恒 true) -> spinner(NewCombo) -> circle(NewCombo)
  assert.equal(objs[0].newCombo, true)
  assert.equal(objs[1].kind, 'spinner')
  assert.equal(objs[1].newCombo, true)
  assert.equal(objs[2].newCombo, true) // 紧跟转盘之后，被迫 true

  // 第二组："-C -> +C -> +C"：纯 circle 无 NewCombo 位
  assert.equal(objs[3].newCombo, false)
  assert.equal(objs[4].newCombo, true)
  assert.equal(objs[5].newCombo, true) // 紧跟转盘

  // 第四组："-C -> -C -> -C"：转盘本身没有 NewCombo 位时，后面物件不会被强制
  assert.equal(objs[9].newCombo, false)
  assert.equal(objs[10].kind, 'spinner')
  assert.equal(objs[10].newCombo, false)
  assert.equal(objs[11].newCombo, true) // 依然被"紧跟转盘"这条规则强制——与转盘自己是否 NewCombo 无关
})

test('36 号票追加：hasInlineStoryboard 检测 [Events] 段里的缩进命令行/Sprite-Animation-Sample 事件', () => {
  const withIndentedCommand = [
    'osu file format v14',
    '',
    '[Events]',
    'Sprite,Foreground,TopLeft,"sb/star.png",100,200',
    ' F,0,0,1000,0,1',
    '',
    '[HitObjects]',
  ].join('\n')
  assert.equal(parseBeatmap(withIndentedCommand, { onWarning: () => {} }).hasInlineStoryboard, true)

  const withSampleOnly = ['osu file format v14', '', '[Events]', 'Sample,1234,0,"hit.wav"', '', '[HitObjects]'].join('\n')
  assert.equal(parseBeatmap(withSampleOnly, { onWarning: () => {} }).hasInlineStoryboard, true)

  const withoutStoryboard = [
    'osu file format v14',
    '',
    '[Events]',
    '0,0,"bg.jpg",0,0',
    '2,1000,2000',
    '',
    '[HitObjects]',
  ].join('\n')
  assert.equal(parseBeatmap(withoutStoryboard, { onWarning: () => {} }).hasInlineStoryboard, false)
})

test('39b 号票：HitSample.isLayered——soundType 非 0 且没有显式声明 Normal 位时才为 true，带自带文件名时恒 undefined', () => {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'SampleSet: Normal',
    '',
    '[HitObjects]',
    // hitSound=0（None）——isLayered 不成立。
    '100,100,1000,1,0,0:0:0:0:',
    // hitSound=1（仅 Normal 位）——isLayered 不成立。
    '150,100,1500,1,1,0:0:0:0:',
    // hitSound=2（仅 Whistle，没有 Normal 位）——isLayered 成立。
    '200,100,2000,1,2,0:0:0:0:',
    // hitSound=10（Whistle+Clap=2+8，没有 Normal 位）——isLayered 成立。
    '250,100,2500,1,10,0:0:0:0:',
    // hitSound=3（Normal+Whistle=1+2）——有 Normal 位，isLayered 不成立。
    '300,100,3000,1,3,0:0:0:0:',
    // 带自带文件名——走 FileHitSampleInfo 分支，isLayered 恒 undefined（即使 hitSound 没有 Normal 位）。
    '350,100,3500,1,2,0:0:0:0:custom.wav',
  ].join('\n')
  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  const objs = beatmap.hitObjects

  assert.equal(objs[0]!.samples[0]!.isLayered, false, 'hitSound=0：soundType 本身是 0，不算 layered')
  assert.equal(objs[1]!.samples[0]!.isLayered, false, 'hitSound=1（仅 Normal）：显式声明了 Normal 位')
  assert.equal(objs[2]!.samples[0]!.isLayered, true, 'hitSound=2（仅 Whistle）：非 0 且没有 Normal 位')
  assert.equal(objs[3]!.samples[0]!.isLayered, true, 'hitSound=10（Whistle+Clap）：非 0 且没有 Normal 位')
  assert.equal(objs[4]!.samples[0]!.isLayered, false, 'hitSound=3（Normal+Whistle）：有 Normal 位')
  assert.equal(objs[5]!.samples[0]!.isLayered, undefined, '带自带文件名——FileHitSampleInfo 分支恒不设 isLayered')
  assert.equal(objs[5]!.samples[0]!.filename, 'custom.wav')
})

// ---------------------------------------------------------------------------
// AudioLeadIn（16c）：官方 `LegacyBeatmapDecoder.cs:255-256` 用 `Parsing.ParseInt`（`Parsing.cs:42-50`，int.Parse + ±int.MaxValue）。
// 值先经 `SplitKeyVal` 去首尾空白（`LegacyDecoder.cs:151-158`）；单行异常记日志后跳过整行（`LegacyDecoder.cs:66-73`），字段保持原值。
// ---------------------------------------------------------------------------

/** 只放一行 `AudioLeadIn:<value>`（value 原样拼在冒号后，所以 ` 1500 ` 会带上前导空格）。返回解析结果与告警。 */
function audioLeadInFromLines(...values: string[]): { audioLeadIn: number; warnings: string[] } {
  const warnings: string[] = []
  const text = ['osu file format v14', '', '[General]', 'AudioFilename: a.mp3', ...values.map((v) => `AudioLeadIn:${v}`)].join('\n')
  const beatmap = parseBeatmap(text, { onWarning: (message) => warnings.push(message) })
  return { audioLeadIn: beatmap.general.audioLeadIn, warnings }
}

test('AudioLeadIn: 普通整数与前后空白（官方 int.Parse 与 SplitKeyVal 都去首尾空白）', () => {
  assert.deepEqual(audioLeadInFromLines('1500'), { audioLeadIn: 1500, warnings: [] })
  assert.deepEqual(audioLeadInFromLines(' 1500 '), { audioLeadIn: 1500, warnings: [] })
  assert.deepEqual(audioLeadInFromLines('+1500'), { audioLeadIn: 1500, warnings: [] }) // int.Parse 允许前导 +
})

test('AudioLeadIn: 负整数照存（官方存的是 double，不做正负检查）', () => {
  assert.deepEqual(audioLeadInFromLines('-4000'), { audioLeadIn: -4000, warnings: [] })
})

test('AudioLeadIn: 小数整行报废，字段保持默认 0（官方 int.Parse("1500.5") 抛 FormatException）', () => {
  const result = audioLeadInFromLines('1500.5')
  assert.equal(result.audioLeadIn, 0)
  assert.equal(result.warnings.length, 1)
})

test('AudioLeadIn: 空值整行报废，字段保持默认 0（官方 int.Parse("") 抛 FormatException）', () => {
  const result = audioLeadInFromLines('')
  assert.equal(result.audioLeadIn, 0)
  assert.equal(result.warnings.length, 1)
})

test('AudioLeadIn: 非数字整行报废，字段保持默认 0（官方 int.Parse("abc") 抛 FormatException）', () => {
  const result = audioLeadInFromLines('abc')
  assert.equal(result.audioLeadIn, 0)
  assert.equal(result.warnings.length, 1)
})

test('AudioLeadIn: 非法行不覆盖前面合法的值（整行跳过，不是写成 0）', () => {
  assert.deepEqual(audioLeadInFromLines('1500', 'abc'), { audioLeadIn: 1500, warnings: ['failed to process line "AudioLeadIn:abc": invalid integer: "abc"'] })
  assert.equal(audioLeadInFromLines('1500', '').audioLeadIn, 1500)
})

test('AudioLeadIn: 超出 int32 范围整行报废（官方 int.Parse 溢出，或 output < -int.MaxValue 抛 OverflowException）', () => {
  // 上界 2147483647 可以，2147483648 不行。下界 -2147483647 可以，-2147483648 不行（官方 ParseInt 的 parseLimit 就是 int.MaxValue）。
  assert.deepEqual(audioLeadInFromLines('2147483647'), { audioLeadIn: 2147483647, warnings: [] })
  assert.deepEqual(audioLeadInFromLines('-2147483647'), { audioLeadIn: -2147483647, warnings: [] })
  assert.equal(audioLeadInFromLines('2147483648').audioLeadIn, 0)
  assert.equal(audioLeadInFromLines('2147483648').warnings.length, 1)
  assert.equal(audioLeadInFromLines('-2147483648').audioLeadIn, 0)
  assert.equal(audioLeadInFromLines('-2147483648').warnings.length, 1)
  assert.equal(audioLeadInFromLines('99999999999999999999999').audioLeadIn, 0)
})

test('AudioLeadIn: 零照存为 0（不是负零）', () => {
  const { audioLeadIn } = audioLeadInFromLines('-0')
  assert.equal(Object.is(audioLeadIn, -0), false)
  assert.equal(audioLeadIn, 0)
})

