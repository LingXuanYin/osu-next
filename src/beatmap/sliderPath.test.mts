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

// ---------------------------------------------------------------------------
// 下面三条是曲线求值（calculateSubPath 及其调用的一组函数，逐字对应 osu-framework
// PathApproximator.cs / CircularArcProperties.cs）落地后新增的——不追求把 golden 值测穿，那是
// 12 号票 `difficulty/osu/calculator.test.mts` 的职责（diffcalc-test/zero-length-sliders/801165
// 现在全部落在官方 1e-5 容差内，zero-length-sliders 的 maxCombo 从折线近似年代错误的 63 变成
// 精确的 54，这是曲线求值正确性最强的间接证据）。这里只验证几条不依赖任何 golden 数字、纯几何
// 事实就能核实的性质，抓的是"曲线求值本身有没有明显翻车"这类问题。
// ---------------------------------------------------------------------------

test('PERFECT_CURVE：三点构成的半圆——内接折线弦长和逼近但不超过 πr，采样点数匹配 PathApproximator 的 amountPoints 公式', () => {
  // 头位置 (0,0)，三个相对控制点 (0,0)/(100,100)/(200,0) 构成一个圆心在 (100,0)、半径 100 的
  // 半圆（验算见本文件开发过程：以 (100,0) 为圆心到三点距离都是 100，thetaRange=π）。
  const controlPoints = parseSliderPath('P|100:100|200:0', pos(0, 0), 128)
  const geometry = computeSliderGeometry(controlPoints, null)

  const radius = 100
  const expectedLength = Math.PI * radius
  // geometry.distance 是内接折线的弦长之和，对凸弧而言恒 <= 真实弧长（每一段弦都短于它对应的弧），
  // 差值量级由 CIRCULAR_ARC_TOLERANCE=0.1（每段的下陷容差）决定，不是任意宽容的数字。
  assert.ok(geometry.distance <= expectedLength, `内接折线弦长和 ${geometry.distance} 不应超过真实弧长 ${expectedLength}`)
  assert.ok(geometry.distance > expectedLength - 1, `折线近似弧长 ${geometry.distance} 与真实弧长 ${expectedLength} 相差过大，说明采样密度不对`)

  // PathApproximator.CircularArcToPiecewiseLinear 的采样点数公式，CIRCULAR_ARC_TOLERANCE=0.1。
  const CIRCULAR_ARC_TOLERANCE = 0.1
  const thetaRange = Math.PI
  const expectedPoints = Math.max(2, Math.ceil(thetaRange / (2 * Math.acos(1 - CIRCULAR_ARC_TOLERANCE / radius))))

  // +1 是 calculatePath() 分段拼接的真实副作用，不是本实现的误差：这个滑条只有一个显式分段，
  // 但 controlPoints[0] 的 type 恒非 null，所以 calculatePath() 的分段循环总会先把它当成独立的
  // 单点"伪分段"精确 push 一次（原始坐标 (0,0)），随后才轮到这整段真正的 3 点 PERFECT_CURVE
  // 分段。圆弧折线的第一个点不是原始控制点的字面拷贝，而是 centre + (cos θStart, sin θStart)*r
  // 重新算出来的——θStart 来自 atan2，即使数学上应该精确回到 (0,0)，浮点舍入也做不到位级相等
  // （这里差 1.2e-14），于是"首点与上一段末点相同就跳过"这条去重判据不触发，两个几乎重合的点都
  // 被保留。这不是 8 号/12 号票范围内可修的 bug：官方 SliderPath.calculatePath 是完全相同的结构
  // （同样的分段循环 + 同样的"Last() == subPath[0]"位级比较 + 同样非字面拷贝的圆弧首点公式），
  // 用 float32 而不是 float64 反而会有更大的舍入误差，同一现象必然也存在于官方实现，只是量级不同。
  assert.equal(geometry.calculatedPath.length, expectedPoints + 1)
})

test('CATMULL：n 个控制点的单一分段产出恰好 (n-1)×100 个折线点（CATMULL_DETAIL=50，每相邻一对采样 2×50 个点）', () => {
  const controlPoints = parseSliderPath('C|100:0|100:100|0:100', pos(0, 0), 128)
  const geometry = computeSliderGeometry(controlPoints, null)
  // 4 个控制点：隐式的 (0,0) 加上 3 个显式点。
  assert.equal(geometry.calculatedPath.length, (4 - 1) * 100)
})

test('BEZIER：曲线弧长严格介于首尾弦长与控制多边形周长之间——贝塞尔曲线的通用几何性质，任何正确的细分实现都必须满足', () => {
  const controlPoints = parseSliderPath('B|0:100|100:100|100:0', pos(0, 0), 128)
  const geometry = computeSliderGeometry(controlPoints, null)

  // 控制点 (0,0)/(0,100)/(100,100)/(100,0)：首尾弦长 100，控制多边形周长 100+100+100=300。
  const chordLength = 100
  const controlPolygonPerimeter = 300
  assert.ok(geometry.distance > chordLength, `弧长 ${geometry.distance} 应大于弦长 ${chordLength}`)
  assert.ok(geometry.distance < controlPolygonPerimeter, `弧长 ${geometry.distance} 应小于控制多边形周长 ${controlPolygonPerimeter}`)
})

// 19i 段 C2（拔线 m5）：贝塞尔细分的中点公式 `0.25 * ((l[i-1] + 2*l[i]) + l[i+1])` 每一步都是 float 运算，中间和逐步舍入（PathApproximator.cs:892-893）。
// 这条 4 点曲线（绝对坐标，首点即滑条头）的第 5 个折线顶点：按 float 步算得 x = 144.75244140625；去掉中间舍入会得到 144.75245666503906，
// 差一个 float ulp。这里用逐位相等，因为星级和物件位置对这一个 ulp 都不敏感。
test('贝塞尔中点公式按 float 逐步舍入（19i 段 C2）：4 点曲线的第 5 个折线顶点逐位等于官方 float 步的结果', () => {
  const points: Vec2[] = [
    { x: 122.52999877929688, y: 398.95001220703125 },
    { x: 269.3500061035156, y: 353.9700012207031 },
    { x: 331.7099914550781, y: 135.8000030517578 },
    { x: 77.37999725341797, y: 93.69999694824219 },
  ]
  const controlPoints = points.map((position, i) => ({ position, type: i === 0 ? PathType.BEZIER : null }))
  const { calculatedPath } = computeSliderGeometry(controlPoints, null, { optimiseCatmull: false })
  assert.equal(calculatedPath[5]!.x, 144.75244140625)
  assert.equal(calculatedPath[5]!.y, 390.56494140625)
})

