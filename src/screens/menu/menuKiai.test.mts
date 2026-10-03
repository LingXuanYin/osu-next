// menuKiai 纯函数核实：侧翼闪光 alpha/触发拍、喷泉触发时机（进入 kiai 的那一帧语义）、
// 粒子横向初速运动学。全部离线可测（时间与 rng 均注入），不涉及任何命令式外壳。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SIDE_FLASH_AMPLITUDE_DEAD_ZONE,
  SIDE_FLASH_ALPHA_MULTIPLIER,
  SIDE_FLASH_KIAI_MULTIPLIER,
  SIDE_FLASH_BOX_FADE_IN_MS,
  sideFlashAlpha,
  sideFlashEnvelopeAlpha,
  shouldFlashLeft,
  shouldFlashRight,
  computeBeatIndex,
  LOGO_VISUALISER_DEFAULT_ALPHA,
  LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS,
  logoVisualiserAmplitudeAdjust,
  logoVisualiserAlphaPulseTarget,
  logoVisualiserAlphaPulse,
  FOUNTAIN_NEAR_EFFECT_POINT_MS,
  INITIAL_FOUNTAIN_TRIGGER_STATE,
  stepFountainTrigger,
  pickFountainDirection,
  fountainShootTargets,
  fountainParticleVelocityX,
  fountainParticleVelocityY,
  fountainParticleDisplacement,
  fountainParticlePositionAtProgress,
  fountainParticleScaleAtProgress,
  fountainParticleAlphaAtProgress,
  FOUNTAIN_Y_VELOCITY_BASE,
  FOUNTAIN_Y_VELOCITY_RANDOM_VARIANCE,
  FOUNTAIN_PARTICLE_GRAVITY,
  FOUNTAIN_PARTICLE_DURATION_MAX,
  FOUNTAIN_START_POSITION_X,
  FOUNTAIN_START_POSITION_Y,
  FOUNTAIN_START_ANGLE_VARIANCE_RAD,
  FOUNTAIN_END_ANGLE_VARIANCE_RAD,
  fountainParticleStartAngleRad,
  fountainParticleEndAngleRad,
  fountainParticleAngleAtProgressRad,
  analyserPeakAmplitude,
  type FountainDirection,
} from './menuKiai.ts'

test('sideFlashAlpha：amplitude 恰在 dead zone 上时被 clamp 到 0.1（kiai 与否都一样）', () => {
  // 官方 Math.Clamp(0.1 + (0.25 - 0.25)/m, 0.1, 1) = Math.Clamp(0.1, 0.1, 1) = 0.1。
  assert.equal(sideFlashAlpha(SIDE_FLASH_AMPLITUDE_DEAD_ZONE, false), 0.1)
  assert.equal(sideFlashAlpha(SIDE_FLASH_AMPLITUDE_DEAD_ZONE, true), 0.1)
})

test('sideFlashAlpha：dead zone 以下的振幅同样被 clamp 到 0.1，不会掉到 0.1 以下', () => {
  assert.equal(sideFlashAlpha(0, false), 0.1)
  assert.equal(sideFlashAlpha(-1, true), 0.1)
})

test('sideFlashAlpha：amplitude=0.6 时 kiai/非 kiai 是两个不同的除数的具体值，且不相等', () => {
  // 手算：
  //   非 kiai：0.1 + (0.6 - 0.25) / ((1-0.25)/0.55) = 0.1 + 0.35 / 1.36363636... = 0.3566666666...
  //    kiai ：0.1 + (0.6 - 0.25) / ((1-0.25*0.95)/0.8) = 0.1 + 0.35 / 0.953125   = 0.4672131147...
  const normal = sideFlashAlpha(0.6, false)
  const kiai = sideFlashAlpha(0.6, true)

  assert.ok(Math.abs(normal - 0.35666666666666665) < 1e-12, `normal=${normal}`)
  assert.ok(Math.abs(kiai - 0.4672131147540984) < 1e-12, `kiai=${kiai}`)

  // 两个除数不同（alpha_multiplier vs kiai_multiplier），因此不是简单的 2 倍关系。
  assert.notEqual(normal, kiai)
  assert.ok(Math.abs(kiai - normal * 2) > 1e-3, 'kiai 结果不应该是非 kiai 结果的 2 倍')
  assert.notEqual(SIDE_FLASH_ALPHA_MULTIPLIER, SIDE_FLASH_KIAI_MULTIPLIER)
})

