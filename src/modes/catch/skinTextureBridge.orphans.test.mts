// 179：catch 连击数字体的字形纹理归所属皮肤的那一套：同一套里只解一次，换皮肤、新一套提交并过两帧之后连同源图销毁（`Skin.cs:350-361`）。
// 接缝：渲染器装配皮肤部件的入口 `loadCatchSkinParts` + 生产 `currentSkin` 的换皮肤。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Texture } from 'pixi.js'
import { loadCatchSkinParts } from './CatchPlayfieldRenderer.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'
import { currentSkin } from '../../skin/currentSkin.ts'

test('179 catch 连击数字体：归所属那一套，同一套里只解一次，换皮肤过帧后字形纹理与源图销毁', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'score-0.png': fakePng(20, 24), 'score-1.png': fakePng(21, 24) })
  const font = (await loadCatchSkinParts(currentSkin)).comboFont
  assert.ok(font, '夹具：皮肤带连击数字体')
  assert.equal((await loadCatchSkinParts(currentSkin)).comboFont, font, '同一套里重复取是同一个字体对象')
  const glyphs = ['score-0', 'score-1'].map((name) => font.glyphs.get(name)?.texture).filter((texture): texture is Texture => texture != null)
  assert.equal(glyphs.length, 2)
  const sources = glyphs.map((texture) => texture.source)

  await applyUserLayer({ 'score-0.png': fakePng(30, 24) })
  assert.deepEqual(glyphs.map((texture) => texture.destroyed), [false, false], '换的那一帧：旧字体仍可画')
  frames.stepFrame()
  assert.deepEqual(glyphs.map((texture) => texture.destroyed), [false, false], '只过了一帧：新套还没被渲染过')
  frames.stepFrame()
  assert.deepEqual(glyphs.map((texture) => texture.destroyed), [true, true], '过两帧：字形纹理销毁')
  assert.deepEqual(sources.map((source) => source.destroyed), [true, true], '源图一并销毁')

  const fresh = (await loadCatchSkinParts(currentSkin)).comboFont
  assert.notEqual(fresh, font, '新一套取到的是它自己的字体')
  assert.equal(fresh?.glyphs.get('score-0')?.texture.destroyed, false)
})
