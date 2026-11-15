// 48u：taiko 纹理桥游玩中换层。接缝与期望同 `src/modes/osu/skinTextureBridge.liveSwap.test.mts`（官方 `BeatmapSkinProvidingContainer.cs:44-46`）。
// 元素取旧版小节线 `taiko-barline`（裸 `GetTexture`，不裁切、不在灰阶名单里，`LegacyBarLine.cs:17`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, beatmapLayerOf, changeSwitchesDuringPlay, fakePng, installSkinSwapStubs, sourceUrlOf, whenSkinSwapSettled } from '../shared/skinSwapTestKit.mts'
import { setBeatmapSkinLayer } from '../../skin/currentSkin.ts'

test('48u taiko 纹理桥：游玩中关掉「谱面皮肤」，落定之后同步取 taiko-barline 不抛错、取到玩家层的图', async (t) => {
  installSkinSwapStubs(t)
  const user = await applyUserLayer({ 'taiko-barline.png': fakePng(30, 30) })
  const beatmap = beatmapLayerOf({ 'taiko-barline.png': fakePng(20, 20) })
  setBeatmapSkinLayer(beatmap)
  const beatmapUrl = beatmap.getTextureUrl('taiko-barline')
  const userUrl = user.getTextureUrl('taiko-barline')
  assert.ok(beatmapUrl && userUrl && beatmapUrl !== userUrl, '夹具：两层的图可区分')

  await getSkinTexture('taiko-barline')
  assert.equal(sourceUrlOf(getSkinTextureSync('taiko-barline')), beatmapUrl)

  changeSwitchesDuringPlay({ beatmapSkins: false })
  assert.equal(sourceUrlOf(getSkinTextureSync('taiko-barline')), beatmapUrl, '预载完之前继续画旧的')
  await whenSkinSwapSettled()
  assert.equal(sourceUrlOf(getSkinTextureSync('taiko-barline')), userUrl, '换层落定：同步取不抛错，是玩家层的图')
})
