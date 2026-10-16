import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeVisibleRange, totalContentHeight, leadingSpacerHeight, trailingSpacerHeight } from './songSelectVirtualList.ts'
import { carouselLayout, carouselGeometry, songSelectMetrics, type PanelKind } from './songSelectLayout.ts'

const g = carouselGeometry(songSelectMetrics(1920, 1080), 849)
const uniform = (n: number, kind: PanelKind = 'set') => carouselLayout(g, Array.from({ length: n }, () => kind))
const mixed = (n: number) => {
  const cycle: PanelKind[] = ['group', 'set', 'beatmap', 'beatmap', 'beatmap', 'standalone', 'set', 'beatmap']
  return carouselLayout(g, Array.from({ length: n }, (_, i) => cycle[i % cycle.length]!))
}

/** 暴力版：线性扫描「与 [top, bottom) 相交的第一项 / 最后一项」，再套 overscan。 */
function bruteRange(layout: ReturnType<typeof carouselLayout>, scrollTop: number, viewportHeight: number, overscan: number) {
  const n = layout.count
  if (n <= 0) return { start: 0, end: 0 }
  const top = Math.max(0, scrollTop)
  const bottom = top + Math.max(0, viewportHeight)
  let first = n
  for (let i = 0; i < n; i++) {
    if (layout.tops[i]! + layout.heights[i]! > top) {
      first = i
      break
    }
  }
  let last = -1
  for (let i = 0; i < n; i++) if (layout.tops[i]! < bottom) last = i
  const start = Math.min(n, Math.max(0, first - overscan))
  const end = Math.max(start, Math.min(n, last + 2 + overscan))
  return { start, end }
}

test('computeVisibleRange: 空表返回空范围', () => {
  assert.deepEqual(computeVisibleRange({ scrollTop: 0, viewportHeight: 500, layout: carouselLayout(g, []) }), { start: 0, end: 0 })
})

test('computeVisibleRange: 顶部（scrollTop=0）start 裁剪到 0，不会出现负下标', () => {
  const layout = uniform(1000)
  const range = computeVisibleRange({ scrollTop: 0, viewportHeight: 5 * g.panelHeights.set, layout, overscan: 4 })
  // 视口正好盖住 5 项 => 相交项 0..4，end = 4 + 2 + 4 = 10
  assert.deepEqual(range, { start: 0, end: 10 })
})

test('computeVisibleRange: 变高度——二分结果与暴力线性扫描逐点一致（滚动位置扫过整张表，含项边界上的位置）', () => {
  for (const layout of [mixed(400), uniform(300, 'beatmap'), uniform(120, 'group')]) {
    for (const viewportHeight of [0, 1, 300, 849]) {
      for (const overscan of [0, 1, 4]) {
        const step = 7.3
        for (let st = -20; st < layout.total + 200; st += step) {
          assert.deepEqual(computeVisibleRange({ scrollTop: st, viewportHeight, layout, overscan }), bruteRange(layout, st, viewportHeight, overscan), `st=${st} vh=${viewportHeight} os=${overscan}`)
        }
        // 每个项的顶 / 底恰好落在视口边缘
        for (let i = 0; i < layout.count; i += 5) {
          for (const st of [layout.tops[i]!, layout.tops[i]! + layout.heights[i]!, layout.tops[i]! - viewportHeight]) {
            assert.deepEqual(computeVisibleRange({ scrollTop: st, viewportHeight, layout, overscan }), bruteRange(layout, st, viewportHeight, overscan), `边界 i=${i} st=${st}`)
          }
        }
      }
    }
  }
})

test('computeVisibleRange: 滚到底部时 end 被裁剪到 count，不会溢出', () => {
  const layout = mixed(100)
  const range = computeVisibleRange({ scrollTop: layout.total - 300, viewportHeight: 300, layout, overscan: 4 })
  assert.equal(range.end, 100)
  assert.ok(range.start < 100 && range.start >= 100 - 30)
})

test('computeVisibleRange: scrollTop 为负数时按 0 处理', () => {
  const layout = mixed(100)
  assert.deepEqual(computeVisibleRange({ scrollTop: -200, viewportHeight: 500, layout }), computeVisibleRange({ scrollTop: 0, viewportHeight: 500, layout }))
})

