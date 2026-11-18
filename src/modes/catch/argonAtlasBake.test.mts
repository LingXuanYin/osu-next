// `argonAtlasBake.ts` 单测（19f-b，「审 2a 后」第 1 条）：worker 路径（可转移 ArrayBuffer）、分帧回退、会话内只烘一次。
// 为了不在单测里烘 49 MiB，全部用 `tileScale = 0.125`（槽位表与版面照常，只是 tile 缩小）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bakeArgonAtlas } from './argonAtlas.ts'
import {
  ARGON_BAKE_SLICE_BUDGET_MS,
  bakeArgonAtlasSliced,
  bakeArgonAtlasWith,
  resetArgonAtlasBakeSessionForTest,
  startArgonAtlasBake,
  type ArgonAtlasBakeDeps,
  type ArgonAtlasWorkerRequest,
  type ArgonAtlasWorkerResponse,
  type ArgonWorkerLike,
} from './argonAtlasBake.ts'

const SCALE = 0.125

/** 假时钟：每次 `now()` 前进 `stepMs`，让「分帧」的时间预算在没有真实时间流逝的单测里也是确定的。 */
function fakeClock(stepMs: number): () => number {
  let t = 0
  return () => (t += stepMs)
}

function baseDeps(overrides: Partial<ArgonAtlasBakeDeps> = {}): ArgonAtlasBakeDeps & { yields: number } {
  const counter = { yields: 0 }
  const deps = {
    createWorker: () => null,
    now: fakeClock(1),
    yieldToEventLoop: () => {
      counter.yields++
      return Promise.resolve()
    },
    sliceBudgetMs: 5,
    tileScale: SCALE,
    ...overrides,
  } as ArgonAtlasBakeDeps
  Object.defineProperty(deps, 'yields', { get: () => counter.yields })
  return deps as ArgonAtlasBakeDeps & { yields: number }
}

type FakeWorkerMode = 'ok' | 'error-response' | 'onerror' | 'messageerror' | 'short-buffer'

/** 一个会真的烘焙并把 `ArrayBuffer` **转移**回来的假 worker（与 `argonAtlasWorker.ts` 同一段逻辑）。 */
function fakeWorker(mode: FakeWorkerMode, cache?: 'hit' | 'miss' | 'off') {
  const w = {
    onmessage: null as ArgonWorkerLike['onmessage'],
    onerror: null as ArgonWorkerLike['onerror'],
    onmessageerror: null as ArgonWorkerLike['onmessageerror'],
    terminated: 0,
    transferred: null as ArrayBuffer | null,
    requests: [] as ArgonAtlasWorkerRequest[],
    postMessage(message: ArgonAtlasWorkerRequest): void {
      w.requests.push(message)
      queueMicrotask(() => {
        if (mode === 'onerror') return w.onerror?.({ message: 'boom' })
        if (mode === 'messageerror') return w.onmessageerror?.({})
        let response: ArgonAtlasWorkerResponse
        if (mode === 'error-response') response = { ok: false, error: 'bake failed in worker' }
        else if (mode === 'short-buffer') response = { ok: true, buffer: new ArrayBuffer(16) }
        else {
          const { data } = bakeArgonAtlas(message.tileScale)
          w.transferred = data.buffer as ArrayBuffer
          response = { ok: true, buffer: data.buffer as ArrayBuffer, ...(cache ? { cache } : {}) }
        }
        w.onmessage?.({ data: response })
      })
    },
    terminate(): void {
      w.terminated++
    },
  }
  return w
}

const reference = bakeArgonAtlas(SCALE)

test('分帧烘焙：结果与同步烘焙逐字节相同，且真的在让出（预算 5 ms、假时钟每次 +1 ms）', async () => {
  const deps = baseDeps()
  const out = await bakeArgonAtlasSliced(deps)
  assert.equal(out.layout.width, reference.layout.width)
  assert.equal(out.layout.height, reference.layout.height)
  assert.ok(Buffer.from(out.data).equals(Buffer.from(reference.data)), '分帧结果与同步烘焙不同')
  assert.ok(out.slices > 10, `slices ${out.slices}`)
  assert.equal(deps.yields, out.slices - 1)
})

test('分帧烘焙：预算无限大 ⇒ 一片烘完、从不让出；预算 0 ⇒ 每行都让出（至少烘一行再让，不会死循环）', async () => {
  const never = baseDeps({ sliceBudgetMs: Number.POSITIVE_INFINITY })
  const a = await bakeArgonAtlasSliced(never)
  assert.equal(a.slices, 1)
  assert.equal(never.yields, 0)
  assert.ok(Buffer.from(a.data).equals(Buffer.from(reference.data)))
  const always = baseDeps({ sliceBudgetMs: 0 })
  const b = await bakeArgonAtlasSliced(always)
  const rows = [...reference.layout.rects.values()].reduce((n, r) => n + r.h, 0)
  assert.equal(always.yields, rows)
  assert.ok(Buffer.from(b.data).equals(Buffer.from(reference.data)))
})

test('默认每片预算 6 ms', () => {
  assert.equal(ARGON_BAKE_SLICE_BUDGET_MS, 6)
})

