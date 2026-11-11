// 34c 段 A：游玩中导入闸门（`src/storage/importGate.ts`）的单测。用假的状态源，不碰游玩页。
// 出处：票面「第一阶段审查」裁定 6；官方 OsuGame.cs:448-453（非 NotPlaying 即暂停，break 也算）、
// RealmArchiveModelImporter.cs:619-642（等到回到 NotPlaying 才继续）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { LocalUserPlayingState } from '../screens/localPlayingState.ts'
import { createImportGate, type ImportGateSource } from './importGate.ts'

interface FakeSource {
  readonly source: ImportGateSource
  set(next: LocalUserPlayingState): void
  subscriberCount(): number
}

function fakeSource(initial: LocalUserPlayingState): FakeSource {
  let state = initial
  const subscribers = new Set<(s: LocalUserPlayingState) => void>()
  return {
    source: {
      get: () => state,
      subscribe: (cb) => {
        subscribers.add(cb)
        return () => {
          subscribers.delete(cb)
        }
      },
    },
    set(next) {
      state = next
      for (const cb of [...subscribers]) cb(next)
    },
    subscriberCount: () => subscribers.size,
  }
}

/** 让已排队的 then 回调跑完（等一个宏任务，微任务都已清空）。 */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

test('notPlaying：不暂停，whenIdle 立即兑现，且不留订阅', async () => {
  const fake = fakeSource('notPlaying')
  const gate = createImportGate(fake.source)
  assert.equal(gate.isPaused(), false)
  await gate.whenIdle()
  assert.equal(fake.subscriberCount(), 0)
})

test('playing 与 break 都算暂停（官方 OsuGame.cs:450：非 NotPlaying 即暂停）', () => {
  for (const s of ['playing', 'break'] as const) {
    assert.equal(createImportGate(fakeSource(s).source).isPaused(), true, s)
  }
})

test('playing：whenIdle 等到状态回到 notPlaying 才兑现，兑现后退订', async () => {
  const fake = fakeSource('playing')
  const gate = createImportGate(fake.source)
  let resolved = false
  const waiting = gate.whenIdle().then(() => {
    resolved = true
  })
  await settle()
  assert.equal(resolved, false, '游玩中不兑现')
  assert.equal(fake.subscriberCount(), 1)
  fake.set('notPlaying')
  await waiting
  assert.equal(resolved, true)
  assert.equal(fake.subscriberCount(), 0, '兑现后退订')
  assert.equal(gate.isPaused(), false)
})

test('break 同样暂停：playing 与 break 之间来回都不兑现，只有回到 notPlaying 才兑现', async () => {
  const fake = fakeSource('break')
  const gate = createImportGate(fake.source)
  let resolved = false
  const waiting = gate.whenIdle().then(() => {
    resolved = true
  })
  fake.set('playing')
  await settle()
  assert.equal(resolved, false, 'break → playing 仍在游玩')
  fake.set('break')
  await settle()
  assert.equal(resolved, false, 'playing → break 仍在游玩')
  fake.set('notPlaying')
  await waiting
  assert.equal(resolved, true)
})

test('多个等待者都在回到 notPlaying 时兑现，全部退订', async () => {
  const fake = fakeSource('playing')
  const gate = createImportGate(fake.source)
  const a = gate.whenIdle()
  const b = gate.whenIdle()
  assert.equal(fake.subscriberCount(), 2)
  fake.set('notPlaying')
  await Promise.all([a, b])
  assert.equal(fake.subscriberCount(), 0)
})

test('订阅时同步回报 notPlaying（源先回放一次）：照样兑现，并立即退订，不留订阅', async () => {
  let live = 0
  let unsubscribes = 0
  const source: ImportGateSource = {
    get: () => 'playing',
    subscribe: (cb) => {
      live++
      cb('notPlaying')
      return () => {
        live--
        unsubscribes++
      }
    },
  }
  await createImportGate(source).whenIdle()
  assert.equal(live, 0)
  assert.equal(unsubscribes, 1)
})
