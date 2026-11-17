// 179：taiko 旧版命中爆炸（`taiko-hit0/100/300` 与强击 `…k`，可以是帧序列）的帧纹理归所属皮肤的那一套：同一套里只解一次，换皮肤、新一套提交并过两帧之后连同源图销毁（`Skin.cs:350-361`）。
// 接缝：渲染器装配皮肤部件的入口 `loadTaikoSkinParts` + 生产 `currentSkin` 的换皮肤。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Texture } from 'pixi.js'
import { loadTaikoSkinParts } from './TaikoPlayfieldRenderer.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'
import { currentSkin } from '../../skin/currentSkin.ts'

test('179 taiko 旧版命中爆炸：帧归所属那一套，同一套里只解一次，换皮肤过帧后帧纹理与源图销毁', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'taiko-hit300-0.png': fakePng(20, 20), 'taiko-hit300-1.png': fakePng(21, 21), 'taiko-hit300k.png': fakePng(30, 30), 'taiko-hit0.png': fakePng(22, 22) })
  const parts = await loadTaikoSkinParts(currentSkin)
  const { great, miss } = parts.legacyExplosions
  assert.ok(great && miss, '夹具：Great 与 Miss 两档有旧版爆炸')
  assert.equal(great.normal.frames.length, 2, '夹具：Great 是两帧序列')
  assert.ok(great.strong, '夹具：Great 有强击图')
  assert.equal((await loadTaikoSkinParts(currentSkin)).legacyExplosions, parts.legacyExplosions, '同一套里重复取是同一个对象')

  const textures: Texture[] = [...great.normal.frames.map((frame) => frame.texture), ...great.strong.frames.map((frame) => frame.texture), ...miss.normal.frames.map((frame) => frame.texture)]
  const sources = textures.map((texture) => texture.source)

  await applyUserLayer({ 'taiko-hit300.png': fakePng(40, 40) })
  assert.equal(textures.some((texture) => texture.destroyed), false, '换的那一帧：旧套仍可画，不能销毁')
  frames.stepFrame()
  assert.equal(textures.some((texture) => texture.destroyed), false, '只过了一帧：新套还没被渲染过')
  frames.stepFrame()
  assert.deepEqual(
    textures.map((texture) => texture.destroyed),
    textures.map(() => true),
    '过两帧：旧套的爆炸帧销毁',
  )
  assert.deepEqual(
    sources.map((source) => source.destroyed),
    sources.map(() => true),
    '源图一并销毁',
  )

  const fresh = (await loadTaikoSkinParts(currentSkin)).legacyExplosions
  assert.equal(fresh.miss, null, '新一套只带 Great 的爆炸：Miss 不取旧套的')
  assert.equal(fresh.great?.normal.frames[0]?.texture.destroyed, false)
})
