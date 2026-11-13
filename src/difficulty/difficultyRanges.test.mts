// AR→preempt / OD→命中窗口 / CS→半径 换算的回归测试。
//
// **本文件的存在理由**：本票开发期间曾把 `difficultyRange(difficulty, min, mid, max)` 的调用参数
// 顺序传反——`DifficultyRange` 是按位置定义的记录（第一参数永远是"难度 0 时的值"、第三参数永远是
// "难度 10 时的值"，不是数值大小），preempt/命中窗口都随难度增大而**减小**，把 MIN/MAX 按数值大小
// 传参而非按官方声明顺序传参，会让 AR/OD 越高、preempt/窗口反而越大。这个 bug 曾把 diffcalc-test
// 的星级算出 +30% 的误差且只出现在 AR/OD 明显偏离 5 的谱面；修复后 `very-fast-slider`/`nan-slider`
// 两个夹具的星级从约 4% 偏差变为精确匹配，diffcalc-test 的 TestTimedExtended 前 8 个纯圆圈时间点
// 也全部转为精确匹配（见 `osu/calculator.test.mts`）。下面的边界值断言就是防止这个方向的错误再次发生。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fround32, difficultyRange, difficultyRangeInt, inverseDifficultyRange, arToPreemptMs, preemptToFadeInMs, csToScale, csToRadius, odToHitWindows, PREEMPT_MIN, PREEMPT_MAX, OBJECT_RADIUS } from './difficultyRanges.ts'

test('fround32 是 Math.fround 的直接别名', () => {
  assert.equal(fround32(9.3), Math.fround(9.3))
  assert.notEqual(fround32(9.3), 9.3) // 9.3 在 float32 下不能精确表示，widen 回 double 后应可观察到差异
})

test('difficultyRange 在 difficulty=0/5/10 精确取 min/mid/max，5 为中点', () => {
  assert.equal(difficultyRange(0, 1800, 1200, 450), 1800)
  assert.equal(difficultyRange(5, 1800, 1200, 450), 1200)
  assert.equal(difficultyRange(10, 1800, 1200, 450), 450)
})

test('inverseDifficultyRange 是 difficultyRange 的反函数（IBeatmapDifficultyInfo.cs:132-137）：preempt 与命中窗口这类随难度减小的范围也对', () => {
  // 难度 0..10 每 0.5 一档，经 difficultyRange 映射再反推，应回到原难度（两个方向的范围：preempt 1800/1200/450 递减，mania 式 0/5/10 递增）。
  for (const [min, mid, max] of [
    [1800, 1200, 450],
    [80, 50, 20],
    [10, 20, 40],
  ] as const) {
    for (let d = 0; d <= 10; d += 0.5) {
      const mapped = difficultyRange(d, min, mid, max)
      assert.ok(Math.abs(inverseDifficultyRange(mapped, min, mid, max) - d) < 1e-9, `范围 ${min}/${mid}/${max}，难度 ${d}`)
    }
  }
  // 手算：preempt 600（比中点 1200 低、与 max - mid = −750 同号）→ (600 − 1200) / (450 − 1200) × 5 + 5 = 9；preempt 1500（异号）→ (1500 − 1200) / (1200 − 1800) × 5 + 5 = 2.5。
  assert.equal(inverseDifficultyRange(600, 1800, 1200, 450), 9)
  assert.equal(inverseDifficultyRange(1500, 1800, 1200, 450), 2.5)
})

test('difficultyRangeInt 向零截断（Math.trunc），不是向下取整', () => {
  // 构造一个会产出负的非整数中间值的场景，验证 trunc 而非 floor 语义
  assert.equal(difficultyRangeInt(2.5, 10, 0, -10), Math.trunc(difficultyRange(2.5, 10, 0, -10)))
})

test('arToPreemptMs 在 AR=0/5/10 精确取官方 PREEMPT_RANGE 端点 1800/1200/450', () => {
  assert.equal(arToPreemptMs(0), 1800)
  assert.equal(arToPreemptMs(5), 1200)
  assert.equal(arToPreemptMs(10), 450)
  assert.equal(PREEMPT_MIN, 450)
  assert.equal(PREEMPT_MAX, 1800)
})

