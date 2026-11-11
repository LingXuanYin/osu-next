import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatDivisorTintAt, closestBeatDivisor, divisorTint, PREDEFINED_DIVISORS } from './beatDivisorColour.ts'
import { ControlPointInfo, type TimingControlPoint } from '../../beatmap/controlPoints.ts'

function timingPoint(time: number, beatLength: number): TimingControlPoint {
  return { kind: 'timing', time, beatLength, timeSignature: 4, omitFirstBarLine: false }
}

test('主拍（整数倍 beatLength）识别为 divisor=1', () => {
  const tp = timingPoint(0, 500)
  assert.equal(closestBeatDivisor(tp, 0), 1)
  assert.equal(closestBeatDivisor(tp, 500), 1)
  assert.equal(closestBeatDivisor(tp, 1000), 1)
})

test('1/2 拍识别为 divisor=2，1/4 拍识别为 divisor=4', () => {
  const tp = timingPoint(0, 500)
  assert.equal(closestBeatDivisor(tp, 250), 2)
  assert.equal(closestBeatDivisor(tp, 125), 4)
})

test('1/3 拍（三连）识别为 divisor=3', () => {
  const tp = timingPoint(0, 600)
  assert.equal(closestBeatDivisor(tp, 200), 3) // 600/3=200
})

test('负时间（timingPoint 之前）也能正确识别，不抛错', () => {
  const tp = timingPoint(1000, 500)
  const divisor = closestBeatDivisor(tp, -500)
  assert.ok(PREDEFINED_DIVISORS.includes(divisor))
})

// 官方 `ClosestBeatDivisorTest`（osu.Game.Tests/NonVisual/ClosestBeatDivisorTest.cs，pinned-b11b274d）逐条换算。
// 物件时刻照官方 `assertClosestDivisors` 写成 `offset + BL / 除数`；每行传入的控制点是官方
// `TimingPointAt(StartTime)` 取到的那一个（ControlPointInfo.cs:195、:258-269：时刻前最后一个，相等时取最右）。
test('官方 TestExactDivisors（ClosestBeatDivisorTest.cs:16-24）：BL=1000 于 0', () => {
  const tp = timingPoint(0, 1000)
  const cases: Array<[number, number]> = [
    [0 + 1000 / 3, 3],
    [1000 + 1000 / 1, 1],
    [2000 + 1000 / 16, 16],
    [3000 + 1000 / 12, 12],
    [4000 + 1000 / 8, 8],
    [5000 + 1000 / 6, 6],
    [6000 + 1000 / 4, 4],
    [7000 + 1000 / 3, 3],
    [8000 + 1000 / 2, 2],
    [9000 + 1000 / 1, 1],
  ]
  for (const [time, divisor] of cases) assert.equal(closestBeatDivisor(tp, time), divisor, `t=${time}`)
})

test('官方 TestExactDivisorWithTempoChanges（:26-43）：控制点 0/1000、2000/200、2400/100、2600/50', () => {
  const tp0 = timingPoint(0, 1000)
  const tp1 = timingPoint(2000, 200)
  const tp2 = timingPoint(2400, 100)
  const tp3 = timingPoint(2600, 50)
  const cases: Array<[TimingControlPoint, number, number]> = [
    [tp0, 0 + 1000 / 3, 3],
    [tp1, 1000 + 1000 / 1, 1], // StartTime = 2000，TimingPointAt(2000) = tp1
    [tp1, 2000 + 200 / 16, 16],
    [tp1, 2200 + 200 / 12, 12],
    [tp2, 2400 + 100 / 8, 8],
    [tp2, 2500 + 100 / 6, 6],
    [tp3, 2600 + 50 / 4, 4],
    [tp3, 2650 + 50 / 3, 3],
  ]
  for (const [point, time, divisor] of cases) assert.equal(closestBeatDivisor(point, time), divisor, `t=${time}`)
})

