// 175：taiko 纹理桥换套时销毁旧套。接缝与期望同 `src/modes/osu/skinTextureBridge.disposal.test.mts`（官方 `Skin.cs:335-361`、`SkinManager.cs:123-132`）。
// 元素取 `taiko-big-overlay`（`LegacyCirclePiece` 系，裁到 160：导入的 400x400 图会裁出一份共用原图 source 的裁切纹理，两份都要销毁）与 `taiko-barline`（不裁）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinTexture, getSkinTextureSync, loadSkinScoreFont } from './skinTextureBridge.ts'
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

test('175 taiko 纹理桥：摇铃用的分数字体属于它所属的那一套，换皮肤后过帧一并销毁（字形纹理与源图）', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'score-0.png': fakePng(20, 24), 'score-1.png': fakePng(21, 24) })
  const font = await loadSkinScoreFont()
  const glyphs = ['score-0', 'score-1'].map((name) => font.glyphs.get(name)).filter((glyph) => glyph != null)
  assert.equal(glyphs.length, 2, '夹具：两个字形取到了')
  const textures = glyphs.map((glyph) => glyph.texture)
  const sources = textures.map((texture) => texture.source)

  await applyUserLayer({ 'score-0.png': fakePng(30, 24), 'score-1.png': fakePng(31, 24) })
  assert.deepEqual(textures.map((texture) => texture.destroyed), [false, false], '换的那一帧：旧字体仍可画')

  frames.stepFrame()
  frames.stepFrame()
  assert.deepEqual(textures.map((texture) => texture.destroyed), [true, true])
  assert.deepEqual(sources.map((source) => source.destroyed), [true, true], '字形的源图一并销毁')

  const fresh = await loadSkinScoreFont()
  assert.notEqual(fresh, font, '新一套取到的是它自己的字体')
  assert.equal(fresh.glyphs.get('score-0')?.texture.destroyed, false)
})

test('175 taiko 纹理桥：同一套里分数字体只加载一次（每局不重复解码）', async (t) => {
  installSkinSwapStubs(t)
  installFakeFrames(t)
  await applyUserLayer({ 'score-0.png': fakePng(20, 24) })
  const first = await loadSkinScoreFont()
  const second = await loadSkinScoreFont()
  assert.equal(second, first)
})
