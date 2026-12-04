// 候选池：水位驱动的补给。网络与时钟都是注入的假实现。
import test from 'node:test'
import assert from 'node:assert/strict'
import { AllMirrorsFailedError } from '../mirror/types.ts'
import { createCandidatePool, GIVE_UP_COOLDOWN_MS, PAGE_INTERVAL_MS, waterLevelFor, type CandidatePoolDeps } from './pool.ts'
import { fakeClock, set } from './fixtures.mts'
import type { RoamSet } from './types.ts'

/** 每页给 `perPage` 个新集合（集合号单调递增）；`script` 可覆盖某一次调用的行为。 */
function harness(over: Partial<CandidatePoolDeps> & { perPage?: number; water?: number; script?: (call: number) => RoamSet[] | Error } = {}) {
  const clock = fakeClock()
  const calls: { rotation: number }[] = []
  let nextId = 1
  const pool = createCandidatePool({
    search: async (rotation) => {
      const n = calls.push({ rotation })
      const scripted = over.script?.(n)
      if (scripted instanceof Error) throw scripted
      const sets = scripted ?? Array.from({ length: over.perPage ?? 10 }, () => set({ setId: nextId++ }))
      return { sets, mirror: 'mino' }
    },
    freshQualified: () => pool.sets().length,
    waterLevel: () => over.water ?? 25,
    sleep: clock.sleep,
    now: clock.now,
    pageBudget: 24,
    ...over,
  })
  return { pool, calls, clock }
}
const down = () => new AllMirrorsFailedError([])

test('水位：clamp(列表张数 * 6, 20, 60)（上游 MainWindow.xaml.cs:137-150）', () => {
  assert.deepEqual([1, 3, 5, 8, 10, 20].map(waterLevelFor), [20, 20, 30, 48, 60, 60])
})

test('已经达到水位：不翻页，返回 full', async () => {
  const { pool, calls } = harness({ freshQualified: () => 30 })
  assert.equal(await pool.ensureWater(), 'full')
  assert.equal(calls.length, 0)
})

test('没达到水位就翻页，翻到够为止（每页 10 个新集合、水位 25 -> 3 页）', async () => {
  const { pool, calls } = harness()
  assert.equal(await pool.ensureWater(), 'full')
  assert.equal(calls.length, 3)
  assert.equal(pool.sets().length, 30)
  assert.equal(pool.pagesUsed(), 3)
})

test('翻页间隔不少于 1500 ms：第一页前不等，页与页之间 sleep', async () => {
  const { pool, clock } = harness({ water: 30 })
  await pool.ensureWater()
  assert.deepEqual(clock.sleeps, [PAGE_INTERVAL_MS, PAGE_INTERVAL_MS])
})

test('间隔按时钟算：上一页之后又过了 400 ms，只补 1100 ms', async () => {
  let water = 10
  const { pool, clock } = harness({ waterLevel: () => water })
  await pool.ensureWater()
  clock.advance(400)
  water = 20
  await pool.ensureWater()
  assert.deepEqual(clock.sleeps, [PAGE_INTERVAL_MS - 400])
})

test('同一时刻只跑一个：并发调用共用同一次补给', async () => {
  const { pool, calls } = harness()
  const [a, b] = await Promise.all([pool.ensureWater(), pool.ensureWater()])
  assert.equal(a, 'full')
  assert.equal(b, 'full')
  assert.equal(calls.length, 3)
})

test('预算（每会话 24 页）用完：返回 exhausted；之后再叫也不再翻', async () => {
  const { pool, calls } = harness({ water: 1000, pageBudget: 2 })
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.equal(calls.length, 2)
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.equal(calls.length, 2)
})

test('页里没有新集合（挖空）：换一轮（rotation +1）再搜；连续 3 页没有新的就放弃，返回 exhausted，并冷却 1 分钟', async () => {
  const known = [set({ setId: 1 }), set({ setId: 2 })]
  const { pool, calls, clock } = harness({ water: 1000, script: () => known })
  assert.equal(await pool.ensureWater(), 'exhausted')
  // 第 1 页有 2 个新的（rotation 0），随后 3 页都没有新的：每次落空 rotation +1
  assert.deepEqual(calls.map((c) => c.rotation), [0, 0, 1, 2])
  assert.equal(pool.sets().length, 2)
  // 冷却内：不搜
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.equal(calls.length, 4)
  clock.advance(GIVE_UP_COOLDOWN_MS)
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.equal(calls.length, 7, '冷却过后再试一轮，这次又是 3 页没有新的')
})

test('#87 PR-C rearm：放弃冷却中换了频道（漫游台切模式），立即按新条件从 rotation 0 再翻', async () => {
  const known = [set({ setId: 1 }), set({ setId: 2 })]
  const { pool, calls } = harness({ water: 1000, script: () => known })
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.equal(calls.length, 4)
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.equal(calls.length, 4, '前提：冷却内不搜')
  pool.rearm()
  assert.equal(await pool.ensureWater(), 'exhausted')
  assert.deepEqual(calls.slice(4).map((c) => c.rotation), [0, 1, 2], '换频道后从 rotation 0 起翻')
})

test('一次失败不算完：重试一次；连续两次失败返回 failed 并同样冷却；冷却过后再来', async () => {
  let fail = true
  const { pool, calls, clock } = harness({ script: () => (fail ? down() : (undefined as unknown as RoamSet[])) })
  assert.equal(await pool.ensureWater(), 'failed')
  assert.equal(calls.length, 2)
  assert.equal(await pool.ensureWater(), 'failed')
  assert.equal(calls.length, 2, '冷却内不重试风暴')
  fail = false
  clock.advance(GIVE_UP_COOLDOWN_MS)
  assert.equal(await pool.ensureWater(), 'full')
})

test('失败一次后成功：继续补给，不算 failed', async () => {
  const { pool } = harness({ script: (n) => (n === 1 ? down() : (undefined as unknown as RoamSet[])) })
  assert.equal(await pool.ensureWater(), 'full')
})

test('同一个集合只收一次（总池按集合号去重）', async () => {
  const dup = [set({ setId: 7 }), set({ setId: 7 }), set({ setId: 8 })]
  const { pool } = harness({ water: 2, script: () => dup })
  await pool.ensureWater()
  assert.deepEqual(pool.sets().map((s) => s.setId), [7, 8])
})

test('用户取消：抛 AbortError，不再翻页，也不当成失败冷却', async () => {
  const ctl = new AbortController()
  const { pool, calls } = harness({
    script: () => {
      ctl.abort()
      return [set({ setId: 1 })]
    },
  })
  await assert.rejects(pool.ensureWater(ctl.signal), (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
  assert.equal(calls.length, 1)
  const before = calls.length
  await pool.ensureWater()
  assert.ok(calls.length > before, '取消不算失败，不进冷却')
})

test('#87 每页有新集合落池就通知一次（会话据此先把列表补出来，不等补给走完；镜像慢时浮层不会长时间空着）', async () => {
  let merged = 0
  const seen: number[] = []
  const { pool } = harness({
    onPageMerged: () => {
      merged += 1
      seen.push(pool.sets().length)
    },
    script: (call) => (call === 2 ? [] : Array.from({ length: 10 }, (_, i) => set({ setId: call * 100 + i }))),
  })
  await pool.ensureWater()
  assert.deepEqual(seen, [10, 20, 30], '通知时新集合已经在池里；没有新集合的那一页不通知')
  assert.equal(merged, 3)
})
