// 27-1：回放失败指示器状态与音效判定的单测（`failIndicator.ts`）。
//
// 期望值不调用被测模块的 `applyEasing`，而是在下面把官方公式逐字抄成测试内的函数（`DefaultEasingFunction.cs`
// 的 `ApplyEasing` 分支），再用它手算中间态——这样实现里哪怕缓动序号错一位，这里也会红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  failIndicatorStateAt,
  stepFailSamplePlayback,
  trueGameplayRate,
  type FailIndicatorState,
  type FailSampleStep,
} from './failIndicator.ts'

// ---- 官方公式（测试内独立抄写，不依赖被测模块） ----

/** `DefaultEasingFunction.cs:84-85`：`--time * time * time * time * time + 1`。 */
const outQuint = (t: number): number => (t - 1) ** 5 + 1
/** `DefaultEasingFunction.cs:62-63`：`--time * time * time + 1`。 */
const outCubic = (t: number): number => (t - 1) ** 3 + 1
/** `DefaultEasingFunction.cs:13-14`、`:24`。 */
const ELASTIC_CONST = (2 * Math.PI) / 0.3
const ELASTIC_CONST2 = 0.3 / 4
const ELASTIC_OFFSET_HALF = 2 ** -10 * Math.sin((0.5 - ELASTIC_CONST2) * ELASTIC_CONST)
/** `DefaultEasingFunction.cs:129-130`：OutElasticHalf。 */
const outElasticHalf = (t: number): number =>
  2 ** (-10 * t) * Math.sin((0.5 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_HALF * t

/** 官方 `AudioFilter` 的低通初值（`AudioFilter.cs:16`、`:76`）；这里用它当调用方传入的空档位。 */
const LOWPASS_START = 22049
const T_FAIL = 5000

function at(nowMs: number, failTimeMs: number | null = T_FAIL): FailIndicatorState {
  return failIndicatorStateAt({ nowMs, failTimeMs, lowpassStartHz: LOWPASS_START })
}

const REST: FailIndicatorState = {
  visible: false,
  textAlpha: 0, // ReplayFailIndicator.cs:74 content.Alpha = 0
  scale: 1, // Drawable.cs:986 scale = Vector2.One
  trackFrequencyMultiplier: 1, // :32 BindableDouble(1)
  volumeMultiplier: 1, // :33 BindableDouble(1)
  highpassHz: 1, // AudioFilter.cs:73 HighPass 初值 1
  lowpassHz: LOWPASS_START, // AudioFilter.cs:76 LowPass 初值 MAX_LOWPASS_CUTOFF
}

function assertApprox(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

// ---- 初值与「T_fail 之前」 ----

test('指示器状态：T_fail 为 null（还没失败）时全部是官方初值，且不可见', () => {
  assert.deepEqual(at(0, null), REST)
  assert.deepEqual(at(1e9, null), REST)
})

test('指示器状态：T_fail 之前 1 ms（含倒放回去）输出与初值完全相同，不是终值', () => {
  assert.deepEqual(at(T_FAIL - 1), REST)
})

test('指示器状态：倒回 T_fail 之前时不再输出终值（倒放的设计意图，ReplayFailIndicator.cs:43-44）', () => {
  // 先前进到终点（扫频全部结束），再倒回 T_fail 之前一点：必须回到初值，而不是停在终值。
  const final = at(T_FAIL + 2000)
  const rewound = at(T_FAIL - 1)
  assert.equal(final.trackFrequencyMultiplier, 0)
  assert.equal(final.lowpassHz, 300)
  assert.equal(rewound.trackFrequencyMultiplier, 1)
  assert.equal(rewound.lowpassHz, LOWPASS_START)
  assert.equal(rewound.volumeMultiplier, 1)
  assert.equal(rewound.highpassHz, 1)
  assert.equal(rewound.scale, 1)
  assert.equal(rewound.textAlpha, 0)
  assert.equal(rewound.visible, false)
})

// ---- 边界 ----

test('指示器状态：边界——T_fail 恰好等于当前时刻（τ=0）：可见，开始值，瞬时项已经到位', () => {
  const s = at(T_FAIL)
  assert.equal(s.visible, true)
  assert.equal(s.textAlpha, 0) // OutQuint(0) = 0
  assertApprox(s.scale, 1, 'τ=0 时 OutElasticHalf(0)≈0，缩放为 1')
  assert.equal(s.trackFrequencyMultiplier, 1) // 线性 1 → 0 的起点
  assert.equal(s.volumeMultiplier, 0.5) // 瞬时：τ ≥ 0 即 0.5（TransformBindable.cs:27 的 time >= EndTime）
  assert.equal(s.highpassHz, 300) // 瞬时
  assert.equal(s.lowpassHz, LOWPASS_START) // OutCubic(0) = 0 → 起点
})

test('指示器状态：边界——扫频恰好结束（τ=1000）时频率为 0、缩放为 1.1、低通为 300（精确终点）', () => {
  const s = at(T_FAIL + 1000)
  assert.equal(s.trackFrequencyMultiplier, 0)
  assert.equal(s.scale, 1.1)
  assert.equal(s.lowpassHz, 300)
  assert.equal(s.visible, true)
})

test('指示器状态：文字淡入边界——τ=200 恰好到 1，之后保持 1', () => {
  assert.equal(at(T_FAIL + 200).textAlpha, 1)
  assert.equal(at(T_FAIL + 10000).textAlpha, 1)
})

// ---- 中间态：拿官方公式手算 ----

test('指示器状态：τ=500 的频率乘数是 0.5（TransformBindableTo 缺省线性，TransformableExtensions.cs:507）', () => {
  assert.equal(at(T_FAIL + 500).trackFrequencyMultiplier, 0.5)
})

test('指示器状态：τ=500 的低通 = 22049 + (300 − 22049) × OutCubic(0.5) = 3018.625（手算：OutCubic(0.5)=0.875）', () => {
  const expected = LOWPASS_START + (300 - LOWPASS_START) * outCubic(0.5)
  assert.equal(expected, 3018.625) // 手算值本身先钉死，避免两边同时错
  assert.equal(at(T_FAIL + 500).lowpassHz, 3018.625)
})

test('指示器状态：τ=500 的缩放 = 1 + 0.1 × OutElasticHalf(0.5)（官方公式独立算）', () => {
  assertApprox(at(T_FAIL + 500).scale, 1 + 0.1 * outElasticHalf(0.5), 'OutElasticHalf 中间态')
})

test('指示器状态：τ=100 的文字不透明度 = OutQuint(0.5) = 0.96875（手算：(−0.5)^5 + 1）', () => {
  assert.equal(at(T_FAIL + 100).textAlpha, 0.96875)
  assert.equal(outQuint(0.5), 0.96875)
})

test('指示器状态：τ=500 时瞬时项已经到位：音量 0.5、高通 300，与扫频进行到哪里无关', () => {
  const s = at(T_FAIL + 500)
  assert.equal(s.volumeMultiplier, 0.5)
  assert.equal(s.highpassHz, 300)
})

test('指示器状态：OutElasticHalf 在扫频中途会超过 1.1（弹性），但终点精确是 1.1', () => {
  // 只断言事实：中途存在超过 1.1 的采样点，终点是精确的 1.1。
  let overshoot = false
  for (let tau = 1; tau < 1000; tau += 1) {
    if (at(T_FAIL + tau).scale > 1.1) {
      overshoot = true
      break
    }
  }
  assert.ok(overshoot, 'OutElasticHalf 应该在 1000 ms 内越过终点 1.1（弹性），若没有说明曲线被写成了别的缓动')
  assert.equal(at(T_FAIL + 1000).scale, 1.1)
})

// ---- 单调性与无闩锁 ----

test('指示器状态：频率乘数与低通在扫频期间单调不增，文字不透明度在淡入期间单调不减', () => {
  let lastFreq = Infinity
  let lastLowpass = Infinity
  let lastAlpha = -Infinity
  for (let tau = 0; tau <= 1200; tau += 10) {
    const s = at(T_FAIL + tau)
    assert.ok(s.trackFrequencyMultiplier <= lastFreq, `频率在 τ=${tau} 处上升了`)
    assert.ok(s.lowpassHz <= lastLowpass, `低通在 τ=${tau} 处上升了`)
    lastFreq = s.trackFrequencyMultiplier
    lastLowpass = s.lowpassHz
  }
  for (let tau = 0; tau <= 200; tau += 5) {
    const s = at(T_FAIL + tau)
    assert.ok(s.textAlpha >= lastAlpha, `文字不透明度在 τ=${tau} 处回退了`)
    lastAlpha = s.textAlpha
  }
})

test('指示器状态：只由（当前时刻，T_fail）决定，与历史无关：前进、倒回、再前进到同一时刻，输出完全相同', () => {
  const probe = T_FAIL + 730
  const first = at(probe)
  at(T_FAIL + 5000) // 先跑到终点
  at(T_FAIL - 300) // 再倒回 T_fail 之前
  const again = at(probe)
  assert.deepEqual(again, first)
})

test('指示器状态：visible 只在 τ ≥ 0 时为真', () => {
  assert.equal(at(T_FAIL - 1).visible, false)
  assert.equal(at(T_FAIL).visible, true)
  assert.equal(at(T_FAIL + 1).visible, true)
})

// ---- 音效判定：逐字照 Update() ----

function step(initiated: boolean, nowMs: number, trueRate = 1, failTimeMs: number | null = T_FAIL): FailSampleStep {
  return stepFailSamplePlayback(initiated, { nowMs, failTimeMs, trueRate })
}

test('音效判定：未越过 T_fail 时不播', () => {
  assert.deepEqual(step(false, T_FAIL - 1), { initiated: false, action: 'none' })
})

test('音效判定：正向越过 T_fail（含恰好等于）且速率 > 0：播一次', () => {
  assert.deepEqual(step(false, T_FAIL), { initiated: true, action: 'play' })
  assert.deepEqual(step(false, T_FAIL + 1), { initiated: true, action: 'play' })
})

test('音效判定：已经播过之后，每一步都不再播（只播一次）', () => {
  assert.deepEqual(step(true, T_FAIL + 1), { initiated: true, action: 'none' })
  assert.deepEqual(step(true, T_FAIL + 2000), { initiated: true, action: 'none' })
})

test('音效判定：速率为 0 或负（方向反了）时即使越过 T_fail 也不播', () => {
  assert.deepEqual(step(false, T_FAIL + 5, 0), { initiated: false, action: 'none' })
  assert.deepEqual(step(false, T_FAIL + 5, -1), { initiated: false, action: 'none' })
})

test('音效判定：往回越过 T_fail：停，并复位（与速率无关）', () => {
  assert.deepEqual(step(true, T_FAIL - 1), { initiated: false, action: 'stop' })
  assert.deepEqual(step(true, T_FAIL - 1, 0), { initiated: false, action: 'stop' })
  assert.deepEqual(step(true, T_FAIL - 1, -1), { initiated: false, action: 'stop' })
})

test('音效判定：未播过时往回不产生任何动作', () => {
  assert.deepEqual(step(false, T_FAIL - 1), { initiated: false, action: 'none' })
})

test('音效判定：T_fail 为 null 时两条都不成立（C# 里 double 与 double? 比较为 false）', () => {
  assert.deepEqual(step(false, 1e9, 1, null), { initiated: false, action: 'none' })
  // 已经置位的标志不会因为 T_fail 为 null 被复位。
  assert.deepEqual(step(true, 1e9, 1, null), { initiated: true, action: 'none' })
})

test('音效判定：一段逐帧时间序列——播一次、倒回停、再越过再播一次（端到端的 Update 序列）', () => {
  const times = [T_FAIL - 500, T_FAIL - 1, T_FAIL, T_FAIL + 300, T_FAIL + 301, T_FAIL - 10, T_FAIL + 400, T_FAIL + 2000]
  let initiated = false
  const actions: string[] = []
  for (const nowMs of times) {
    const r = step(initiated, nowMs)
    initiated = r.initiated
    actions.push(r.action)
  }
  assert.deepEqual(actions, ['none', 'none', 'play', 'none', 'none', 'stop', 'play', 'none'])
})

// ---- GetTrueGameplayRate ----

test('trueGameplayRate：正向时钟 × mod 速率（GameplayClockExtensions.cs:17-21）', () => {
  assert.equal(trueGameplayRate(1, 1), 1)
  assert.equal(trueGameplayRate(1.5, 1.5), 1.5)
  assert.equal(trueGameplayRate(0.75, 0.75), 0.75)
})

test('trueGameplayRate：时钟速率为 0 时按方向 +1 计（GameplayClockExtensions.cs:17，Rate == 0 ? 1）', () => {
  assert.equal(trueGameplayRate(0, 1.5), 1.5)
})

test('trueGameplayRate：反向（负速率）时带负号，判定音效时就不会播', () => {
  assert.equal(trueGameplayRate(-1, 1.5), -1.5)
  assert.equal(trueGameplayRate(-2, 1), -1)
})
