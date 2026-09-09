import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { generateBarLines } from './barLines.ts'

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
