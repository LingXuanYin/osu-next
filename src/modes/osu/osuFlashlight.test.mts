// 22h-2 单测：osu! FL 的跟随与滑条变暗（官方 `OsuModFlashlight.cs:68-83`，`pinned-b11b274d`）。
// 跟随：`pos += (dest − pos)·Out(min(|dt|, delay)/delay)`，`Out(x) = x(2 − x)`。手算：dt = delay/2 → x = 0.5 → 0.75。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OSU_FLASHLIGHT_TRACKING_DIM, OSU_PLAYFIELD_CENTRE, OsuFlashlightFollower, osuFlashlightSliderDim } from './osuFlashlight.ts'

test('滑条变暗：Time ≥ StartTime 且正在跟踪才是 0.8，其余 0', () => {
  assert.equal(osuFlashlightSliderDim(1000, 1000, true), 0.8)
  assert.equal(osuFlashlightSliderDim(999, 1000, true), 0)
  assert.equal(osuFlashlightSliderDim(1500, 1000, false), 0)
  assert.equal(OSU_FLASHLIGHT_TRACKING_DIM, 0.8)
})

test('跟随：没有任何光标样本时停在 playfield 中心 (256, 192)', () => {
  const f = new OsuFlashlightFollower()
  f.step(null, null, 16, 120)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 256, y: 192 })
  assert.deepEqual({ x: OSU_PLAYFIELD_CENTRE.x, y: OSU_PLAYFIELD_CENTRE.y }, { x: 256, y: 192 })
})

test('跟随：第一个样本直接落在目标上（官方初值 (0,0) 在本仓取光标）', () => {
  const f = new OsuFlashlightFollower()
  f.step(100, 50, 16, 120)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 100, y: 50 })
})

test('跟随：dt = delay/2 → 走 75%；dt ≥ delay → 到位；dt 取绝对值', () => {
  const f = new OsuFlashlightFollower()
  f.step(0, 0, 16, 120)
  f.step(100, 40, 60, 120) // x = 0.5 → 0.75
  assert.equal(f.x, 75)
  assert.equal(f.y, 30)
  f.step(200, 0, 120, 120) // x = 1 → 全到位
  assert.deepEqual({ x: f.x, y: f.y }, { x: 200, y: 0 })
  f.step(0, 0, 1000, 120) // dt 超过 delay 被钳在 delay
  assert.deepEqual({ x: f.x, y: f.y }, { x: 0, y: 0 })
  f.step(100, 0, -60, 120) // |−60| = 60
  assert.equal(f.x, 75)
})

test('跟随：delay 越大走得越慢（delay 240、dt 120 → x = 0.5 → 0.75）', () => {
  const f = new OsuFlashlightFollower()
  f.step(0, 0, 16, 240)
  f.step(80, 0, 120, 240)
  assert.equal(f.x, 60)
})

test('跟随：中途没有样本（null）时位置不动', () => {
  const f = new OsuFlashlightFollower()
  f.step(10, 20, 16, 120)
  f.step(null, null, 16, 120)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 10, y: 20 })
})