test('sideFlashAlpha：很大的 amplitude 被 clamp 到恰好 1', () => {
  assert.equal(sideFlashAlpha(5, false), 1)
  assert.equal(sideFlashAlpha(5, true), 1)
  assert.equal(sideFlashAlpha(Number.MAX_SAFE_INTEGER, true), 1)
})

test('computeBeatIndex：正常值 floor((trackTime - timingPointTime) / beatLength)', () => {
  // (2600 - 1000) / 500 = 3.2 -> floor = 3
  assert.equal(computeBeatIndex(2600, 1000, 500), 3)
  // 拍点正上方：恰为整数拍。
  assert.equal(computeBeatIndex(2000, 1000, 500), 2)
  assert.equal(computeBeatIndex(1000, 1000, 500), 0)
})

test('computeBeatIndex：beatLength <= 0（病态数据）返回 0，不产出 NaN/Infinity', () => {
  assert.equal(computeBeatIndex(2600, 1000, 0), 0)
  assert.equal(computeBeatIndex(2600, 1000, -500), 0)
  assert.equal(computeBeatIndex(123, 0, Number.NaN), 0)
})

test('computeBeatIndex：trackTimeMs 早于 timingPointTimeMs 时返回负数', () => {
  // (500 - 1000) / 500 = -1 -> floor = -1
  assert.equal(computeBeatIndex(500, 1000, 500), -1)
  // (0 - 1000) / 500 = -2
  assert.equal(computeBeatIndex(0, 1000, 500), -2)
})

test('shouldFlashLeft/Right：kiai 时偶拍只左、奇拍只右', () => {
  for (const beatIndex of [0, 2, 4]) {
    assert.equal(shouldFlashLeft(beatIndex, true, 4), true, `left beat ${beatIndex}`)
    assert.equal(shouldFlashRight(beatIndex, true, 4), false, `right beat ${beatIndex}`)
  }
  for (const beatIndex of [1, 3, 5]) {
    assert.equal(shouldFlashLeft(beatIndex, true, 4), false, `left beat ${beatIndex}`)
    assert.equal(shouldFlashRight(beatIndex, true, 4), true, `right beat ${beatIndex}`)
  }
})

test('shouldFlashLeft/Right：非 kiai 时小节起点两者都触发，其余拍都不触发', () => {
  const numerator = 4
  for (const beatIndex of [0, 4, 8]) {
    assert.equal(shouldFlashLeft(beatIndex, false, numerator), true, `left beat ${beatIndex}`)
    assert.equal(shouldFlashRight(beatIndex, false, numerator), true, `right beat ${beatIndex}`)
  }
  for (const beatIndex of [1, 2, 3]) {
    assert.equal(shouldFlashLeft(beatIndex, false, numerator), false, `left beat ${beatIndex}`)
    assert.equal(shouldFlashRight(beatIndex, false, numerator), false, `right beat ${beatIndex}`)
  }
})

test('stepFountainTrigger：(a) 持续非 kiai 不发射，状态保持 false', () => {
  const result = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, false, 1000, 1000)
  assert.equal(result.shouldShoot, false)
  assert.equal(result.state.isTriggered, false)
})

test('stepFountainTrigger：(b) 首次进入 kiai 且距 effectPoint 很近时发射，状态置 true', () => {
  const result = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, true, 1100, 1000)
  assert.equal(result.shouldShoot, true)
  assert.equal(result.state.isTriggered, true)
})

test('stepFountainTrigger：(c) kiai 持续期间下一帧不再重复发射（传入态已 true）', () => {
  const first = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, true, 1100, 1000)
  assert.equal(first.shouldShoot, true)

  const second = stepFountainTrigger(first.state, true, 1200, 1000)
  assert.equal(second.shouldShoot, false)
  assert.equal(second.state.isTriggered, true)

  const third = stepFountainTrigger(second.state, true, 1300, 1000)
  assert.equal(third.shouldShoot, false)
  assert.equal(third.state.isTriggered, true)
})

