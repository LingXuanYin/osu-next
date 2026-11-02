// 20d：mania 绿线 SV 经**解析器**走完 `buildMultiplierControlPoints` 与 `createScrollPositioner`，屏上位置与官方公式一致。
//
// 与 `scrollAlgorithm.test.mts` 的分工：那边绕开 parser 手造 ControlPointInfo，测算法本身；这里从 `.osu` 文本出发，
// 测「绿线 SV 进了解析器、进了倍率、进了屏上位置」这条完整链路。拔线（解析器写回 1）时本文件必须红。
//
// 官方公式（pinned-b11b274d；只读核对）：
//   - MultiplierControlPoint.cs:24     Multiplier = Velocity * EffectPoint.ScrollSpeed * BaseBeatLength / TimingPoint.BeatLength
//   - DrawableManiaRuleset.cs:93-94    mania：Velocity = 1，BaseBeatLength *= SliderMultiplier
//   - DrawableScrollingRuleset.cs:113-117  RelativeScaleBeatLengths：baseBeatLength = GetMostCommonBeatLength() / SliderMultiplier
//     => 净 BaseBeatLength = GetMostCommonBeatLength()；本夹具三段拍长都是 500，所以净值为 500。
//   - SequentialScrollAlgorithm：屏上相对位置 = 对倍率做分段积分，单位是 "个 timeRange"（乘 scrollLength 才是像素）。
//
// 夹具（手写，每个期望值手算，见下方注释）：
//   红线 500ms @ 0；绿线 SV 0.5 @ 1000（beatLength -200）；绿线 SV 2 @ 2000（beatLength -50）。SM = 1.4。
//   物件在 0、1500、2500、3000。timeRange = DEFAULT_TIME_RANGE_MS = 1500。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { buildMultiplierControlPoints, createScrollPositioner, DEFAULT_TIME_RANGE_MS } from './scrollAlgorithm.ts'

const TEXT = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0
1000,-200,4,1,0,100,0,0
2000,-50,4,1,0,100,0,0

[HitObjects]
64,192,0,1,0,0:0:0:0:
64,192,1500,1,0,0:0:0:0:
64,192,2500,1,0,0:0:0:0:
64,192,3000,1,0,0:0:0:0:
`

const EPS = 1e-12

test('20d：经 parseBeatmap 的 mania 绿线，倍率 = 官方公式手算值（1 / 0.5 / 2）', () => {
  const beatmap = parseBeatmap(TEXT, { onWarning: () => {} })
  assert.equal(beatmap.general.mode, 'mania')

  const points = buildMultiplierControlPoints(beatmap)
  // 手算：Multiplier = 1 * ScrollSpeed * 500 / BeatLength（净 BaseBeatLength = 500）。
  //   t=0    红线，ScrollSpeed 1，BeatLength 500      => 1 * 1 * 500 / 500 = 1
  //   t=1000 绿线 SV 0.5，BeatLength 500              => 1 * 0.5 * 500 / 500 = 0.5
  //   t=2000 绿线 SV 2，BeatLength 500                => 1 * 2 * 500 / 500 = 2
  assert.deepEqual(
    points.map((p) => p.time),
    [0, 1000, 2000],
  )
  assert.ok(Math.abs(points[0]!.multiplier - 1) < EPS, `t=0 倍率=${points[0]!.multiplier}`)
  assert.ok(Math.abs(points[1]!.multiplier - 0.5) < EPS, `t=1000 倍率=${points[1]!.multiplier}`)
  assert.ok(Math.abs(points[2]!.multiplier - 2) < EPS, `t=2000 倍率=${points[2]!.multiplier}`)
})

test('20d：同一时间差内，两段屏上距离之比 = 两段 SV 之比（绿线 SV 2 段 : SV 0.5 段 = 4 : 1）', () => {
  const beatmap = parseBeatmap(TEXT, { onWarning: () => {} })
  const positioner = createScrollPositioner(beatmap, DEFAULT_TIME_RANGE_MS)

  // SV 0.5 段：物件 1500 与当前时刻 1000，时间差 500ms。
  //   distance = (500 / 1500) * 0.5 = 1/6
  const d05 = positioner.positionAt(1500, 1000)
  assert.ok(Math.abs(d05 - 1 / 6) < EPS, `SV0.5 段屏上距离=${d05}，手算 1/6`)

  // SV 2 段：物件 2500 与当前时刻 2000，时间差 500ms。
  //   distance = (500 / 1500) * 2 = 2/3
  const d2 = positioner.positionAt(2500, 2000)
  assert.ok(Math.abs(d2 - 2 / 3) < EPS, `SV2 段屏上距离=${d2}，手算 2/3`)

  // 比值：同样的 500ms，SV 2 段的屏上距离是 SV 0.5 段的 4 倍（= 2 / 0.5）。
  assert.ok(Math.abs(d2 / d05 - 4) < EPS, `比值=${d2 / d05}，应为 4`)
})
