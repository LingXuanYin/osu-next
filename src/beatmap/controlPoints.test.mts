// 移植自 ppy/osu 官方合成测试 osu.Game.Tests/NonVisual/ControlPointInfoTest.cs。
// 官方把"基础点"(ControlPointInfo) 与"legacy 专属点"(LegacyControlPointInfo) 分成两个类，
// 本仓库合并成一个 ControlPointInfo（见 controlPoints.ts 头注释的简化说明）；因此原本
// `new LegacyControlPointInfo()` 的用例这里全部改成 `new ControlPointInfo()`，断言与官方逐条对应。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ControlPointInfo,
  binarySearchByTime,
  type TimingControlPoint,
  type DifficultyControlPoint,
  type SampleControlPoint,
  type EffectControlPoint,
} from './controlPoints.ts'

function timing(time: number, overrides: Partial<TimingControlPoint> = {}): TimingControlPoint {
  return { kind: 'timing', time, beatLength: 1000, timeSignature: 4, omitFirstBarLine: false, ...overrides }
}
function difficulty(time: number, overrides: Partial<DifficultyControlPoint> = {}): DifficultyControlPoint {
  return { kind: 'difficulty', time, sliderVelocity: 1, generateTicks: true, ...overrides }
}
function sample(time: number, overrides: Partial<SampleControlPoint> = {}): SampleControlPoint {
  return { kind: 'sample', time, sampleBank: 'normal', sampleVolume: 100, customSampleBank: 0, ...overrides }
}
function effect(time: number, overrides: Partial<EffectControlPoint> = {}): EffectControlPoint {
  return { kind: 'effect', time, kiaiMode: false, scrollSpeed: 1, ...overrides }
}

test('TestAdd', () => {
  const cpi = new ControlPointInfo()
  cpi.add(0, timing(0))
  cpi.add(1000, timing(1000, { beatLength: 500 }))

  assert.equal(cpi.groups.length, 2)
  assert.equal(cpi.timingPoints.length, 2)
  assert.equal(cpi.allControlPoints.length, 2)
})

test('TestAddRedundantTiming', () => {
  const cpi = new ControlPointInfo()
  cpi.add(0, timing(0)) // 不冗余：计时点的首点特例
  cpi.add(1000, timing(1000)) // 不冗余：偏移变了

  assert.equal(cpi.groups.length, 2)
  assert.equal(cpi.timingPoints.length, 2)
  assert.equal(cpi.allControlPoints.length, 2)

  cpi.add(1000, timing(1000)) // 冗余（同一时间点原地替换，组数不变）

  assert.equal(cpi.groups.length, 2)
  assert.equal(cpi.timingPoints.length, 2)
  assert.equal(cpi.allControlPoints.length, 2)

  cpi.add(1200, timing(1200, { omitFirstBarLine: true })) // 不冗余
  assert.equal(cpi.groups.length, 3)
  assert.equal(cpi.timingPoints.length, 3)
  assert.equal(cpi.allControlPoints.length, 3)

  cpi.add(1500, timing(1500, { omitFirstBarLine: true })) // 不冗余
  assert.equal(cpi.groups.length, 4)
  assert.equal(cpi.timingPoints.length, 4)
  assert.equal(cpi.allControlPoints.length, 4)
})

test('TestAddRedundantDifficulty', () => {
  const cpi = new ControlPointInfo()

  cpi.add(0, difficulty(0)) // 冗余：与 DEFAULT 一致
  cpi.add(1000, difficulty(1000)) // 冗余：与 DEFAULT 一致

  assert.equal(cpi.groups.length, 0)
  assert.equal(cpi.difficultyPoints.length, 0)
  assert.equal(cpi.allControlPoints.length, 0)

  cpi.add(1000, difficulty(1000, { sliderVelocity: 2 })) // 不冗余
  assert.equal(cpi.groups.length, 1)
  assert.equal(cpi.difficultyPoints.length, 1)
  assert.equal(cpi.allControlPoints.length, 1)
})

