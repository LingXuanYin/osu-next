// `convertBeatmapToCatchObjects` 的行为测试——node --test，纯逻辑。重点覆盖 19 号票验收条
// 第 2 条："果实/水滴/小水滴的生成位置正确，偶数折返场景有专门测试（针对归档那个双重翻转缺陷）"。

import { test } from 'node:test'
import assert from 'node:assert/strict'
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
  // 三个顶层物件：两个 circle（第二个不开新连击组，comboColourIndex 应该相同）+ 一个会产生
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
  assert.equal(circle0.comboColourIndex, circle1.comboColourIndex, '两个 circle 同一连击组，comboColourIndex 应相同（对照组，确认两个字段不是同一回事）')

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
