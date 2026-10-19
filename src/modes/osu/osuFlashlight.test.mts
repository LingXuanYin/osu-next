// 22h-2 单测：osu! FL 的跟随与滑条变暗（官方 `OsuModFlashlight.cs:68-83`，`pinned-b11b274d`）。
// 跟随：`pos += (dest − pos)·Out(min(|dt|, delay)/delay)`，`Out(x) = x(2 − x)`。手算：dt = delay/2 → x = 0.5 → 0.75。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OSU_FLASHLIGHT_INITIAL_CENTRE_CANVAS,
  OSU_FLASHLIGHT_TRACKING_DIM,
  OsuFlashlightDimPicker,
  OsuFlashlightFollower,
  osuFlashlightCentreCanvas,
  osuFlashlightElapsedFrameMs,
  osuFlashlightSliderDim,
} from './osuFlashlight.ts'

test('滑条变暗：Time ≥ StartTime 且正在跟踪才是 0.8，其余 0', () => {
  assert.equal(osuFlashlightSliderDim(1000, 1000, true), 0.8)
  assert.equal(osuFlashlightSliderDim(999, 1000, true), 0)
  assert.equal(osuFlashlightSliderDim(1500, 1000, false), 0)
  assert.equal(OSU_FLASHLIGHT_TRACKING_DIM, 0.8)
})

// 22h-4 回源改正（原值 → 新值）：没有光标样本时的洞心，playfield 中心 (256, 192) osu!pixel → 覆盖层左上角 (0, 0) 画布像素。
// 依据：官方 `Flashlight.flashlightPosition` 字段初值 `Vector2.Zero`（`ModFlashlight.cs:184`），`OsuFlashlight` 构造函数只设尺寸与平滑度
// （`OsuModFlashlight.cs:59-66`），位置要等第一次 `OnMouseMove`（`:74-83`）才赋值；FL 填满覆盖层，父变换无平移无缩放（`:93-102`），(0,0) 即左上角。
test('跟随：没有任何光标样本时 hasPosition 为假，洞心用官方初值（覆盖层左上角 (0,0)，画布像素）', () => {
  const f = new OsuFlashlightFollower()
  assert.equal(f.hasPosition, false)
  f.step(null, null, 16, 120, 0, 0)
  f.step(null, null, 16, 120, 0, 0)
  assert.equal(f.hasPosition, false, '一直没有样本，仍然没有位置')
  assert.deepEqual({ x: OSU_FLASHLIGHT_INITIAL_CENTRE_CANVAS.x, y: OSU_FLASHLIGHT_INITIAL_CENTRE_CANVAS.y }, { x: 0, y: 0 })
})

test('洞心：没有位置时 = 官方初值 (0,0)，不经过 toCanvas；有位置时 = toCanvas(跟随状态)', () => {
  const calls: Array<[number, number]> = []
  const toCanvas = (x: number, y: number) => {
    calls.push([x, y])
    return { x: 10 + 2 * x, y: 20 + 3 * y } // 手选的仿射：与恒等、与 (0,0) 都不会撞
  }
  const f = new OsuFlashlightFollower()
  assert.deepEqual(osuFlashlightCentreCanvas(f, toCanvas), { x: 0, y: 0 })
  assert.equal(calls.length, 0, '没有位置时不应换算（换算会把 (0,0) osu!pixel 变成画布上别的点）')
  f.step(100, 50, 120, 120, 0, 0) // dt = delay：Out(1) = 1，第一步恰好走到目标，洞心 = 目标
  assert.deepEqual(osuFlashlightCentreCanvas(f, toCanvas), { x: 210, y: 170 }) // 10 + 2·100、20 + 3·50
  assert.deepEqual(calls, [[100, 50]])
})

test('跟随：收到第一个样本之后 hasPosition 为真，之后中途缺样本也不回到初值', () => {
  const f = new OsuFlashlightFollower()
  f.step(100, 50, 120, 120, 0, 0)
  assert.equal(f.hasPosition, true)
  f.step(null, null, 16, 120, 0, 0)
  assert.equal(f.hasPosition, true)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 100, y: 50 })
})

// 22h-4 第一段审查：官方对每个样本都做同一个公式，第一次也一样，从初值 (0,0)（覆盖层左上角）起步（`OsuModFlashlight.cs:74-83`，没有首样本落位的分支）。
// 手算：起点 (−50, −30)（渲染器给的 (0,0) 画布像素的 osu!pixel 位置），目标 (100, 50)，delay 120，dt 30 → x = 0.25 → Out = 0.25·1.75 = 0.4375；
//   x = −50 + 150·0.4375 = 15.625；y = −30 + 80·0.4375 = 5。
test('跟随：第一个样本从起点按同一个公式走第一步（不直接落在目标上）', () => {
  const f = new OsuFlashlightFollower()
  f.step(100, 50, 30, 120, -50, -30)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 15.625, y: 5 })
  assert.equal(f.hasPosition, true)
  assert.notDeepEqual({ x: f.x, y: f.y }, { x: 100, y: 50 }, '第一步不能落在目标上')
})