test('官方 TestExactDivisorsHighBPMStream（:45-56）：BL=50 的 1/4 流，期望 4,2,4,1,4,2,4,1', () => {
  const tp = timingPoint(0, 50)
  const cases: Array<[number, number]> = [
    [0 + 50 / 4, 4],
    [12.5 + 50 / 4, 2],
    [25 + 50 / 4, 4],
    [37.5 + 50 / 4, 1],
    [50 + 50 / 4, 4],
    [62.5 + 50 / 4, 2],
    [75 + 50 / 4, 4],
    [87.5 + 50 / 4, 1],
  ]
  for (const [time, divisor] of cases) assert.equal(closestBeatDivisor(tp, time), divisor, `t=${time}`)
})

test('官方 TestApproximateDivisors（:58-68）：近似除数 3.03、0.97、…、64 仍归到整除数', () => {
  const tp = timingPoint(0, 1000)
  const cases: Array<[number, number]> = [
    [0 + 1000 / 3.03, 3],
    [1000 + 1000 / 0.97, 1],
    [2000 + 1000 / 14, 16],
    [3000 + 1000 / 13, 12],
    [4000 + 1000 / 7.94, 8],
    [5000 + 1000 / 6.08, 6],
    [6000 + 1000 / 3.93, 4],
    [7000 + 1000 / 2.96, 3],
    [8000 + 1000 / 2.02, 2],
    [9000 + 1000 / 64, 1],
  ]
  for (const [time, divisor] of cases) assert.equal(closestBeatDivisor(tp, time), divisor, `t=${time}`)
})

test('官方 TestNegativeTimingPointOffset（:70-80）：控制点在 -300000，物件时刻为负', () => {
  const tp = timingPoint(-300000, 1000)
  const cases: Array<[number, number]> = [
    [-300000 + 1000 / 3.03, 3],
    [-299000 + 1000 / 0.97, 1],
    [-298000 + 1000 / 14, 16],
    [-297000 + 1000 / 13, 12],
    [-296000 + 1000 / 7.94, 8],
    [-295000 + 1000 / 6.08, 6],
    [-294000 + 1000 / 3.93, 4],
    [-293000 + 1000 / 2.96, 3],
    [-292000 + 1000 / 2.02, 2],
    [-291000 + 1000 / 64, 1],
  ]
  for (const [time, divisor] of cases) assert.equal(closestBeatDivisor(tp, time), divisor, `t=${time}`)
})

test('22l 现算夹具（out-fixtures-official.txt）：拍长 500，T0=0 与 T0=1234', () => {
  const tp = timingPoint(0, 500)
  const tp1234 = timingPoint(1234, 500)
  const cases: Array<[TimingControlPoint, number, number]> = [
    [tp, 500, 1],
    [tp, 250, 2],
    [tp, 125, 4],
    [tp, 500 / 3, 3], // 1/3 格点，同属 3、6、9、12，平局取小
    [tp, 167, 3],
    [tp, 10670, 3], // 最近格点 166.67 同属 3、6、9、12；裸严格比较给 9
    [tp1234, 1734, 1],
    [tp1234, 1484, 2],
    [tp, -250, 2], // 负时刻先平移到非负
    [tp, 100, 5],
    [tp, 31.25, 16],
  ]
  for (const [point, time, divisor] of cases) assert.equal(closestBeatDivisor(point, time), divisor, `t=${time}`)
})

/**
 * 照官方 `ControlPointInfo.GetClosestBeatDivisor`（ControlPointInfo.cs:193-222）与 `getClosestPositiveSnappedTime`
 * （:224-236）逐行写的参照，只供下面的扫描测试比对。比较用官方 `Precision.DefinitelyBigger`：
 * `closestTime - 1e-7 > distanceFromSnap`（framework Precision.cs:23、:41）。除数表照 BindableBeatDivisor.cs:17。
 */
function officialReferenceDivisor(tp: TimingControlPoint, time: number): number {
  let t = time
  if (t < 0) {
    const offsetBeats = Math.ceil(-t / tp.beatLength)
    t += offsetBeats * tp.beatLength
  }
  let closestDivisor = 0
  let closestTime = Number.MAX_VALUE
  for (const divisor of [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 16]) {
    const distanceFromSnap = Math.abs(t - referenceSnappedTime(tp, t, divisor))
    if (closestTime - 1e-7 > distanceFromSnap) {
      closestDivisor = divisor
      closestTime = distanceFromSnap
    }
  }
  return closestDivisor
}

