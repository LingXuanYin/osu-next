// 移植自 ppy/osu 官方合成测试：
// osu.Game.Tests/Beatmaps/Formats/LegacyBeatmapDecoderTest.cs 的
// TestMultiSegmentSliders / TestSliderLengthExtensionEdgeCase / TestLegacyAdjacentImplicitCatmullSegmentsAreMerged /
// TestNonLegacyAdjacentImplicitCatmullSegmentsAreNotMerged / TestLegacyDuplicateInitialCatmullPointIsMerged。
// 这里只测"分段解析"这一层（parseSliderPath 的输入是单条 HitObjects 行里滑条那一段的原始字符串 +
// 物件头位置，跳过整行解析），断言直接照抄官方用例的期望值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSliderPath, computeSliderGeometry, PathType, type Vec2 } from './sliderPath.ts'

function pos(x: number, y: number): Vec2 {
  return { x, y }
}

test('TestMultiSegmentSliders: 多段/单段/隐式多段/末尾重复点/含 P 的隐式圆弧退化', () => {
  const head301 = pos(63, 301)

  // Multi-segment
  const first = parseSliderPath('P|224:57|B|439:298|131:316|322:169|155:194', head301, 128)
  assert.deepEqual(first[0].position, pos(0, 0))
  assert.equal(first[0].type, PathType.PERFECT_CURVE)
  assert.deepEqual(first[1].position, pos(161, -244))
  assert.equal(first[1].type, null)
  assert.deepEqual(first[2].position, pos(376, -3))
  assert.equal(first[2].type, PathType.BEZIER)
  assert.deepEqual(first[3].position, pos(68, 15))
  assert.equal(first[3].type, null)
  assert.deepEqual(first[4].position, pos(259, -132))
  assert.equal(first[4].type, null)
  assert.deepEqual(first[5].position, pos(92, -107))
  assert.equal(first[5].type, null)

  // Single-segment
  const second = parseSliderPath('P|224:57|439:298', head301, 128)
  assert.deepEqual(second[0].position, pos(0, 0))
  assert.equal(second[0].type, PathType.PERFECT_CURVE)
  assert.deepEqual(second[1].position, pos(161, -244))
  assert.equal(second[1].type, null)
  assert.deepEqual(second[2].position, pos(376, -3))
  assert.equal(second[2].type, null)

  // Implicit multi-segment
  const third = parseSliderPath('B|32:384|256:384|256:192|256:192|256:0|512:0|512:192', pos(32, 192), 128)
  assert.deepEqual(third[0].position, pos(0, 0))
  assert.equal(third[0].type, PathType.BEZIER)
  assert.deepEqual(third[1].position, pos(0, 192))
  assert.equal(third[1].type, null)
  assert.deepEqual(third[2].position, pos(224, 192))
  assert.equal(third[2].type, null)
  assert.deepEqual(third[3].position, pos(224, 0))
  assert.equal(third[3].type, PathType.BEZIER)
  assert.deepEqual(third[4].position, pos(224, -192))
  assert.equal(third[4].type, null)
  assert.deepEqual(third[5].position, pos(480, -192))
  assert.equal(third[5].type, null)
  assert.deepEqual(third[6].position, pos(480, 0))
  assert.equal(third[6].type, null)

  // Last control point duplicated
  const fourth = parseSliderPath('B|1:1|2:2|3:3|3:3', pos(0, 0), 128)
  assert.equal(fourth.length, 5)
  assert.deepEqual(fourth[0].position, pos(0, 0))
  assert.equal(fourth[0].type, PathType.BEZIER)
  assert.deepEqual(fourth[1].position, pos(1, 1))
  assert.equal(fourth[1].type, null)
  assert.deepEqual(fourth[2].position, pos(2, 2))
  assert.equal(fourth[2].type, null)
  assert.deepEqual(fourth[3].position, pos(3, 3))
  assert.equal(fourth[3].type, null)
  assert.deepEqual(fourth[4].position, pos(3, 3))
  assert.equal(fourth[4].type, null)

  // Last control point in segment duplicated
  const fifth = parseSliderPath('B|1:1|2:2|3:3|3:3|B|4:4|5:5', pos(0, 0), 128)
  assert.equal(fifth.length, 7)
  assert.deepEqual(fifth[3].position, pos(3, 3))
  assert.equal(fifth[3].type, null)
  assert.deepEqual(fifth[4].position, pos(3, 3))
  assert.equal(fifth[4].type, null)
  assert.deepEqual(fifth[5].position, pos(4, 4))
  assert.equal(fifth[5].type, PathType.BEZIER)
  assert.deepEqual(fifth[6].position, pos(5, 5))
  assert.equal(fifth[6].type, null)

  // Implicit perfect-curve multi-segment (>3 点，lazer 格式下转成贝塞尔)
  const sixth = parseSliderPath('P|75:145|170:75|170:75|300:145|410:20', pos(0, 0), 128)
  assert.equal(sixth.length, 5)
  assert.deepEqual(sixth[0].position, pos(0, 0))
  assert.equal(sixth[0].type, PathType.BEZIER)
  assert.deepEqual(sixth[1].position, pos(75, 145))
  assert.equal(sixth[1].type, null)
  assert.deepEqual(sixth[2].position, pos(170, 75))
  assert.equal(sixth[2].type, PathType.BEZIER)
  assert.deepEqual(sixth[3].position, pos(300, 145))
  assert.equal(sixth[3].type, null)
  assert.deepEqual(sixth[4].position, pos(410, 20))
  assert.equal(sixth[4].type, null)

  // Explicit perfect-curve multi-segment (显式写了两个 P，不转贝塞尔)
  const seventh = parseSliderPath('P|75:145|P|170:75|300:145|410:20', pos(0, 0), 128)
  assert.equal(seventh.length, 5)
  assert.equal(seventh[0].type, PathType.PERFECT_CURVE)
  assert.equal(seventh[1].type, null)
  assert.equal(seventh[2].type, PathType.PERFECT_CURVE)
  assert.equal(seventh[3].type, null)
  assert.equal(seventh[4].type, null)
})