test('TestAddRedundantSample', () => {
  const cpi = new ControlPointInfo()

  cpi.add(0, sample(0)) // 不冗余：首个采样点的特例
  cpi.add(1000, sample(1000)) // 冗余

  assert.equal(cpi.groups.length, 1)
  assert.equal(cpi.samplePoints.length, 1)
  assert.equal(cpi.allControlPoints.length, 1)

  cpi.add(1000, sample(1000, { sampleVolume: 50 })) // 不冗余
  assert.equal(cpi.groups.length, 2)
  assert.equal(cpi.samplePoints.length, 2)
  assert.equal(cpi.allControlPoints.length, 2)
})

test('TestAddRedundantEffect', () => {
  const cpi = new ControlPointInfo()

  cpi.add(0, effect(0)) // 冗余
  cpi.add(1000, effect(1000)) // 冗余

  assert.equal(cpi.groups.length, 0)
  assert.equal(cpi.effectPoints.length, 0)
  assert.equal(cpi.allControlPoints.length, 0)

  cpi.add(1000, effect(1000, { kiaiMode: true })) // 不冗余
  cpi.add(1400, effect(1400, { kiaiMode: true })) // 冗余

  assert.equal(cpi.groups.length, 1)
  assert.equal(cpi.effectPoints.length, 1)
  assert.equal(cpi.allControlPoints.length, 1)
})

test('TestAddGroup', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(1000, true)
  const group2 = cpi.groupAt(1000, true)

  assert.equal(group, group2)
  assert.equal(cpi.groups.length, 1)
})

test('TestGroupAtLookupOnly', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(5000, true)
  assert.notEqual(group, null)

  assert.equal(cpi.groups.length, 1)
  assert.equal(cpi.groupAt(1000), null)
  assert.notEqual(cpi.groupAt(5000), null)
})

test('TestAddRemoveGroup', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(1000, true)!
  assert.equal(cpi.groups.length, 1)

  cpi.removeGroup(group)
  assert.equal(cpi.groups.length, 0)
})

test('TestRemoveGroupAlsoRemovedControlPoints', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(1000, true)!
  group.add(sample(1000))

  assert.equal(cpi.samplePoints.length, 1)

  cpi.removeGroup(group)
  assert.equal(cpi.samplePoints.length, 0)
})

test('TestAddControlPointToGroup', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(1000, true)!
  assert.equal(cpi.groups.length, 1)

  // 通常会判定冗余，但直接加到组里会强制加入。
  group.add(difficulty(1000))

  assert.equal(group.controlPoints.length, 1)
  assert.equal(cpi.difficultyPoints.length, 1)
})

test('TestAddDuplicateControlPointToGroup', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(1000, true)!
  assert.equal(cpi.groups.length, 1)

  group.add(difficulty(1000))
  group.add(difficulty(1000, { sliderVelocity: 2 }))

  assert.equal(group.controlPoints.length, 1)
  assert.equal(cpi.difficultyPoints.length, 1)
  assert.equal(cpi.difficultyPoints[0].sliderVelocity, 2)
})

test('TestRemoveControlPointFromGroup', () => {
  const cpi = new ControlPointInfo()
  const group = cpi.groupAt(1000, true)!
  assert.equal(cpi.groups.length, 1)

  const point = difficulty(1000)
  group.add(point)
  group.remove(group.controlPoints[0])

  assert.equal(group.controlPoints.length, 0)
  assert.equal(cpi.difficultyPoints.length, 0)
  assert.equal(cpi.allControlPoints.length, 0)
})

