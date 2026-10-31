// 19i 段 A：catch 的 HR 位置扰动（`CatchBeatmapProcessor.cs:116-210`）在 float32 上逐步算。seam 是导出的
// `applyHardRockOffset`；rng 是 `HardRockRng` 接口的替身，返回值由用例钉死（只有 nextBool / nextRange 两个方法）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyHardRockOffset, type HardRockRng } from './catchHardRockOffset.ts'

const stub = (right: boolean, range: number): HardRockRng => ({ nextBool: () => right, nextRange: () => range })

test('applyRandomOffset 的右侧越界判定在 float 上（CatchBeatmapProcessor.cs:176）：492.00003f + 20 舍入成 512.0f ≤ 512，取加号得 512；双精度和 512.00003 > 512 会取减号得 472', () => {
  const x = Math.fround(492.00003)
  // positionDiff = 0 ⇒ applyRandomOffset(ref offsetPosition, timeDiff / 4d = 25, rng)；nextRange 替身返回 20，nextBool 为 true。
  const r = applyHardRockOffset(x, 1500, { lastPosition: x, lastStartTime: 1400 }, stub(true, 20))
  assert.equal(r.effectiveX, 512)
})

test('applyOffset 的 < 512 判定在 float 上（CatchBeatmapProcessor.cs:201）：300.1f + positionDiff 舍入成 512.0f，不 < 512，位置不动；双精度和 511.99998474 < 512 会挪动', () => {
  const x = Math.fround(300.1)
  // lastPosition = 2x − 512 + 2^-16 ⇒ positionDiff = x − lastPosition = 211.89997863769531（float 上精确）；
  // timeDiff = 1000，|positionDiff| < trunc(1000 / 3) = 333，进入 applyOffset；x + positionDiff = 512 − 2^-16 恰在两个 float 的中点，偶数舍入到 512。
  const lastPosition = 2 * x - 512 + 2 ** -16
  const r = applyHardRockOffset(x, 1000, { lastPosition, lastStartTime: 0 }, stub(false, 0))
  assert.equal(r.effectiveX, x)
})

test('positionDiff 是 float 减（CatchBeatmapProcessor.cs:133）：33f − 1e-6f 舍入成 33.0f，|33.0f| < trunc(100 / 3) = 33 不成立，不进 applyOffset，位置留在 33；双精度差 32.999999 < 33 会走 applyOffset 挪动到 66', () => {
  // lastPosition 取 float：f(1e-6) = 9.999999974752427e-7。33 − lastPosition 在双精度里是 32.999999，舍入到 float 得 33.0（最近的 float 是 33，距离 1e-6，另一个 float 32.99999618 距离 2.8e-6）。
  // 官方 `Math.Abs(positionDiff) < timeDiff / 3`：timeDiff = 1100 − 1000 = 100，int 除法得 33，与 float 比较时提升为 33.0f，33.0f < 33 为假，offsetPosition 不变。
  const r = applyHardRockOffset(33, 1100, { lastPosition: Math.fround(1e-6), lastStartTime: 1000 }, stub(false, 0))
  assert.equal(r.effectiveX, 33)
  assert.equal(r.nextState.lastPosition, 33)
})

test('null 分支的早返回也夹到 EffectiveX（19i 段 A 8c，D387）：首个物件 x = -40，effectiveX 为 0（XOffset = 0，clamp(fround(-40 + 0), 0, 512)，CatchHitObject.cs:72）；nextState.lastPosition 仍是未夹的 -40（CatchBeatmapProcessor.cs:127）', () => {
  // lastPosition === null：早返回。XOffset = 0 ⇒ EffectiveX = clamp(-40 + 0) = clamp(-40) = 0；lastPosition = OriginalX = -40（未夹）。
  const r = applyHardRockOffset(-40, 1000, { lastPosition: null, lastStartTime: 0 }, stub(false, 0))
  assert.equal(r.effectiveX, 0)
  assert.equal(r.nextState.lastPosition, -40)
})

test('timeDiff > 1000 的早返回也夹到 EffectiveX（19i 段 A 8c，D387）：x = 560，effectiveX 为 512（clamp(560 + 0, 0, 512)）；nextState.lastPosition 仍是未夹的 560（CatchBeatmapProcessor.cs:140）', () => {
  // lastPosition = 100（非 null、非 0）；timeDiff = 1500 − 0 = 1500 > 1000：早返回，XOffset = 0 ⇒ EffectiveX = clamp(560) = 512；lastPosition = OriginalX = 560。
  const r = applyHardRockOffset(560, 1500, { lastPosition: 100, lastStartTime: 0 }, stub(false, 0))
  assert.equal(r.effectiveX, 512)
  assert.equal(r.nextState.lastPosition, 560)
})

test('timeDiff 是 (int)(startTime − lastStartTime)，先减后截断（19i 段 A 8c，D387）：lastStartTime 0.6、startTime 1001.4，(int)(1001.4 − 0.6) = (int)1000.8 = 1000，不 > 1000，走偏移分支；先截断再减会得 1001 − 0 = 1001，误走早返回', () => {
  // positionDiff = 100 − 100 = 0 ⇒ applyRandomOffset(100, timeDiff / 4d = 250, rng)；stub(true, 20)：nextBool = true，rand = min(20, nextRange = 20) = 20，100 + 20 = 120 ≤ 512 ⇒ 120。
  // 偏移分支不更新状态（CatchBeatmapProcessor.cs:145-149 的 return 在赋值之前），nextState 仍是传入的 state，lastStartTime 留在 0.6。
  const r = applyHardRockOffset(100, 1001.4, { lastPosition: 100, lastStartTime: 0.6 }, stub(true, 20))
  assert.equal(r.effectiveX, 120)
  assert.equal(r.nextState.lastStartTime, 0.6)
})
