// `src/modes/mania/holdConversionMods.ts` 的单测（22k）：mania 的 Hold Off 与 Invert，转谱之后、物件层面的谱面变换。
// seam 是导出的两个函数 `applyHoldOff`、`applyInvert`。
//
// 期望值全部手写，由官方源码的语句逐行推出（`pinned-b11b274d`，不 import 产品代码当期望值）：
//   ManiaModHoldOff.cs:32-62、ManiaModInvert.cs:32-77、Beatmap.cs:80-121（GetMostCommonBeatLength）、
//   EffectControlPoint.cs:19-23（ScrollSpeed 的域 [0.01, 10]）、Precision.cs:86（AlmostEquals，差 ≤ 1e-7）。
// 官方的物件是 `Note`（单点）与 `HoldNote`；本仓的对应物是 `ColumnTapObject`、`ColumnHoldObject`（`columnObjects.ts`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import type { HitSample } from '../../beatmap/types.ts'
import type { ColumnHoldObject, ColumnObject, ColumnTapObject } from './columnObjects.ts'
import { applyHoldOff, applyInvert } from './holdConversionMods.ts'

function sample(name: HitSample['name'], tag: number): HitSample {
  return { name, normalSet: 'normal', additionSet: 'normal', index: tag, volume: 100, filename: null, isLayered: false } as unknown as HitSample
}

function tap(column: number, time: number, samples: readonly HitSample[] = []): ColumnTapObject {
  return { kind: 'tap', column, time, samples }
}

function hold(column: number, headTime: number, tailTime: number, extra: Partial<ColumnHoldObject> = {}): ColumnHoldObject {
  return {
    kind: 'hold',
    column,
    headTime,
    tailTime,
    playSlidingSamples: false,
    samples: [],
    headSamples: [],
    tailSamples: [],
    ...extra,
  }
}

interface PointSpec {
  readonly timing: readonly { time: number; beatLength: number }[]
  readonly effect?: readonly { time: number; scrollSpeed: number }[]
}

function controlPointsOf(spec: PointSpec): ControlPointInfo {
  const info = new ControlPointInfo()
  for (const t of spec.timing) info.add(t.time, { kind: 'timing', time: t.time, beatLength: t.beatLength, timeSignature: 4, omitFirstBarLine: false })
  for (const e of spec.effect ?? []) info.add(e.time, { kind: 'effect', time: e.time, kiaiMode: false, scrollSpeed: e.scrollSpeed })
  return info
}

const FLAT_500 = controlPointsOf({ timing: [{ time: 0, beatLength: 500 }] })

// ---- Hold Off ---------------------------------------------------------------------------------------------------

test('HO：每个长条换成它头部时刻的单点，样本取 GetNodeSamples(0)；原有单点在前、换出来的在后，再按开始时间稳定排序（HoldOff.cs:40-51）', () => {
  const headSamples = [sample('hitclap', 7)]
  const objects: ColumnObject[] = [
    tap(0, 1000),
    hold(1, 2000, 3000, { headSamples, tailSamples: [sample('hitwhistle', 8)], samples: [sample('hitnormal', 9)] }),
    tap(2, 2000),
    hold(3, 500, 900),
  ]
  const { objects: result } = applyHoldOff(objects, FLAT_500)

  // 先 [tap@1000, tap@2000]（原有单点），再 [note@2000(c1), note@500(c3)]（长条头，按长条出现的顺序），整体按时间稳定排序：
  // 500(c3)、1000(c0)、2000(c2，原有的排在先)、2000(c1，换出来的)。
  assert.deepEqual(
    result.map((o) => [o.kind, o.column, o.kind === 'tap' ? o.time : -1]),
    [
      ['tap', 3, 500],
      ['tap', 0, 1000],
      ['tap', 2, 2000],
      ['tap', 1, 2000],
    ],
  )
  const fromHold = result.find((o) => o.column === 1) as ColumnTapObject
  assert.equal(fromHold.samples, headSamples, '样本是长条的头采样，不是长条自己的、也不是尾的')
  assert.equal(result.filter((o) => o.kind === 'hold').length, 0, '不留任何长条')
})

