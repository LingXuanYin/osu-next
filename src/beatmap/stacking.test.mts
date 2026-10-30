// 移植/构造自 ppy/osu 官方测试 osu.Game.Rulesets.Osu.Tests/StackingTest.cs。对照实现是
// osu.Game.Rulesets.Osu.Beatmaps.OsuBeatmapProcessor 的两个方法，按谱面格式版本分路（stacking.ts 的 computeStacking）：
// - format version >= 6 → `applyStacking`（官方 :69-222）。本文件前半的用例对照它。
//   逐条核对官方源码（`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs`）后的结论：
//   pass 1（扩宽 endIndex 的分块预处理）在“一次性整谱处理”下就是官方代码里 `endIndex ==
//   hitObjects.Count - 1` 时的空转分支，跳过它不影响结果，和 stacking.ts 头注释一致；
//   pass 2 的两个分支（HitCircle 用 `(int)startTime - (int)endTime > threshold` 截断比较，
//   Slider 用未截断的 `startTime - startTime` 比较）、slider 尾部命中圆圈的负向偏移公式
//   （`offset = objectI.height - objectN.height + 1`，对 n+1..i 里贴着 slider 端点的物件减 offset）、
//   以及 objectI 随链条替换继续向前扫描，与官方 pass 2 对应。
// - format version < 6 → `applyStackingOld`（官方 :224-269）。08d 之前本仓没有这条分支；文件末尾的用例与
//   src/difficulty/osu/fixtures/ow-old-stack-v{5,6}.osu 的 oracle 对照它。
// 两者共用 `calculateStackThreshold`（官方 :280）。官方是逐个外层 i 现算，stacking.ts 挪到外层循环外面算一次；
// 这在本仓库是等价简化，因为 AR 是谱面级单值、不存在逐物件不同的 AR（也没有逐物件 TimePreempt 覆盖），两种写法数值恒等。
//
// TestStackingEdgeCaseTwo 不可照抄（详见下方该用例的注释），改用等价场景验证同一段代码。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from './parser.ts'
import { computeStacking } from './stacking.ts'

function stack(osuText: string) {
  const beatmap = parseBeatmap(osuText, { onWarning: () => {} })
  return computeStacking(beatmap)
}

test('TestStackingEdgeCaseOne：5 个同起点滑条相距 200ms（超过阈值）不应互相堆叠，末尾远处的圆圈不干扰', () => {
  // 逐字照抄官方 osu.Game.Rulesets.Osu.Tests/StackingTest.cs 的 TestStackingEdgeCaseOne——这份夹具
  // 全部是手写合成数据（时间、坐标、控制点都是构造出来的，不指向任何真实社区谱面），随 ppy/osu 源码
  // MIT 授权，可以直接照抄。
  //
  // AR=9.2 → preempt=1200-150*4.2=570ms，StackLeniency=0.2 → threshold=floor(570)*0.2=114ms。
  // 5 个滑条起点都在 (311,185)，彼此间隔 200ms（> 114ms 阈值），滑条本身因为极高 SV（相邻绿线
  // beatLength 在 -750~-800 之间）而持续时间极短，所以滑条尾部时间也远够不到下一个滑条的阈值窗口。
  // 末尾的圆圈（同位置，但晚了 21600ms）只是用来让反向扫描的外层循环真正跑起来，不应该也不会跟任何
  // 滑条产生堆叠。
  const beatmap = `osu file format v14

[General]
StackLeniency: 0.2

[Difficulty]
ApproachRate:9.2
SliderMultiplier:1
SliderTickRate:0.5

[TimingPoints]
217871,6400,4,2,1,20,1,0
217871,-800,4,2,1,20,0,0
218071,-787.5,4,2,1,20,0,0
218271,-775,4,2,1,20,0,0
218471,-762.5,4,2,1,20,0,0
218671,-750,4,2,1,20,0,0
240271,-10,4,2,0,5,0,0

[HitObjects]
311,185,217871,6,0,L|318:158,1,25
311,185,218071,2,0,L|335:170,1,25
311,185,218271,2,0,L|338:192,1,25
311,185,218471,2,0,L|325:209,1,25
311,185,218671,2,0,L|304:212,1,25
311,185,240271,5,0,0:0:0:0:
`
  const stacked = stack(beatmap)
  assert.equal(stacked.length, 6)
  // 官方断言只检查除最后一个物件外的所有物件（"The last hitobject triggers the stacking"）。
  for (let i = 0; i < stacked.length - 1; i++) {
    assert.equal(stacked[i].stackHeight, 0, `object ${i} 不应堆叠`)
  }
})

