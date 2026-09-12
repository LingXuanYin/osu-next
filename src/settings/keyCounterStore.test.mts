import test from 'node:test'
import assert from 'node:assert/strict'
import { KeyCounterStore } from './keyCounterStore.ts'

test('press() 按 action id 累加，不同 action 互不影响', () => {
  const store = new KeyCounterStore()
  store.press('leftButton')
  store.press('leftButton')
  store.press('rightButton')
  assert.equal(store.getCount('leftButton'), 2)
  assert.equal(store.getCount('rightButton'), 1)
  assert.equal(store.getCount('smoke'), 0)
})

test('subscribe() 在每次 press() 后收到快照；取消订阅后不再收到', () => {
  const store = new KeyCounterStore()
  const seen: number[] = []
  const unsub = store.subscribe((counts) => seen.push(counts.get('leftButton') ?? 0))

  store.press('leftButton')
  store.press('leftButton')
  assert.deepEqual(seen, [1, 2])

  unsub()
  store.press('leftButton')
  assert.deepEqual(seen, [1, 2])
})

test('getCounts() 返回的是快照拷贝，外部修改不影响内部状态', () => {
  const store = new KeyCounterStore()
  store.press('leftButton')
  const snapshot = store.getCounts() as Map<string, number>
  snapshot.set('leftButton', 999)
  assert.equal(store.getCount('leftButton'), 1)
})

test('reset() 清零全部计数并通知订阅者', () => {
  const store = new KeyCounterStore()
  store.press('leftButton')
  store.press('rightButton')
  const seen: Array<ReadonlyMap<string, number>> = []
  store.subscribe((counts) => seen.push(counts))
  store.reset()
  assert.equal(store.getCount('leftButton'), 0)
  assert.equal(store.getCount('rightButton'), 0)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].size, 0)
})
