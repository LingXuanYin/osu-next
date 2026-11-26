// 137：所有筛选条件共用一个 250 ms 防抖（官方 `SongSelect.cs:874-885` `criteriaChanged`）。注入假定时器，不碰真时钟。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FILTER_DEBOUNCE_MS, FilterDebounce, filterInputsEqual, type FilterInputs } from './songSelectFilterDebounce.ts'

const BASE: FilterInputs = {
  searchQuery: '',
  sortMode: 'title',
  sortReversed: false,
  groupMode: 'none',
  starRange: { lower: 0, upper: 10 },
  scopedSetId: null,
}

function harness(initial: FilterInputs = BASE) {
  let clock = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  let nextId = 1
  const applied: FilterInputs[] = []
  let current = initial
  const debounce = new FilterDebounce({
    current: () => current,
    apply: (next) => {
      current = next
      applied.push(next)
    },
    schedule: (fn, ms) => {
      const id = nextId++
      timers.set(id, { at: clock + ms, fn })
      return id
    },
    cancel: (handle) => {
      timers.delete(handle as number)
    },
  })
  function advance(ms: number): void {
    const end = clock + ms
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      clock = due[1].at
      due[1].fn()
    }
    clock = end
  }
  return { debounce, advance, applied, get current() { return current }, pending: () => timers.size }
}

test('延时是官方的 250 ms', () => {
  assert.equal(FILTER_DEBOUNCE_MS, 250)
})

for (const [name, patch] of [
  ['排序方式', { sortMode: 'artist' }],
  ['排序方向', { sortReversed: true }],
  ['分组方式', { groupMode: 'difficulty' }],
  ['星级', { starRange: { lower: 2, upper: 6 } }],
  ['搜索文字', { searchQuery: 'ash' }],
  ['限定的集合（仅看这一集，150）', { scopedSetId: 'set-1' }],
] as const) {
  test(`${name}：变了之后 250 ms 才生效，不是立刻`, () => {
    const h = harness()
    h.debounce.request({ ...BASE, ...patch })
    assert.equal(h.applied.length, 0, '请求的那一刻没生效')
    h.advance(249)
    assert.equal(h.applied.length, 0, '249 ms 仍没生效')
    h.advance(1)
    assert.equal(h.applied.length, 1)
    assert.deepEqual(h.current, { ...BASE, ...patch })
  })
}

test('窗口内的多次改动合成一次：以最后一份为准，从最后一次改动起重新计 250 ms', () => {
  const h = harness()
  h.debounce.request({ ...BASE, sortMode: 'artist' })
  h.advance(200)
  h.debounce.request({ ...BASE, sortMode: 'artist', groupMode: 'difficulty' })
  h.advance(200)
  assert.equal(h.applied.length, 0, '第二次改动把计时重排了')
  h.advance(50)
  assert.equal(h.applied.length, 1)
  assert.deepEqual(h.current, { ...BASE, sortMode: 'artist', groupMode: 'difficulty' })
})

test('窗口内改回已生效的值：取消待决，什么都不做', () => {
  const h = harness()
  h.debounce.request({ ...BASE, groupMode: 'difficulty' })
  h.advance(100)
  h.debounce.request(BASE)
  assert.equal(h.pending(), 0)
  h.advance(1000)
  assert.equal(h.applied.length, 0)
})

test('请求的值与已生效的相同：不排计时', () => {
  const h = harness()
  h.debounce.request({ ...BASE, starRange: { lower: 0, upper: 10 } })
  assert.equal(h.pending(), 0)
})

test('销毁时取消待决', () => {
  const h = harness()
  h.debounce.request({ ...BASE, sortReversed: true })
  h.debounce.dispose()
  h.advance(1000)
  assert.equal(h.applied.length, 0)
})

test('filterInputsEqual 逐项比（星级比两端，不比引用）', () => {
  assert.equal(filterInputsEqual(BASE, { ...BASE, starRange: { lower: 0, upper: 10 } }), true)
  assert.equal(filterInputsEqual(BASE, { ...BASE, starRange: { lower: 0, upper: 9 } }), false)
  assert.equal(filterInputsEqual(BASE, { ...BASE, sortReversed: true }), false)
})

// 150：官方 `ScopedBeatmapSet` 进出都经 `updateCriteria` → `criteriaChanged`（`FilterControl.cs:281`），列表是 250 ms 之后才按新的限定重新筛选；
// 仅限定的集合变了（别的条件都没动）也要排一次 250 ms，且「限定 → 不限定」同样。
test('仅限定的集合变了：进入、退出各排一次 250 ms（官方 FilterControl.cs:281 → SongSelect.cs:874-885）', () => {
  const h = harness()
  h.debounce.request({ ...BASE, scopedSetId: 'set-1' })
  assert.equal(h.pending(), 1)
  h.advance(250)
  assert.equal(h.current.scopedSetId, 'set-1')
  h.debounce.request(BASE)
  assert.equal(h.pending(), 1, '退出限定也排一次')
  h.advance(250)
  assert.equal(h.current.scopedSetId, null)
})

test('filterInputsEqual：scopedSetId 不同即不相等', () => {
  assert.equal(filterInputsEqual(BASE, { ...BASE, scopedSetId: 'x' }), false)
  assert.equal(filterInputsEqual({ ...BASE, scopedSetId: 'x' }, { ...BASE, scopedSetId: 'x' }), true)
})
