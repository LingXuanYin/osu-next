// 48u：catch 纹理桥游玩中换层。接缝与期望同 `src/modes/osu/skinTextureBridge.liveSwap.test.mts`（官方 `BeatmapSkinProvidingContainer.cs:44-46`）。
// 元素取果实 `fruit-pear`（官方 legacy lookup key，`CATCH_SKIN_ELEMENTS`）与接盘 `fruit-catcher-idle`（`getSkinCatcherVisual`，帧序列 / 单张）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinCatcherVisual, getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, beatmapLayerOf, changeSwitchesDuringPlay, fakePng, installSkinSwapStubs, sourceUrlOf, whenSkinSwapSettled } from '../shared/skinSwapTestKit.mts'
import { setBeatmapSkinLayer } from '../../skin/currentSkin.ts'

test('48u catch 纹理桥：游玩中关掉「谱面皮肤」，落定之后同步取 fruit-pear 不抛错、取到玩家层的图；接盘取到玩家层的图', async (t) => {
  installSkinSwapStubs(t)
  const user = await applyUserLayer({ 'fruit-pear.png': fakePng(30, 30), 'fruit-catcher-idle.png': fakePng(31, 31) })
  const beatmap = beatmapLayerOf({ 'fruit-pear.png': fakePng(20, 20), 'fruit-catcher-idle.png': fakePng(21, 21) })
  setBeatmapSkinLayer(beatmap)
  const beatmapUrl = beatmap.getTextureUrl('fruit-pear')
  const userUrl = user.getTextureUrl('fruit-pear')
  assert.ok(beatmapUrl && userUrl && beatmapUrl !== userUrl, '夹具：两层的图可区分')

  await getSkinTexture('fruit-pear')
  await getSkinCatcherVisual('fruit-catcher-idle')
  assert.equal(sourceUrlOf(getSkinTextureSync('fruit-pear')), beatmapUrl)

  changeSwitchesDuringPlay({ beatmapSkins: false })
  assert.equal(sourceUrlOf(getSkinTextureSync('fruit-pear')), beatmapUrl, '预载完之前继续画旧的')
  await whenSkinSwapSettled()
  assert.equal(sourceUrlOf(getSkinTextureSync('fruit-pear')), userUrl, '换层落定：同步取不抛错，是玩家层的图')
  const catcher = await getSkinCatcherVisual('fruit-catcher-idle')
  assert.ok(catcher)
  assert.equal(sourceUrlOf(catcher.frames[0]!), user.getTextureUrl('fruit-catcher-idle'), '接盘也换成玩家层的图')
})