test('stepFountainTrigger：(d) 从 kiai 区间中段 seek 进来（初始 false 但已远于 500ms）不发射', () => {
  // |1600 - 1000| = 600 >= 500。
  const result = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, true, 1600, 1000)
  assert.equal(result.shouldShoot, false)
  assert.equal(result.state.isTriggered, true)
})

test('修复轮 2 item 9：500ms 边界——恰好等于 500 不算"近"（官方 `< 500`，不是 `<= 500`）', () => {
  // |1500 - 1000| = 500，不满足 `< 500`，不应发射。
  const atBoundary = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, true, 1500, 1000)
  assert.equal(atBoundary.shouldShoot, false)
  assert.equal(FOUNTAIN_NEAR_EFFECT_POINT_MS, 500)

  // |1499.9 - 1000| = 499.9 < 500，应发射——证明上一条不是"whatever 输入都不发射"的弱断言。
  const justInside = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, true, 1499.9, 1000)
  assert.equal(justInside.shouldShoot, true)

  // 反向边界同理：|500.1 - 1000| = 499.9 < 500。
  const justInsideBelow = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, true, 500.1, 1000)
  assert.equal(justInsideBelow.shouldShoot, true)
})

test('stepFountainTrigger：(e) kiai 结束后状态复位，再次进入且仍在 500ms 内会再次发射', () => {
  // 完整流程：非 kiai -> 进入 kiai(近) -> kiai 结束 -> 再次进入 kiai(近)。
  const idle = stepFountainTrigger(INITIAL_FOUNTAIN_TRIGGER_STATE, false, 0, 1000)
  assert.equal(idle.shouldShoot, false)
  assert.equal(idle.state.isTriggered, false)

  const enter1 = stepFountainTrigger(idle.state, true, 1100, 1000)
  assert.equal(enter1.shouldShoot, true)
  assert.equal(enter1.state.isTriggered, true)

  const exit = stepFountainTrigger(enter1.state, false, 5000, 1000)
  assert.equal(exit.shouldShoot, false)
  assert.equal(exit.state.isTriggered, false)

  const enter2 = stepFountainTrigger(exit.state, true, 6100, 6000)
  assert.equal(enter2.shouldShoot, true, '第二次进入 kiai 且距 effectPoint 100ms，应再次发射')
  assert.equal(enter2.state.isTriggered, true)
})

test('pickFountainDirection：注入固定 rng 得到 -1 / 0 / 1 三档', () => {
  // floor(0 * 3) - 1      = -1
  // floor(0.4 * 3) - 1    = floor(1.2) - 1 = 0
  // floor(0.9999 * 3) - 1 = floor(2.9997) - 1 = 1
  assert.equal(pickFountainDirection(() => 0), -1)
  assert.equal(pickFountainDirection(() => 0.4), 0)
  assert.equal(pickFountainDirection(() => 0.9999), 1)
})

test('fountainShootTargets：三种 direction 的左右映射表精确匹配官方 switch', () => {
  const expected: Record<FountainDirection, { left: FountainDirection; right: FountainDirection }> = {
    '-1': { left: 1, right: -1 },
    '0': { left: 0, right: 0 },
    '1': { left: -1, right: 1 },
  }
  assert.deepEqual(fountainShootTargets(-1), expected['-1'])
  assert.deepEqual(fountainShootTargets(0), expected['0'])
  assert.deepEqual(fountainShootTargets(1), expected['1'])
})

test('fountainParticleVelocityX：direction=1、elapsed=0、variation=0 时等于 500', () => {
  // base = 1 * 500 * (1 - 2*(0/800)) = 500；rng=0.5 -> variance = 0.5*120 - 60 = 0。
  assert.equal(fountainParticleVelocityX(1, 0, () => 0.5), 500)
})

test('fountainParticleVelocityX：direction=1、半程 elapsed=400 时衰减到 0', () => {
  // base = 1 * 500 * (1 - 2*(400/800)) = 500 * (1 - 1) = 0；variance = 0。
  assert.equal(fountainParticleVelocityX(1, 400, () => 0.5), 0)
})

