// 232：界面音效样本的空闲期预合成。接缝有两处：`startUiSamplePrewarm` 的空闲信号 / 标记 / 报错注入（假的，由测试按需触发空闲回调），
// 以及 `createUiSampleCache` 的合成器（注入计数的假的，单测不碰真合成）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { synthSoundSamples } from '../../skin/audio/wavSynth.ts'
import { createUiSampleCache, sharedUiSampleCache, UI_SAMPLE_IDS, uiSampleSamples, uiSampleSpec, type UiSampleId } from './uiSamples.ts'
import { FORCE_AFTER_MS, PREWARM_MARKS, SLICE_BUDGET_MS, startUiSamplePrewarm, type IdleDeadlineLike, type UiSamplePrewarmDeps, type UiSynthWorkerLike } from './uiSamplePrewarm.ts'
import { runUiSynthRequest, type UiSynthRequest, type UiSynthResponse } from './uiSynthWorkerCore.ts'

interface IdleRequest {
  callback: (deadline: IdleDeadlineLike) => void
  timeoutMs: number
  cancelled: boolean
}

const idle = (remainingMs: number): IdleDeadlineLike => ({ didTimeout: false, timeRemaining: () => remainingMs })
const forced: IdleDeadlineLike = { didTimeout: true, timeRemaining: () => 0 }

function harness(options: { throwOn?: UiSampleId; preCached?: readonly UiSampleId[]; createWorker?: () => UiSynthWorkerLike | null } = {}) {
  const synthesized: UiSampleId[] = []
  const cache = createUiSampleCache((id) => {
    synthesized.push(id)
    if (id === options.throwOn) throw new Error(`合成失败：${id}`)
    return new Int16Array(1)
  })
  for (const id of options.preCached ?? []) cache.samples(id)
  synthesized.length = 0
  const requests: IdleRequest[] = []
  const marks: string[] = []
  const details: Array<string | undefined> = []
  /** 走哪条路的标记（不算切片标记）。 */
  const modes: Array<string | undefined> = []
  const reported: unknown[] = []
  const deps: UiSamplePrewarmDeps = {
    requestIdle(callback, timeoutMs) {
      const request: IdleRequest = { callback, timeoutMs, cancelled: false }
      requests.push(request)
      return () => {
        request.cancelled = true
      }
    },
    mark: (name, detail) => {
      if (name === PREWARM_MARKS.mode) return modes.push(detail)
      marks.push(name)
      details.push(detail)
    },
    reportError: (err) => reported.push(err),
    createWorker: options.createWorker ?? (() => null),
  }
  const stop = startUiSamplePrewarm(deps, cache)
  const live = (): IdleRequest[] => requests.filter((r) => !r.cancelled)
  /** 触发最后一个没取消的空闲回调（做完会再排下一个）。 */
  const fire = (deadline: IdleDeadlineLike): void => {
    const request = live().at(-1)
    assert.ok(request, '没有排着的空闲回调')
    request.cancelled = true
    request.callback(deadline)
  }
  return { cache, stop, synthesized, marks, details, modes, reported, requests, live, fire }
}

test('预合成：每个空闲回调只合成一个样本；全部合完之后每个 id 都在缓存里，之后取样本不再合成', () => {
  const h = harness()
  for (let n = 0; n < UI_SAMPLE_IDS.length; n++) {
    const before = h.synthesized.length
    h.fire(idle(50))
    assert.equal(h.synthesized.length, before + 1, '一个切片只合成一个样本')
  }
  assert.equal(h.live().length, 0, '全部合完之后不再排')
  assert.equal(h.synthesized.length, UI_SAMPLE_IDS.length)
  assert.deepEqual([...h.synthesized].sort(), [...UI_SAMPLE_IDS].sort(), '每个 id 恰好合成一次')
  for (const id of UI_SAMPLE_IDS) assert.equal(h.cache.has(id), true, `${id} 没进缓存`)
  const count = h.synthesized.length
  for (const id of UI_SAMPLE_IDS) h.cache.samples(id)
  assert.equal(h.synthesized.length, count, '命中缓存：之后取样本不再调用合成')
})

test('设置抽屉的展开、收起两个（230 原先预合成的）排最前；已经在缓存里的跳过', () => {
  const h = harness({ preCached: ['overlayPopOut'] })
  h.fire(idle(50))
  assert.equal(h.synthesized[0], 'settingsPopIn', '抽屉展开先做')
  h.fire(idle(50))
  assert.equal(h.synthesized.includes('overlayPopOut'), false, '收起那个已经在缓存里，不重复合成')
})