function referenceSnappedTime(tp: TimingControlPoint, time: number, beatDivisor: number): number {
  const beatLength = tp.beatLength / beatDivisor
  const beats = (Math.max(time, 0) - tp.time) / beatLength
  const roundedBeats = Math.sign(beats) * Math.round(Math.abs(beats)) // MidpointRounding.AwayFromZero
  const snappedTime = tp.time + roundedBeats * beatLength
  return snappedTime >= 0 ? snappedTime : snappedTime + beatLength
}

test('扫描（22l check-divisor-parity 的缩小版）：同一网格上与内联的官方参照逐点相等，覆盖 1/3 网格点', () => {
  let checked = 0
  for (const beatLength of [500, 600, 1000 / 3]) {
    for (const time0 of [0, 1234]) {
      const tp = timingPoint(time0, beatLength)
      // 各预定义除数的网格点 time0 + m × BL / d（m = 0..59）。1/3 拍的整数倍（3、6、9、12 的公共网格点）在其中。
      for (const divisor of PREDEFINED_DIVISORS) {
        for (let m = 0; m < 60; m++) {
          const time = time0 + m * (beatLength / divisor)
          assert.equal(closestBeatDivisor(tp, time), officialReferenceDivisor(tp, time), `BL=${beatLength} T0=${time0} d=${divisor} m=${m} t=${time}`)
          checked++
        }
      }
      // 整数毫秒的时刻（.osu 的物件时刻都是整数），跨过 timingPoint 之前的负时刻。
      for (let time = time0 - 1500; time < time0 + 4000; time += 7) {
        assert.equal(closestBeatDivisor(tp, time), officialReferenceDivisor(tp, time), `BL=${beatLength} T0=${time0} t=${time}`)
        checked++
      }
    }
  }
  assert.ok(checked > 8000, `扫描点数只有 ${checked}`)
})

test('divisorTint 覆盖全部 PREDEFINED_DIVISORS，且 1/2/3/4 互不相同', () => {
  const seen = new Set<number>()
  for (const d of PREDEFINED_DIVISORS) seen.add(divisorTint(d))
  // 1/2/3/4/6/8/12/16 各自一组，5/7/9 同组：共 9 种颜色。
  assert.equal(seen.size, 9)
  assert.notEqual(divisorTint(1), divisorTint(2))
  assert.notEqual(divisorTint(2), divisorTint(3))
  assert.notEqual(divisorTint(3), divisorTint(4))
})

test('divisorTint 对未知除数回退到 5/7/9 同组色，不抛错', () => {
  assert.equal(divisorTint(999), divisorTint(5))
})

test('12 与 6 不同色（官方 YellowDarker 与 YellowDark 分属不同组，BindableBeatDivisor.cs:126-130）', () => {
  assert.notEqual(divisorTint(12), divisorTint(6))
})

test('12 与 5/7/9 不同色，12 与 8 不同色', () => {
  assert.notEqual(divisorTint(12), divisorTint(5))
  assert.notEqual(divisorTint(12), divisorTint(8))
})

test('beatDivisorTintAt：按时刻所在的计时点查网格，换速后网格随之改变（mania、osu!、catch 共用的入口）', () => {
  const cp = new ControlPointInfo()
  cp.add(0, timingPoint(0, 500))
  cp.add(2000, timingPoint(2000, 300))
  assert.equal(beatDivisorTintAt(cp, 1250), divisorTint(2)) // 第一段：1250 = 2.5 拍
  assert.equal(beatDivisorTintAt(cp, 2300), divisorTint(1)) // 第二段拍长 300：2000 + 300 是整拍（沿用第一段的 500 则不是）
  assert.equal(beatDivisorTintAt(cp, 2150), divisorTint(2)) // 第二段的半拍
})

test('beatDivisorTintAt：没有计时点时用默认的 1000 ms 拍长（官方 TimingControlPoint.DEFAULT）', () => {
  const cp = new ControlPointInfo()
  assert.equal(beatDivisorTintAt(cp, 3000), divisorTint(1))
  assert.equal(beatDivisorTintAt(cp, 3500), divisorTint(2))
})