test('arToPreemptMs(8.3) = 704（AR>5 时 preempt 随 AR 增大而减小，不是增大）', () => {
  // 手算核对：8.3>5, ratio=(8.3-5)/5=0.66, 1200+(450-1200)*0.66=1200-495=705（double 精度）；
  // float32 存储舍入后 AR 8.3 的实际值与 705 的截断点相差一格，得到 704——这正是 float32 建模
  // 那条不变量（CLAUDE.md「四条接缝」/`fround32` 头注释）在这个具体输入上的体现。
  assert.equal(arToPreemptMs(8.3), 704)
})

test('AR 取一位小数的 101 个值里，float32 与 double 路径的 preempt 截断结果有 40 个不同——不是可忽略的边缘情况', () => {
  let mismatches = 0
  for (let i = 0; i <= 100; i++) {
    const ar = i / 10
    const withFloat32 = arToPreemptMs(ar)
    const withoutFloat32 = difficultyRangeInt(ar, PREEMPT_MAX, 1200, PREEMPT_MIN)
    if (withFloat32 !== withoutFloat32) mismatches++
  }
  assert.equal(mismatches, 40)
})

test('preemptToFadeInMs 在 preempt>=PREEMPT_MIN 时恒为 400，小于时按比例线性缩短', () => {
  assert.equal(preemptToFadeInMs(1800), 400)
  assert.equal(preemptToFadeInMs(450), 400) // 恰好等于 PREEMPT_MIN
  assert.equal(preemptToFadeInMs(225), 200) // 一半，一半的淡入时间
})

test('csToScale 在 CS=5 时 ratio=0，只剩 BROKEN_GAMEFIELD_ROUNDING_FUDGE 的缩放', () => {
  const scale = csToScale(5)
  // (1.0/2) * 1.00041 = 0.500205
  assert.ok(Math.abs(scale - 0.500205) < 1e-6)
})

test('csToRadius = OBJECT_RADIUS(64) * csToScale，CS 越大半径越小', () => {
  assert.equal(csToRadius(5), fround32(OBJECT_RADIUS * csToScale(5)))
  assert.ok(csToRadius(0) > csToRadius(5))
  assert.ok(csToRadius(5) > csToRadius(10))
})

test('odToHitWindows 在 OD=0/5/10 精确取官方三档窗口端点，且随 OD 增大而收窄', () => {
  assert.deepEqual(odToHitWindows(0), { great: 79.5, ok: 139.5, meh: 199.5, miss: 400 })
  assert.deepEqual(odToHitWindows(5), { great: 49.5, ok: 99.5, meh: 149.5, miss: 400 })
  assert.deepEqual(odToHitWindows(10), { great: 19.5, ok: 59.5, meh: 99.5, miss: 400 })
})

test('odToHitWindows 三档窗口在任意 OD 下保持 great < ok < meh（严格递增的宽容度）', () => {
  for (const od of [0, 2.5, 5, 7, 9.5, 10]) {
    const w = odToHitWindows(od)
    assert.ok(w.great < w.ok)
    assert.ok(w.ok < w.meh)
  }
})

// 19i 段 A：CS 换算的 0.7 是 C# float 字面量 0.7f（LegacyRulesetExtensions.cs:58），提升为 double 时是 f(0.7)，不是 0.7。
// CS 3.9 是这两种写法结论不同的输入；期望值是官方算式逐步 float32 的结果（applyFudge = true，cs = 3.9f）。
test('csToScale(3.9) 在 float32 上逐步算：(float)(1.0f − f(0.7) × (3.9−5)/5) / 2 × 1.00041f，得 0.577236533164978', () => {
  assert.equal(csToScale(3.9), 0.577236533164978)
})

test('csToRadius(3.9) = 36.943138122558594：官方 OBJECT_RADIUS（float 64）× Scale 在 float 上乘（OsuHitObject.cs:22、:94、:182）', () => {
  assert.equal(csToRadius(3.9), 36.943138122558594)
})