test('TestOrdering', () => {
  const cpi = new ControlPointInfo()

  cpi.add(0, timing(0))
  cpi.add(1000, timing(1000, { beatLength: 500 }))
  cpi.add(10000, timing(10000, { beatLength: 200 }))
  cpi.add(5000, timing(5000, { beatLength: 100 }))
  cpi.add(3000, difficulty(3000, { sliderVelocity: 2 }))
  cpi.groupAt(7000, true)!.add(difficulty(7000, { sliderVelocity: 4 }))
  cpi.groupAt(1000)!.add(sample(1000, { sampleVolume: 0 }))
  cpi.groupAt(8000, true)!.add(effect(8000, { kiaiMode: true }))

  assert.equal(cpi.allControlPoints.length, 8)

  const groupTimes = cpi.groups.map((g) => g.time)
  assert.deepEqual(groupTimes, [...groupTimes].sort((a, b) => a - b))

  const allTimes = cpi.allControlPoints.map((p) => p.time)
  const timingTimes = cpi.timingPoints.map((p) => p.time)
  assert.deepEqual(timingTimes, [...timingTimes].sort((a, b) => a - b))
  // allControlPoints 按组时间升序、组内按加入顺序排列，因此也必然整体非降序。
  assert.deepEqual(allTimes, [...allTimes].sort((a, b) => a - b))
})

test('TestClear', () => {
  const cpi = new ControlPointInfo()

  cpi.add(0, timing(0))
  cpi.add(1000, timing(1000, { beatLength: 500 }))
  cpi.add(10000, timing(10000, { beatLength: 200 }))
  cpi.add(5000, timing(5000, { beatLength: 100 }))
  cpi.add(3000, difficulty(3000, { sliderVelocity: 2 }))
  cpi.groupAt(7000, true)!.add(difficulty(7000, { sliderVelocity: 4 }))
  cpi.groupAt(1000)!.add(sample(1000, { sampleVolume: 0 }))
  cpi.groupAt(8000, true)!.add(effect(8000, { kiaiMode: true }))

  cpi.clear()

  assert.equal(cpi.groups.length, 0)
  assert.equal(cpi.difficultyPoints.length, 0)
  assert.equal(cpi.allControlPoints.length, 0)
})

test('TestDeepClone', () => {
  const cpi = new ControlPointInfo()
  cpi.add(1000, timing(1000, { beatLength: 500 }))

  const cpiCopy = cpi.deepClone()
  cpiCopy.add(2000, timing(2000, { beatLength: 500 }))

  assert.equal(cpi.groups.length, 1)
  assert.equal(cpiCopy.groups.length, 2)

  assert.equal(cpi.timingPoints.length, 1)
  assert.equal(cpiCopy.timingPoints.length, 2)

  assert.notEqual(cpi.timingPoints[0], cpiCopy.timingPoints[0])
  assert.equal(cpi.timingPoints[0].beatLength, cpiCopy.timingPoints[0].beatLength)
})

test('TestBinarySearchEmptyList', () => {
  assert.equal(binarySearchByTime([], 0, () => 0, 'firstFound'), -1)
  assert.equal(binarySearchByTime([], 0, () => 0, 'leftmost'), -1)
  assert.equal(binarySearchByTime([], 0, () => 0, 'rightmost'), -1)
})

test('TestBinarySearchUniqueScenarios', () => {
  const cases: Array<[number[], number, number]> = [
    [[1], 0, -1],
    [[1], 1, 0],
    [[1], 2, -2],
    [[1, 3], 0, -1],
    [[1, 3], 1, 0],
    [[1, 3], 2, -2],
    [[1, 3], 3, 1],
    [[1, 3], 4, -3],
  ]
  for (const [values, search, expected] of cases) {
    for (const selection of ['firstFound', 'leftmost', 'rightmost'] as const) {
      assert.equal(binarySearchByTime(values, search, (v) => v, selection), expected, `values=${values} search=${search} selection=${selection}`)
    }
  }
})

test('TestBinarySearchFirstFoundDuplicateScenarios', () => {
  const cases: Array<[number[], number, number]> = [
    [[1, 1], 1, 0],
    [[1, 2, 2], 2, 1],
    [[1, 2, 2, 2], 2, 1],
    [[1, 2, 2, 2, 3], 2, 2],
    [[1, 2, 2, 3], 2, 1],
  ]
  for (const [values, search, expected] of cases) {
    assert.equal(binarySearchByTime(values, search, (v) => v, 'firstFound'), expected, `values=${values}`)
  }
})