test('TestStackingEdgeCaseTwo 等价用例：反向扫描在阈值边界（差 1ms）两侧各自独立判定', () => {
  // 官方 TestStackingEdgeCaseTwo 的三行物件数据"extracted from
  // https://osu.ppy.sh/beatmapsets/365006#osu/801165"——是真实社区谱面的坐标/时间，即便嵌在 MIT
  // 源码里也不可提交本仓（CLAUDE.md《素材版权边界》同一条原则：照搬内容本身，而不是文件，才是边界）。
  //
  // 手推官方那 3 个物件（AR=9.3, StackLeniency=0.2, 三个圆圈同位置，时间间隔 111ms 与 112ms）时发现
  // 结果对不上"threshold=111ms"的天真双精度计算：112>111 该断、111>111 不该断，理应是"只有第一对
  // 不堆叠、第二对堆叠"，但官方断言是"两个都不堆叠"。根源是 C# `BeatmapDifficulty.ApproachRate` 存成
  // 32 位 float：AR=9.3 实际存成 9.300000190734863，(int)DifficultyRangeInt(...) 截出的
  // TimePreempt 是 554 而不是天真算法给出的 555，threshold 因此是 110.8，112 和 111 都 > 110.8，两对
  // 都不堆叠。这是 AR→preempt 数值精度的细节，和 stacking 算法本身的正确性无关——本仓库
  // `beatmap.difficulty.approachRate`（types.ts）以及 stacking.ts 内联的 arToPreemptMs 全程走双精度
  // number，且 arToPreemptMs 的头注释已经明确它是"占位内联，避免跨票引入依赖"，真正的 AR/OD/CS 精度
  // 决策属于未来 difficultyRanges.ts 那张票，不该在这张 stacking 票里单方面塞进 float32 截断。
  //
  // 所以这里不复现官方那 3 行坐标，改成一个不依赖任何浮点巧合、只用整数边界值的等价场景：仍然是
  // "同一位置、连续多个圆圈、反向扫描逐对独立判定阈值"，但把阈值设成整数（AR=5 → preempt 恰好等于
  // PREEMPT_MID=1200ms，不经过任何插值；StackLeniency=1 → threshold 恰好等于 1200ms），用两个物件对
  // 分别踩在阈值"等于"（不应 break，因为比较是严格 `>`）与"多 1ms"（应该 break）两侧，验证的是同一段
  // HitCircle 分支代码（`(int)startTime - (int)endTime > threshold` 的反向扫描 + objectI 链式替换 +
  // 断链后重新起链），只是用可审计的整数替代了那次浮点巧合。
  const beatmap = `osu file format v14

[General]
StackLeniency: 1

[Difficulty]
ApproachRate:5
SliderMultiplier:1
SliderTickRate:1

[HitObjects]
100,100,0,5,0,0:0:0:0:
100,100,1200,1,0,0:0:0:0:
100,100,2401,1,0,0:0:0:0:
`
  const stacked = stack(beatmap)
  assert.equal(stacked.length, 3)
  // obj1(t=1200) - obj0(t=0) 的间隔恰好等于 threshold(1200)：`>` 不成立，不 break，正常堆叠。
  assert.equal(stacked[0].stackHeight, 1, 'obj0 应该被 obj1 堆到高度 1（间隔恰好等于阈值，不该 break）')
  assert.equal(stacked[1].stackHeight, 0, 'obj1 是这条链的起点，高度恒为 0')
  // obj2(t=2401) - obj1(t=1200) 的间隔比 threshold 多 1ms：`>` 成立，立即 break，两者互不影响。
  assert.equal(stacked[2].stackHeight, 0, 'obj2 与 obj1 间隔比阈值多 1ms，反向扫描第一步就应该 break')
})

test('反向扫描的链式替换：3 个同位置圆圈都在阈值内，高度沿时间倒序递增', () => {
  const beatmap = `osu file format v14

[Difficulty]
ApproachRate:0

[HitObjects]
50,50,0,5,0,0:0:0:0:
50,50,100,1,0,0:0:0:0:
50,50,200,1,0,0:0:0:0:
`
  // AR=0 → preempt=1800ms（默认 StackLeniency=0.7 → threshold=1260ms），远大于 100ms 间隔，
  // 只是用来验证多跳链式替换（objectI = objectN 反复发生）会让高度逐级递增，而不是每次都从 1 开始。
  const stacked = stack(beatmap)
  assert.equal(stacked[0].stackHeight, 2, '最早的物件被链两次，高度应为 2')
  assert.equal(stacked[1].stackHeight, 1, '中间物件被链一次，高度应为 1')
  assert.equal(stacked[2].stackHeight, 0, '最晚的物件是链的起点，高度为 0')
})