test('fountainParticleVelocityX：rng 返回 0/1 时 variance 精确落在 -60 / +60 边界', () => {
  // elapsed=0 时 base = 500（direction=1），于是可直接从结果反推 variance。
  const atLower = fountainParticleVelocityX(1, 0, () => 0)
  const atUpper = fountainParticleVelocityX(1, 0, () => 1)

  assert.equal(atLower - 500, -60)
  assert.equal(atUpper - 500, 60)

  // 同样验证 direction=-1（base = -500）时抖动仍然叠加在 base 上。
  assert.equal(fountainParticleVelocityX(-1, 0, () => 0) - -500, -60)
  assert.equal(fountainParticleVelocityX(-1, 0, () => 1) - -500, 60)
})

test('fountainParticleVelocityY：rng=0.5 时抖动为 0，结果恰为基准值 -1400', () => {
  assert.equal(fountainParticleVelocityY(() => 0.5), FOUNTAIN_Y_VELOCITY_BASE)
})

test('fountainParticleVelocityY：rng 边界 0/1 时精确落在 -1500 / -1300', () => {
  assert.equal(fountainParticleVelocityY(() => 0), FOUNTAIN_Y_VELOCITY_BASE - FOUNTAIN_Y_VELOCITY_RANDOM_VARIANCE)
  assert.equal(fountainParticleVelocityY(() => 1), FOUNTAIN_Y_VELOCITY_BASE + FOUNTAIN_Y_VELOCITY_RANDOM_VARIANCE)
})

// 修复轮 2（leader 裁定 2026-09-23 item 7，撤回"官方是标准抛体运动"的错误说法）：
// `dy = velocityY*tau + gravity*tau²`（无 0.5 系数），`tau = durationMs / FOUNTAIN_PARTICLE_DURATION_MAX`
// （固定 1000ms 常数，不是这颗粒子自己的寿命）。公式推导见 `menuKiai.ts` 该函数头注释。
test('fountainParticleDisplacement：官方 ParticleSpewer 位移公式（无 0.5 系数），具体数值手算比对', () => {
  // tau = 500/1000 = 0.5，velocityX=200，velocityY=-1400：
  //   dx = 200 * 0.5 = 100
  //   dy = -1400*0.5 + 800*0.5² = -700 + 200 = -500（旧的 0.5*g*t² 公式会算出 -600，两者不同）
  const { dx, dy } = fountainParticleDisplacement(200, -1400, 500)
  assert.ok(Math.abs(dx - 100) < 1e-9)
  assert.ok(Math.abs(dy - -500) < 1e-9)
})

test('fountainParticleDisplacement：寿命够长（接近 1000ms 上限）的粒子会在有生之年越过抛物线顶点回落，不是"永远只在上升段"', () => {
  // 顶点在 tau = -velocityY/(2*gravity) = 1400/1600 = 0.875（=875ms），在最长寿命 1000ms 以内。
  const apexTau = Math.abs(FOUNTAIN_Y_VELOCITY_BASE) / (2 * FOUNTAIN_PARTICLE_GRAVITY)
  assert.ok(apexTau * FOUNTAIN_PARTICLE_DURATION_MAX < FOUNTAIN_PARTICLE_DURATION_MAX, '顶点应落在最长寿命以内')

  const atApex = fountainParticleDisplacement(0, FOUNTAIN_Y_VELOCITY_BASE, apexTau * FOUNTAIN_PARTICLE_DURATION_MAX)
  const atMaxDuration = fountainParticleDisplacement(0, FOUNTAIN_Y_VELOCITY_BASE, FOUNTAIN_PARTICLE_DURATION_MAX)

  // 顶点处 dy 数值上手算 -612.5，寿命终点（1000ms）回落到 -600——比顶点处"更不负"，即已经往下掉了。
  assert.ok(Math.abs(atApex.dy - -612.5) < 1e-9, `atApex.dy=${atApex.dy}`)
  assert.ok(Math.abs(atMaxDuration.dy - -600) < 1e-9, `atMaxDuration.dy=${atMaxDuration.dy}`)
  assert.ok(atMaxDuration.dy > atApex.dy, '寿命终点应比顶点处更接近 0（已经回落），而不是持续更负')
})