test('HO：没有长条的谱面，物件原样（只是被重排成原有单点 + 空），绿线不动', () => {
  const objects: ColumnObject[] = [tap(0, 1000), tap(1, 1500)]
  const input = controlPointsOf({ timing: [{ time: 0, beatLength: 500 }], effect: [{ time: 0, scrollSpeed: 2 }] })
  const { objects: result, controlPoints } = applyHoldOff(objects, input)
  assert.deepEqual(result.map((o) => (o as ColumnTapObject).time), [1000, 1500])
  assert.equal(controlPoints.effectPointAt(0).scrollSpeed, 2)
})

// 绿线缩放：最常见拍长换前 250、换后 500（手算，见下）；所有 effect 点的 ScrollSpeed 乘 250/500 = 0.5。
//   时间点：0 → 拍长 500；3000 → 拍长 250。物件：一个长条 1000..9000，一个单点 1000。
//   换前：最后物件时刻 = 9000。TP0：从 0 到下一个点 3000，生效 3000；TP1（最后一个）：从 3000 到 9000，生效 6000 ⇒ 拍长 250 最长。
//   换后：物件全是单点，最后物件时刻 = 1000。TP1 的时刻 3000 > 1000，计 0；TP0 仍是到下一个点 3000（官方不按最后物件时刻截断），生效 3000 ⇒ 拍长 500。
test('HO：最常见拍长从 250 变 500 ⇒ 每个 effect 点的 ScrollSpeed 乘 250/500（HoldOff.cs:53-62），夹在 [0.01, 10]', () => {
  const objects: ColumnObject[] = [tap(0, 1000), hold(1, 1000, 9000)]
  const input = controlPointsOf({
    timing: [
      { time: 0, beatLength: 500 },
      { time: 3000, beatLength: 250 },
    ],
    effect: [
      { time: 0, scrollSpeed: 1.5 },
      { time: 2000, scrollSpeed: 8 },
      { time: 4000, scrollSpeed: 0.016 },
      { time: 5000, scrollSpeed: 10 },
    ],
  })
  const { controlPoints } = applyHoldOff(objects, input)
  assert.deepEqual(
    controlPoints.effectPoints.map((p) => [p.time, p.scrollSpeed]),
    [
      [0, 0.75], // 1.5 × 0.5
      [2000, 4], // 8 × 0.5
      [4000, 0.01], // 0.016 × 0.5 = 0.008，低于下限 0.01 ⇒ 夹到 0.01
      [5000, 5], // 10 × 0.5
    ],
  )
  // 不改入参：官方改的是可玩谱面（克隆）上的控制点，原谱不动。
  assert.deepEqual(input.effectPoints.map((p) => p.scrollSpeed), [1.5, 8, 0.016, 10])
})

test('HO：最常见拍长没变（差 ≤ 1e-7）就不缩放，effect 点原样', () => {
  // 只有一个时间点：换前换后都是 500。
  const objects: ColumnObject[] = [tap(0, 1000), hold(1, 1000, 9000)]
  const input = controlPointsOf({ timing: [{ time: 0, beatLength: 500 }], effect: [{ time: 0, scrollSpeed: 2 }, { time: 4000, scrollSpeed: 0.5 }] })
  const { controlPoints } = applyHoldOff(objects, input)
  assert.deepEqual(controlPoints.effectPoints.map((p) => p.scrollSpeed), [2, 0.5])
})

// ---- Invert -----------------------------------------------------------------------------------------------------