test('圆圈落在滑条尾部：改为向下堆叠（负高度），而不是叠在滑条上方', () => {
  // 对照 docs/FORMATS.md §1.5 与官方源码注释里的 ASCII 图："o==o <- 滑条原位 / o <- 高度-1 / o <- 高度-2"。
  const beatmap = `osu file format v14

[Difficulty]
ApproachRate:0
SliderMultiplier:1

[TimingPoints]
0,500,4,2,1,100,1,0

[HitObjects]
0,0,0,2,0,L|100:0,1,100
100,0,550,1,0,0:0:0:0:
100,0,600,1,0,0:0:0:0:
`
  // 滑条 100px、SliderMultiplier=1、beatLength=500ms(120BPM) → velocity=100/500=0.2px/ms →
  // duration=1*100/0.2=500ms，滑条 0ms 起 500ms 止，尾部落在 (100,0)。后面两个圆圈都落在 (100,0)，
  // 分别在滑条结束后 50ms、100ms，都在阈值内。
  const stacked = stack(beatmap)
  assert.equal(stacked.length, 3)
  assert.equal(stacked[0].object.kind, 'slider')
  assert.equal(stacked[0].stackHeight, 0, '滑条自身在这个特殊分支里恒为 0，由外层循环把它当新的链起点处理')
  assert.equal(stacked[1].stackHeight, -1, '第一个贴着滑条尾部的圆圈：向下堆叠一级')
  assert.equal(stacked[2].stackHeight, -2, '第二个贴着滑条尾部的圆圈：向下堆叠两级')
})

test('滑条头接上一个物件的尾：滑条分支恒正向堆叠，不触发负向特例', () => {
  const beatmap = `osu file format v14

[Difficulty]
ApproachRate:0
SliderMultiplier:1

[TimingPoints]
0,500,4,2,1,100,1,0

[HitObjects]
0,0,0,2,0,L|100:0,1,100
100,0,550,2,0,L|200:0,1,100
`
  // slider2 的头 (100,0) 紧贴 slider1 的尾 (100,0)，且 550ms 起点间隔在阈值内。滑条分支（objectI 是
  // 滑条）里没有"负向堆叠"特例——那只存在于圆圈分支处理"圆圈落在滑条尾部"的场景——所以这里应该是
  // 普通正向 +1。
  const stacked = stack(beatmap)
  assert.equal(stacked[0].stackHeight, 1, 'slider1 被 slider2 堆到高度 1')
  assert.equal(stacked[1].stackHeight, 0, 'slider2 是链的起点')
})

test('转盘（spinner）在反向扫描里被完全跳过：既不参与堆叠也不截断相邻物件的时间窗口', () => {
  const beatmap = `osu file format v14

[Difficulty]
ApproachRate:0

[HitObjects]
100,100,0,5,0,0:0:0:0:
256,192,10,12,0,1000,0:0:0:0:
100,100,1010,1,0,0:0:0:0:
`
  // circleB(1010) 与 circleA 的间隔是按 circleA 自己的 endTime(0) 算的（1010ms），中间的转盘（10ms 起
  // 1000ms 止）被 `continue` 跳过，既不消耗时间窗口也不参与位置比较——转盘的坐标 (256,192) 因此故意
  // 写得和两个圆圈都不挨着，用来确认它确实被跳过而不是恰好也在阈值内。
  const stacked = stack(beatmap)
  assert.equal(stacked.length, 3)
  assert.equal(stacked[0].object.kind, 'circle')
  assert.equal(stacked[0].stackHeight, 1, 'circleA 应该被跨过转盘的 circleB 堆到高度 1')
  assert.equal(stacked[1].object.kind, 'spinner')
  assert.equal(stacked[1].stackHeight, 0, '转盘永远不参与堆叠')
  assert.equal(stacked[2].stackHeight, 0, 'circleB 是链的起点')
})

