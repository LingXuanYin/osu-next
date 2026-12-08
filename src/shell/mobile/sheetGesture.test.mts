// #192 Bottom Sheet 下滑手势的判定：死区、方向、内容区滚动让位、松手关闭或回弹。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  closeDistanceFor,
  moveSheetGesture,
  releaseSheetGesture,
  releaseVelocity,
  sheetGestureOffset,
  startSheetGesture,
  SHEET_CLOSE_DISTANCE_PX,
  SHEET_DRAG_SLOP_PX,
  SHEET_FLICK_MIN_DISTANCE_PX,
  type SheetGesture,
  type SheetGestureOrigin,
} from './sheetGesture.ts'

/** 从 (0, 0) 按下，依次经过 `ys`（每步 `stepMs`），返回最后的状态与最后一刻。 */
function drag(origin: SheetGestureOrigin, ys: readonly number[], opts: { stepMs?: number; scrollTop?: number; x?: number } = {}): { g: SheetGesture; t: number } {
  const step = opts.stepMs ?? 16
  let g = startSheetGesture(origin, { x: 0, y: 0, t: 0 }, opts.scrollTop ?? 0)
  let t = 0
  for (const y of ys) {
    t += step
    g = moveSheetGesture(g, { x: opts.x ?? 0, y, t })
  }
  return { g, t }
}

test('死区之内不判方向：松手是 none（点按按钮不被当成拖动）', () => {
  const { g, t } = drag('grip', [3, SHEET_DRAG_SLOP_PX])
  assert.equal(g.kind, 'pending')
  assert.equal(sheetGestureOffset(g), 0)
  assert.equal(releaseSheetGesture(g, 600, t), 'none')
})

test('顶栏往下拖：跟手，偏移等于手指走过的距离', () => {
  const { g } = drag('grip', [10, 40, 75])
  assert.equal(g.kind, 'dragging')
  assert.equal(sheetGestureOffset(g), 75)
})

test('顶栏往上拖：抽屉停在原位，不往上走', () => {
  const { g } = drag('grip', [-20, -60])
  assert.equal(g.kind, 'dragging')
  assert.equal(sheetGestureOffset(g), 0)
})

test('下滑超过阈值后慢慢松手：关闭', () => {
  // 600 高的抽屉，阈值是 min(120, 180) = 120；最后停住 200 ms 再松手，速度为 0，只看距离。
  const { g, t } = drag('grip', [20, 60, 100, 130])
  assert.equal(releaseSheetGesture(g, 600, t + 200), 'close')
})

test('下滑没到阈值、慢慢松手：回弹', () => {
  const { g, t } = drag('grip', [20, 60, 100])
  assert.equal(releaseSheetGesture(g, 600, t + 200), 'snap-back')
})

test('矮抽屉的阈值按高度的 30%：200 高的抽屉拖 61 px 就关', () => {
  assert.equal(closeDistanceFor(200), 60)
  assert.equal(closeDistanceFor(800), SHEET_CLOSE_DISTANCE_PX)
  assert.equal(closeDistanceFor(0), SHEET_CLOSE_DISTANCE_PX, '读不到高度时退回固定距离')
  const { g, t } = drag('grip', [20, 61])
  assert.equal(releaseSheetGesture(g, 200, t + 200), 'close')
})

test('快速下甩：距离没到阈值也关闭；距离太短的抖动不算', () => {
  // 16 ms 一步走 20 px ≈ 1.25 px/ms。
  const flick = drag('grip', [20, 40, 60])
  assert.equal(releaseSheetGesture(flick.g, 600, flick.t), 'close')
  // 同样快，但只拖出 20 px（< 24）。
  const twitch = drag('grip', [10, 20])
  assert.ok(sheetGestureOffset(twitch.g) < SHEET_FLICK_MIN_DISTANCE_PX)
  assert.equal(releaseSheetGesture(twitch.g, 600, twitch.t), 'snap-back')
})

test('下甩之后又往回推再松手：速度向上，不算下甩', () => {
  const { g, t } = drag('grip', [20, 60, 90, 70, 50])
  assert.ok(releaseVelocity(g.kind === 'dragging' ? g.samples : [], t) < 0)
  assert.equal(releaseSheetGesture(g, 600, t), 'snap-back')
})

test('速度只看松手前 100 ms：先快后停，松手时不算下甩', () => {
  const fast = drag('grip', [30, 60, 90]) // 快速拖到 90
  let g = fast.g
  let t = fast.t
  for (let i = 0; i < 10; i++) {
    t += 16
    g = moveSheetGesture(g, { x: 0, y: 90, t }) // 停住 160 ms
  }
  assert.equal(releaseVelocity(g.kind === 'dragging' ? g.samples : [], t), 0)
  assert.equal(releaseSheetGesture(g, 600, t), 'snap-back')
})

test('内容区已经滚下去：再怎么往下拉都不拖抽屉，让给原生滚动', () => {
  const { g, t } = drag('content', [20, 80, 200, 400], { scrollTop: 1 })
  assert.equal(g.kind, 'ignored')
  assert.equal(sheetGestureOffset(g), 0)
  assert.equal(releaseSheetGesture(g, 600, t), 'none')
})

test('内容区在顶、第一下往上：是滚内容，之后再往下拉也不拖抽屉', () => {
  const { g, t } = drag('content', [-20, -40, 0, 100, 300])
  assert.equal(g.kind, 'ignored')
  assert.equal(releaseSheetGesture(g, 600, t), 'none')
})

test('内容区在顶、第一下明确往下：拖抽屉，超过阈值松手关闭', () => {
  const { g, t } = drag('content', [20, 80, 140])
  assert.equal(g.kind, 'dragging')
  assert.equal(sheetGestureOffset(g), 140)
  assert.equal(releaseSheetGesture(g, 600, t + 200), 'close')
})

test('横划（横向位移大于竖向）：不拖抽屉', () => {
  let g = startSheetGesture('grip', { x: 0, y: 0, t: 0 })
  g = moveSheetGesture(g, { x: 30, y: 10, t: 16 })
  assert.equal(g.kind, 'ignored')
  g = moveSheetGesture(g, { x: 30, y: 200, t: 32 })
  assert.equal(g.kind, 'ignored', '认定横划之后不再改判')
})