test('完成标记：队列走完（全部样本都进了缓存）之后发一次；没走完之前不发', () => {
  const h = harness()
  for (let n = 0; n < UI_SAMPLE_IDS.length - 1; n++) h.fire(idle(50))
  assert.equal(h.marks.includes(PREWARM_MARKS.done), false, '还差最后一个，不发完成标记')
  h.fire(idle(50))
  assert.equal(h.marks.filter((m) => m === PREWARM_MARKS.done).length, 1, '全部合完之后发且只发一次')
  for (const id of UI_SAMPLE_IDS) assert.equal(h.cache.has(id), true, `完成标记发出时 ${id} 还不在缓存里`)
})

test('一直没有空闲（只有超时叫醒）的页面上，全部合完的最迟时刻不超过 30 s', () => {
  const h = harness()
  let elapsedMs = 0
  let rounds = 0
  while (h.live().length > 0) {
    elapsedMs += h.live().at(-1)!.timeoutMs
    rounds++
    assert.ok(rounds <= UI_SAMPLE_IDS.length, '超过样本数还没收敛')
    h.fire(forced)
  }
  assert.ok(elapsedMs <= 30_000, `最迟 ${elapsedMs} ms 才合完（${rounds} 个切片，每个等满超时）`)
})

test('每个切片是一对起止标记（trace 里按名字归因）；没做的切片不留标记', () => {
  const h = harness()
  h.fire(idle(SLICE_BUDGET_MS - 1))
  assert.deepEqual(h.marks, [], '没做就没有标记')
  h.fire(idle(SLICE_BUDGET_MS))
  assert.deepEqual(h.marks, [PREWARM_MARKS.sliceBegin, PREWARM_MARKS.sliceEnd])
  assert.deepEqual(h.details, ['settingsPopIn', 'settingsPopIn'], '标记带上样本 id，trace 里能看出是哪一个')
})

test('某个样本合成抛错：报出去，切片的起止标记照常成对，队列接着走', () => {
  const h = harness({ throwOn: 'settingsPopIn' })
  h.fire(idle(50))
  assert.equal(h.reported.length, 1)
  assert.equal((h.reported[0] as Error).message, '合成失败：settingsPopIn')
  assert.deepEqual(h.marks, [PREWARM_MARKS.sliceBegin, PREWARM_MARKS.sliceEnd])
  h.fire(idle(50))
  assert.equal(h.synthesized.at(-1), 'overlayPopOut', '下一个样本照做')
})

test('不传缓存时用的是 uiSampleSamples 共用的那一份：预合成跑完之后，uiSampleSamples 命中缓存', () => {
  const queue: Array<() => void> = []
  startUiSamplePrewarm({
    requestIdle(callback) {
      queue.push(() => callback(idle(50)))
      return () => {}
    },
    mark: () => {},
    reportError: (err) => {
      throw err
    },
    createWorker: () => null,
  })
  for (let n = 0; n < UI_SAMPLE_IDS.length; n++) {
    const run = queue.shift()
    assert.ok(run, '还有排着的空闲回调')
    run()
  }
  assert.equal(queue.length, 0, '全部合完之后不再排')
  for (const id of UI_SAMPLE_IDS) {
    assert.equal(sharedUiSampleCache.has(id), true, `${id} 没进共享缓存`)
    assert.equal(uiSampleSamples(id), uiSampleSamples(id), `${id} 之后取到的不是缓存里那段`)
  }
})

test('取消之后不再排、不再合成：即使已排的回调之后还是被叫到，也不合成', () => {
  const h = harness()
  const pending = h.requests[0]!
  h.stop()
  assert.equal(h.live().length, 0, '已排着的空闲回调作废')
  pending.callback(idle(50))
  assert.equal(h.synthesized.length, 0)
})

test('空闲时段剩余时间不够一个切片：不合成、排到下一个空闲时段；超时被强制叫醒时做一个', () => {
  const h = harness()
  h.fire(idle(SLICE_BUDGET_MS - 1))
  assert.equal(h.synthesized.length, 0, '剩余时间不够一个切片就不做')
  assert.equal(h.live().length, 1, '排到下一个空闲时段')
  assert.equal(h.live()[0]!.timeoutMs, FORCE_AFTER_MS, '仍然按强制超时排')
  h.fire(forced)
  assert.equal(h.synthesized.length, 1, '超时被强制叫醒：做一个')
  h.fire(idle(SLICE_BUDGET_MS))
  assert.equal(h.synthesized.length, 2, '剩余时间正好够一个切片：做')
})

// ---- 235：预合成的计算在 Worker 里，主线程只把结果放进缓存 ----