test('TestBinarySearchLeftMostDuplicateScenarios', () => {
  const cases: Array<[number[], number, number]> = [
    [[1, 1], 1, 0],
    [[1, 2, 2], 2, 1],
    [[1, 2, 2, 2], 2, 1],
    [[1, 2, 2, 2, 3], 2, 1],
    [[1, 2, 2, 3], 2, 1],
  ]
  for (const [values, search, expected] of cases) {
    assert.equal(binarySearchByTime(values, search, (v) => v, 'leftmost'), expected, `values=${values}`)
  }
})

test('TestBinarySearchRightMostDuplicateScenarios', () => {
  const cases: Array<[number[], number, number]> = [
    [[1, 1], 1, 1],
    [[1, 2, 2], 2, 2],
    [[1, 2, 2, 2], 2, 3],
    [[1, 2, 2, 2, 3], 2, 3],
    [[1, 2, 2, 3], 2, 2],
  ]
  for (const [values, search, expected] of cases) {
    assert.equal(binarySearchByTime(values, search, (v) => v, 'rightmost'), expected, `values=${values}`)
  }
})

// 20d：连续几条相同 SV 的绿线（effect 点的 scrollSpeed 与 difficulty 点的 sliderVelocity 同值）应只保留
// 第一条；SV 变了或 kiai 变了，新点必须保留。官方 `EffectControlPoint.IsRedundant`（EffectControlPoint.cs:59-62）
// 与 `DifficultyControlPoint.IsRedundant`（DifficultyControlPoint.cs:52-55）的比较口径即此处的
// `isRedundant`（controlPoints.ts:61-78）。
test('20d：连续相同 scrollSpeed 的 effect 点只保留第一条，中间的冗余点被去掉', () => {
  const cpi = new ControlPointInfo()
  cpi.add(0, effect(0, { scrollSpeed: 2 }))
  cpi.add(1000, effect(1000, { scrollSpeed: 2 })) // 与 0 时刻生效的点同 scrollSpeed，冗余
  cpi.add(2000, effect(2000, { scrollSpeed: 2 })) // 同样冗余
  cpi.add(3000, effect(3000, { scrollSpeed: 0.5 })) // SV 变了，保留
  cpi.add(4000, effect(4000, { scrollSpeed: 0.5 })) // 与 3000 同值，冗余

  assert.deepEqual(
    cpi.effectPoints.map((p) => [p.time, p.scrollSpeed]),
    [
      [0, 2],
      [3000, 0.5],
    ],
  )
  assert.equal(cpi.effectPointAt(1500).scrollSpeed, 2)
  assert.equal(cpi.effectPointAt(3500).scrollSpeed, 0.5)
})

test('20d：相同 scrollSpeed 但 kiai 不同的 effect 点不冗余，必须保留', () => {
  const cpi = new ControlPointInfo()
  cpi.add(0, effect(0, { scrollSpeed: 2, kiaiMode: false }))
  cpi.add(1000, effect(1000, { scrollSpeed: 2, kiaiMode: true }))

  assert.equal(cpi.effectPoints.length, 2)
  assert.equal(cpi.effectPointAt(1500).kiaiMode, true)
})

test('20d：连续相同 sliderVelocity 的 difficulty 点只保留第一条（口径不因 effect 点改动而变）', () => {
  const cpi = new ControlPointInfo()
  cpi.add(0, difficulty(0, { sliderVelocity: 0.1 }))
  cpi.add(1000, difficulty(1000, { sliderVelocity: 0.1 })) // 冗余
  cpi.add(2000, difficulty(2000, { sliderVelocity: 10 })) // 保留

  assert.deepEqual(
    cpi.difficultyPoints.map((p) => [p.time, p.sliderVelocity]),
    [
      [0, 0.1],
      [2000, 10],
    ],
  )
})
