// 43u：`officialEasing.ts` 的单测。期望值是对着 osu-framework `DefaultEasingFunction.cs:126-133`（`pinned-framework-2026.629.0`）的公式手算出的字面值（Python 复算，6 位小数）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inQuad, inQuint, linearEasingCss, outElastic, outElasticHalf, outElasticQuarter, outQuad, outQuart, outQuint, outCubic } from './officialEasing.ts'

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} ≠ ${expected}`)

test('outElasticHalf：端点 0 / 1，过冲点与官方公式一致', () => {
  close(outElasticHalf(0), 0)
  close(outElasticHalf(0.1), 0.749951)
  close(outElasticHalf(0.25), 1.152971)
  close(outElasticHalf(0.5), 0.984131)
  close(outElasticHalf(1), 1)
})

test('outElastic：端点 0 / 1，过冲点与官方公式一致', () => {
  close(outElastic(0), 0)
  close(outElastic(0.1), 1.249951)
  close(outElastic(0.25), 0.91149)
  close(outElastic(0.5), 1.015381)
  close(outElastic(1), 1)
})

test('outElasticQuarter：端点 0 / 1，过冲点与官方公式一致（49k；字面值由 DefaultEasingFunction.cs:132-133 的公式独立算出，6 位小数）', () => {
  close(outElasticQuarter(0), 0)
  close(outElasticQuarter(0.1), 0.567036)
  close(outElasticQuarter(0.2), 0.875098)
  close(outElasticQuarter(0.25), 0.954369)
  close(outElasticQuarter(0.3), 1.000146)
  close(outElasticQuarter(0.5), 1.027307)
  close(outElasticQuarter(0.75), 1.004272)
  close(outElasticQuarter(1), 1)
})

test('148：OutCubic 与 DefaultEasingFunction.cs:62-63（`--time * time * time + 1`）一致（字面值手算：t=0.5 → 0.875）', () => {
  close(outCubic(0), 0)
  close(outCubic(0.5), 0.875)
  close(outCubic(1), 1)
})

test('118：OutQuad（Easing.Out）、InQuad（Easing.In）、OutQuart、InQuint 与 DefaultEasingFunction.cs:46-85 的公式一致（字面值手算）', () => {
  close(outQuad(0.5), 0.75)
  close(inQuad(0.5), 0.25)
  close(outQuart(0.5), 0.9375)
  close(inQuint(0.5), 0.03125)
  for (const f of [outQuad, inQuad, outQuart, inQuint]) {
    close(f(0), 0)
    close(f(1), 1)
  }
})

test('outQuint：1 − (1 − t)^5', () => {
  close(outQuint(0), 0)
  close(outQuint(0.5), 0.96875)
  close(outQuint(1), 1)
})

test('linearEasingCss：取 4 段 = 5 个点，首尾是 0 与 1，中间点是缓动在 1/4、1/2、3/4 处的值（4 位小数）', () => {
  // 1/4 处 1.152971、1/2 处 0.984131 取自上面的字面值；3/4 处 0.999634。
  assert.equal(linearEasingCss(outElasticHalf, 4), 'linear(0, 1.153, 0.9841, 0.9996, 1)')
  // 49k：OutElasticQuarter 在 1/4、1/2、3/4 处的值（上面 outElasticQuarter 的字面值，4 位小数）。
  assert.equal(linearEasingCss(outElasticQuarter, 4), 'linear(0, 0.9544, 1.0273, 1.0043, 1)')
})