/** 假 Worker：收到请求后用真的 `runUiSynthRequest` 算好，结果排队，由测试按需一条条「送达」主线程（模拟线程间的消息）。`failOn` 里的 id 在「Worker 里」抛错。 */
class FakeSynthWorker implements UiSynthWorkerLike {
  onmessage: ((event: { data: UiSynthResponse }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessageerror: ((event: unknown) => void) | null = null
  terminated = false
  requests: UiSynthRequest[] = []
  private outbox: UiSynthResponse[] = []
  private readonly failOn: ReadonlySet<UiSampleId>
  constructor(failOn: ReadonlySet<UiSampleId> = new Set()) {
    this.failOn = failOn
  }
  postMessage(message: UiSynthRequest): void {
    this.requests.push(message)
    for (const id of message.ids) {
      if (this.failOn.has(id)) this.outbox.push({ id, ok: false, error: `合成失败：${id}` })
      else runUiSynthRequest({ ids: [id] }, (response) => this.outbox.push(response))
    }
  }
  terminate(): void {
    this.terminated = true
  }
  /** 送达 n 条（缺省全部）。已终止的 Worker 不再送达（模拟 terminate 之后消息作废）；`force` 为真时照送，用来验证主线程自己也会忽略晚到的消息。 */
  deliver(n = this.outbox.length, force = false): void {
    for (let i = 0; i < n; i++) {
      const response = this.outbox.shift()
      if (!response) return
      if (this.terminated && !force) return
      this.onmessage?.({ data: response })
    }
  }
}

const noIdle = (): (() => void) => () => {}

test('Worker 路径：每个样本进缓存的采样与主线程同步合成逐样本相等，且全程主线程没有合成', () => {
  const worker = new FakeSynthWorker()
  const cache = createUiSampleCache(() => {
    throw new Error('Worker 路径下主线程不该合成')
  })
  const marks: string[] = []
  const stop = startUiSamplePrewarm({ createWorker: () => worker, requestIdle: noIdle, mark: (name) => marks.push(name), reportError: (err) => assert.fail(String(err)) }, cache)
  assert.equal(worker.requests.length, 1, '一次请求交给 Worker 一整队')
  worker.deliver()
  for (const id of UI_SAMPLE_IDS) {
    assert.equal(cache.has(id), true, `${id} 没进缓存`)
    const expected = synthSoundSamples(uiSampleSpec(id))
    const actual = cache.samples(id)
    assert.equal(actual.length, expected.length, `${id} 长度不同`)
    assert.ok(actual.every((v, i) => v === expected[i]), `${id} 与同步合成的输出不是逐样本相等`)
  }
  assert.equal(marks.filter((m) => m === PREWARM_MARKS.done).length, 1, '完成标记只发一次')
  assert.equal(worker.terminated, true, '全部做完之后 Worker 收摊')
  stop()
})

test('Worker 路径：设置抽屉的展开、收起排最前；起止标记成对、带样本 id；完成标记在最后一个之后', () => {
  const worker = new FakeSynthWorker()
  const cache = createUiSampleCache()
  const marks: Array<[string, string | undefined]> = []
  startUiSamplePrewarm({ createWorker: () => worker, requestIdle: noIdle, mark: (name, detail) => marks.push([name, detail]), reportError: () => {} }, cache)
  assert.deepEqual(worker.requests[0]!.ids.slice(0, 2), ['settingsPopIn', 'overlayPopOut'])
  assert.equal(new Set(worker.requests[0]!.ids).size, worker.requests[0]!.ids.length, '请求里没有重复的 id')
  worker.deliver()
  const slices = marks.filter(([name]) => name === PREWARM_MARKS.sliceBegin || name === PREWARM_MARKS.sliceEnd)
  assert.equal(slices.length, UI_SAMPLE_IDS.length * 2)
  slices.forEach(([name, detail], i) => {
    assert.equal(name, i % 2 === 0 ? PREWARM_MARKS.sliceBegin : PREWARM_MARKS.sliceEnd)
    assert.equal(detail, slices[i - (i % 2)]![1], '一对标记带同一个 id')
  })
  assert.equal(slices[0]![1], 'settingsPopIn')
  assert.equal(marks.at(-1)![0], PREWARM_MARKS.done)
  assert.ok(marks.some(([name, detail]) => name === PREWARM_MARKS.mode && detail === 'worker'), '标记里说明走的是 Worker')
})

test('Worker 路径：送达之前主线程已经自己合成过的样本（比如已经被播放过），保持缓存里原来那段，不再打切片标记', () => {
  const worker = new FakeSynthWorker()
  const cache = createUiSampleCache()
  const marks: Array<[string, string | undefined]> = []
  startUiSamplePrewarm({ createWorker: () => worker, requestIdle: noIdle, mark: (name, detail) => marks.push([name, detail]), reportError: () => {} }, cache)
  const played = cache.samples('overlayPopOut')
  worker.deliver()
  assert.equal(cache.samples('overlayPopOut'), played)
  assert.equal(marks.filter(([name, detail]) => name === PREWARM_MARKS.sliceBegin && detail === 'overlayPopOut').length, 0)
  assert.equal(marks.filter(([name]) => name === PREWARM_MARKS.done).length, 1)
})

test('Worker 路径：某个样本在 Worker 里抛错：报出去，其余照常进缓存，完成标记照发', () => {
  const worker = new FakeSynthWorker(new Set<UiSampleId>(['settingsPopIn']))
  const cache = createUiSampleCache()
  const reported: unknown[] = []
  const marks: string[] = []
  startUiSamplePrewarm({ createWorker: () => worker, requestIdle: noIdle, mark: (name) => marks.push(name), reportError: (err) => reported.push(err) }, cache)
  worker.deliver()
  assert.equal(reported.length, 1)
  assert.match((reported[0] as Error).message, /settingsPopIn/)
  assert.equal(cache.has('settingsPopIn'), false)
  assert.equal(cache.has('overlayPopOut'), true)
  assert.equal(marks.filter((m) => m === PREWARM_MARKS.done).length, 1)
})

test('取消：Worker 被终止，之后到的消息不进缓存，也不发完成标记', () => {
  const worker = new FakeSynthWorker()
  const cache = createUiSampleCache()
  const marks: string[] = []
  const stop = startUiSamplePrewarm({ createWorker: () => worker, requestIdle: noIdle, mark: (name) => marks.push(name), reportError: () => {} }, cache)
  worker.deliver(3)
  stop()
  assert.equal(worker.terminated, true)
  const before = UI_SAMPLE_IDS.filter((id) => cache.has(id)).length
  worker.deliver(undefined, true)
  assert.equal(UI_SAMPLE_IDS.filter((id) => cache.has(id)).length, before, '取消之后晚到的结果不再入缓存')
  assert.equal(marks.includes(PREWARM_MARKS.done), false)
})

test('退回空闲回调路径：没有 Worker（createWorker 给 null）', () => {
  const h = harness({ createWorker: () => null })
  assert.equal(h.live().length, 1, '直接排了空闲回调')
  h.fire(idle(50))
  assert.equal(h.synthesized[0], 'settingsPopIn')
})

test('退回空闲回调路径：createWorker 抛错', () => {
  const h = harness({
    createWorker: () => {
      throw new Error('CSP 拦了')
    },
  })
  assert.equal(h.live().length, 1)
  assert.equal(h.reported.length, 0, '没有 Worker 不算样本合成的错误')
  h.fire(idle(50))
  assert.equal(h.synthesized.length, 1)
})

test('退回空闲回调路径：Worker 脚本加载失败（error 事件）；已经送达的保留，其余由空闲回调接着合成，最终全部进缓存、完成标记只发一次', () => {
  const worker = new FakeSynthWorker()
  const h = harness({ createWorker: () => worker })
  worker.deliver(5)
  assert.equal(h.live().length, 0, 'Worker 还在跑时不排空闲回调')
  worker.onerror?.({ message: 'script load failed' })
  assert.equal(worker.terminated, true, '坏 Worker 终止')
  assert.equal(h.live().length, 1, '退回后排空闲回调')
  worker.deliver(undefined, true)
  assert.equal(UI_SAMPLE_IDS.filter((id) => h.cache.has(id)).length, 5, '坏掉的 Worker 之后的消息不再入缓存')
  for (let n = 0; n < UI_SAMPLE_IDS.length - 5; n++) h.fire(idle(50))
  assert.equal(h.live().length, 0)
  assert.equal(h.synthesized.length, UI_SAMPLE_IDS.length - 5, '主线程只补合成没送达的')
  assert.deepEqual(h.modes, ['worker', 'idle'], '标记里先是 Worker、退回后是 idle')
  for (const id of UI_SAMPLE_IDS) assert.equal(h.cache.has(id), true, `${id} 没进缓存`)
  assert.equal(h.marks.filter((m) => m === PREWARM_MARKS.done).length, 1)
})

test('退回空闲回调路径：messageerror 同样退回', () => {
  const worker = new FakeSynthWorker()
  const h = harness({ createWorker: () => worker })
  worker.onmessageerror?.({})
  assert.equal(worker.terminated, true)
  assert.equal(h.live().length, 1)
})
