// 179：osu 里经 `loadImageTexture` 自建、不属于「按逻辑名单张取」的皮肤部件（命中圈数字字体、旧版转盘的分数字体、旧版光标与拖尾、旧版反馈部件）归所属皮肤的那一套：
// 同一套里重复取是同一个对象（每局不重复解码），换皮肤、新一套提交并过两帧之后，旧套的纹理与源图销毁（官方纹理都归 `Skin` 的纹理仓，`Skin.Dispose` 统一释放，`Skin.cs:350-361`）。
// 接缝：渲染器装配皮肤部件的入口 `loadOsuSkinParts`（生产路径的原样调用）+ 生产 `currentSkin` 的换皮肤。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Texture } from 'pixi.js'
import { loadOsuSkinParts } from './OsuPlayfieldRenderer.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../shared/skinSwapTestKit.mts'
import { installFakeFrames } from '../shared/fakeFrames.mts'
import { currentSkin } from '../../skin/currentSkin.ts'

function assertAliveThenRetired(textures: readonly Texture[], swap: () => Promise<unknown>, frames: { stepFrame(): void }): Promise<void> {
  const sources = textures.map((texture) => texture.source)
  return swap().then(() => {
    assert.deepEqual(
      textures.map((texture) => texture.destroyed),
      textures.map(() => false),
      '换的那一帧：旧套仍可画，不能销毁',
    )
    frames.stepFrame()
    assert.equal(textures.some((texture) => texture.destroyed), false, '只过了一帧：新套还没被渲染过')
    frames.stepFrame()
    assert.deepEqual(
      textures.map((texture) => texture.destroyed),
      textures.map(() => true),
      '过两帧：旧纹理（含裁切出来的那份）销毁',
    )
    assert.deepEqual(
      sources.map((source) => source.destroyed),
      sources.map(() => true),
      '源图一并销毁',
    )
  })
}

const SWAPPED = { 'hitcircle.png': fakePng(31, 31) }

test('179 osu 命中圈数字字体：归所属那一套，同一套里只解一次，换皮肤过帧后字形纹理（含裁到 320 的那份）与源图销毁', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'default-0.png': fakePng(20, 24), 'default-1.png': fakePng(700, 24) })
  const parts = await loadOsuSkinParts(currentSkin)
  const font = parts.hitCircleFont
  assert.ok(font, '夹具：皮肤带命中圈数字字体')
  assert.equal((await loadOsuSkinParts(currentSkin)).hitCircleFont, font, '同一套里重复取是同一个字体对象')
  const glyphs = ['default-0', 'default-1'].map((name) => font.glyphs.get(name)?.texture).filter((texture): texture is Texture => texture != null)
  assert.equal(glyphs.length, 2)
  assert.equal(glyphs[1]!.width, 320 * 1, '夹具：700 宽的字形被裁到 320，裁切纹理是另一个 Texture 对象')

  await assertAliveThenRetired(glyphs, () => applyUserLayer(SWAPPED), frames)

  const fresh = (await loadOsuSkinParts(currentSkin)).hitCircleFont
  assert.equal(fresh, null, '新一套没有这个字体：不取旧套的')
})

test('179 osu 旧版转盘：分数字体归所属那一套，同一套里只解一次，换皮肤过帧后字形纹理与源图销毁', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'spinner-background.png': fakePng(40, 40), 'score-0.png': fakePng(20, 24), 'score-1.png': fakePng(21, 24) })
  const parts = await loadOsuSkinParts(currentSkin)
  const font = parts.legacySpinner?.scoreFont
  assert.ok(font, '夹具：旧式转盘与它的分数字体')
  assert.equal((await loadOsuSkinParts(currentSkin)).legacySpinner?.scoreFont, font)
  const glyphs = ['score-0', 'score-1'].map((name) => font.glyphs.get(name)?.texture).filter((texture): texture is Texture => texture != null)
  assert.equal(glyphs.length, 2)

  await assertAliveThenRetired(glyphs, () => applyUserLayer(SWAPPED), frames)
})

test('179 osu 旧版光标与拖尾：归所属那一套，同一套里只解一次，换皮肤过帧后纹理与源图销毁', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'cursor.png': fakePng(60, 60), 'cursormiddle.png': fakePng(20, 20), 'cursortrail.png': fakePng(30, 30) })
  const cursors = (await loadOsuSkinParts(currentSkin)).legacyCursor
  assert.ok(cursors.cursor && cursors.trail, '夹具：光标与拖尾')
  assert.equal((await loadOsuSkinParts(currentSkin)).legacyCursor, cursors, '同一套里重复取是同一个对象')
  const textures = [cursors.cursor.cursor.texture, cursors.cursor.middle!.texture, cursors.trail.texture.texture]

  await assertAliveThenRetired(textures, () => applyUserLayer(SWAPPED), frames)
})

test('179 osu 旧版反馈部件（跟随点、判定光）：归所属那一套，同一套里只解一次，换皮肤过帧后纹理（含裁切出来的那份）与源图销毁', async (t) => {
  installSkinSwapStubs(t)
  const frames = installFakeFrames(t)
  await applyUserLayer({ 'followpoint.png': fakePng(400, 400), 'lighting.png': fakePng(50, 50) })
  const legacy = (await loadOsuSkinParts(currentSkin)).legacy
  assert.ok(legacy.followPoint && legacy.lighting, '夹具：跟随点与判定光')
  assert.equal((await loadOsuSkinParts(currentSkin)).legacy, legacy, '同一套里重复取是同一个对象')
  const followPoint = legacy.followPoint.frames[0]!.texture
  assert.ok(followPoint.width < 400, '夹具：跟随点被裁到上限，裁切纹理是另一个 Texture 对象')
  const textures = [followPoint, legacy.lighting.texture]

  await assertAliveThenRetired(textures, () => applyUserLayer(SWAPPED), frames)
})
