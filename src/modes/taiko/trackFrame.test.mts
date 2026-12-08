// #159：taiko 轨道的横 / 纵变换（`trackFrame.ts`）。
//
// 期望值纪律：横向的布局量由本文件手写的官方公式算（`TaikoPlayfieldAdjustmentContainer.cs:36-90`，同 `taikoRendererTestKit.mts`），
// 纵向的量按 #159 的新增规则手算（轨道空间 = 把屏幕顺时针放倒的横向画布；车道居中；有触屏鼓区时不画输入鼓面，判定线离鼓区 76 单位）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeTaikoTrackFrame, resolveTaikoTrackDirection, screenVectorToTrack, trackPointToScreen } from './trackFrame.ts'

const close = (a: number, b: number, msg: string, tol = 1e-9): void => assert.ok(Math.abs(a - b) < tol, `${msg}：${a} ≠ ${b}`)

function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}
function officialTimeRangeMs(width: number, height: number): number {
  const aspect = Math.min(16 / 9, Math.max(5 / 4, width / height))
  return ((aspect * 480 - 160) / 100) * 1000 / Math.fround(1.4)
}

test('方向：自动 = 竖屏纵向、横屏横向；总是 / 从不不看方向', () => {
  assert.equal(resolveTaikoTrackDirection('auto', 'portrait'), 'vertical')
  assert.equal(resolveTaikoTrackDirection('auto', 'landscape'), 'horizontal')
  assert.equal(resolveTaikoTrackDirection('always', 'landscape'), 'vertical')
  assert.equal(resolveTaikoTrackDirection('always', 'portrait'), 'vertical')
  assert.equal(resolveTaikoTrackDirection('never', 'portrait'), 'horizontal')
  assert.equal(resolveTaikoTrackDirection('never', 'landscape'), 'horizontal')
})

test('横向：恒等变换，布局与官方公式逐项相同（桌面不变）', () => {
  for (const [w, h] of [[1280, 720], [1920, 1080], [844, 390], [1024, 768]] as const) {
    const f = computeTaikoTrackFrame(w, h, 'horizontal', { bottomReservePx: 0 })
    assert.equal(f.direction, 'horizontal')
    assert.equal(f.rotation, 0)
    assert.equal(f.uprightRotation, 0)
    assert.deepEqual([f.originX, f.originY], [0, 0])
    assert.deepEqual([f.trackWidth, f.trackHeight], [w, h])
    assert.equal(f.inputDrum, true)
    close(f.layout.barHeight, officialBarHeight(w, h), `${w}×${h} barHeight`)
    close(f.layout.barTop, (h * 135) / 480, `${w}×${h} barTop`)
    close(f.layout.hitTargetX, (officialBarHeight(w, h) * 256) / 200, `${w}×${h} hitTargetX`)
    close(f.layout.drumWidth, officialBarHeight(w, h) * 0.9, `${w}×${h} drumWidth`)
    close(f.layout.timeRangeMs, officialTimeRangeMs(w, h), `${w}×${h} timeRange`)
    const p = trackPointToScreen(f, 123.5, 45.25)
    assert.deepEqual([p.x, p.y], [123.5, 45.25])
    const v = screenVectorToTrack(f, 3, -7)
    assert.deepEqual([v.x, v.y], [3, -7])
  }
})

test('横向：底部预留被忽略（横屏触屏下鼓区照官方叠在轨道下方，不挪轨道）', () => {
  const a = computeTaikoTrackFrame(844, 390, 'horizontal', { bottomReservePx: 0 })
  const b = computeTaikoTrackFrame(844, 390, 'horizontal', { bottomReservePx: 180 })
  assert.deepEqual(b, a)
})

