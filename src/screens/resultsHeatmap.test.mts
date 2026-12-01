import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import { createHitEvent, type HitEvent } from '../scoring/hitEvent.ts'
import {
  HEATMAP_GRID_SIZE,
  HEATMAP_BOX,
  HEATMAP_DISC_FILL,
  HEATMAP_LINE_THICKNESS,
  heatmapGuideGeometry,
  isHeatmapCellInHitZone,
  findRelativeHitPosition,
  heatmapCellForRelativePosition,
  buildHeatmapGrid,
  heatmapPeak,
  extractHeatmapSourcePoints,
} from './resultsHeatmap.ts'

test('网格边长 33', () => {
  assert.equal(HEATMAP_GRID_SIZE, 33)
})

test('正中命中（hitPoint == 物件中心）恒映射到相对向量 (0,0) → 网格正中格 [16][16]，与运动方向无关', () => {
  const cases: Array<[{ x: number; y: number }, { x: number; y: number }]> = [
    [{ x: 0, y: 0 }, { x: 100, y: 0 }],
    [{ x: 200, y: 50 }, { x: 100, y: 0 }],
    [{ x: 100, y: 0 }, { x: 100, y: 0 }], // 上一物件与本物件重合（第一个物件之类的退化场景）
  ]
  for (const [prev, next] of cases) {
    const rel = findRelativeHitPosition(prev, next, next, 50)
    assert.ok(Math.abs(rel.x) < 1e-9, `x 应约等于 0，实得 ${rel.x}`)
    assert.ok(Math.abs(rel.y) < 1e-9, `y 应约等于 0，实得 ${rel.y}`)
    const cell = heatmapCellForRelativePosition(rel)
    assert.deepEqual(cell, { row: 16, col: 16 })
  }
})

test('脱靶太远（超出网格范围）返回 null，不抛错', () => {
  // relative 向量长度取一个远超 1 的值，local 坐标必然越界。
  const cell = heatmapCellForRelativePosition({ x: 100, y: 100 })
  assert.equal(cell, null)
})

test('isHeatmapCellInHitZone：中心格在内圈，四角在内圈外', () => {
  assert.equal(isHeatmapCellInHitZone(16, 16), true)
  assert.equal(isHeatmapCellInHitZone(0, 0), false)
  assert.equal(isHeatmapCellInHitZone(0, 32), false)
  assert.equal(isHeatmapCellInHitZone(32, 0), false)
  assert.equal(isHeatmapCellInHitZone(32, 32), false)
})

test('buildHeatmapGrid：多次正中命中在同一格累加计数，总和与 heatmapPeak 一致', () => {
  const points = [
    { lastPosition: { x: 0, y: 0 }, position: { x: 100, y: 0 }, hitPosition: { x: 100, y: 0 } },
    { lastPosition: { x: 0, y: 0 }, position: { x: 100, y: 0 }, hitPosition: { x: 100, y: 0 } },
    { lastPosition: { x: 0, y: 0 }, position: { x: 100, y: 0 }, hitPosition: { x: 100, y: 0 } },
  ]
  const grid = buildHeatmapGrid(points, 50)
  assert.equal(grid[16]![16], 3)
  assert.equal(heatmapPeak(grid), 3)
  // 其余格全 0
  let sum = 0
  for (const row of grid) for (const v of row) sum += v
  assert.equal(sum, 3)
})

test('半径非正：安全返回全 0 网格，不抛错', () => {
  const points = [{ lastPosition: { x: 0, y: 0 }, position: { x: 100, y: 0 }, hitPosition: { x: 100, y: 0 } }]
  const grid = buildHeatmapGrid(points, 0)
  assert.equal(heatmapPeak(grid), 0)
})

// ---------------------------------------------------------------------------------------------
// extractHeatmapSourcePoints：鸭子类型守卫
// ---------------------------------------------------------------------------------------------

function fakeCircle(x: number, y: number): { x: number; y: number; sliderRef: null } {
  return { x, y, sliderRef: null }
}

function fakeSliderTailNested(x: number, y: number): { x: number; y: number; kind: string } {
  // 模拟 OsuSliderNestedState 的形状（没有 sliderRef 字段）。
  return { x, y, kind: 'tail' }
}

