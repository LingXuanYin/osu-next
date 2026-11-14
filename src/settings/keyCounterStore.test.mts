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

// 48l：回放往回 seek（官方 `InputTrigger.cs:52-68`：倒着经过一次按下就 −1）。按下与松开带谱面时刻记下；退回到 T 之后，计数 = 时刻 ≤ T 的按下次数，
// 按住集合 = 到 T 为止最后一次是按下的动作。只通知一次。
test('rewindTo(T)：撤掉 T 之后的按下与松开，计数与按住集合回到 T 那一刻；只通知一次', () => {
  const store = new KeyCounterStore()
  store.press('centreLeft', 1000)
  store.release('centreLeft', 1050)
  store.press('rimRight', 1500)
  store.release('rimRight', 1550)
  store.press('centreLeft', 2000)
  store.press('rimRight', 2200)
  store.release('centreLeft', 2600)
  store.release('rimRight', 2650)
  store.press('centreLeft', 3000)
  store.release('centreLeft', 3050)
  const seen: string[] = []
  store.subscribe((counts, held) => seen.push(`${counts.get('centreLeft') ?? 0}/${counts.get('rimRight') ?? 0}:${[...held].sort().join(',')}`))
  store.rewindTo(2300)
  assert.equal(store.getCount('centreLeft'), 2)
  assert.equal(store.getCount('rimRight'), 2)
  assert.deepEqual([...store.getHeld()].sort(), ['centreLeft', 'rimRight'])
  assert.deepEqual(seen, ['2/2:centreLeft,rimRight'])
  // 落在一次按下的同一刻：那次按下算在内（回放游标 `ReplayPlayer.seekTo` 也把时刻 ≤ T 的帧当成已经喂过）。
  store.rewindTo(1500)
  assert.equal(store.getCount('rimRight'), 1)
  assert.deepEqual([...store.getHeld()], ['rimRight'])
  // 再往前播：照常累加，不会把撤掉的那些再算一遍。
  store.release('rimRight', 1550)
  store.press('centreLeft', 2000)
  assert.equal(store.getCount('centreLeft'), 2)
  assert.equal(store.getCount('rimRight'), 1)
})

test('rewindTo(T) 退到所有输入之前：计数清零、没有按住的；T 之后本来就没有输入时不通知', () => {
  const store = new KeyCounterStore()
  store.press('key0', 500)
  let notified = 0
  store.subscribe(() => notified++)
  store.rewindTo(800)
  assert.equal(notified, 0)
  store.rewindTo(100)
  assert.equal(store.getCount('key0'), 0)
  assert.equal(store.getHeld().size, 0)
  assert.equal(notified, 1)
})

test('reset() 同时清掉按住状态', () => {
  const store = new KeyCounterStore()
  store.press('leftButton')
  store.reset()
  assert.equal(store.getHeld().size, 0)
})