test('computeVisibleRange: scrollTop 远超内容总高时 start <= end <= count（筛选 / 收起让内容骤短、scroll 事件滞后）', () => {
  const layout = mixed(30)
  const range = computeVisibleRange({ scrollTop: 1_000_000, viewportHeight: 500, layout, overscan: 4 })
  assert.ok(range.start <= range.end && range.end <= layout.count, JSON.stringify(range))
  assert.equal(range.end, layout.count)
  // 没有任何项相交：first = count，start = count - overscan（落在末尾的 overscan 项上）
  assert.equal(range.start, layout.count - 4)
})

test('computeVisibleRange: overscan 默认值为 4', () => {
  const layout = mixed(200)
  assert.deepEqual(computeVisibleRange({ scrollTop: 1000, viewportHeight: 500, layout }), computeVisibleRange({ scrollTop: 1000, viewportHeight: 500, layout, overscan: 4 }))
})

test('computeVisibleRange: 等高退化——end 等于旧式 floor(st/h)+ceil(vh/h)+1+overscan，或比它大 1（多挂视口底下预留的一项）', () => {
  const h = g.panelHeights.set
  const layout = uniform(1000)
  for (const st of [0, 1, h - 0.5, h, h * 20, h * 20 + 3, h * 500 + 0.25]) {
    for (const vh of [h * 3, h * 8 + 5, 849]) {
      const r = computeVisibleRange({ scrollTop: st, viewportHeight: vh, layout, overscan: 4 })
      const oldFirst = Math.floor(st / h)
      const oldEnd = Math.min(1000, oldFirst + Math.ceil(vh / h) + 1 + 4)
      const oldStart = Math.min(1000, Math.max(0, oldFirst - 4))
      assert.equal(r.start, oldStart, `start st=${st} vh=${vh}`)
      assert.ok(r.end === oldEnd || r.end === Math.min(1000, oldEnd + 1), `end ${r.end} vs 旧式 ${oldEnd} (st=${st} vh=${vh})`)
    }
  }
})

test('totalContentHeight 就是前缀和的总高，空表为 0', () => {
  assert.equal(totalContentHeight(uniform(1000)), 1000 * g.panelHeights.set)
  assert.equal(totalContentHeight(carouselLayout(g, [])), 0)
})

test('leadingSpacerHeight/trailingSpacerHeight：三段高度相加 = 总高；前段 = 第 start-1 项的底；后段 = 总高 - 第 end-1 项的底', () => {
  const layout = mixed(777)
  for (const st of [0, 333.3, 5000, 20000, layout.total - 100, layout.total + 500]) {
    const range = computeVisibleRange({ scrollTop: st, viewportHeight: 849, layout })
    const lead = leadingSpacerHeight(layout, range)
    const trail = trailingSpacerHeight(layout, range)
    const rendered = range.end > range.start ? layout.tops[range.end - 1]! + layout.heights[range.end - 1]! - layout.tops[range.start]! : 0
    assert.equal(lead + rendered + trail, totalContentHeight(layout), `st=${st}`)
    if (range.start > 0) assert.equal(lead, layout.tops[range.start - 1]! + layout.heights[range.start - 1]!)
    else assert.equal(lead, 0)
    if (range.end < layout.count) assert.equal(trail, layout.total - (layout.tops[range.end - 1]! + layout.heights[range.end - 1]!))
    else assert.equal(trail, 0)
  }
})

test('trailingSpacerHeight 在 end 已经等于 count 时返回 0；空范围（end = 0）时是整张表的高', () => {
  const layout = uniform(100)
  assert.equal(trailingSpacerHeight(layout, { start: 90, end: 100 }), 0)
  assert.equal(trailingSpacerHeight(layout, { start: 0, end: 0 }), layout.total)
  assert.equal(leadingSpacerHeight(layout, { start: 0, end: 0 }), 0)
})

test('带间距的表（43n 的 gap 钩子）：spacer 与渲染段之间的间距算进下一项，三段仍相加到总高', () => {
  const layout = carouselLayout(g, Array.from({ length: 300 }, (_, i) => (i % 4 === 0 ? 'set' : 'beatmap')) as PanelKind[], (i) => (i % 5 === 0 ? 6 : -3))
  const range = computeVisibleRange({ scrollTop: 4000, viewportHeight: 849, layout })
  const lead = leadingSpacerHeight(layout, range)
  const trail = trailingSpacerHeight(layout, range)
  // 渲染段（从第 start 项的顶 - 它前面的间距起算）：前段 + 间距 + 渲染 + 后段 = 总高
  const renderedFromTop = layout.tops[range.end - 1]! + layout.heights[range.end - 1]! - layout.tops[range.start]!
  assert.equal(lead + layout.gaps[range.start]! + renderedFromTop + trail, layout.total)
})