function he(params: {
  position?: { x: number; y: number } | null
  hitObject?: unknown
  lastHitObject?: unknown
}): HitEvent {
  return createHitEvent({
    timeOffsetMs: 0,
    gameplayRate: 1,
    result: HitResult.Great,
    hitObject: params.hitObject ?? null,
    lastHitObject: params.lastHitObject ?? null,
    position: params.position ?? null,
  })
}

test('抽取：普通圆圈判定（hitObject/lastHitObject 都有 sliderRef 字段）被收录', () => {
  const events = [
    he({ position: { x: 10, y: 20 }, hitObject: fakeCircle(100, 100), lastHitObject: fakeCircle(0, 0) }),
  ]
  const points = extractHeatmapSourcePoints(events)
  assert.equal(points.length, 1)
  assert.deepEqual(points[0]!.position, { x: 100, y: 100 })
  assert.deepEqual(points[0]!.lastPosition, { x: 0, y: 0 })
  assert.deepEqual(points[0]!.hitPosition, { x: 10, y: 20 })
})

test('抽取：position 为 null（自动 miss，未点击）不收录', () => {
  const events = [he({ position: null, hitObject: fakeCircle(100, 100), lastHitObject: fakeCircle(0, 0) })]
  assert.equal(extractHeatmapSourcePoints(events).length, 0)
})

test('抽取：滑条尾（无 sliderRef 字段的嵌套物件形状）不收录', () => {
  const events = [
    he({ position: { x: 10, y: 20 }, hitObject: fakeSliderTailNested(100, 100), lastHitObject: fakeCircle(0, 0) }),
  ]
  assert.equal(extractHeatmapSourcePoints(events).length, 0)
})

test('抽取：序列第一个事件（lastHitObject 为 null）不收录', () => {
  const events = [he({ position: { x: 10, y: 20 }, hitObject: fakeCircle(100, 100), lastHitObject: null })]
  assert.equal(extractHeatmapSourcePoints(events).length, 0)
})

// 底盘几何（AccuracyHeatmap.cs:65-171）。图边长 HEATMAP_BOX = 150 + 15 + 13 × 2 = 191：官方 `latest-20261126`（commit 49ebb6e，OsuRuleset.cs:382）；
// 旧钉点是 250（OsuRuleset.cs:349）。下面的数是 191 的读数，改动后的新值，不是回归。
const SIZE = 191

test('图边长：150 + 15 + 13 × 2 = 191（官方 latest-20261126 OsuRuleset.cs:382，commit 49ebb6e）', () => {
  assert.equal(HEATMAP_BOX, SIZE)
  assert.equal(heatmapGuideGeometry().centre, SIZE / 2)
})

test('底盘：内圆半径 76.4（191 × 0.8 / 2，:83）、描边 2（:85）、深色 #202624（:90）', () => {
  const g = heatmapGuideGeometry()
  assert.equal(g.centre, 95.5)
  assert.ok(Math.abs(g.discRadius - 76.4) < 1e-9)
  assert.equal(HEATMAP_LINE_THICKNESS, 2)
  assert.equal(HEATMAP_DISC_FILL, '#202624')
})

test('底盘：辅线半长 94.5（(191 − 2) × 1.0 / 2，:96、:110）、箭头尖在 −94.5、臂长 10（:150、:153）、转角 45（:39、:99）', () => {
  const g = heatmapGuideGeometry()
  assert.equal(g.lineHalfLength, 94.5)
  assert.equal(g.arrowTipY, -94.5)
  assert.equal(g.arrowArmLength, 10)
  assert.equal(g.rotationDeg, 45)
})

test('底盘：Overshoot 锚点在右上、Undershoot 在左下，到中心的距离都是 94.5（:132、:143）', () => {
  const g = heatmapGuideGeometry()
  const c = SIZE / 2
  const d = 94.5 * Math.SQRT1_2
  assert.ok(Math.abs(g.overshootAnchor.x - (c + d)) < 1e-9 && Math.abs(g.overshootAnchor.y - (c - d)) < 1e-9)
  assert.ok(Math.abs(g.undershootAnchor.x - (c - d)) < 1e-9 && Math.abs(g.undershootAnchor.y - (c + d)) < 1e-9)
  assert.ok(Math.abs(Math.hypot(g.overshootAnchor.x - c, g.overshootAnchor.y - c) - 94.5) < 1e-9)
})

test('底盘：几何随图边长等比（size = 125 时内圆半径 50）', () => {
  assert.equal(heatmapGuideGeometry(125).discRadius, 50)
})
