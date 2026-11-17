// 107：游玩屏挂着时改「谱面皮肤」「谱面颜色」，HUD 的皮肤计划与旧版素材套件跟着换（48u 的两段式换层，HUD 是参与方）。
// 官方（pinned-b11b274d）：`Player.cs:363-366`（给 overlay 组件套 ruleset skin provider）、`:484`（HUDOverlay 在其下）；
// 开关一变 `BeatmapSkinProvidingContainer.cs:44-46` 触发 `SourceChanged`，HUD 的皮肤化元素同一帧重新取图。
// 浏览器解码图片是异步的（已知偏离，见 48u）：prepare 阶段按目标开关下的皮肤快照算好计划并装好素材，期间界面继续用旧的；commit 同步换上，没有渲染帧夹在中间。
// 期望值手写：prepare 期间旧状态不变（`take` 之前拿不到新状态）；commit 一次拿到整份（计划与套件成对）；abort 之后什么也拿不到。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { createHudSkinSwap, type HudSkinState } from './hudSkinSwap.ts'
import type { LegacyHudKit } from './legacyHudKit.ts'

const skinA = {} as ComposedSkin
const skinB = {} as ComposedSkin

function state(tag: string): HudSkinState {
  return { plan: { tag } as unknown as HudSkinState['plan'], kit: { tag } as unknown as LegacyHudKit }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

test('prepare 没落定之前拿不到新状态；落定之后 take 一次拿到整份（计划与套件成对），第二次拿不到', async () => {
  const gate = deferred<HudSkinState>()
  const calls: Array<{ skin: ComposedSkin; mode: string }> = []
  const swap = createHudSkinSwap('osu', (skin, mode) => {
    calls.push({ skin, mode })
    return gate.promise
  })
  const preparing = swap.prepare(skinA)
  assert.equal(swap.take(skinA), null, '预载中：没有可提交的东西，界面继续用旧的')
  gate.resolve(state('A'))
  await preparing
  assert.deepEqual(calls, [{ skin: skinA, mode: 'osu' }], '按目标皮肤快照与本局模式算')
  const taken = swap.take(skinA)
  assert.deepEqual(taken, state('A'))
  assert.equal(swap.take(skinA), null, '提交只发生一次')
})

test('abort：丢掉为这一轮预载的状态', async () => {
  const swap = createHudSkinSwap('taiko', async () => state('A'))
  await swap.prepare(skinA)
  swap.abort(skinA)
  assert.equal(swap.take(skinA), null)
})

test('两轮并存时按快照分开存放：作废第一轮不影响第二轮', async () => {
  const swap = createHudSkinSwap('mania', async (skin) => state(skin === skinA ? 'A' : 'B'))
  await swap.prepare(skinA)
  await swap.prepare(skinB)
  swap.abort(skinA)
  assert.equal(swap.take(skinA), null)
  assert.deepEqual(swap.take(skinB), state('B'))
})

test('装载失败（loader 抛错）不拦换层：这一件拿不到新状态，保持旧外观', async () => {
  const swap = createHudSkinSwap('osu', async () => {
    throw new Error('decode failed')
  })
  await assert.rejects(swap.prepare(skinA))
  assert.equal(swap.take(skinA), null)
})
