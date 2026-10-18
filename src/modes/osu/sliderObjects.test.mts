// `sliderObjects.ts` 的验收：
//   1. 与 `src/difficulty/osu/objectModel.ts`（12/13 号票，星级 diff=0 已验证）的 `nested` 数组
//      做交叉核对——两者独立实现同一份官方 `SliderEventGenerator.Generate` 语义，时刻/种类/坐标
//      理应逐条相等。这是"免费"拿到的一层核实：难度模块已经被 golden 星级间接验证过。
//   2. 曲线求值自洽性回归（17 号票正文："此面无官方 golden，不计入数值 parity"，PR 描述同样写明）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { buildSliderModel, sliderNestedRelativePosition } from './sliderObjects.ts'
import { buildOsuBeatmapModel, type SliderNestedObject } from '../../difficulty/osu/objectModel.ts'
import { positionAtProgress, computeSliderGeometry, PathType, type PathControlPoint } from '../../beatmap/sliderPath.ts'

function beatmapWith(hitObjectsBlock: string, extraDifficulty = '') {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1
${extraDifficulty}

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

// ---------------------------------------------------------------------------
// 1. 与 objectModel.ts 的交叉核对
// ---------------------------------------------------------------------------

function crossCheck(hitObjectsBlock: string, label: string) {
  test(`交叉核对（${label}）：nested 事件的种类/时刻/相对坐标与 objectModel.ts 逐条一致`, () => {
    const beatmap = beatmapWith(hitObjectsBlock)
    const slider = beatmap.hitObjects.find((o) => o.kind === 'slider')
    assert.ok(slider, '夹具里应该至少有一个滑条')

    const model = buildSliderModel(beatmap, slider as Extract<typeof slider, { kind: 'slider' }>)
    const oracle = buildOsuBeatmapModel(beatmap)
    const oracleSlider = oracle.objects.find((o) => o.kind === 'slider' && o.startTime === (slider as { time: number }).time)
    assert.ok(oracleSlider && oracleSlider.kind === 'slider', 'objectModel.ts 也应该识别出同一个滑条')

    assert.equal(model.spanCount, oracleSlider.spanCount, 'spanCount')
    assert.ok(Math.abs(model.duration - oracleSlider.duration) < 1e-9, `duration: ${model.duration} vs ${oracleSlider.duration}`)
    assert.ok(Math.abs(model.pathDistance - oracleSlider.pathDistance) < 1e-9, 'pathDistance')

    // objectModel.ts 的 nested 含 head，本模块的 model.nested 也含 head（未过滤）——按 kind 顺序对齐。
    assert.equal(model.nested.length, oracleSlider.nested.length, 'nested 数组长度')

    const stackedHeadX = (slider as { x: number }).x
    const stackedHeadY = (slider as { y: number }).y

    for (let i = 0; i < model.nested.length; i++) {
      const mine = model.nested[i]!
      const theirs: SliderNestedObject = oracleSlider.nested[i]!
      const theirKind = theirs.kind === 'head' ? 'head' : theirs.kind
      assert.equal(mine.kind, theirKind, `第 ${i} 个事件种类`)
      assert.ok(Math.abs(mine.time - theirs.startTime) < 1e-9, `第 ${i} 个事件时刻: ${mine.time} vs ${theirs.startTime}`)

      const rel = sliderNestedRelativePosition(model, mine.pathProgress)
      const myAbsX = stackedHeadX + rel.x
      const myAbsY = stackedHeadY + rel.y
      // objectModel.ts 全程用 float32（Math.fround）算堆叠坐标（12/13 号票的既有选择），本模块走
      // 普通 double——两者在小数点后第 4~5 位会有 float32 舍入级别的差异（本身就是浮点精度问题，
      // 不是曲线求值分叉），容差按 float32 epsilon 量级（幅值 ~300 时约 3.6e-5）取整数量级上浮。
      assert.ok(Math.abs(myAbsX - theirs.stackedPosition.x) < 1e-3, `第 ${i} 个事件 x: ${myAbsX} vs ${theirs.stackedPosition.x}`)
      assert.ok(Math.abs(myAbsY - theirs.stackedPosition.y) < 1e-3, `第 ${i} 个事件 y: ${myAbsY} vs ${theirs.stackedPosition.y}`)
    }
  })
}

crossCheck('100,100,1000,2,0,B|150:50|200:100|250:50|300:100,1,300,2|0,0:0|0:0,0:0:0:0:', '贝塞尔(B)+折返')
crossCheck('100,100,1000,2,0,P|150:50|200:150,1,200', '圆弧(P)')
crossCheck('100,100,1000,2,0,L|300:100,2,200', '直线(L)+折返')
crossCheck('100,100,1000,2,0,C|150:150|200:50|300:150|350:50,1,350', '向心 Catmull(C，实为均匀参数化，见文件头注释)')

// ---------------------------------------------------------------------------
// 2. 曲线求值自洽性回归（不是数值 parity——官方对 PathApproximator 本身也没有外部 golden）
// ---------------------------------------------------------------------------

test('自洽性：positionAtProgress(0)/(1) 精确落在路径的起点/终点', () => {
  const points: PathControlPoint[] = [
    { position: { x: 0, y: 0 }, type: PathType.BEZIER },
    { position: { x: 100, y: 0 }, type: null },
    { position: { x: 100, y: 100 }, type: null },
    { position: { x: 200, y: 100 }, type: null },
  ]
  const geometry = computeSliderGeometry(points, null)
  const start = positionAtProgress(geometry, 0)
  const end = positionAtProgress(geometry, 1)
  assert.ok(Math.abs(start.x - 0) < 1e-9 && Math.abs(start.y - 0) < 1e-9, 'progress=0 应该精确是第一个控制点')
  const last = geometry.calculatedPath[geometry.calculatedPath.length - 1]!
  assert.ok(Math.abs(end.x - last.x) < 1e-9 && Math.abs(end.y - last.y) < 1e-9, 'progress=1 应该精确是折线终点')
})

test('自洽性：累积弧长严格单调不减，且总长与 geometry.distance 一致', () => {
  const points: PathControlPoint[] = [
    { position: { x: 0, y: 0 }, type: PathType.PERFECT_CURVE },
    { position: { x: 100, y: 60 }, type: null },
    { position: { x: 200, y: 0 }, type: null },
  ]
  const geometry = computeSliderGeometry(points, null)
  for (let i = 1; i < geometry.cumulativeLength.length; i++) {
    assert.ok(geometry.cumulativeLength[i]! >= geometry.cumulativeLength[i - 1]! - 1e-9, `弧长在下标 ${i} 处非单调`)
  }
  assert.ok(Math.abs(geometry.cumulativeLength[geometry.cumulativeLength.length - 1]! - geometry.distance) < 1e-6)
})

test('自洽性：圆弧(PerfectCurve) 折线上的采样点到拟合圆心距离基本一致（真实圆弧而非折线近似的判据）', () => {
  // 一个已知的半圆：(0,0) → (50,50) → (100,0)，圆心应在 (50,0)，半径 50。
  const points: PathControlPoint[] = [
    { position: { x: 0, y: 0 }, type: PathType.PERFECT_CURVE },
    { position: { x: 50, y: 50 }, type: null },
    { position: { x: 100, y: 0 }, type: null },
  ]
  const geometry = computeSliderGeometry(points, null)
  assert.ok(geometry.calculatedPath.length > 3, '真正的圆弧拟合应该产出远多于 3 个折线点，而不是原样返回 3 个控制点')

  const cx = 50
  const cy = 0
  const radius = 50
  for (const p of geometry.calculatedPath) {
    const d = Math.hypot(p.x - cx, p.y - cy)
    assert.ok(Math.abs(d - radius) < 0.5, `折线点 (${p.x},${p.y}) 到圆心距离 ${d} 偏离半径 ${radius} 过多`)
  }
})

test('自洽性：progress 单调递增 ⇒ 沿路径累积弧长单调不减（不会跳回头）', () => {
  const points: PathControlPoint[] = [
    { position: { x: 0, y: 0 }, type: PathType.BEZIER },
    { position: { x: 50, y: 200 }, type: null },
    { position: { x: 150, y: -100 }, type: null },
    { position: { x: 200, y: 100 }, type: null },
  ]
  const geometry = computeSliderGeometry(points, null)
  const SAMPLES = 2000
  let prev = positionAtProgress(geometry, 0)
  let cumulative = 0
  for (let i = 1; i <= SAMPLES; i++) {
    const p = positionAtProgress(geometry, i / SAMPLES)
    cumulative += Math.hypot(p.x - prev.x, p.y - prev.y)
    prev = p
  }
  // 弦长之和恒 <= 弧长（三角不等式），采样越密越逼近；这条曲线含急转弯，用足够密的采样验证
  // "收敛趋势"而不是要求 1e-6 级别的精确相等（那需要采样密度随曲率自适应，超出这条回归测试的
  // 目的——它只检查"progress 单调递增时不会在弧长上往回跳"，不是曲线求值的数值 parity）。
  assert.ok(cumulative <= geometry.distance + 1e-6, `弦长之和 ${cumulative} 不应该超过总弧长 ${geometry.distance}`)
  assert.ok(cumulative > geometry.distance * 0.99, `采样 ${SAMPLES} 段后弦长之和 ${cumulative} 应该已经收敛到总弧长 ${geometry.distance} 的 99% 以上`)
})
