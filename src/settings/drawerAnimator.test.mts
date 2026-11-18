// 123：抽屉进出场的缓动采样。`slideDrawer` 本体要 DOM，由 `tests/123-settings-drawer.spec.ts` 在浏览器里逐帧验；这里只核 CSS `linear()` 采样与官方 OutQuint 的最大偏差。

import test from 'node:test'
import assert from 'node:assert/strict'
import { prewarmDrawerLayout, quintOutLinearEasing } from './drawerAnimator.ts'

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

// 230：预热在同一个同步段里「打 data-leaving → 读布局 → 摘掉」，没打开过的抽屉才预热。
function fakeDrawer(dataset: Record<string, string>): { el: HTMLElement; reads: Array<string | undefined> } {
  const reads: Array<string | undefined> = []
  const el = {
    dataset,
    get offsetHeight(): number {
      reads.push(dataset.leaving)
      return 100
    },
  } as unknown as HTMLElement
  return { el, reads }
}

test('prewarmDrawerLayout：读布局时 data-leaving 已打上，读完立即摘掉', () => {
  const { el, reads } = fakeDrawer({})
  assert.equal(prewarmDrawerLayout(el), true)
  assert.deepEqual(reads, ['true'])
  assert.equal(el.dataset.leaving, undefined)
})

test('prewarmDrawerLayout：已经打开过 / 正在滑出的抽屉不动', () => {
  const cases: Array<Record<string, string>> = [{ shown: 'true' }, { shown: 'false' }, { shown: 'false', leaving: 'true' }]
  for (const dataset of cases) {
    const { el, reads } = fakeDrawer({ ...dataset })
    assert.equal(prewarmDrawerLayout(el), false)
    assert.deepEqual(reads, [])
    assert.deepEqual({ ...el.dataset }, dataset)
  }
})