test('纵向（无鼓区）：轨道空间 = 屏幕高 × 屏幕宽；沿轨道的 x 增大 = 屏幕上往上；车道在屏幕水平居中；判定线照官方 256 单位、离屏幕底边', () => {
  const W = 390
  const H = 844
  const f = computeTaikoTrackFrame(W, H, 'vertical', { bottomReservePx: 0 })
  assert.equal(f.direction, 'vertical')
  assert.deepEqual([f.trackWidth, f.trackHeight], [H, W])
  close(f.rotation, -Math.PI / 2, 'rotation')
  close(f.uprightRotation, Math.PI / 2, 'upright')
  assert.equal(f.inputDrum, true)
  const barHeight = officialBarHeight(H, W)
  close(f.layout.barHeight, barHeight, 'barHeight 照官方公式（轨道空间的宽高比）')
  close(f.layout.barTop, (W - barHeight) / 2, 'barTop 居中')
  close(f.layout.hitTargetX, (barHeight * 256) / 200, 'hitTargetX')
  close(f.layout.drumWidth, barHeight * 0.9, 'drumWidth')
  close(f.layout.timeRangeMs, officialTimeRangeMs(H, W), 'timeRange')

  // 判定线中心落在屏幕上：x = 屏幕水平中线，y = 屏幕底边往上 hitTargetX。
  const hit = trackPointToScreen(f, f.layout.hitTargetX, f.layout.barTop + f.layout.barHeight / 2)
  close(hit.x, W / 2, '判定圈水平居中')
  close(hit.y, H - f.layout.hitTargetX, '判定圈离底边 hitTargetX')
  // 轨道远端（x = trackWidth）在屏幕顶边。
  close(trackPointToScreen(f, f.trackWidth, 0).y, 0, '轨道远端在屏幕顶边')
  // 时间更早的音符 x 更大 ⇒ 屏幕 y 更小（在上面）；随时间推进 x 变小 ⇒ y 增大（往下落）。
  const far = trackPointToScreen(f, 500, 200)
  const near = trackPointToScreen(f, 300, 200)
  assert.ok(near.y > far.y, `x 变小（时间推进）时屏幕 y 应增大：${near.y} vs ${far.y}`)
  close(near.x, far.x, '沿轨道移动不改屏幕 x')
  // 横跨轨道的 y（轨道空间）= 屏幕 x：车道上缘在左、下缘在右。
  close(trackPointToScreen(f, 0, f.layout.barTop).x, f.layout.barTop, '车道上缘 → 屏幕左缘')
})

test('纵向（有触屏鼓区）：轨道从鼓区顶边起算；不画输入鼓面；判定线离鼓区 76 单位；timeRange 按鼓区以上的轨道空间', () => {
  const W = 390
  const H = 844
  const reserve = 190
  const f = computeTaikoTrackFrame(W, H, 'vertical', { bottomReservePx: reserve })
  const along = H - reserve
  assert.deepEqual([f.trackWidth, f.trackHeight], [along, W])
  assert.equal(f.inputDrum, false)
  const barHeight = officialBarHeight(along, W)
  close(f.layout.barHeight, barHeight, 'barHeight')
  close(f.layout.drumWidth, 0, '没有输入鼓面区域')
  close(f.layout.hitTargetX, (barHeight * 76) / 200, 'hitTargetX = 76 单位')
  close(f.layout.timeRangeMs, officialTimeRangeMs(along, W), 'timeRange')
  close(f.originY, along, '轨道空间原点 = 鼓区顶边')
  const hit = trackPointToScreen(f, f.layout.hitTargetX, f.layout.barTop + f.layout.barHeight / 2)
  close(hit.y, along - f.layout.hitTargetX, '判定圈在鼓区上方')
  // 大音符（直径 0.475/0.65 × barHeight）停在判定圈时下缘不进鼓区。
  const strongRadius = ((0.475 / 0.65) * barHeight) / 2
  assert.ok(hit.y + strongRadius <= along + 1e-9, `大音符下缘 ${hit.y + strongRadius} 不应越过鼓区顶边 ${along}`)
})

test('纵向：屏幕向量 → 轨道向量（让飘字、失败掉落在屏幕上往下）与点变换互逆', () => {
  const f = computeTaikoTrackFrame(412, 915, 'vertical', { bottomReservePx: 0 })
  const down = screenVectorToTrack(f, 0, 10)
  const a = trackPointToScreen(f, 200, 100)
  const b = trackPointToScreen(f, 200 + down.x, 100 + down.y)
  close(b.x - a.x, 0, '屏幕 dx')
  close(b.y - a.y, 10, '屏幕 dy')
  const right = screenVectorToTrack(f, 6, 0)
  const c = trackPointToScreen(f, 200 + right.x, 100 + right.y)
  close(c.x - a.x, 6, '屏幕 dx（向右）')
  close(c.y - a.y, 0, '屏幕 dy（向右）')
})

test('退化尺寸不出 NaN：预留大于屏幕高时轨道长度夹到 1', () => {
  const f = computeTaikoTrackFrame(300, 200, 'vertical', { bottomReservePx: 500 })
  assert.equal(f.trackWidth, 1)
  for (const v of [f.layout.barHeight, f.layout.barTop, f.layout.hitTargetX, f.layout.timeRangeMs]) assert.ok(Number.isFinite(v))
})
