// 175：mania 纹理桥换套时销毁旧套。接缝与期望同 `src/modes/osu/skinTextureBridge.disposal.test.mts`（官方 `Skin.cs:335-361`、`SkinManager.cs:123-132`）。
// 元素取 `mania-key1` 与判定贴图的帧组 `mania-hit300`（`ensureSkinFrameVisual`）：帧组的纹理也属于这一套，一并销毁。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureSkinFrameVisual, getSkinTexture, getSkinTextureSync, tryGetSkinFrameVisualSync } from './skinTextureBridge.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

test('175 mania 纹理桥：换皮肤，换的那一帧旧纹理与判定帧组仍可画，过帧之后销毁，新一套照常取', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'mania-key1.png': fakePng(30, 30), 'mania-hit300.png': fakePng(32, 32) })
  const key = await getSkinTexture('mania-key1')
  ensureSkinFrameVisual('mania-hit300')
  await settle()
  const hit = tryGetSkinFrameVisualSync('mania-hit300')
  assert.ok(hit, '夹具：判定帧组已解码')
  const oldTextures = [key, ...hit.frames]
  const oldSources = oldTextures.map((texture) => texture.source)

  await applyUserLayer({ 'mania-key1.png': fakePng(40, 40), 'mania-hit300.png': fakePng(42, 42) })
  assert.deepEqual(oldTextures.map((texture) => texture.destroyed), [false, false], '换的那一帧：旧套仍可画')

  frames.stepFrame()
  frames.stepFrame()
  assert.deepEqual(oldTextures.map((texture) => texture.destroyed), [true, true])
  assert.deepEqual(oldSources.map((source) => source.destroyed), [true, true])

  const fresh = await getSkinTexture('mania-key1')
  assert.equal(fresh.destroyed, false)
  assert.equal(getSkinTextureSync('mania-key1'), fresh)
})