test('fountainParticleDisplacement：direction=0（无横向初速）时 dx 恒为 0', () => {
  const { dx } = fountainParticleDisplacement(0, FOUNTAIN_Y_VELOCITY_BASE, 700)
  assert.equal(dx, 0)
})

// 修复轮 2（leader 裁定 2026-09-23 item 2，撤回修复轮 1 的 `analyserByteAverage`）：
// 时域峰值电平——近似官方 `ChannelAmplitudes.LeftChannel`/`RightChannel`。
test('analyserPeakAmplitude：全零样本给出振幅 0', () => {
  assert.equal(analyserPeakAmplitude(new Float32Array(8)), 0)
})

test('analyserPeakAmplitude：取绝对值最大者，负值峰值也能被正确识别', () => {
  const samples = new Float32Array([0.1, -0.9, 0.3, 0.2])
  // Float32Array 精度有限（~7 位有效数字），容差放宽到 1e-6，不用 1e-9。
  assert.ok(Math.abs(analyserPeakAmplitude(samples) - 0.9) < 1e-6)
})

test('analyserPeakAmplitude：不同的输入给出不同的振幅——这正是左右声道分离要证明的性质', () => {
  const quiet = analyserPeakAmplitude(new Float32Array([0.05, -0.03, 0.02]))
  const loud = analyserPeakAmplitude(new Float32Array([0.05, -0.85, 0.02]))
  assert.notEqual(quiet, loud)
  assert.ok(loud > quiet)
  // 与 sideFlashAlpha 串联：峰值电平这么大的差距，非 kiai 下 alpha 也必须不同——
  // 否则左右两个盒子会退化成同一个数，正是本轮要修的缺陷本身。
  assert.notEqual(sideFlashAlpha(quiet, false), sideFlashAlpha(loud, false))
})

test('analyserPeakAmplitude：空数组防御性返回 0，不产出 NaN', () => {
  assert.equal(analyserPeakAmplitude([]), 0)
})

// 修复轮 2（leader 裁定 2026-09-23 item 1）：完整两段包络——线性攻击（65ms 升到 target）+
// 二次方 ease-in 衰减（beatLength 内落回 0）。公式推导见 `menuKiai.ts` 该函数头注释。
test('sideFlashEnvelopeAlpha：触发前（elapsedMs<=0）恒为 0', () => {
  assert.equal(sideFlashEnvelopeAlpha(1, 0, 500), 0)
  assert.equal(sideFlashEnvelopeAlpha(1, -10, 500), 0)
})

test('sideFlashEnvelopeAlpha：攻击阶段线性升到 target，65ms 时恰好到顶', () => {
  const target = 0.8
  const at30 = sideFlashEnvelopeAlpha(target, 30, 500)
  assert.ok(Math.abs(at30 - (target * 30) / SIDE_FLASH_BOX_FADE_IN_MS) < 1e-9)
  assert.ok(Math.abs(sideFlashEnvelopeAlpha(target, SIDE_FLASH_BOX_FADE_IN_MS, 500) - target) < 1e-9)
})

test('sideFlashEnvelopeAlpha：衰减阶段按 Easing.In（二次方）落回 0，beatLength 处恰好到 0', () => {
  const target = 1
  const beatLength = 500
  // 衰减过半（p=0.5）：alpha = target*(1-0.25) = 0.75。
  const half = sideFlashEnvelopeAlpha(target, SIDE_FLASH_BOX_FADE_IN_MS + beatLength / 2, beatLength)
  assert.ok(Math.abs(half - 0.75) < 1e-9, `half=${half}`)
  // 衰减结束（decayElapsed=beatLength）：恰好落到 0。
  assert.equal(sideFlashEnvelopeAlpha(target, SIDE_FLASH_BOX_FADE_IN_MS + beatLength, beatLength), 0)
})

test('sideFlashEnvelopeAlpha：leader 举的具体例子——+30ms 与 +700ms（beatLength=500）数值不同', () => {
  const target = 0.9
  const beatLength = 500
  const at30 = sideFlashEnvelopeAlpha(target, 30, beatLength)
  const at700 = sideFlashEnvelopeAlpha(target, 700, beatLength)
  assert.notEqual(at30, at700)
  assert.ok(at30 > 0, '+30ms 仍在攻击阶段，应为正值')
  assert.equal(at700, 0, '+700ms 已经过了 65+500=565ms 的衰减窗口，应落到 0')
})

