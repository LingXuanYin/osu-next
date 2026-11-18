/**
 * 213：卸载重活的延后队列（官方 `Player.cs:1198`：子组件的销毁是异步的）。
 * 接缝是 `createDisposalQueue` 的 `defer` / `flush`；空闲信号与 `performance.mark` 注入，Node 里不碰浏览器。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDisposalQueue, FORCE_AFTER_MS, SLICE_BUDGET_MS, TEARDOWN_MARKS, type DisposalStep, type IdleDeadlineLike } from './deferredDisposal.ts'

function harness() {
  const marks: string[] = []
  const reported: unknown[] = []
  const requests: Array<{ callback: (d: IdleDeadlineLike) => void; timeoutMs: number; cancelled: boolean }> = []
  const queue = createDisposalQueue({
    requestIdle(callback, timeoutMs) {
      const request = { callback, timeoutMs, cancelled: false }
      requests.push(request)
      return () => {
        request.cancelled = true
      }
    },
    mark: (name) => marks.push(name),
    reportError: (err) => reported.push(err),
  })
  /** 触发最后一个没取消的空闲回调。 */
  const fire = (deadline: IdleDeadlineLike): void => {
    const live = requests.filter((r) => !r.cancelled)
    const r = live[live.length - 1]
    assert.ok(r, '没有排着的空闲回调')
    r.cancelled = true
    r.callback(deadline)
  }
  const live = (): number => requests.filter((r) => !r.cancelled).length
  return { queue, marks, reported, requests, fire, live }
}

function recorder(names: string[], log: string[], opts: { throwsOn?: string } = {}): DisposalStep[] {
  return names.map((name) => ({
    name,
    run() {
      log.push(name)
      if (name === opts.throwsOn) throw new Error(`boom ${name}`)
    },
  }))
}

const roomy: IdleDeadlineLike = { didTimeout: false, timeRemaining: () => 40 }
const tight: IdleDeadlineLike = { didTimeout: false, timeRemaining: () => SLICE_BUDGET_MS - 1 }
const forced: IdleDeadlineLike = { didTimeout: true, timeRemaining: () => 0 }

test('入队时不做事，只排一个空闲回调（带超时兜底）', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b'], log))
  assert.deepEqual(log, [])
  assert.equal(h.queue.pending, 2)
  assert.equal(h.live(), 1)
  assert.equal(h.requests[0]!.timeoutMs, FORCE_AFTER_MS)
})

test('空闲时间够：按入队顺序做完，每个步骤一对切片标记', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b', 'c'], log))
  h.fire(roomy)
  assert.deepEqual(log, ['a', 'b', 'c'])
  assert.equal(h.queue.pending, 0)
  assert.equal(h.live(), 0, '做完了不再排')
  assert.deepEqual(h.marks, [TEARDOWN_MARKS.sliceBegin, TEARDOWN_MARKS.sliceEnd, TEARDOWN_MARKS.sliceBegin, TEARDOWN_MARKS.sliceEnd, TEARDOWN_MARKS.sliceBegin, TEARDOWN_MARKS.sliceEnd])
})

test('空闲时间不够一个切片：一个也不做，重新排', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b'], log))
  h.fire(tight)
  assert.deepEqual(log, [])
  assert.equal(h.queue.pending, 2)
  assert.equal(h.live(), 1)
})

test('被超时叫醒（一直没有空闲）：只做一个，其余接着排', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b', 'c'], log))
  h.fire(forced)
  assert.deepEqual(log, ['a'])
  assert.equal(h.queue.pending, 2)
  assert.equal(h.live(), 1)
  h.fire(forced)
  h.fire(forced)
  assert.deepEqual(log, ['a', 'b', 'c'])
  assert.equal(h.live(), 0)
})

test('flush 同步做完剩下的，顺序不变，并取消排着的空闲回调', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b'], log))
  h.fire(forced) // 做掉 a
  h.queue.defer(recorder(['c'], log))
  h.queue.flush()
  assert.deepEqual(log, ['a', 'b', 'c'])
  assert.equal(h.queue.pending, 0)
  assert.equal(h.live(), 0)
  h.queue.flush() // 空队列：空操作
  assert.deepEqual(log, ['a', 'b', 'c'])
})

test('后入队的排在已有的后面（两局的卸载不会互相插队）', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a1', 'a2'], log))
  h.queue.defer(recorder(['b1'], log))
  assert.equal(h.live(), 1, '已经排着就不再多排')
  h.fire(roomy)
  assert.deepEqual(log, ['a1', 'a2', 'b1'])
})

test('空闲回调里一个步骤抛错：错误冒出去，后面的步骤仍排着，切片标记成对', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b', 'c'], log, { throwsOn: 'b' }))
  assert.throws(() => h.fire(roomy), /boom b/)
  assert.deepEqual(log, ['a', 'b'])
  assert.equal(h.queue.pending, 1)
  assert.equal(h.live(), 1)
  assert.equal(h.marks.filter((m) => m === TEARDOWN_MARKS.sliceBegin).length, h.marks.filter((m) => m === TEARDOWN_MARKS.sliceEnd).length)
  h.fire(roomy)
  assert.deepEqual(log, ['a', 'b', 'c'])
})

test('flush 里一个步骤抛错：不打断调用方（交给 reportError），后面的步骤照做', () => {
  const h = harness()
  const log: string[] = []
  h.queue.defer(recorder(['a', 'b', 'c'], log, { throwsOn: 'a' }))
  h.queue.flush()
  assert.deepEqual(log, ['a', 'b', 'c'])
  assert.equal(h.reported.length, 1)
  assert.match((h.reported[0] as Error).message, /boom a/)
  assert.equal(h.queue.pending, 0)
})
