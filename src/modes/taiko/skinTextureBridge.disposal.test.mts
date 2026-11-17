// 175：taiko 纹理桥换套时销毁旧套。接缝与期望同 `src/modes/osu/skinTextureBridge.disposal.test.mts`（官方 `Skin.cs:335-361`、`SkinManager.cs:123-132`）。
// 元素取 `taiko-big-overlay`（`LegacyCirclePiece` 系，裁到 160：导入的 400x400 图会裁出一份共用原图 source 的裁切纹理，两份都要销毁）与 `taiko-barline`（不裁）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'

test('175 taiko 纹理桥：换皮肤，换的那一帧旧纹理（含裁切出来的那份）仍可画，过帧之后连同源图销毁，新一套照常取', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'taiko-barline.png': fakePng(30, 30), 'taikobigcircleoverlay.png': fakePng(400, 400) })
  const plain = await getSkinTexture('taiko-barline')
  const cropped = await getSkinTexture('taiko-big-overlay')
  const plainSource = plain.source
  const croppedSource = cropped.source
  assert.ok(cropped.width < 400, '夹具：导入的大图被裁到上限，裁切纹理是另一个 Texture 对象')

  await applyUserLayer({ 'taiko-barline.png': fakePng(40, 40), 'taikobigcircleoverlay.png': fakePng(410, 410) })
  assert.equal(plain.destroyed || cropped.destroyed, false, '换的那一帧：旧套仍可画')

  frames.stepFrame()
  frames.stepFrame()
  assert.equal(plain.destroyed, true)
  assert.equal(plainSource.destroyed, true)
  assert.equal(cropped.destroyed, true)
  assert.equal(croppedSource.destroyed, true, '裁切纹理与原图 source 一并销毁')

  const fresh = await getSkinTexture('taiko-barline')
  assert.equal(fresh.destroyed, false)
  assert.equal(getSkinTextureSync('taiko-barline'), fresh)
})