test('TestLegacyAdjacentImplicitCatmullSegmentsAreMerged: 旧格式相邻隐式 CATMULL 段合并', () => {
  const controlPoints = parseSliderPath('C|288:304|288:304|288:208|288:208|352:208', pos(200, 304), 14)
  assert.equal(controlPoints.length, 6)
  const typed = controlPoints.filter((c) => c.type !== null)
  assert.equal(typed.length, 1)
  assert.equal(typed[0].type, PathType.CATMULL)
})

test('TestNonLegacyAdjacentImplicitCatmullSegmentsAreNotMerged: lazer 格式不合并', () => {
  const controlPoints = parseSliderPath('C|288:304|288:304|288:208|288:208|352:208', pos(200, 304), 128)
  assert.equal(controlPoints.length, 4)
  assert.equal(controlPoints[0].type, PathType.CATMULL)
  assert.equal(controlPoints[1].type, PathType.CATMULL)
  assert.equal(controlPoints[2].type, PathType.CATMULL)
  assert.equal(controlPoints[3].type, null)
})

test('TestLegacyDuplicateInitialCatmullPointIsMerged: 首点与其重复点特判不触发合并', () => {
  const controlPoints = parseSliderPath('C|200:304|288:304|288:208|352:208', pos(200, 304), 14)
  assert.equal(controlPoints.length, 4)
  assert.equal(controlPoints[0].type, PathType.CATMULL)
  assert.deepEqual(controlPoints[0].position, pos(0, 0))
  assert.equal(controlPoints[1].type, null)
  assert.notDeepEqual(controlPoints[1].position, pos(0, 0))
})

test('TestSliderLengthExtensionEdgeCase: 末两点重合时不按 ExpectedDistance 延伸', () => {
  // duplicate-last-position-slider.osu: 261,171,25305,6,0,B|262:171|262:171|262:171,1,2,...
  const controlPoints = parseSliderPath('B|262:171|262:171|262:171', pos(261, 171), 14)
  const geometry = computeSliderGeometry(controlPoints, 2)
  assert.equal(geometry.distance, 1)
})
