// 232：界面音效样本的空闲期预合成。接缝有两处：`startUiSamplePrewarm` 的空闲信号 / 标记 / 报错注入（假的，由测试按需触发空闲回调），
// 以及 `createUiSampleCache` 的合成器（注入计数的假的，单测不碰真合成）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createUiSampleCache, sharedUiSampleCache, UI_SAMPLE_IDS, uiSampleSamples, type UiSampleId } from './uiSamples.ts'
import { FORCE_AFTER_MS, PREWARM_MARKS, SLICE_BUDGET_MS, startUiSamplePrewarm, type IdleDeadlineLike, type UiSamplePrewarmDeps } from './uiSamplePrewarm.ts'

interface IdleRequest {
  callback: (deadline: IdleDeadlineLike) => void
  timeoutMs: number
  cancelled: boolean
}

const idle = (remainingMs: number): IdleDeadlineLike => ({ didTimeout: false, timeRemaining: () => remainingMs })
const forced: IdleDeadlineLike = { didTimeout: true, timeRemaining: () => 0 }

function harness(options: { throwOn?: UiSampleId; preCached?: readonly UiSampleId[] } = {}) {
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
      marks.push(name)
      details.push(detail)
    },
    reportError: (err) => reported.push(err),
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
  return { cache, stop, synthesized, marks, details, reported, requests, live, fire }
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