test('跟随：第一步与后续各步是同一个公式（dt = delay/2 → 走 75%，第一步和第二步各走一次）', () => {
  const f = new OsuFlashlightFollower()
  f.step(100, 0, 60, 120, 0, 0) // 第一步：0 → 75
  assert.equal(f.x, 75)
  f.step(100, 0, 60, 120, 0, 0) // 第二步：75 → 75 + 25·0.75 = 93.75
  assert.equal(f.x, 93.75)
})

test('跟随：起点只在第一个样本那一帧用；之后传什么起点都不影响', () => {
  const f = new OsuFlashlightFollower()
  f.step(null, null, 30, 120, -50, -30) // 没有样本：不落位，起点也不生效
  assert.equal(f.hasPosition, false)
  f.step(100, 50, 30, 120, -50, -30)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 15.625, y: 5 })
  f.step(100, 50, 0, 120, 9999, 9999) // 起点被忽略；dt = 0 → 位置不变
  assert.deepEqual({ x: f.x, y: f.y }, { x: 15.625, y: 5 })
})

test('跟随：第一个样本那一帧 dt = 0（第一帧、暂停）→ 停在起点，洞心还在左上角附近，下一帧才开始走', () => {
  const f = new OsuFlashlightFollower()
  f.step(100, 50, 0, 120, -50, -30)
  assert.deepEqual({ x: f.x, y: f.y }, { x: -50, y: -30 })
  assert.equal(f.hasPosition, true)
  f.step(100, 50, 30, 120, 0, 0)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 15.625, y: 5 })
})

test('跟随：dt = delay/2 → 走 75%；dt ≥ delay → 到位；dt 取绝对值', () => {
  const f = new OsuFlashlightFollower()
  f.step(0, 0, 0, 120, 0, 0) // 第一个样本落在起点 (0,0)，dt = 0 → 位置不动
  f.step(100, 40, 60, 120, 0, 0) // x = 0.5 → 0.75
  assert.equal(f.x, 75)
  assert.equal(f.y, 30)
  f.step(200, 0, 120, 120, 0, 0) // x = 1 → 全到位
  assert.deepEqual({ x: f.x, y: f.y }, { x: 200, y: 0 })
  f.step(0, 0, 1000, 120, 0, 0) // dt 超过 delay 被钳在 delay
  assert.deepEqual({ x: f.x, y: f.y }, { x: 0, y: 0 })
  f.step(100, 0, -60, 120, 0, 0) // |−60| = 60
  assert.equal(f.x, 75)
})

test('跟随：delay 越大走得越慢（delay 240、dt 120 → x = 0.5 → 0.75）', () => {
  const f = new OsuFlashlightFollower()
  f.step(0, 0, 0, 240, 0, 0)
  f.step(80, 0, 120, 240, 0, 0)
  assert.equal(f.x, 60)
})

test('跟随：中途没有样本（null）时位置不动', () => {
  const f = new OsuFlashlightFollower()
  f.step(10, 20, 120, 120, 0, 0)
  f.step(null, null, 16, 120, 0, 0)
  assert.deepEqual({ x: f.x, y: f.y }, { x: 10, y: 20 })
})

// ---- 22h-4 回源改正：多条滑条同时存活时，谁决定 FL 的 dim ----
// 原值：按 `sliderStates` 顺序、最后一条存活滑条的值覆盖前面（即开始最晚的那条）。新值：开始最早的那条。
// 依据（逐层）：每条 DrawableSlider 的 OnUpdate 写一次 FlashlightDim（`OsuModFlashlight.cs:51-52,68-72`，`Drawable.cs:495-496` 在 Update 之后触发）；
// HitObjectContainer.Compare 把开始更晚的物件排在前面（`HitObjectContainer.cs:185`）；框架正序 update 存活子节点（`CompositeDrawable.cs:935-937`），
// 所以最后写入的是开始最早的存活滑条。
// 期望值都是手排的：下面每个用例的"应当胜出的滑条"写在注释里。
test('dim 归属：开始最早的存活滑条胜出（早的在跟踪、晚的还没开始 → 0.8；这是旧实现会给 0 的场景）', () => {
  const p = new OsuFlashlightDimPicker()
  p.reset()
  p.offer(1000, 0.8) // 早：已开始且在跟踪
  p.offer(1900, 0) // 晚：还在接近，尚未开始
  assert.equal(p.current, 0.8)
  assert.equal(p.currentSourceMs, 1000)
})

test('dim 归属：早的没在跟踪、晚的在跟踪 → 0（早的说了算，晚的被覆盖）', () => {
  const p = new OsuFlashlightDimPicker()
  p.reset()
  p.offer(1000, 0)
  p.offer(1500, 0.8)
  assert.equal(p.current, 0)
  assert.equal(p.currentSourceMs, 1000)
})

