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

// 54：容差照官方 `Precision` 的 double 缺省值 1e-7（framework pinned-framework-2026.629.0 `Precision.cs:23`）。
// `BarLineGenerator.cs:73` 用 `AlmostBigger(endTime, t)`（`Precision.cs:59`：endTime > t − 1e-7）决定还生不生成，
// `:75-83` 用 `AlmostEquals(t, Math.Round(t))`（`Precision.cs:86`：|差| ≤ 1e-7）决定吸不吸整。期望值按这两条手推。
const near = (actual: number, expected: number, what: string): void => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}：期望 ${expected}，实际 ${actual}`)
}

test('54：180 BPM 的红线过四小节后接一条截成 3 位小数的红线——边界上不多出一条（下一条红线比累加的小节时刻早 0.00033 ms，大于 1e-7）', () => {
  // 拍长 333.333333333333（.osu 里的 180 BPM），4/4 ⇒ 一小节 1333.333333333332。第一段从 0 起：
  //   0（大节）、1333.333…、2666.666…、3999.999999999996 → 与 4000 只差 4e-12，吸整成 4000；
  //   再加一小节是 5333.333333333332，比下一条红线 5333.333 晚 0.00033 ms，AlmostBigger(5333.333, 5333.333333333332) 为假，停。
  // 第二段：红线 5333.333、拍长 500 ⇒ 一小节 2000，末物件 6000 ⇒ 终点 6001 + 2000 = 8001：5333.333（大节）、7333.333。
  const beatmap = maniaBeatmap('0,333.333333333333,4,1,0,100,1,0\n5333.333,500,4,1,0,100,1,0', '64,192,0,1,0,0:0:0:0:\n64,192,6000,1,0,0:0:0:0:')
  const lines = generateBarLines(beatmap)
  assert.deepEqual(
    lines.map((l) => l.major),
    [true, false, false, false, true, false],
    `小节线时刻：${lines.map((l) => l.time).join(', ')}`,
  )
  assert.equal(lines[0]!.time, 0)
  near(lines[1]!.time, 1333.333333333332, '第 2 条')
  near(lines[2]!.time, 2666.666666666664, '第 3 条')
  assert.equal(lines[3]!.time, 4000)
  assert.equal(lines[4]!.time, 5333.333)
  near(lines[5]!.time, 7333.333, '第 6 条')
})

test('54：小节长 1000.0004（拍长 250.0001 × 4）——各条是 1000.0004 的倍数，0.0004 的尾巴大于 1e-7，不被吸到整数', () => {
  // 红线 0，末物件 3500 ⇒ 终点 3501 + 1000.0004 = 4501.0004：0、1000.0004、2000.0008、3000.0012、4000.0016。
  const beatmap = maniaBeatmap('0,250.0001,4,1,0,100,1,0', '64,192,0,1,0,0:0:0:0:\n64,192,3500,1,0,0:0:0:0:')
  const lines = generateBarLines(beatmap)
  assert.equal(lines.length, 5, `小节线时刻：${lines.map((l) => l.time).join(', ')}`)
  assert.equal(lines[0]!.time, 0)
  near(lines[1]!.time, 1000.0004, '第 2 条')
  near(lines[2]!.time, 2000.0008, '第 3 条')
  near(lines[3]!.time, 3000.0012, '第 4 条')
  near(lines[4]!.time, 4000.0016, '第 5 条')
})

test('54：名义上整数的小节长（拍长 333.333333333333 × 3 = 999.999999999999）照旧吸整到整数', () => {
  // 每条与整数只差 1e-12 量级（≤ 1e-7）⇒ 吸整；吸整后的 t 作为下一次累加的起点（官方在循环变量上赋值，`:82`）。
  // 末物件 2500 ⇒ 终点 2501 + 999.999999999999 ≈ 3501：0、1000、2000、3000。
  const beatmap = maniaBeatmap('0,333.333333333333,3,1,0,100,1,0', '64,192,0,1,0,0:0:0:0:\n64,192,2500,1,0,0:0:0:0:')
  assert.deepEqual(
    generateBarLines(beatmap).map((l) => l.time),
    [0, 1000, 2000, 3000],
  )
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
