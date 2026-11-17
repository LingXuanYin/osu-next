// 188：按键区间的查询按时刻二分，不随按键次数线性（现场游玩里 `earliestReleaseAt` / `isDownAt` 每毫秒、每条跟踪中的滑条调一次）。
// 区间在记录时就是按时间升序且互不重叠（只在没有开着的区间时才开新的，关闭时刻不早于开始时刻），所以最后一个「开始不晚于查询时刻」的区间
// 是唯一可能覆盖它的。接缝：用会数读取次数的数组替换内部区间表，断言一次查询读到的元素个数是对数级。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CursorTrack } from './cursorTrack.ts'

type Interval = { start: number; end: number | null }
type Inner = { downIntervals: Interval[]; actionIntervals: Record<'primary' | 'secondary', Interval[]> }

function countReads<T>(list: T[]): { proxy: T[]; reads: () => number } {
  let n = 0
  const proxy = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) n++
      return Reflect.get(target, key, receiver)
    },
  })
  return { proxy, reads: () => n }
}

function buildPresses(count: number): CursorTrack {
  const t = new CursorTrack()
  for (let i = 0; i < count; i++) {
    t.recordDown(0, 0, i * 100)
    t.recordActionDown('primary', i * 100)
    t.recordUp(0, 0, i * 100 + 40)
    t.recordActionUp('primary', i * 100 + 40)
  }
  return t
}

// 原来的实现（181 之后）：isDownAt 从后往前找，earliestReleaseAt 从头扫到第一个覆盖的区间。
function refDown(list: readonly Interval[], q: number): boolean {
  for (let i = list.length - 1; i >= 0; i--) {
    const iv = list[i]!
    if (q < iv.start) continue
    if (iv.end === null || q <= iv.end) return true
  }
  return false
}
function refRelease(list: readonly Interval[], since: number): number | null {
  for (const iv of list) {
    if (iv.start > since) break
    if (iv.end === null || iv.end > since) return iv.end
  }
  return since
}

test('188：isDownAt 结果为 false 时读到的区间个数是对数级（不随按键次数线性）', () => {
  const t = buildPresses(20000)
  const inner = t as unknown as Inner
  const { proxy, reads } = countReads(inner.downIntervals)
  inner.downIntervals = proxy
  assert.equal(t.isDownAt(10 * 100 + 70), false, '第 10 次按键松开之后、第 11 次之前')
  assert.ok(reads() <= 40, `isDownAt（false）读了 ${reads()} 个区间，应为对数级`)
  const before = reads()
  assert.equal(t.isDownAt(15000 * 100 + 20), true)
  assert.ok(reads() - before <= 40, '命中的查询同样是对数级')
})

test('188：earliestReleaseAt 读到的区间个数是对数级，答案与原来的从头扫描一致', () => {
  const t = buildPresses(20000)
  const inner = t as unknown as Inner
  const original = inner.actionIntervals.primary
  const { proxy, reads } = countReads(original)
  inner.actionIntervals.primary = proxy
  for (const since of [-5, 0, 20, 40, 41, 99, 100, 120, 1_000_020, 1_999_960, 1_999_999, 5_000_000]) {
    const before = reads()
    const got = t.earliestReleaseAt('primary', since)
    assert.ok(reads() - before <= 40, `earliestReleaseAt(${since}) 读了 ${reads() - before} 个区间，应为对数级`)
    assert.equal(got, refRelease(original, since), `sinceMs=${since}`)
  }
})

test('188：二分后的 isDownAt / isActionDownAt / earliestReleaseAt 与原来的线性扫描逐个对拍（随机按键序列，含 trim 与 truncateAfter 之后）', () => {
  let seed = 188
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0x100000000
  }
  for (let round = 0; round < 60; round++) {
    const t = new CursorTrack()
    let now = 0
    let down = false
    const events = 5 + Math.floor(rand() * 60)
    for (let i = 0; i < events; i++) {
      now += rand() < 0.15 ? 0 : Math.floor(rand() * 90) // 允许同一毫秒的松开 / 再按下
      if (!down) {
        t.recordDown(0, 0, now)
        t.recordActionDown(rand() < 0.5 ? 'primary' : 'secondary', now)
      } else {
        t.recordUp(0, 0, now)
        t.recordActionUp('primary', now)
        t.recordActionUp('secondary', now)
      }
      down = !down
    }
    if (round % 3 === 1) t.trim(now * 0.4)
    if (round % 3 === 2) t.truncateAfter(now * 0.6)
    const inner = t as unknown as Inner
    for (let k = 0; k < 400; k++) {
      const q = Math.floor(rand() * (now + 40)) - 10
      assert.equal(t.isDownAt(q), refDown(inner.downIntervals, q), `round ${round} isDownAt(${q})`)
      for (const a of ['primary', 'secondary'] as const) {
        assert.equal(t.isActionDownAt(a, q), refDown(inner.actionIntervals[a], q), `round ${round} isActionDownAt(${a}, ${q})`)
        assert.equal(t.earliestReleaseAt(a, q), refRelease(inner.actionIntervals[a], q), `round ${round} earliestReleaseAt(${a}, ${q})`)
      }
    }
  }
})
