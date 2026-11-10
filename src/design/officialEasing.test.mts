// 43u：`officialEasing.ts` 的单测。期望值是对着 osu-framework `DefaultEasingFunction.cs:126-133`（`pinned-framework-2026.629.0`）的公式手算出的字面值（Python 复算，6 位小数）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { linearEasingCss, outElastic, outElasticHalf, outQuint } from './officialEasing.ts'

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

test('outQuint：1 − (1 − t)^5', () => {
  close(outQuint(0), 0)
  close(outQuint(0.5), 0.96875)
  close(outQuint(1), 1)
})

test('linearEasingCss：取 4 段 = 5 个点，首尾是 0 与 1，中间点是缓动在 1/4、1/2、3/4 处的值（4 位小数）', () => {
  // 1/4 处 1.152971、1/2 处 0.984131 取自上面的字面值；3/4 处 0.999634。
  assert.equal(linearEasingCss(outElasticHalf, 4), 'linear(0, 1.153, 0.9841, 0.9996, 1)')
})

test('SongSelect.svelte 里写死的 linear() 串与这里的公式一致（改公式或段数没同步样式时红）', () => {
  const css = readFileSync(new URL('../screens/SongSelect.svelte', import.meta.url), 'utf8')
  assert.ok(css.includes('transition: transform 500ms ' + linearEasingCss(outElasticHalf, 48)), 'Options 弹层打开的 OutElasticHalf 串与公式不一致')
  assert.ok(css.includes('transition: transform 1000ms ' + linearEasingCss(outElastic, 64)), 'Options 动作按钮松开的 OutElastic 串与公式不一致')
})
