import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { defaultBarLineSpec, generateBarLines } from './barLines.ts'

function maniaBeatmap(timingLines: string, hitObjectLines: string): ReturnType<typeof parseBeatmap> {
  const text = `osu file format v14

[General]
Mode: 3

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

test('4/4 拍：每条小节线间隔一整个小节，Major 每 timeSignature 个小节才出现一次', () => {
  // beatLength=500ms，4/4 拍 → barLength(一整个小节) = 500*4 = 2000ms。物件跨度 0..4200ms。
  // 官方 `BarLineGenerator`：currentBeat 每生成一条小节线才 +1（不是每拍 +1），
  // Major = currentBeat % TimeSignature.Numerator === 0——4/4 下每 4 条小节线才有一条 Major。
  const beatmap = maniaBeatmap('0,500,4,1,1,100,1,0', '64,192,0,1,0,0:0:0:0:\n64,192,4200,1,0,0:0:0:0:')
  const lines = generateBarLines(beatmap)

  assert.ok(lines.length >= 3)
  assert.equal(lines[0]!.time, 0)
  assert.equal(lines[0]!.major, true) // currentBeat=0
  assert.equal(lines[1]!.time, 2000)
  assert.equal(lines[1]!.major, false) // currentBeat=1，不是 4 的倍数
  assert.equal(lines[2]!.time, 4000)
  assert.equal(lines[2]!.major, false) // currentBeat=2
})

test('omitFirstBarLine 跳过第一条小节线', () => {
  // 字段顺序：time,beatLength,timeSignature,sampleSet,sampleIndex,volume,uninherited,effects
  // effects=8 → bit3(omitFirstBarLine)=1，bit0(kiai)=0。
  const beatmap = maniaBeatmap('0,500,4,1,0,100,1,8', '64,192,0,1,0,0:0:0:0:\n64,192,4200,1,0,0:0:0:0:')
  const lines = generateBarLines(beatmap)
  assert.ok(lines[0]!.time > 0) // 第一条（t=0）被跳过，第一条实际生成的是 t=2000
  assert.equal(lines[0]!.time, 2000)
})

test('空谱面（无物件）返回空数组', () => {
  const beatmap = maniaBeatmap('0,500,4,1,1,100,1,0', '')
  assert.deepEqual(generateBarLines(beatmap), [])
})

// D408：内置小节线是官方默认小节线（`Skinning/Default/DefaultBarLine.cs:43-64`、`:76-81`），数值逐字取官方。
test('默认小节线（大节线）：高 1.7，主线透明度 0.5，两端各一段宽 10 的横向渐隐锚条，透明度为主线的 0.3 = 0.15', () => {
  const spec = defaultBarLineSpec(true)
  assert.equal(spec.height, 1.7)
  assert.equal(spec.mainAlpha, 0.5)
  assert.ok(Math.abs(spec.anchorAlpha - 0.15) < 1e-12, `锚条透明度 ${spec.anchorAlpha}`)
  assert.equal(spec.anchorWidth, 10)
})

test('默认小节线（小节线）：高 1.2，主线透明度 0.2，没有锚条（锚条透明度 0）', () => {
  const spec = defaultBarLineSpec(false)
  assert.equal(spec.height, 1.2)
  assert.equal(spec.mainAlpha, 0.2)
  assert.equal(spec.anchorAlpha, 0)
  assert.equal(spec.anchorWidth, 10)
})

test('默认小节线：线心落在物件（高 1）的中点，即时刻位置往判定线反方向 0.5（`DrawableBarLine.cs:27-28` 的 Height = 1，`:40-44` 的 Anchor.Centre）', () => {
  assert.equal(defaultBarLineSpec(true).centreOffset, 0.5)
  assert.equal(defaultBarLineSpec(false).centreOffset, 0.5)
})
