// 184：`warmModeRenderer`——游玩屏装配一开始就让模式渲染器把「与谱面无关的重活」先动手（catch 的 Argon 图集烘焙），
// 而不是等到装配链走到 `createModeRenderer` 才发起。烘焙在 worker 里跑，提前发起就和 Pixi 创建、音轨解码、谱面转换并行。
// 远端 4090 机器上实测（`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-39c.md`）：
// 发起之前的装配 0.55–2.4 s，烘焙本身约 1.8–2.0 s，原先两段是串行的。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { warmModeRenderer } from './registry.ts'
import { resetArgonAtlasBakeSessionForTest, type ArgonAtlasBakeDeps, type ArgonWorkerLike } from './catch/argonAtlasBake.ts'

function countingDeps(): { deps: ArgonAtlasBakeDeps; created: () => number } {
  let created = 0
  const deps: ArgonAtlasBakeDeps = {
    createWorker: () => {
      created++
      // 永不应答的 worker：烘焙停在「已发起」，单测只数发起次数。
      return { onmessage: null, onerror: null, onmessageerror: null, postMessage: () => undefined, terminate: () => undefined } satisfies ArgonWorkerLike
    },
    now: () => 0,
    yieldToEventLoop: () => Promise.resolve(),
    sliceBudgetMs: 5,
    tileScale: 0.125,
  }
  return { deps, created: () => created }
}

test('catch：warmModeRenderer 发起图集烘焙，且一个会话里只发起一次', () => {
  resetArgonAtlasBakeSessionForTest()
  const { deps, created } = countingDeps()
  warmModeRenderer('catch', deps)
  assert.equal(created(), 1, '第一次调用就起 worker')
  warmModeRenderer('catch', deps)
  assert.equal(created(), 1, '再调不重复发起（会话缓存）')
  resetArgonAtlasBakeSessionForTest()
})

test('osu / taiko / mania：没有要预热的东西，不碰图集烘焙', () => {
  for (const mode of ['osu', 'taiko', 'mania'] as const) {
    resetArgonAtlasBakeSessionForTest()
    const { deps, created } = countingDeps()
    warmModeRenderer(mode, deps)
    assert.equal(created(), 0, `${mode} 不发起 catch 的烘焙`)
  }
  resetArgonAtlasBakeSessionForTest()
})
