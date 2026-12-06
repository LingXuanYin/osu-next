// `convertBeatmapToCatchObjects` 的行为测试——node --test，纯逻辑。重点覆盖 19 号票验收条
// 第 2 条："果实/水滴/小水滴的生成位置正确，偶数折返场景有专门测试（针对归档那个双重翻转缺陷）"。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { convertBeatmapToCatchObjects } from './convert.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function catchBeatmap(
  hitObjectsBlock: string,
  extra: { sliderMultiplier?: number; sliderTickRate?: number; circleSize?: number; timingPointsBlock?: string } = {},
) {
  const sliderMultiplier = extra.sliderMultiplier ?? 1.4
  const sliderTickRate = extra.sliderTickRate ?? 1
  const circleSize = extra.circleSize ?? 5
  const timingPointsBlock = extra.timingPointsBlock ?? '0,1000,4,0,0,50,1,0'
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${sliderMultiplier}
SliderTickRate:${sliderTickRate}

[TimingPoints]
${timingPointsBlock}

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

test('单个 circle → 单个 fruit，位置/时间/满分档原样对应', () => {
  const beatmap = catchBeatmap('123,200,1000,1,0,0:0:0:0:')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  assert.equal(objects.length, 1)
  assert.equal(objects[0]!.kind, 'fruit')
  assert.equal(objects[0]!.time, 1000)
  assert.equal(objects[0]!.x, 123)
  assert.equal(objects[0]!.maxResult, HitResult.Great)
})

test('偶数折返（slides=2）的滑条：LegacyLastTick 附近的 tiny droplet 落在未翻转的正确一侧，不是归档那处双重翻转缺陷的镜像位置', () => {
  // 逐字对照 issues/19 头注释给出的数值反例构造：spanDuration=500ms、slides=2 ⇒
  // LegacyLastTick 的原始 pathProgress = 0.072（不是 1-0.072=0.928）。
  // `SliderMultiplier` 会被解析器 clamp 到 [0.4,3.6]（`parser.ts` 官方行为，不是本文件的选择），
  // 因此这里直接用允许的上限 3.6，配合 beatLength=1000、pathDistance=180，解出
  // velocity=0.36px/ms、spanDuration=pathDistance/velocity=500ms；tickDistance 算出来 (360)
  // 大于 pathDistance，被 clamp 到 180 后又被 `d>=length-minDistanceFromEnd` 直接挡掉，这条
  // 滑条不产生任何 tick（droplet），只有 head/repeat/legacyLastTick/tail 四个锚点，好让 tiny
  // droplet 的落点只取决于本文件要验证的翻转逻辑本身，不与 tick 生成混在一起。
  const beatmap = catchBeatmap('100,200,1000,2,0,L|280:200,2,180', { sliderMultiplier: 3.6, sliderTickRate: 1 })
  const { objects } = convertBeatmapToCatchObjects(beatmap)

  const tinies = objects.filter((o) => o.kind === 'tinyDroplet').sort((a, b) => a.time - b.time)
  // 头→repeat 段（时间 1000..1500）：7 个；repeat→legacyLastTick 段（时间 1500..1964）：7 个。
  assert.equal(tinies.length, 14)

  // repeat→legacyLastTick 段里离 legacyLastTick 最近的一个（t=1500+406=1906）：
  // 正确的原始 progress = 1 - (406/464)*0.928 ≈ 0.1882 ⇒ x_base = 100 + 0.1882*180 ≈ 133.9。
  // 归档的双重翻转缺陷会算成 progress' = 1-0.1882 ≈ 0.8118 ⇒ x_base ≈ 246.1——两者相差
  // 约 112px，远超 ±20px 的随机 XOffset 抖动，用宽容差就能把"翻对了"和"翻错了"分开。
  const closest = tinies.find((o) => Math.abs(o.time - 1906) < 1)
  assert.ok(closest, '应该在 t≈1906 生成一个 tiny droplet')
  const correctX = 133.9
  const buggyDoubleFlippedX = 246.1
  assert.ok(Math.abs(closest!.x - correctX) < 25, `期望 x≈${correctX}（±25 容差吸收随机 XOffset），实际 ${closest!.x}`)
  assert.ok(Math.abs(closest!.x - buggyDoubleFlippedX) > 70, `x=${closest!.x} 落在归档双重翻转缺陷会产生的镜像区间附近，翻转修复未生效`)

  // 头→repeat 段（progress 单调 0→1，不涉及本文件要修的那次翻转，用来确认这一段本身没被误改）：
  // 离 repeat 最近的一个（t=1000+437.5=1437.5）progress=437.5/500=0.875 ⇒ x_base=100+0.875*180=257.5。
  const nearRepeat = tinies.find((o) => Math.abs(o.time - 1437.5) < 1)
  assert.ok(nearRepeat, '应该在 t≈1437.5 生成一个 tiny droplet')
  assert.ok(Math.abs(nearRepeat!.x - 257.5) < 25)
})

test('spinner → 香蕉雨：间距减半搜索、int 截断起止时间，X 恒落在 playfield 范围内', () => {
  const beatmap = catchBeatmap('256,200,1000,8,0,1300')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const bananas = objects.filter((o) => o.kind === 'banana')
  assert.ok(bananas.length > 0)
  for (const b of bananas) {
    assert.equal(b.maxResult, HitResult.LargeBonus)
    assert.ok(b.x >= 0 && b.x <= 512)
    assert.ok(b.time >= 1000 && b.time <= 1300)
  }
  // spacing = (1300-1000)=300，减半直到<=100 ⇒ 300→150→75；count = floor((300)/75)+1 = 5。
  assert.equal(bananas.length, 5)
})

test('hyperdash 目标：两个果实间距过近（按官方常量算不出足够时间走到）标记 hyperDashTarget，走得到的不标记', () => {
  const closeBeatmap = catchBeatmap(['0,200,1000,1,0,0:0:0:0:', '400,200,1010,1,0,0:0:0:0:'].join('\n'))
  const { objects: closeObjects } = convertBeatmapToCatchObjects(closeBeatmap)
  assert.equal(closeObjects.length, 2)
  assert.ok(closeObjects[0]!.hyperDashTarget !== null, '10ms 内横跨 400px，走速/冲刺都到不了，必须 hyperdash')
  assert.equal(closeObjects[0]!.hyperDashTarget!.x, 400)

  const farBeatmap = catchBeatmap(['0,200,1000,1,0,0:0:0:0:', '20,200,5000,1,0,0:0:0:0:'].join('\n'))
  const { objects: farObjects } = convertBeatmapToCatchObjects(farBeatmap)
  assert.equal(farObjects[0]!.hyperDashTarget, null, '4 秒内走 20px 绰绰有余，不该标记 hyperdash')
})

// 39c 修复轮 2：`CatchBeatmapProcessor.PostProcess` 的 `IndexInBeatmap`——按顶层物件递增，
// 与 newCombo 无关；一个顶层物件（这里用滑条）产出的全部嵌套物件共享同一个序号。
test('indexInBeatmap：按顶层物件（不看 newCombo）递增，嵌套物件共享父物件的序号', () => {
  // 三个顶层物件：两个 circle（第二个不开新连击组，comboIndexWithOffsets 应该相同）+ 一个会产生
  // droplet/tick 的滑条（第三个顶层物件）。
  const beatmap = catchBeatmap(
    ['0,200,1000,1,0,0:0:0:0:', '10,200,1100,1,0,0:0:0:0:', '256,192,1300,2,0,B|300:150|350:200,1,150'].join('\n'),
    { sliderMultiplier: 1.4, sliderTickRate: 4 },
  )
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const circle0 = objects.find((o) => o.time === 1000)!
  const circle1 = objects.find((o) => o.time === 1100)!
  assert.equal(circle0.indexInBeatmap, 0)
  assert.equal(circle1.indexInBeatmap, 1, '第二个顶层物件即使不开新连击组，indexInBeatmap 也要递增')
  assert.equal(circle0.comboIndexWithOffsets, circle1.comboIndexWithOffsets, '两个 circle 同一连击组，comboIndexWithOffsets 应相同（对照组，确认两个字段不是同一回事）')

  const sliderNested = objects.filter((o) => o.time > 1100)
  assert.ok(sliderNested.length > 1, '滑条应该产出不止一个嵌套物件（含至少一个 tick）')
  for (const o of sliderNested) {
    assert.equal(o.indexInBeatmap, 2, `嵌套物件（time=${o.time}, kind=${o.kind}）应该共享父物件的 indexInBeatmap=2`)
  }
})

// `Fruit.GetVisualRepresentation(indexInBeatmap) = indexInBeatmap % 4`——渲染层消费，这里只锁死
// 转换层产出的 indexInBeatmap 本身对四个连续 circle 是 0,1,2,3（% 4 后覆盖全部四种视觉表现）。
test('indexInBeatmap：四个连续 circle 依次是 0,1,2,3', () => {
  const beatmap = catchBeatmap(
    ['0,200,1000,1,0,0:0:0:0:', '10,200,1100,1,0,0:0:0:0:', '20,200,1200,1,0,0:0:0:0:', '30,200,1300,1,0,0:0:0:0:'].join('\n'),
  )
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const sorted = [...objects].sort((a, b) => a.time - b.time)
  assert.deepEqual(
    sorted.map((o) => o.indexInBeatmap),
    [0, 1, 2, 3],
  )
})

// 39c 修复轮 2：官方 `HitObject.Kiai`——每个物件（含嵌套）按**自己的** StartTime 各自求值，
// 不是从父物件/前一个物件继承。
// 19i 段 A：官方 `OriginalX`、`XOffset`、`EffectiveX`、juice 的 `lastPosition` 都是 C# float，嵌套物件的 X 是 float 加法的结果
// （CatchHitObject.cs:34-72、JuiceStream.cs:103-134、CatchBeatmapProcessor.cs:83、:93、:240-242）。小数坐标只在 v128 下保留
// （v14 按 int 截断），所以这里用 v128 的头。
function catchBeatmapF32(hitObjectsBlock: string, extra: { circleSize?: number } = {}) {
  return parseBeatmap(
    `osu file format v128

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${extra.circleSize ?? 5}
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1
SliderTickRate:1

[TimingPoints]
0,500,4,2,1,20,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

test('超级冲刺（19i 段 A）：CS5 下果实 0.5 与 118.708336 相距 69ms，float 上 distanceToHyper = 1.58e-7 ≥ 0，不标记冲刺（CatchBeatmapProcessor.cs:240-242：timeToNext 是 int 减 int 再减 float，distanceToNext 的 EffectiveX 差是 float 减）', () => {
  const beatmap = catchBeatmapF32('0.5,0,1000,1,0,0:0:0:0:\n118.708336,0,1069,1,0,0:0:0:0:')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  assert.equal(objects[0]!.time, 1000)
  assert.equal(objects[0]!.hyperDashTarget, null)
})

test('小水滴的偏移夹取顺序（19i 段 A，D384）：滑条 500,192 L|700:192 在 1125ms 的小水滴 OriginalX = 500 + 25 = 525，不夹；偏移 -10 夹到 [-525, 512-525] 得 -13（CatchBeatmapProcessor.cs:104）；EffectiveX = clamp(525 - 13) = 512（CatchHitObject.cs:72）', () => {
  const beatmap = catchBeatmapF32('500,192,1000,2,0,L|700:192,1,200')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const tiny = objects.find((o) => o.kind === 'tinyDroplet' && o.time === 1125)
  assert.ok(tiny, '应有 1125ms 的小水滴')
  assert.equal(tiny.x, 512)
})

test('香蕉的 X 是 float（19i 段 A）：CatchBeatmapProcessor.cs:83 的 (float)(rng.NextDouble() × WIDTH)，EffectiveX = Clamp(0 + XOffset, 0, 512) 不改值', () => {
  const beatmap = catchBeatmapF32('256,200,1000,8,0,1300')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const bananas = objects.filter((o) => o.kind === 'banana')
  assert.ok(bananas.length > 0)
  for (const b of bananas) assert.equal(b.x, Math.fround(b.x))
})

test('juice 的 lastPosition 是 float 和（19i 段 A）：滑条 0.1 的最后控制点 rel = f(300.3f − 0.1f)，OriginalX + rel 在 float 上舍入得 300.29998779296875（CatchBeatmapProcessor.cs:93），与紧随其后 4ms 的果实 X 相等，positionDiff == 0；随机上限 timeDiff/4 = 1 使偏移恒为 0，果实 X 仍是 300.29998779296875（这个输入上双精度与 float 的 lastPosition 输出相同，所以这条不杀 J1；J1 的见证见文件末尾）', () => {
  const beatmap = catchBeatmapF32('0.1,192,1000,2,0,L|300.3:192,1,200\n300.29998779296875,192,1004,1,0,0:0:0:0:')
  const { objects } = convertBeatmapToCatchObjects(beatmap, { hardRockOffsets: true })
  const fruit = objects.find((o) => o.kind === 'fruit' && o.indexInBeatmap === 1)
  assert.ok(fruit, '应有顶层果实')
  assert.equal(fruit.x, 300.29998779296875)
})

test('EffectiveX 是 float（19i 段 A）：滑条的嵌套物件（水滴、果实、小水滴）与顶层果实的 x 都是 C# float 的值，双精度和（juice.x + 路径点 x）不得残留', () => {
  const beatmap = catchBeatmapF32('0.1,192,1000,2,0,L|300.3:192,1,200')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  assert.ok(objects.length > 3)
  for (const o of objects) assert.equal(o.x, Math.fround(o.x), `${o.kind} @${o.time}`)
})

test('HR 的输入是解析器夹过的 circle x（#10 A10，2026.1117.0-lazer 的 ConvertHitObjectParser.cs:57-62）：-40 与 560 解析时先夹成 0 与 512，HR 状态（lastPosition）按夹过的值走', () => {
  // 圆之间相隔 900ms，x 互不相同（堆叠不生效）。HR：timeDiff = 900，trunc(900 / 3) = 300。
  // 1000ms x=0（-40 夹过）：第一个物件，lastPosition = 0，被当作“没有上一个”；1900ms x=10 不挪；
  // 2800ms x=512（560 夹过）：positionDiff = 502，不挪；3700ms x=300：positionDiff = 300 − 512 = −212，挪到 88。
  // 官方实跑对照：ppy 夹具 hardrock-offscreen-x.osu 的 oracle 作业（src/modes/oraclePlayable.test.mts）。
  const beatmap = catchBeatmapF32('-40,192,1000,1,0,0:0:0:0:\n10,192,1900,1,0,0:0:0:0:\n560,192,2800,1,0,0:0:0:0:\n300,192,3700,1,0,0:0:0:0:')
  assert.deepEqual(beatmap.hitObjects.map((o) => o.x), [0, 10, 512, 300])
  const fruitXs = (hardRockOffsets: boolean) =>
    convertBeatmapToCatchObjects(beatmap, { hardRockOffsets }).objects.filter((o) => o.kind === 'fruit').map((o) => o.x)
  assert.deepEqual(fruitXs(true), [0, 10, 512, 88])
  assert.deepEqual(fruitXs(false), [0, 10, 512, 300])
})

test('转换器本身不先夹 circle x（19i 段 A 8b，D387）：输入 -40 与 560 时 HR 状态（lastPosition）按未夹值走，写进对象的 x 才夹到 [0,512]（CatchBeatmapConverter.cs:69，Fruit 的 X 不夹；CatchHitObject.cs:72 最后夹）。A10 之后 .osu 解析出不了这种输入，这里直接改谱面对象', () => {
  // 圆之间相隔 900ms，x 互不相同（堆叠不生效）。HR：timeDiff = 900，trunc(900 / 3) = 300。
  // 1000ms x=-40：第一个物件，OriginalX = -40，EffectiveX = clamp(-40) = 0，lastPosition = -40（≠ 0）。
  // 1900ms x=10：positionDiff = 10 − (−40) = 50，|50| < 300，applyOffset：10 + 50 = 60 < 512，挪到 60；EffectiveX = 60，lastPosition = 60。
  // 2800ms x=560：positionDiff = 560 − 60 = 500，|500| ≥ 300，不挪；EffectiveX = clamp(560) = 512，lastPosition = 560（未夹）。
  // 3700ms x=300：positionDiff = 300 − 560 = −260，|−260| < 300，applyOffset：300 − 260 = 40 > 0，挪到 40；EffectiveX = 40。
  // 若先夹输入：1000ms 的 lastPosition 变成 0，被当作“没有上一个”，1900ms 得 10；2800ms 的 lastPosition 变成 512，
  // 3700ms 的 positionDiff = 300 − 512 = −212，得 300 − 212 = 88。
  // 不开 HR：每个果实 x = clamp(x)，即 [0, 10, 512, 300]。
  const beatmap = catchBeatmapF32('0,192,1000,1,0,0:0:0:0:\n10,192,1900,1,0,0:0:0:0:\n512,192,2800,1,0,0:0:0:0:\n300,192,3700,1,0,0:0:0:0:')
  beatmap.hitObjects[0]!.x = -40
  beatmap.hitObjects[2]!.x = 560
  const fruitXs = (hardRockOffsets: boolean) =>
    convertBeatmapToCatchObjects(beatmap, { hardRockOffsets }).objects.filter((o) => o.kind === 'fruit').map((o) => o.x)
  assert.deepEqual(fruitXs(true), [0, 60, 512, 40])
  assert.deepEqual(fruitXs(false), [0, 10, 512, 300])
})

test('kiai：按物件自己的时间求值，同一滑条跨越 kiai 边界时前后嵌套物件的 kiai 不同', () => {
  // 第一段 [0,2000) 非 kiai，第二段 [2000,∞) kiai（effects 位掩码 bit0=1）。
  const timingPointsBlock = ['0,1000,4,0,0,50,1,0', '2000,-100,4,0,0,50,0,1'].join('\n')
  const beforeKiai = catchBeatmap('0,200,1000,1,0,0:0:0:0:', { timingPointsBlock })
  const afterKiai = catchBeatmap('0,200,2500,1,0,0:0:0:0:', { timingPointsBlock })
  assert.equal(convertBeatmapToCatchObjects(beforeKiai).objects[0]!.kiai, false)
  assert.equal(convertBeatmapToCatchObjects(afterKiai).objects[0]!.kiai, true)

  // 滑条横跨边界：起点在 kiai 开始（2000ms）之前，跨度覆盖到 kiai 开始之后。
  // sliderMultiplier=1.4, beatLength=1000 ⇒ velocity = 100*1.4/1000 = 0.14 px/ms；
  // 300px 长的滑条耗时 300/0.14 ≈ 2142.86ms，从 1800 开始，跨过 2000 这个 kiai 边界。
  const spanning = catchBeatmap('0,192,1800,2,0,B|300:0,1,300', { timingPointsBlock, sliderTickRate: 8 })
  const { objects } = convertBeatmapToCatchObjects(spanning)
  const nested = objects.filter((o) => o.time > 1800).sort((a, b) => a.time - b.time)
  assert.ok(nested.length > 1, '滑条应产出多个嵌套物件以跨越 kiai 边界')
  const beforeBoundary = nested.filter((o) => o.time < 2000)
  const afterBoundary = nested.filter((o) => o.time >= 2000)
  assert.ok(beforeBoundary.length > 0 && afterBoundary.length > 0, '需要两侧都有嵌套物件才能验证 kiai 按各自时间独立求值')
  for (const o of beforeBoundary) assert.equal(o.kiai, false, `time=${o.time} 应该在 kiai 开始之前`)
  for (const o of afterBoundary) assert.equal(o.kiai, true, `time=${o.time} 应该已经进入 kiai`)
})

// 19i 段 A2：下面四条是 float 见证的精确断言。官方值读自 `src/difficulty/fixtures/oracle/playable-catch.json`
// （`jobs[]` 按 fixture 与 mods 选作业；取 `objects[i].x`，或 JuiceStream 的 `nested[j].x`）。JSON 里的 float 是能还原
// float32 的最短十进制，这里写的是它 `Math.fround` 之后的精确值。不套容差：容差 1e-4 会掩盖一个 ulp 的 float/double 差，
// oraclePlayable 对嵌套 X 用的就是这个容差，对顶层果实两边都套 fround，因此这四处只能在这里精确断言。

const CATCH_CONVERSION_FIXTURES = '../../mods/fixtures/catch-conversion/'
const OSU_FIXTURES = '../../difficulty/osu/fixtures/'

function readBeatmapFixture(relativeUrl: string) {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(relativeUrl, import.meta.url)), 'utf8'), { onWarning: () => {} })
}

test('H9：HR 偏移链的最终 EffectiveX 是 float 和（19i 段 A2）：hardrock-f32-chain.osu、HR，indexInBeatmap 2 的果实 X 等于官方 5.059658（playable-catch.json，job hardrock-f32-chain.osu [HR]，objects[2].x）', () => {
  const { objects } = convertBeatmapToCatchObjects(readBeatmapFixture(CATCH_CONVERSION_FIXTURES + 'hardrock-f32-chain.osu'), { hardRockOffsets: true })
  const fruit = objects.find((o) => o.kind === 'fruit' && o.indexInBeatmap === 2)
  assert.ok(fruit, '应有 indexInBeatmap 2 的果实')
  assert.equal(fruit.x, Math.fround(5.059658))
})

test('T4：小水滴的 OriginalX 是 float 和（19i 段 A2）：hardrock-f32-tiny-t4.osu、HR，起始 1712.5 ms 的嵌套小水滴 X 等于官方 60.594208（playable-catch.json，job hardrock-f32-tiny-t4.osu [HR]，JuiceStream 的 nested 里 startTime 1712.5 的 TinyDroplet 的 x）', () => {
  const { objects } = convertBeatmapToCatchObjects(readBeatmapFixture(CATCH_CONVERSION_FIXTURES + 'hardrock-f32-tiny-t4.osu'), { hardRockOffsets: true })
  const droplets = objects.filter((o) => o.kind === 'tinyDroplet' && Math.abs(o.time - 1712.5) < 1e-6)
  assert.equal(droplets.length, 1)
  assert.equal(droplets[0]!.x, Math.fround(60.594208))
})

test('T3：小水滴的最终 X 是 float 和（19i 段 A2）：diffcalc-test.osu（osu 源，nomod）起始 26616 ms 的嵌套小水滴 X 等于官方 77.11934（playable-catch.json，job src/difficulty/osu/fixtures/diffcalc-test.osu []，JuiceStream 的 nested 里 startTime 26616 的 TinyDroplet 的 x）', () => {
  const { objects } = convertBeatmapToCatchObjects(readBeatmapFixture(OSU_FIXTURES + 'diffcalc-test.osu'))
  const droplets = objects.filter((o) => o.kind === 'tinyDroplet' && Math.abs(o.time - 26616) < 1e-6)
  assert.equal(droplets.length, 1)
  assert.equal(droplets[0]!.x, Math.fround(77.11934))
})

test('J1：juice 的 lastPosition 是 float 和（19i 段 A2）：hardrock-f32-lastpos.osu、HR，indexInBeatmap 1 的果实 X 等于官方 3.7189178（playable-catch.json，job hardrock-f32-lastpos.osu [HR]，objects[1].x）', () => {
  const { objects } = convertBeatmapToCatchObjects(readBeatmapFixture(CATCH_CONVERSION_FIXTURES + 'hardrock-f32-lastpos.osu'), { hardRockOffsets: true })
  const fruit = objects.find((o) => o.kind === 'fruit' && o.indexInBeatmap === 1)
  assert.ok(fruit, '应有 indexInBeatmap 1 的果实')
  assert.equal(fruit.x, Math.fround(3.7189178))
})

