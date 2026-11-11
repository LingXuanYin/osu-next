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

// 07b：Argon 按键计数器要画按下态（官方 `ArgonKeyCounter.Activate` / `Deactivate`）：按下记「按住」、松开去掉；按住与计数是两件事，松开不改计数。
test('press() 把动作记为按住；release() 去掉；松开不改计数；订阅者第二个参数拿到按住集合', () => {
  const store = new KeyCounterStore()
  const seen: string[] = []
  store.subscribe((counts, held) => seen.push(`${counts.get('leftButton') ?? 0}:${[...held].join(',')}`))
  store.press('leftButton')
  store.press('rightButton')
  assert.deepEqual([...store.getHeld()].sort(), ['leftButton', 'rightButton'])
  store.release('leftButton')
  assert.deepEqual([...store.getHeld()], ['rightButton'])
  assert.equal(store.getCount('leftButton'), 1)
  store.release('leftButton') // 没按住的松开：不报错、不通知
  assert.deepEqual(seen, ['1:leftButton', '1:leftButton,rightButton', '1:rightButton'])
})

test('reset() 同时清掉按住状态', () => {
  const store = new KeyCounterStore()
  store.press('leftButton')
  store.reset()
  assert.equal(store.getHeld().size, 0)
})
