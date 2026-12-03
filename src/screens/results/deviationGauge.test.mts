// #17 PR-B：命中偏差刻度条（G1）的几何：空局、正常、极端 UR 钉在两端、变速、不知道判定窗。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { createHitEvent, type HitEvent } from '../../scoring/hitEvent.ts'
import { calculateAverageHitError, computeUnstableRate } from '../../scoring/unstableRate.ts'
import { deviationGauge, gaugeDomainMs } from './deviationGauge.ts'

function hit(offset: number, rate = 1, result: HitResult = HitResult.Great): HitEvent {
  return createHitEvent({ timeOffsetMs: offset, gameplayRate: rate, result, hitObject: null, lastHitObject: null })
}

/** 整个模型里没有 NaN / Infinity（序列化后找）。 */
function assertFinite(model: unknown): void {
  const text = JSON.stringify(model, (_k, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? `BAD:${v}` : v))
  assert.ok(!text.includes('BAD:'), text)
}

test('没有命中（空局、全 miss）：读数都是 null，刻度照判定窗画，不出 NaN', () => {
  for (const events of [[], [hit(0, 1, HitResult.Miss), hit(0, 1, HitResult.Miss)]]) {
    const g = deviationGauge(events, 80)
    assert.equal(g.hits, 0)
    assert.equal(g.ur, null)
    assert.equal(g.meanMs, null)
    assert.equal(g.sigma, null)
    assert.equal(g.sigma2, null)
    assert.equal(g.needle, null)
    assert.equal(g.domainMs, 200, '2.5 × 80')
    assert.deepEqual(
      g.ticks.map((t) => [t.ms, t.kind]),
      [
        [-200, 'edge'],
        [-80, 'window'],
        [0, 'zero'],
        [80, 'window'],
        [200, 'edge'],
      ],
    )
    assertFinite(g)
  }
})

test('正常一局：UR 与平均偏差就是官方口径的值；±1σ 色块以平均为中心，窗占轨长 40%', () => {
  const events = [hit(-6), hit(14), hit(-6), hit(14)]
  const g = deviationGauge(events, 20)
  assert.equal(g.ur, computeUnstableRate(events))
  assert.equal(g.meanMs, calculateAverageHitError(events))
  assert.equal(g.meanMs, 4)
  assert.equal(g.ur, 100)
  assert.equal(g.domainMs, 50)
  assert.deepEqual(g.windowBand, { from: 0.3, to: 0.7, clampedFrom: false, clampedTo: false })
  // 平均 +4、σ 10 → −6..+14 → (−6 + 50) / 100 = 0.44 .. 0.64。
  assert.ok(Math.abs(g.sigma!.from - 0.44) < 1e-12 && Math.abs(g.sigma!.to - 0.64) < 1e-12, JSON.stringify(g.sigma))
  assert.ok(Math.abs(g.needle!.at - 0.54) < 1e-12)
  assert.equal(g.needle!.clamped, 0)
  assert.ok(g.sigma2!.from < g.sigma!.from && g.sigma2!.to > g.sigma!.to)
})

test('极端 UR：色块超出刻度的两端钉在轨端、标出被钉住，不画到轨外', () => {
  const g = deviationGauge([hit(-300), hit(300)], 20)
  assert.equal(g.ur, 3000)
  assert.deepEqual(g.sigma, { from: 0, to: 1, clampedFrom: true, clampedTo: true })
  assert.deepEqual(g.sigma2, { from: 0, to: 1, clampedFrom: true, clampedTo: true })
  assert.deepEqual(g.needle, { at: 0.5, clamped: 0 })
  assertFinite(g)
  // 平均偏差本身出界：指针钉在晚端。
  const late = deviationGauge([hit(190), hit(210)], 20)
  assert.deepEqual(late.needle, { at: 1, clamped: 1 })
  assert.equal(late.sigma!.clampedFrom, true)
  assert.equal(late.sigma!.from, 1)
  const early = deviationGauge([hit(-190), hit(-210)], 20)
  assert.deepEqual(early.needle, { at: 0, clamped: -1 })
})

test('只有一下命中（σ = 0）：色块退化成一点，仍有限', () => {
  const g = deviationGauge([hit(5)], 30)
  assert.equal(g.ur, 0)
  assert.equal(g.sigma!.from, g.sigma!.to)
  assertFinite(g)
})

test('变速（DT 1.5）：判定窗与指针都换成真实时间，UR 照官方逐事件除以速率', () => {
  const events = [hit(15, 1.5), hit(-15, 1.5)]
  const g = deviationGauge(events, 30)
  assert.equal(g.windowMs, 20, '谱面时间 30 ms 的窗在 1.5 倍速下是 20 ms')
  assert.equal(g.ur, 100, '±15 ÷ 1.5 = ±10 → σ 10')
  assert.equal(g.meanMs, 0)
  assert.equal(g.domainMs, 50)
})

test('不知道判定窗（catch、没有谱面的详情页）：刻度按偏差自己定，至少 ±50，没有窗带', () => {
  const g = deviationGauge([hit(-10), hit(10)], null)
  assert.equal(g.windowBand, null)
  assert.equal(g.domainMs, 50)
  assert.equal(g.ticks.length, 3)
  assert.equal(gaugeDomainMs(null, 40, 30), 120)
  assert.equal(gaugeDomainMs(null, null, null), 50)
  assert.equal(gaugeDomainMs(8, null, null), 30, '窗很窄时至少 ±30')
})