// 修复轮 5 item 5（核实第 4 轮一·5/五·2）：频谱环 kiai 拍 alpha 脉冲，公式推导见 `menuKiai.ts`
// 该函数头注释。
test('logoVisualiserAmplitudeAdjust：min(1, 0.4 + max(左,右))——官方 amplitudes.Maximum 代入', () => {
  assert.ok(Math.abs(logoVisualiserAmplitudeAdjust(0.2, 0.5) - 0.9) < 1e-9, '取两者较大值 0.5，0.4+0.5=0.9')
  assert.ok(Math.abs(logoVisualiserAmplitudeAdjust(0.5, 0.2) - 0.9) < 1e-9, '左右对称，取较大值不看谁在左谁在右')
  assert.equal(logoVisualiserAmplitudeAdjust(1, 1), 1, '0.4+1=1.4 被 clamp 到 1 的上限')
  assert.equal(logoVisualiserAmplitudeAdjust(0, 0), 0.4)
})

test('logoVisualiserAlphaPulseTarget：0.5 × 1.8 × amplitudeAdjust', () => {
  assert.ok(Math.abs(logoVisualiserAlphaPulseTarget(1) - 0.9) < 1e-9)
  assert.ok(Math.abs(logoVisualiserAlphaPulseTarget(0.4) - 0.36) < 1e-9)
})

test('logoVisualiserAlphaPulse：触发前（elapsedMs<=0）原样返回 startAlpha', () => {
  assert.equal(logoVisualiserAlphaPulse(LOGO_VISUALISER_DEFAULT_ALPHA, 0.9, 0, 500), LOGO_VISUALISER_DEFAULT_ALPHA)
  assert.equal(logoVisualiserAlphaPulse(0.7, 0.9, -10, 500), 0.7, 'elapsedMs<=0 时原样透传 startAlpha，不强行拉回基准')
})

test('logoVisualiserAlphaPulse：攻击阶段按 Easing.Out 从 startAlpha 升到 peak，60ms 时恰好到顶（startAlpha=基准时的既有形状）', () => {
  const peak = 0.9
  const at30 = logoVisualiserAlphaPulse(LOGO_VISUALISER_DEFAULT_ALPHA, peak, 30, 500)
  // Easing.Out: eased = p*(2-p)，p=30/60=0.5 时 eased=0.75。
  const expectedAt30 = LOGO_VISUALISER_DEFAULT_ALPHA + (peak - LOGO_VISUALISER_DEFAULT_ALPHA) * 0.75
  assert.ok(Math.abs(at30 - expectedAt30) < 1e-9, `at30=${at30} expected=${expectedAt30}`)
  assert.ok(
    Math.abs(logoVisualiserAlphaPulse(LOGO_VISUALISER_DEFAULT_ALPHA, peak, LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS, 500) - peak) < 1e-9,
    '攻击阶段结束时恰好到 peak',
  )
})

test('logoVisualiserAlphaPulse：衰减阶段线性落回固定基准 0.5（不受 startAlpha 影响），beatLength 处恰好到基准', () => {
  const peak = 0.9
  const beatLength = 500
  const half = logoVisualiserAlphaPulse(0.6, peak, LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS + beatLength / 2, beatLength)
  const expectedHalf = peak + (LOGO_VISUALISER_DEFAULT_ALPHA - peak) * 0.5
  assert.ok(Math.abs(half - expectedHalf) < 1e-9, `half=${half} expected=${expectedHalf}`)
  assert.equal(
    logoVisualiserAlphaPulse(0.6, peak, LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS + beatLength, beatLength),
    LOGO_VISUALISER_DEFAULT_ALPHA,
  )
})

