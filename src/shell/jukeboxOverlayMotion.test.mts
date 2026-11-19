// 148：点唱机浮层的三个纯函数（拖动橡皮筋、跑马灯时间线、背景换曲滑动）。期望值手算自官方源码（`pinned-b11b274d`）：
//   · `NowPlayingOverlay.cs:501-523`（DragContainer）、`MarqueeContainer.cs`、`NowPlayingOverlay.cs:380-399` 与 `:460-499`。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BACKGROUND_SLIDE_MS, MARQUEE_OVERFLOW_SPACING, MARQUEE_PIXELS_PER_SECOND, PLAYER_WIDTH, RUBBER_BAND_RECOVER_MS, backgroundSlide, marqueeTimeline, rubberBand } from './jukeboxOverlayMotion.ts'

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

test('rubberBand：位移向量的长度 L 缩成 L^0.7，方向不变（官方 `change *= L^0.7 / L`）', () => {
  // (30, 40)：L = 50，50^0.7 = 15.4811…
  const out = rubberBand(30, 40)
  const target = Math.pow(50, 0.7)
  assert.ok(close(Math.hypot(out.x, out.y), target), `长度 ${Math.hypot(out.x, out.y)} ≈ ${target}`)
  assert.ok(close(out.x / out.y, 30 / 40), '方向不变')
  assert.ok(out.x > 0 && out.y > 0)
  // 反方向对称
  const neg = rubberBand(-30, -40)
  assert.ok(close(neg.x, -out.x) && close(neg.y, -out.y))
  // 单轴
  assert.ok(close(rubberBand(0, 100).y, Math.pow(100, 0.7)))
})

test('rubberBand：零位移回 (0, 0)（官方 `change.Length <= 0 ? 0`），长度小于 1 时被放大不是缩小——与官方公式一致，不另设保护', () => {
  assert.deepEqual(rubberBand(0, 0), { x: 0, y: 0 })
  const tiny = rubberBand(0.5, 0)
  assert.ok(close(tiny.x, Math.pow(0.5, 0.7)))
})

test('rubberBand：回位参数 800 ms（OutElastic）', () => {
  assert.equal(RUBBER_BAND_RECOVER_MS, 800)
})

test('marqueeTimeline：内容比容器宽且允许滚动时给出一圈：位移 = 内容宽 + 15，移动时长 = 位移 / 50 px/s，每圈先停 InitialMoveDelay', () => {
  const tl = marqueeTimeline({ contentWidth: 485, containerWidth: 370, allowScrolling: true, initialDelayMs: 1000 })
  assert.ok(tl)
  // targetX = 485 + 15 = 500，时长 = 500 × 1000 / 50 = 10000 ms
  assert.equal(tl.travelPx, 500)
  assert.equal(tl.moveMs, 10000)
  assert.equal(tl.delayMs, 1000)
  assert.equal(tl.cycleMs, 11000, '官方 `MoveToX(0).Delay(d).MoveToX(-target, t).Loop()`：每一圈都含这段停留')
})

test('marqueeTimeline：列表行 InitialMoveDelay = 0，一圈 = 移动时长', () => {
  const tl = marqueeTimeline({ contentWidth: 135, containerWidth: 100, allowScrolling: true, initialDelayMs: 0 })
  assert.ok(tl)
  assert.equal(tl.travelPx, 150)
  assert.equal(tl.moveMs, 3000)
  assert.equal(tl.cycleMs, 3000)
})

test('marqueeTimeline：不溢出、禁止滚动、恰好等宽都不滚（返回 null）', () => {
  assert.equal(marqueeTimeline({ contentWidth: 300, containerWidth: 370, allowScrolling: true, initialDelayMs: 1000 }), null)
  assert.equal(marqueeTimeline({ contentWidth: 485, containerWidth: 370, allowScrolling: false, initialDelayMs: 1000 }), null)
  assert.equal(marqueeTimeline({ contentWidth: 370, containerWidth: 370, allowScrolling: true, initialDelayMs: 1000 }), null, '官方 `overflowWidth > 0` 才滚')
})

test('marqueeTimeline：长度单位乘 `unitPx`（外层缩放 s1 下，间距与速度都是官方单位）', () => {
  const tl = marqueeTimeline({ contentWidth: 485 * 2, containerWidth: 100, allowScrolling: true, initialDelayMs: 1000, unitPx: 2 })
  assert.ok(tl)
  assert.equal(tl.travelPx, 970 + 30)
  assert.equal(tl.moveMs, 10000, '位移与速度同乘 2，时长不变')
})

test('marqueeTimeline：`overflowSpacing` 换间距（252：选歌页标题楔形 OverflowSpacing = 50，`BeatmapTitleWedge.cs:57-59`）；不传仍是 15', () => {
  const wedge = marqueeTimeline({ contentWidth: 600, containerWidth: 300, allowScrolling: true, initialDelayMs: 1000, overflowSpacing: 50 })!
  assert.equal(wedge.travelPx, 650)
  assert.equal(wedge.moveMs, (650 * 1000) / MARQUEE_PIXELS_PER_SECOND)
  assert.equal(wedge.cycleMs, 1000 + wedge.moveMs)
  assert.equal(marqueeTimeline({ contentWidth: 600, containerWidth: 300, allowScrolling: true, initialDelayMs: 1000 })!.travelPx, 600 + MARQUEE_OVERFLOW_SPACING)
})

test('marqueeTimeline：常量与官方一致', () => {
  assert.equal(MARQUEE_PIXELS_PER_SECOND, 50) // `MarqueeContainer.cs:60` pixels_per_second
  assert.equal(MARQUEE_OVERFLOW_SPACING, 15) // `MarqueeContainer.cs:50` OverflowSpacing
})

test('backgroundSlide：Next——新背景从 +400 滑到 0，旧的从 0 滑到 −400；Prev 反向；None 不滑（直接换）；500 ms OutCubic', () => {
  assert.equal(PLAYER_WIDTH, 400)
  assert.equal(BACKGROUND_SLIDE_MS, 500)
  assert.deepEqual(backgroundSlide('next'), { incoming: { from: 400, to: 0 }, outgoing: { from: 0, to: -400 } })
  assert.deepEqual(backgroundSlide('prev'), { incoming: { from: -400, to: 0 }, outgoing: { from: 0, to: 400 } })
  assert.equal(backgroundSlide('none'), null)
})