test('IN：每列把单点与长条头的时刻排序，相邻两个之间补一个长条，时长 max(间隔/2, 间隔 − 拍长/4)；每列最后一个时刻不生成物件（Invert.cs:38-73）', () => {
  const s1 = [sample('hitnormal', 1)]
  const s2 = [sample('hitclap', 2)]
  const s3 = [sample('hitwhistle', 3)]
  const objects: ColumnObject[] = [
    tap(0, 1000, s1),
    hold(0, 2000, 2400, { headSamples: s2, tailSamples: [sample('hitfinish', 4)], samples: [sample('hitnormal', 5)] }),
    tap(0, 3000, s3),
    tap(1, 1500), // 这一列只有一个时刻 ⇒ 没有相邻对 ⇒ 不出物件
    tap(2, 5000),
    tap(2, 5100),
  ]
  const { objects: result } = applyInvert(objects, FLAT_500)

  // 列 0：时刻 1000(单点 s1)、2000(长条头 s2)、3000(单点 s3)。
  //   1000→2000：间隔 1000，拍长 500（2000 处的时间点），max(500, 1000 − 125 = 875) = 875 ⇒ 长条 1000..1875；
  //   2000→3000：同样 875 ⇒ 长条 2000..2875；3000 是最后一个时刻 ⇒ 丢掉。
  // 列 2：5000→5100：间隔 100，max(50, 100 − 125 = −25) = 50 ⇒ 长条 5000..5050。
  assert.deepEqual(
    result.map((o) => {
      assert.equal(o.kind, 'hold', 'IN 只出长条，不出单点（Invert.cs:60 是唯一的 new）')
      const h = o as ColumnHoldObject
      return [h.column, h.headTime, h.tailTime]
    }),
    [
      [0, 1000, 1875],
      [0, 2000, 2875],
      [2, 5000, 5050],
    ],
  )
  const [first, second] = result as ColumnHoldObject[]
  assert.equal(first!.headSamples, s1, '头采样取这一时刻的采样（NodeSamples = [locations[i].samples, 空]，:65）')
  assert.deepEqual(first!.tailSamples, [], '尾采样为空')
  assert.equal(second!.headSamples, s2, '原长条的头采样 GetNodeSamples(0)')
  assert.equal(first!.playSlidingSamples, false, '不放滑行音（:66 的注释）')
  assert.deepEqual(first!.samples, [], '新长条自己的 Samples 没设，为空')
})

test('IN：拍长取「后一个时刻」所在的时间点（Invert.cs:55），不是前一个', () => {
  // 时间点：0 → 拍长 400；2000 → 拍长 1000。单点 1000 与 2500 同列。
  // 间隔 1500，拍长取 2500 处的时间点 = 1000：max(750, 1500 − 250 = 1250) = 1250 ⇒ 1000..2250。
  // 若误取前一个时刻（1000 处，拍长 400）：max(750, 1500 − 100 = 1400) = 1400 ⇒ 1000..2400，不同。
  const cps = controlPointsOf({
    timing: [
      { time: 0, beatLength: 400 },
      { time: 2000, beatLength: 1000 },
    ],
  })
  const { objects } = applyInvert([tap(0, 1000), tap(0, 2500)], cps)
  assert.deepEqual((objects as ColumnHoldObject[]).map((h) => [h.headTime, h.tailTime]), [[1000, 2250]])
})

test('IN：结果按开始时间稳定排序，同一时刻先出现的列排在前（GroupBy 保持列的首次出现顺序，Invert.cs:38、:73）', () => {
  // 列 3 先出现，列 1 后出现；两列各有 1000 与 2000 两个时刻，各出一个 1000 开始的长条。
  const { objects } = applyInvert([tap(3, 1000), tap(1, 1000), tap(3, 2000), tap(1, 2000)], FLAT_500)
  assert.deepEqual((objects as ColumnHoldObject[]).map((h) => [h.column, h.headTime]), [
    [3, 1000],
    [1, 1000],
  ])
})

test('IN：没有物件 / 每列只有一个时刻，结果为空', () => {
  assert.deepEqual(applyInvert([], FLAT_500).objects, [])
  assert.deepEqual(applyInvert([tap(0, 1000), tap(1, 1000), hold(2, 1000, 2000)], FLAT_500).objects, [])
})
