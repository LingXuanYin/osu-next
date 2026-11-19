// 123：抽屉进出场的缓动采样。`slideDrawer` 本体要 DOM，由 `tests/123-settings-drawer.spec.ts` 在浏览器里逐帧验；这里只核 CSS `linear()` 采样与官方 OutQuint 的最大偏差。

import test from 'node:test'
import assert from 'node:assert/strict'
import { isDrawerWarmFocus, prewarmDrawerFocus, prewarmDrawerLayout, quintOutLinearEasing } from './drawerAnimator.ts'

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

// 280：预编聚焦要让 190 守卫认得。`prewarmDrawerFocus` 登记搜索框、聚焦、读焦点态样式、失焦、撤销登记；守卫（`App.svelte`）在 `focusin` 里问 `isDrawerWarmFocus`。
// 这里用假 DOM 复现守卫的顺序：`focus()` 里同步派发 `focusin`，守卫不放行就 `blur()`。
interface FakeInput {
  focus(): void
  blur(): void
}
function withFakeDom(run: (ctx: { search: FakeInput; drawer: HTMLElement; log: string[]; doc: { activeElement: unknown } }) => void): void {
  const g = globalThis as unknown as { document: unknown; getComputedStyle: unknown }
  const saved = { document: g.document, getComputedStyle: g.getComputedStyle }
  const log: string[] = []
  const doc = { activeElement: null as unknown, body: {}, documentElement: {} }
  doc.activeElement = doc.body
  const search: FakeInput = {
    focus() {
      doc.activeElement = search
      log.push('focus')
      // 190 守卫：收起期间的抽屉内 focusin，不是预编登记的目标就 blur。
      if (!isDrawerWarmFocus(search as unknown as EventTarget)) search.blur()
      else log.push('guard-pass')
    },
    blur() {
      if (doc.activeElement === search) doc.activeElement = doc.body
      log.push('blur')
    },
  }
  const drawer = { querySelector: (sel: string) => (sel.includes('settings-search') ? search : null) } as unknown as HTMLElement
  g.document = doc
  g.getComputedStyle = (el: unknown) => {
    log.push(`style:${doc.activeElement === el ? 'focused' : 'unfocused'}`)
    return { outlineStyle: 'solid' }
  }
  try {
    run({ search, drawer, log, doc })
  } finally {
    g.document = saved.document
    g.getComputedStyle = saved.getComputedStyle
  }
}

test('prewarmDrawerFocus：守卫放行登记的搜索框，焦点态样式在持有焦点时算掉，随后失焦并撤销登记', () => {
  withFakeDom(({ search, drawer, log }) => {
    assert.equal(prewarmDrawerFocus(drawer), true)
    assert.deepEqual(log, ['focus', 'guard-pass', 'style:focused', 'blur'])
    assert.equal(isDrawerWarmFocus(search as unknown as EventTarget), false, '预编结束后登记已撤销')
  })
})

test('登记只给预编自己的那一次聚焦：没预编时、预编之后、别的目标都不放行', () => {
  withFakeDom(({ search, drawer }) => {
    assert.equal(isDrawerWarmFocus(search as unknown as EventTarget), false, '没预编时不放行')
    prewarmDrawerFocus(drawer)
    assert.equal(isDrawerWarmFocus(search as unknown as EventTarget), false, '预编之后不放行')
    assert.equal(isDrawerWarmFocus(null), false)
    assert.equal(isDrawerWarmFocus({} as unknown as EventTarget), false)
  })
})

test('prewarmDrawerFocus：页面上已有别处的焦点时不聚焦（不抢正在输入的焦点）', () => {
  withFakeDom(({ drawer, log, doc }) => {
    doc.activeElement = { other: true }
    assert.equal(prewarmDrawerFocus(drawer), false)
    assert.deepEqual(log, [])
  })
})
