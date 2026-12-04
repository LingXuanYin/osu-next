// #87 预下载窗口（`prefetch.ts`）：Q2 的三档时机、钉子感知的预算、离开列表的在途下载取消、失败不重试、stop 解除武装。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoamPrefetcher, prefetchWindowSize, PREFETCH_SECOND_MS, PREFETCH_THIRD_MS, type PrefetchPhase, type PrefetchWindowInput } from './prefetch.ts'
import type { RoamCard } from './types.ts'

const input = (over: Partial<PrefetchWindowInput>): PrefetchWindowInput => ({
  list: [1, 2, 3, 4, 5],
  cached: new Set(),
  pinned: new Set(),
  limit: 5,
  onAirMs: 0,
  firstReady: false,
  playStarted: false,
  ...over,
})

test('窗口张数（Q2）：上台只有在播的那张；第 1 张下好或在播满 3 s 到 2；在播满 10 s 或按了开始游玩到 3', () => {
  assert.equal(prefetchWindowSize(input({})), 1)
  assert.equal(prefetchWindowSize(input({ firstReady: true })), 2)
  assert.equal(prefetchWindowSize(input({ onAirMs: PREFETCH_SECOND_MS })), 2)
  assert.equal(prefetchWindowSize(input({ onAirMs: PREFETCH_THIRD_MS })), 3)
  assert.equal(prefetchWindowSize(input({ playStarted: true })), 3)
  assert.equal(prefetchWindowSize(input({ list: [1, 2], playStarted: true })), 2, '不超过列表长度')
})

test('预算：上限 3、结算页钉着刚玩完的那一集（窗口外）→ 只下 2 张；上限 1 只下在播的那张；钉子占满就一张不下', () => {
  assert.equal(prefetchWindowSize(input({ limit: 3, playStarted: true, cached: new Set([9]), pinned: new Set([9]) })), 2)
  assert.equal(prefetchWindowSize(input({ limit: 1, playStarted: true })), 1)
  assert.equal(prefetchWindowSize(input({ limit: 1, playStarted: true, cached: new Set([9]), pinned: new Set([9]) })), 0)
  // 窗口里的卡自己被钉着（会话的钉子）不占窗口外的预算；没进缓存的钉子也不算
  assert.equal(prefetchWindowSize(input({ limit: 3, playStarted: true, cached: new Set([1, 2]), pinned: new Set([1, 2, 8]) })), 3)
})

function card(setId: number): RoamCard {
  return { set: { setId } as RoamCard['set'], diff: { beatmapId: setId * 10 } as RoamCard['diff'] } as RoamCard
}

function harness(ids: number[], limit = 3) {
  let list = ids.map(card)
  let now = 0
  let playing: RoamCard | null = null
  const available = new Set<number>()
  const phases = new Map<number, PrefetchPhase>()
  const requested: number[] = []
  const cancelled: number[] = []
  const listeners = new Set<() => void>()
  const timers = new Map<number, { fn: () => void; at: number }>()
  let seq = 0
  const changed = (): void => {
    for (const l of [...listeners]) l()
  }
  const p = createRoamPrefetcher({
    list: () => list,
    playing: () => playing,
    available: (id) => available.has(id),
    cachedIds: () => available,
    pinnedIds: () => new Set(),
    limit: () => limit,
    request: (c) => {
      requested.push(c.set.setId)
      phases.set(c.set.setId, 'queued')
    },
    phaseOf: (id) => phases.get(id) ?? null,
    cancel: (id) => {
      cancelled.push(id)
      phases.delete(id)
    },
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    now: () => now,
    setTimeout: (fn, ms) => {
      timers.set(++seq, { fn, at: now + ms })
      return seq
    },
    clearTimeout: (h) => void timers.delete(h as number),
  })
  return {
    p,
    requested,
    cancelled,
    phases,
    available,
    listeners,
    changed,
    tick(ms: number) {
      now += ms
      for (const [k, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(k)
          t.fn()
        }
      }
    },
    finish(id: number) {
      phases.delete(id)
      available.add(id)
      changed()
    },
    setList(next: number[]) {
      list = next.map(card)
      changed()
    },
    startPlay(id: number) {
      playing = card(id)
      changed()
    },
  }
}

test('上台立即下在播的那张；它下好就下第 2 张；在播满 10 s 下第 3 张', () => {
  const h = harness([1, 2, 3, 4])
  h.p.start()
  assert.deepEqual(h.requested, [1])
  h.finish(1)
  assert.deepEqual(h.requested, [1, 2])
  h.tick(PREFETCH_THIRD_MS)
  assert.deepEqual(h.requested, [1, 2, 3])
  assert.deepEqual([...h.p.windowSetIds()], [1, 2, 3])
})

test('在播满 3 s 还没下好：第 2 张也开始排；按了开始游玩：第 3 张', () => {
  const h = harness([1, 2, 3, 4])
  h.p.start()
  h.tick(PREFETCH_SECOND_MS)
  assert.deepEqual(h.requested, [1, 2])
  h.startPlay(1)
  assert.deepEqual(h.requested, [1, 2, 3])
})

test('在途的卡离开了列表（跳过）：取消；新进窗口的照常请求；失败过的不再请求', () => {
  const h = harness([1, 2, 3, 4])
  h.p.start()
  h.tick(PREFETCH_SECOND_MS)
  assert.deepEqual(h.requested, [1, 2])
  h.setList([2, 3, 4]) // 跳过了 1
  assert.deepEqual(h.cancelled, [1])
  h.phases.set(2, 'failed')
  h.tick(PREFETCH_THIRD_MS)
  assert.ok(!h.requested.slice(2).includes(2), '失败的不重试')
})

test('stop：解除武装（不再请求、计时器清掉），窗口清空', () => {
  const h = harness([1, 2, 3])
  h.p.start()
  h.p.stop()
  assert.deepEqual([...h.p.windowSetIds()], [])
  assert.equal(h.listeners.size, 0)
  h.tick(PREFETCH_THIRD_MS)
  h.finish(1)
  assert.deepEqual(h.requested, [1])
  assert.equal(h.p.active(), false)
})

test('缓存上限 1：只下在播的那张，开局也不下下一张', () => {
  const h = harness([1, 2, 3], 1)
  h.p.start()
  h.finish(1)
  h.startPlay(1)
  h.tick(PREFETCH_THIRD_MS)
  assert.deepEqual(h.requested, [1])
})
