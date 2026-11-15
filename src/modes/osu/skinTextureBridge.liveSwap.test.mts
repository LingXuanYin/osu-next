// 48u：osu 纹理桥游玩中换层。接缝：桥的模块函数（`getSkinTexture` / `getSkinTextureSync`）+ 生产 `currentSkin` 的两段式换层。
// 官方 `BeatmapSkinProvidingContainer.cs:44-46`（pinned-b11b274d）：「谱面皮肤」一变就 `TriggerSourceChanged`，皮肤化元素重新取图。
// 期望：换层落定（`whenSkinSwapSettled`）之后，此前取过的名字同步取不抛错，取到的是此刻答这个名字的那一层（谱面层关掉 ⇒ 玩家层）的图；
// 落定之前同步取仍是旧的（票面已知偏离：预载完之前继续画旧的）。图的身份 = 夹具里那一层文件的 data URI（尺寸不同的 PNG 头，各层互不相同）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, beatmapLayerOf, changeSwitchesDuringPlay, fakePng, installSkinSwapStubs, sourceUrlOf, whenSkinSwapSettled } from '../shared/skinSwapTestKit.mts'
import { setBeatmapSkinLayer } from '../../skin/currentSkin.ts'

test('48u osu 纹理桥：游玩中关掉「谱面皮肤」，落定之前同步取仍是谱面层的 hitcircle，落定之后不抛错、取到玩家层的 hitcircle；再打开换回谱面层', async (t) => {
  installSkinSwapStubs(t)
  const user = await applyUserLayer({ 'hitcircle.png': fakePng(30, 30) })
  const beatmap = beatmapLayerOf({ 'hitcircle.png': fakePng(20, 20) })
  setBeatmapSkinLayer(beatmap)
  const beatmapUrl = beatmap.getTextureUrl('hitcircle')
  const userUrl = user.getTextureUrl('hitcircle')
  assert.ok(beatmapUrl && userUrl && beatmapUrl !== userUrl, '夹具：两层的图可区分')

  await getSkinTexture('hitcircle')
  assert.equal(sourceUrlOf(getSkinTextureSync('hitcircle')), beatmapUrl)

  changeSwitchesDuringPlay({ beatmapSkins: false })
  assert.equal(sourceUrlOf(getSkinTextureSync('hitcircle')), beatmapUrl, '预载完之前继续画旧的')
  await whenSkinSwapSettled()
  assert.equal(sourceUrlOf(getSkinTextureSync('hitcircle')), userUrl, '换层落定：同步取不抛错，是玩家层的图')

  changeSwitchesDuringPlay({ beatmapSkins: true })
  await whenSkinSwapSettled()
  assert.equal(sourceUrlOf(getSkinTextureSync('hitcircle')), beatmapUrl, '再打开：换回谱面层')
})
