// 12c（D361）：难度物件模型的堆叠偏移 `OsuHitObject.StackOffset => new Vector2(StackHeight * Scale * -6.4f)` 的常数。
// 官方 `-6.4f` 是 float32 常数；本仓原来写的是 double 的 `-6.4`，两者乘出来的结果在 float32 上差 1 ulp（08d fround-check.txt）。
// 本文件的单测只走导出接口 `buildOsuBeatmapModel`（读 `stackedPosition`），不导出 `stackOffsetOf`。
//
// 期待值的来源：官方的 C# 运算。`StackHeight`（int）、`Scale`（float）、`-6.4f`（float）逐步按 float32 算，每一步的中间结果
// 都舍入到 float32（C# 的 float 运算就是这样）。期待值在下面按这个顺序写出，不调用本仓的 `stackOffsetOf`，所以不会循环论证。
// `Scale` 本身由本仓的 `csToScale` 给出，它的 float32 逐位一致已由 08c 的 `stackedPositionOracle22f` / 08d 的单测对照过。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { computeStacking } from '../../beatmap/stacking.ts'
import { csToScale } from '../difficultyRanges.ts'
import { buildOsuBeatmapModel } from './objectModel.ts'

const f32 = Math.fround

// 官方 C# 的 `StackHeight * Scale * -6.4f`，逐步 float32：int * float → float；float * float → float。
function officialStackOffset(stackHeight: number, scale: number): number {
  const minus64f = f32(-6.4) // C# 的 -6.4f 是 float32 常数
  return f32(f32(stackHeight * scale) * minus64f)
}

// 一张最小谱面：CS 1（scale 由 csToScale 得到，float32），AR 9，StackLeniency 0.7（版本 14，与 08d 的 v6 对照同规则）。
// 三个同位置的圆，间隔 150 ms（阈值 TP = 600 ms × 0.7 = 420 ms 之内），堆叠后高度 2、1、0。
// 位置在原点，所以 `stackedPosition` 就等于 `StackOffset`，中间没有 `addF` 的舍入掩盖差异。
const MAP = `osu file format v14

[General]
StackLeniency: 0.7
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:1
OverallDifficulty:7
ApproachRate:9
SliderMultiplier:1
SliderTickRate:1

[TimingPoints]
0,400,4,2,1,50,1,0

[HitObjects]
0,0,1000,1,0,0:0:0:0:
0,0,1150,1,0,0:0:0:0:
0,0,1300,1,0,0:0:0:0:
`

test('D361：堆叠偏移用 float32 的 -6.4f：按官方 int*float*float 逐步 float32 得到的坐标逐位相等（CS 1，堆叠高度 2）', () => {
  const beatmap = parseBeatmap(MAP, { onWarning: () => {} })
  // 前提（同一个导出接口 computeStacking 的输出）：0 号圆的堆叠高度是 2，否则这条单测检查的不是那组数据。
  assert.equal(computeStacking(beatmap)[0].stackHeight, 2, '前提：0 号圆的堆叠高度应为 2')
  const model = buildOsuBeatmapModel(beatmap)
  const scale = csToScale(1)
  const expected = officialStackOffset(2, scale)
  // 位置在原点，所以 stackedPosition 就等于 StackOffset（addF 加上 0 不改变数值）。
  const p = model.objects[0].stackedPosition
  assert.equal(p.x, expected, `x：本仓 ${p.x} 官方 ${expected}`)
  assert.equal(p.y, expected, `y：本仓 ${p.y} 官方 ${expected}`)
})

test('D361：同一组乘积上 double 的 -6.4 与 float32 的 -6.4f 确实差 1 ulp（这组数据让上一条单测能区分两者）', () => {
  // 证明本组数据的判别力：如果两种常数给出的结果相同，上一条单测就无法区分修改前后。
  const scale = csToScale(1)
  const withDouble = f32(f32(2 * scale) * -6.4)
  const withFloat = officialStackOffset(2, scale)
  assert.notEqual(withDouble, withFloat, '这组 (CS 1, 堆叠高度 2) 应当是两种常数给出不同结果的一组')
})