// 修复轮 6 item 3（核实第 5 轮一·5/二·3，实测数据：A 组 0.864→0.500→0.720→0.838、A2 组两拍都
// 精确塌回 0.500）：官方 ClearTransforms() 不改当前值，攻击阶段应该从触发那一刻的真实 alpha
// 起跳，不是每次都被拉回基准。这里复刻"上一拍还没衰减完、下一拍就触发"的场景——第一拍触发、
// 走到衰减阶段中途（还没到基准）算出一个残余值，把这个残余值当第二拍的 startAlpha，断言第二拍
// 触发帧（elapsedMs=0）精确等于这个残余值，不是精确跌回 0.5（旧实现的可观测缺陷）。
test('logoVisualiserAlphaPulse：连续两拍——第二拍触发帧从第一拍的残余值起跳，不精确塌回基准 0.5', () => {
  const peak1 = 0.897
  const beatLength = 300 // A2 组用的短 beatLength，更容易撞上"衰减没走完就又触发"。
  // 第一拍：衰减阶段中途（攻击 60ms 之后再过 100ms），还没到基准。
  const residual = logoVisualiserAlphaPulse(LOGO_VISUALISER_DEFAULT_ALPHA, peak1, LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS + 100, beatLength)
  assert.ok(residual > LOGO_VISUALISER_DEFAULT_ALPHA, `残余值应该仍高于基准，residual=${residual}`)
  assert.notEqual(residual, LOGO_VISUALISER_DEFAULT_ALPHA)

  // 第二拍触发（elapsedMs=0，startAlpha=上一拍的残余值）：必须精确等于 residual，不是 0.5。
  const peak2 = 0.9
  const secondBeatAtTrigger = logoVisualiserAlphaPulse(residual, peak2, 0, beatLength)
  assert.equal(secondBeatAtTrigger, residual, '第二拍触发帧不应该精确塌回基准 0.5——旧实现（从固定基准起跳）在这里会失败')
  assert.notEqual(secondBeatAtTrigger, LOGO_VISUALISER_DEFAULT_ALPHA)
})

test('fountainParticlePositionAtProgress：progress=1 时与 fountainParticleDisplacement 完全一致（同一公式的特例）', () => {
  const a = fountainParticlePositionAtProgress(200, -1400, 500, 1)
  const b = fountainParticleDisplacement(200, -1400, 500)
  assert.equal(a.dx, b.dx)
  assert.equal(a.dy, b.dy)
})

test('fountainParticlePositionAtProgress：progress=0 时位移恒为原点', () => {
  const { dx, dy } = fountainParticlePositionAtProgress(300, -1400, 800, 0)
  assert.equal(dx, 0)
  assert.equal(dy, 0)
})

test('fountainParticlePositionAtProgress：X 分量对 progress 严格线性（无重力项），Y 分量在寿命过半时明显偏离直线插值（证明弧形而非直线段）', () => {
  const velocityX = 200
  const velocityY = FOUNTAIN_Y_VELOCITY_BASE // -1400
  const durationMs = 1000 // 寿命上限，顶点在 τ=0.875 以内，弧形最明显
  const half = fountainParticlePositionAtProgress(velocityX, velocityY, durationMs, 0.5)
  const end = fountainParticlePositionAtProgress(velocityX, velocityY, durationMs, 1)

  // X 线性：progress=0.5 处的 dx 恰是终点 dx 的一半。
  assert.ok(Math.abs(half.dx - end.dx * 0.5) < 1e-9)

  // Y 非线性：若渲染层仍在做"原点到终点"的直线插值，progress=0.5 处的 dy 应该恰为 end.dy*0.5；
  // 真实二次曲线在这一点会明显偏离（重力项在半程只占了终点重力项的 1/4，而不是 1/2）。
  const linearInterpolatedHalfDy = end.dy * 0.5
  assert.ok(Math.abs(half.dy - linearInterpolatedHalfDy) > 50)
})

test('fountainParticleScaleAtProgress：progress=0 时缩放恒为 1（不是此前渲染层写死的 0.3）', () => {
  assert.equal(fountainParticleScaleAtProgress(2.4, 0), 1)
  assert.equal(fountainParticleScaleAtProgress(1.9, 0), 1)
})

test('fountainParticleScaleAtProgress：progress=1 时缩放恰为 endScale', () => {
  assert.equal(fountainParticleScaleAtProgress(2.4, 1), 2.4)
})