// 19i 段 A：阈值 `(int)TimePreempt * StackLeniency` 是 float 乘（OsuBeatmapProcessor.cs:280-281）；
// 距离是 framework 的 `Vector2Extensions.Distance`，整条在 float 上算（Vector2Extensions.cs:51-54，ref/out 重载）。
// 两条的输入都在 float 与 double 结论不同的边界上（夹具 V1、V3，见 19i 的 seg1 笔记 notes-04 (a)(b)）。
test('堆叠阈值在 float 上算：AR10 时 (int)450 × 0.7f 舍入成 315.0f，315ms 的同位两圆仍叠（HitCircle 反向段 (int)315 > 315.0f 为假）', () => {
  const v = stack(`osu file format v128

[General]
StackLeniency: 0.7

[Difficulty]
ApproachRate:10
SliderMultiplier:1
SliderTickRate:1

[TimingPoints]
0,500,4,2,1,20,1,0

[HitObjects]
256,192,1000,1,0,0:0:0:0:
256,192,1315,1,0,0:0:0:0:
`)
  assert.deepEqual(
    v.map((s) => s.stackHeight),
    [1, 0],
  )
})

test('堆叠距离在 float 上算：(0.5,0) 与 (3.4999998,0.0011959933) 的 float 距离恰为 3.0f，不小于 STACK_DISTANCE=3，不叠', () => {
  const v = stack(`osu file format v128

[General]
StackLeniency: 0.7

[Difficulty]
ApproachRate:9
SliderMultiplier:1
SliderTickRate:1

[TimingPoints]
0,500,4,2,1,20,1,0

[HitObjects]
0.5,0,1000,1,0,0:0:0:0:
3.4999998,0.0011959933,1100,1,0,0:0:0:0:
`)
  assert.deepEqual(
    v.map((s) => s.stackHeight),
    [0, 0],
  )
})

test('格式版本 < 6 走 applyStackingOld：偶数次滑条后面的圆取路径终点（-1）；版本 6 的同一份谱面取滑条起点（不叠）', () => {
  // 08d：applyStackingOld 的滑条末端是 Position + Path.PositionAt(1)，不看来回次数；applyStacking 的滑条末端是 ProgressAt(1)，
  // 偶数次回到滑条头。两段（slides 2，来回一趟）的滑条（3000 ms 起，800 ms 结束于 (100,160)）之后 100 ms，圆落在路径终点 (200,160)。
  // AR 9、StackLeniency 0.7，阈值 420 ms。与 src/difficulty/osu/fixtures/ow-old-stack-v{5,6}.osu 的物件 6、7 相同。
  const body = `[General]
StackLeniency: 0.7

[Difficulty]
ApproachRate:9
SliderMultiplier:1

[TimingPoints]
0,400,4,2,1,50,1,0

[HitObjects]
100,160,3000,2,0,L|200:160,2,100,2|0|0,0:0|0:0|0:0,0:0:0:0:
200,160,3900,1,0,0:0:0:0:
`
  const old = stack(`osu file format v5\n\n${body}`)
  const current = stack(`osu file format v6\n\n${body}`)
  assert.equal(old[1].stackHeight, -1, 'v5（applyStackingOld）：圆叠在路径终点，向右下推一级')
  assert.equal(current[1].stackHeight, 0, 'v6（applyStacking）：偶数次滑条的末端是滑条头，圆不叠')
})

// 19i 段 C2（拔线 m13）：滑条末端 `endPos = pos + tail` 是 float 加法（Slider.cs:41 的 EndPosition，OsuBeatmapProcessor.cs:244-246 的 pathEndPos）。
// 这份谱面的末端（按 float 加法算）与圆圈的距离恰为 3 px；STACK_DISTANCE 的判据是严格小于（OsuBeatmapProcessor.cs 各处的 `< STACK_DISTANCE`），
// 所以不堆叠。不做 float 舍入的双精度末端会离圆圈不到 3 px，错误地堆成 -1。
test('滑条末端的 float 舍入（19i 段 C2）：末端与圆圈的 float 距离恰为 3 px 时不堆叠（STACK_DISTANCE 严格小于）', () => {
  const p0 = { x: 254.61026000976562, y: 256.6925048828125 }
  const tail = { x: 43.08433532714844, y: 34.200592041015625 }
  const circle = { x: 300.694580078125, y: 290.8930969238281 }
  const text = [
    'osu file format v128',
    '',
    '[General]',
    'Mode: 0',
    'StackLeniency: 0.7',
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:9',
    'SliderMultiplier:1',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,2,0,100,1,0',
    '',
    '[HitObjects]',
    `${p0.x},${p0.y},1000,2,0,L|${p0.x + tail.x}:${p0.y + tail.y},1,${Math.hypot(tail.x, tail.y)}`,
    `${circle.x},${circle.y},1100,1,0`,
    '',
  ].join('\n')
  assert.deepEqual(
    stack(text).map((o) => o.stackHeight),
    [0, 0],
  )
})

