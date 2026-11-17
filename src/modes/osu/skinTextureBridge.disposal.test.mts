// 175：osu 纹理桥换套时销毁旧套。接缝：桥的模块函数（`getSkinTexture` / `getSkinTextureSync`）+ 生产 `currentSkin` 的换皮肤（整套换：`applyImportedSkin`；换层：两段式提交）。
// 官方：纹理归 `Skin` 所有，`Skin.Dispose` 释放（`Skin.cs:350-361`）；`SkinManager` 换当前皮肤时不立刻 Dispose（`SkinManager.cs:123-132`，只 `SourceChanged`），旧 `Skin` 没人引用后才被终结器释放。
// 本站对应：新一套被渲染器提交之后、旧套不再被显示对象引用时销毁（至少过了一个渲染帧）；换层那一帧旧套仍可画。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, beatmapLayerOf, changeSwitchesDuringPlay, fakePng, installSkinSwapStubs, whenSkinSwapSettled } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'
import { setBeatmapSkinLayer } from '../../skin/currentSkin.ts'

test('175 osu 纹理桥：整套换皮肤，换的那一帧旧纹理仍可画，渲染过帧之后旧纹理与源图销毁，新一套照常取', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'hitcircle.png': fakePng(30, 30) })
  const oldTexture = await getSkinTexture('hitcircle')
  const oldSource = oldTexture.source

  await applyUserLayer({ 'hitcircle.png': fakePng(40, 40) })
  assert.equal(oldTexture.destroyed, false, '换的那一帧：旧套还可能被屏幕上的显示对象引用，不能销毁')
  assert.equal(oldSource.destroyed, false)

  frames.stepFrame()
  frames.stepFrame()
  assert.equal(oldTexture.destroyed, true, '新一套提交、过了渲染帧：旧纹理销毁')
  assert.equal(oldSource.destroyed, true, '源图一并销毁（它挂在 Pixi 的内部表里）')

  const fresh = await getSkinTexture('hitcircle')
  assert.notEqual(fresh, oldTexture)
  assert.equal(fresh.destroyed, false)
  assert.equal(getSkinTextureSync('hitcircle'), fresh)
})

test('175 osu 纹理桥：游玩中换层，提交那一帧旧套仍可画，过帧之后销毁旧套，在用的新套不动', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'hitcircle.png': fakePng(30, 30) })
  setBeatmapSkinLayer(beatmapLayerOf({ 'hitcircle.png': fakePng(20, 20) }))
  const beatmapTexture = await getSkinTexture('hitcircle')
  const beatmapSource = beatmapTexture.source

  changeSwitchesDuringPlay({ beatmapSkins: false })
  await whenSkinSwapSettled()
  const userTexture = getSkinTextureSync('hitcircle')
  assert.notEqual(userTexture, beatmapTexture)
  assert.equal(beatmapTexture.destroyed, false, '提交那一帧：旧套仍可画')

  frames.stepFrame()
  assert.equal(beatmapTexture.destroyed, false, '只过了一帧：新套还没被渲染过')
  frames.stepFrame()
  assert.equal(beatmapTexture.destroyed, true)
  assert.equal(beatmapSource.destroyed, true)
  assert.equal(userTexture.destroyed, false, '在用的新套不销毁')
  assert.equal(userTexture.source.destroyed, false)
})

test('175 osu 纹理桥：换层预载中途作废（又改回去），在用的那一套不被销毁、仍是同一份纹理', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'hitcircle.png': fakePng(30, 30) })
  setBeatmapSkinLayer(beatmapLayerOf({ 'hitcircle.png': fakePng(20, 20) }))
  const live = await getSkinTexture('hitcircle')

  changeSwitchesDuringPlay({ beatmapSkins: false })
  changeSwitchesDuringPlay({ beatmapSkins: true })
  await whenSkinSwapSettled()
  frames.stepFrame()
  frames.stepFrame()
  assert.equal(live.destroyed, false, '开关回到原样：在用的那一套没换，不能销毁')
  assert.equal(getSkinTextureSync('hitcircle'), live)
})