test('fountainParticleAlphaAtProgress：progress=0/0.5/1 分别是 1/0.5/0', () => {
  assert.equal(fountainParticleAlphaAtProgress(0), 1)
  assert.equal(fountainParticleAlphaAtProgress(0.5), 0.5)
  assert.equal(fountainParticleAlphaAtProgress(1), 0)
})

test('kiaiTick 的提前 65ms 语义：拍 3（trackTime=3000, beatLength=1000）配合 3040ms 才生效的 kiai 效果点——不提前查时不触发，提前 65ms 查（earlyTrackTimeMs=3065）时右侧确实触发', () => {
  // 复刻 MainMenu.svelte 的 kiaiTick()：EffectPoint 与 beatIndex 都要用同一个"提前 65ms 后"的
  // 时刻去查（官方 BeatSyncedContainer.Update() 的 currentTrackTime = Clock.CurrentTime + early），
  // 这里不构造真实 ControlPointInfo，直接用手算的等价输入验证 computeBeatIndex + shouldFlashRight
  // 组合出的语义——effectPointAt(3040 生效)/timingPointAt(beatLength=1000, time=0) 换算成的
  // 等价入参就是下面两组数字。

  // 旧实现（bug）：不提前，直接用 trackTime=3000 查 EffectPoint——3000 < 3040，效果点还没生效，
  // kiai=false；非 kiai 公式下 beatIndex=3、timeSignature=4，3%4=3≠0，两侧都不触发。
  const unshiftedBeatIndex = computeBeatIndex(3000, 0, 1000)
  assert.equal(unshiftedBeatIndex, 3)
  assert.equal(shouldFlashRight(unshiftedBeatIndex, false, 4), false)

  // 新实现（本轮修复）：提前 65ms 后是 3065ms 查 EffectPoint——3065 >= 3040，kiai=true；
  // kiai 公式下 beatIndex=3（奇数）触发右侧。
  const shiftedBeatIndex = computeBeatIndex(3065, 0, 1000)
  assert.equal(shiftedBeatIndex, 3)
  assert.equal(shouldFlashRight(shiftedBeatIndex, true, 4), true)
})

// -------------------------------------------------------------------------------------------
// 修复轮 4 item 5：喷泉 StartPosition 偏移 + 自转（官方 StarFountain.cs:69-77，见 menuKiai.ts
// 对应常量/函数头注释的官方行号引用）。
// -------------------------------------------------------------------------------------------

test('FOUNTAIN_START_POSITION：官方 StartPosition=(0,50)，存档常量精确等于字面源码值', () => {
  assert.equal(FOUNTAIN_START_POSITION_X, 0)
  assert.equal(FOUNTAIN_START_POSITION_Y, 50)
})

test('fountainParticleStartAngleRad/EndAngleRad：rng 边界 0/1 精确落在 ±variance（弧度）', () => {
  assert.equal(fountainParticleStartAngleRad(() => 0), -FOUNTAIN_START_ANGLE_VARIANCE_RAD)
  assert.equal(fountainParticleStartAngleRad(() => 1), FOUNTAIN_START_ANGLE_VARIANCE_RAD)
  assert.equal(fountainParticleEndAngleRad(() => 0), -FOUNTAIN_END_ANGLE_VARIANCE_RAD)
  assert.equal(fountainParticleEndAngleRad(() => 1), FOUNTAIN_END_ANGLE_VARIANCE_RAD)
})

test('fountainParticleStartAngleRad：rng=0.5 时抖动为 0，恰为基准值 0（对称分布中点）', () => {
  assert.equal(fountainParticleStartAngleRad(() => 0.5), 0)
})

test('fountainParticleAngleAtProgressRad：progress=0/1 分别精确落在 startAngleRad/endAngleRad', () => {
  assert.equal(fountainParticleAngleAtProgressRad(-3, 1.5, 0), -3)
  assert.equal(fountainParticleAngleAtProgressRad(-3, 1.5, 1), 1.5)
})

test('fountainParticleAngleAtProgressRad：progress=0.5 时精确落在两端中点（线性插值）', () => {
  assert.equal(fountainParticleAngleAtProgressRad(-4, 2, 0.5), -1)
})
