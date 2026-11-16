// 123：抽屉进出场的缓动采样。`slideDrawer` 本体要 DOM，由 `tests/123-settings-drawer.spec.ts` 在浏览器里逐帧验；这里只核 CSS `linear()` 采样与官方 OutQuint 的最大偏差。

import test from 'node:test'
import assert from 'node:assert/strict'
import { quintOutLinearEasing } from './drawerAnimator.ts'

function parseStops(expr: string): number[] {
  const match = /^linear\((.*)\)$/.exec(expr)
  assert.ok(match, expr)
  return match![1]!.split(',').map((s) => Number(s.trim()))
}

test('linear() 采样：端点 0 与 1，单调不减，与官方 OutQuint 1 − (1 − t)^5 的最大偏差小于 0.005', () => {
  const stops = parseStops(quintOutLinearEasing())
  assert.equal(stops[0], 0)
  assert.equal(stops[stops.length - 1], 1)
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i]! >= stops[i - 1]!)
  const n = stops.length - 1
  let worst = 0
  for (let k = 0; k <= 2000; k++) {
    const t = k / 2000
    const x = t * n
    const i = Math.min(Math.floor(x), n - 1)
    const approx = stops[i]! + (stops[i + 1]! - stops[i]!) * (x - i)
    worst = Math.max(worst, Math.abs(approx - (1 - Math.pow(1 - t, 5))))
  }
  assert.ok(worst < 0.005, `最大偏差 ${worst}`)
})
