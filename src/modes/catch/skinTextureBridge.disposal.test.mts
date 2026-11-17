// 175：catch 纹理桥换套时销毁旧套。接缝与期望同 `src/modes/osu/skinTextureBridge.disposal.test.mts`（官方 `Skin.cs:335-361`、`SkinManager.cs:123-132`）。
// 元素取果实 `fruit-pear` 与接盘 `fruit-catcher-idle` 的帧序列（`-0` / `-1`，`getSkinCatcherVisual`）：帧组的纹理也属于这一套，一并销毁。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinCatcherVisual, getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'

test('175 catch 纹理桥：换皮肤，换的那一帧旧纹理与接盘帧组仍可画，过帧之后销毁，新一套照常取', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'fruit-pear.png': fakePng(30, 30), 'fruit-catcher-idle-0.png': fakePng(31, 31), 'fruit-catcher-idle-1.png': fakePng(32, 32) })
  const pear = await getSkinTexture('fruit-pear')
  const catcher = await getSkinCatcherVisual('fruit-catcher-idle')
  assert.ok(catcher && catcher.frames.length === 2, '夹具：接盘有两帧')
  const oldTextures = [pear, ...catcher.frames]
  const oldSources = oldTextures.map((texture) => texture.source)

  await applyUserLayer({ 'fruit-pear.png': fakePng(40, 40), 'fruit-catcher-idle-0.png': fakePng(41, 41), 'fruit-catcher-idle-1.png': fakePng(42, 42) })
  assert.deepEqual(oldTextures.map((texture) => texture.destroyed), [false, false, false], '换的那一帧：旧套仍可画')

  frames.stepFrame()
  frames.stepFrame()
  assert.deepEqual(oldTextures.map((texture) => texture.destroyed), [true, true, true])
  assert.deepEqual(oldSources.map((source) => source.destroyed), [true, true, true])

  const fresh = await getSkinTexture('fruit-pear')
  assert.equal(fresh.destroyed, false)
  assert.equal(getSkinTextureSync('fruit-pear'), fresh)
})