test('dim 归属：与上报顺序无关（先报晚的再报早的，结果相同）', () => {
  const a = new OsuFlashlightDimPicker()
  a.reset()
  a.offer(1500, 0)
  a.offer(1000, 0.8)
  assert.equal(a.current, 0.8)
  const b = new OsuFlashlightDimPicker()
  b.reset()
  b.offer(1000, 0)
  b.offer(1500, 0.8)
  assert.equal(b.current, 0)
})

test('dim 归属：开始时刻相同，先报的那条赢（官方 CompareReverseChildID：先加入的排在后面、最后 update）', () => {
  const p = new OsuFlashlightDimPicker()
  p.reset()
  p.offer(1000, 0.8)
  p.offer(1000, 0)
  assert.equal(p.current, 0.8)
  const q = new OsuFlashlightDimPicker()
  q.reset()
  q.offer(1000, 0)
  q.offer(1000, 0.8)
  assert.equal(q.current, 0)
})

test('dim 归属：三条存活，中间那条决定不了；没有存活滑条时为 0、来源为 null；reset 清零', () => {
  const p = new OsuFlashlightDimPicker()
  p.reset()
  assert.equal(p.current, 0)
  assert.equal(p.currentSourceMs, null)
  p.offer(2000, 0.8)
  p.offer(1000, 0)
  p.offer(1500, 0.8)
  assert.equal(p.current, 0)
  assert.equal(p.currentSourceMs, 1000)
  p.reset()
  assert.equal(p.current, 0)
  assert.equal(p.currentSourceMs, null)
  p.offer(3000, 0.8)
  assert.equal(p.current, 0.8, 'reset 之后不残留上一帧的来源')
})

// ---- 22h-4 第一段审查：帧间增量取游玩时间（`FrameStabilityContainer.cs:104,134-139,195-205`），不取墙钟 ----
test('帧间增量：第一帧没有上一帧 → 0；之后是游玩时间之差', () => {
  assert.equal(osuFlashlightElapsedFrameMs(null, 5000), 0)
  assert.equal(osuFlashlightElapsedFrameMs(5000, 5016), 16)
  assert.equal(osuFlashlightElapsedFrameMs(5016, 5050), 34)
})

test('帧间增量：游玩时间不前进（暂停）→ 0；回退为负（跟随步进取绝对值）', () => {
  assert.equal(osuFlashlightElapsedFrameMs(5000, 5000), 0)
  assert.equal(osuFlashlightElapsedFrameMs(5000, 4940), -60)
})

test('帧间增量：倍速下随游玩时间缩放（同样的墙钟 20 ms，1.5 倍速的游玩时间走 30 ms）', () => {
  assert.equal(osuFlashlightElapsedFrameMs(1000, 1020), 20)
  assert.equal(osuFlashlightElapsedFrameMs(1000, 1030), 30) // 1.5× 的一帧
  // 同一个目标下，1.5× 的一帧比 1× 的一帧走得更远：0.25 → 0.4375，对 20/120 = 1/6 → (1/6)(11/6) = 11/36
  const a = new OsuFlashlightFollower()
  a.step(0, 0, 0, 120, 0, 0)
  a.step(100, 0, osuFlashlightElapsedFrameMs(1000, 1020), 120, 0, 0)
  const b = new OsuFlashlightFollower()
  b.step(0, 0, 0, 120, 0, 0)
  b.step(100, 0, osuFlashlightElapsedFrameMs(1000, 1030), 120, 0, 0)
  assert.ok(Math.abs(a.x - (100 * 11) / 36) < 1e-9, `1x：${a.x}`)
  assert.equal(b.x, 43.75)
  assert.ok(b.x > a.x)
})

test('暂停：游玩时间不前进的若干帧里，光标目标怎么变洞心都不动；恢复后从原地继续走', () => {
  const f = new OsuFlashlightFollower()
  let last: number | null = null
  const frame = (trackMs: number, dx: number, dy: number) => {
    const dt = osuFlashlightElapsedFrameMs(last, trackMs)
    last = trackMs
    f.step(dx, dy, dt, 120, 0, 0)
  }
  frame(1000, 0, 0) // 第一帧：dt = 0，落在起点
  frame(1030, 100, 0) // 走了 dt 30：0 → 43.75
  assert.equal(f.x, 43.75)
  const frozen = { x: f.x, y: f.y }
  for (let i = 0; i < 40; i++) frame(1030, 100 + i, 50) // 暂停：游玩时间不前进（墙钟走了多久都一样）；目标也在变
  assert.deepEqual({ x: f.x, y: f.y }, frozen, '暂停期间洞心必须不动')
  frame(1060, 100, 0) // 恢复：游玩时间继续前进 30 → 从原地继续走
  assert.equal(f.x, 43.75 + (100 - 43.75) * 0.4375)
  assert.ok(f.x > frozen.x)
})