test('worker 路径：用转移回来的 ArrayBuffer 作为图集数据（同一块内存，没有再拷贝），mode = worker，worker 被 terminate', async () => {
  const worker = fakeWorker('ok')
  const out = await bakeArgonAtlasWith(baseDeps({ createWorker: () => worker }))
  assert.equal(out.mode, 'worker')
  assert.equal(out.workerFallbackReason, null)
  assert.equal(worker.terminated, 1)
  assert.deepEqual(worker.requests, [{ tileScale: SCALE }])
  assert.ok(worker.transferred !== null)
  assert.equal(out.data.buffer, worker.transferred, '应直接把回传的 ArrayBuffer 当数据，而不是拷贝')
  assert.ok(Buffer.from(out.data).equals(Buffer.from(reference.data)))
  assert.deepEqual([out.layout.width, out.layout.height], [reference.layout.width, reference.layout.height])
})

test('worker 起不来 / 失败 ⇒ 退到分帧，结果仍与同步烘焙逐字节相同，原因被记下，worker 被 terminate', async () => {
  const cases: { name: string; make: () => ReturnType<typeof fakeWorker> | null | Error; reason: RegExp }[] = [
    { name: '没有 Worker 的环境', make: () => null, reason: /^no-worker$/ },
    { name: '构造 worker 就抛错', make: () => new Error('cannot start'), reason: /createWorker threw: cannot start/ },
    { name: 'worker 回 ok:false', make: () => fakeWorker('error-response'), reason: /bake failed in worker/ },
    { name: 'worker 触发 error 事件', make: () => fakeWorker('onerror'), reason: /worker error: boom/ },
    { name: 'worker 触发 messageerror', make: () => fakeWorker('messageerror'), reason: /messageerror/ },
    { name: 'worker 回传长度不对的缓冲', make: () => fakeWorker('short-buffer'), reason: /length 16/ },
  ]
  for (const c of cases) {
    const made = c.make()
    const deps = baseDeps({
      createWorker: () => {
        if (made instanceof Error) throw made
        return made
      },
    })
    const out = await bakeArgonAtlasWith(deps)
    assert.equal(out.mode, 'sliced', c.name)
    assert.match(out.workerFallbackReason ?? '', c.reason, c.name)
    assert.ok(Buffer.from(out.data).equals(Buffer.from(reference.data)), `${c.name}：回退结果与同步烘焙不同`)
    if (made && !(made instanceof Error)) assert.equal(made.terminated, 1, `${c.name}：失败的 worker 应被 terminate`)
  }
})

test('bakeMs 是从发起到数据就绪的墙钟毫秒（假时钟下 = now() 的差）', async () => {
  const worker = fakeWorker('ok')
  let t = 100
  const out = await bakeArgonAtlasWith(baseDeps({ createWorker: () => worker, now: () => (t += 7) }))
  assert.equal(out.bakeMs, 7) // 只在开头与结尾各读一次时钟（worker 路径不分帧）
})

test('一个页面会话只烘一次：重复调用返回同一个 Promise，worker 只起一次；失败后允许重试', async () => {
  resetArgonAtlasBakeSessionForTest()
  let created = 0
  const deps = baseDeps({
    createWorker: () => {
      created++
      return fakeWorker('ok')
    },
  })
  const p1 = startArgonAtlasBake(deps)
  const p2 = startArgonAtlasBake(deps)
  assert.equal(p1, p2)
  const [a, b] = await Promise.all([p1, p2])
  assert.equal(a, b)
  assert.equal(created, 1)
  assert.equal(startArgonAtlasBake(deps), p1, '烘完之后仍返回缓存')
  // 整体失败（这里让分帧路径自己抛错）⇒ 会话缓存清掉，下一次调用重新开始
  resetArgonAtlasBakeSessionForTest()
  const bad = baseDeps({
    yieldToEventLoop: () => Promise.reject(new Error('slice loop failed')),
  })
  await assert.rejects(() => startArgonAtlasBake(bad))
  const retry = startArgonAtlasBake(baseDeps())
  assert.notEqual(retry, p1)
  await retry
  resetArgonAtlasBakeSessionForTest()
})

test('203 缓存状态：worker 回报什么就是什么，没回报 = off；分帧路径 = off', async () => {
  assert.equal((await bakeArgonAtlasWith(baseDeps({ createWorker: () => fakeWorker('ok') }))).cache, 'off')
  assert.equal((await bakeArgonAtlasWith(baseDeps({ createWorker: () => fakeWorker('ok', 'hit') }))).cache, 'hit')
  assert.equal((await bakeArgonAtlasWith(baseDeps({ createWorker: () => fakeWorker('ok', 'miss') }))).cache, 'miss')
  assert.equal((await bakeArgonAtlasWith(baseDeps({ createWorker: () => null }))).cache, 'off')
})

test('203 缓存 miss 时主线程不 terminate：worker 还要把数据落盘，落完自己 close（terminate 会把写到一半的事务掐掉）', async () => {
  const miss = fakeWorker('ok', 'miss')
  await bakeArgonAtlasWith(baseDeps({ createWorker: () => miss }))
  assert.equal(miss.terminated, 0)
  const hit = fakeWorker('ok', 'hit')
  await bakeArgonAtlasWith(baseDeps({ createWorker: () => hit }))
  assert.equal(hit.terminated, 1)
})
