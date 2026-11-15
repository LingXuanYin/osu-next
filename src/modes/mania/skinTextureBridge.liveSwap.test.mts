// 48u：mania 纹理桥游玩中换层。接缝与期望同 `src/modes/osu/skinTextureBridge.liveSwap.test.mts`（官方 `BeatmapSkinProvidingContainer.cs:44-46`）。
// mania 渲染器逐帧用 `tryGetSkinTextureSync` 读逐列贴图、按 `skinTextureGeneration` 重算来源（39h），所以换层落定之后这两个入口都要直接拿到新层的图，
// 判定贴图的帧组（`tryGetSkinFrameVisualSync`）同样。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureSkinFrameVisual, getSkinTexture, getSkinTextureSync, skinTextureGeneration, tryGetSkinFrameVisualSync, tryGetSkinTextureSync } from './skinTextureBridge.ts'
import { applyUserLayer, beatmapLayerOf, changeSwitchesDuringPlay, fakePng, installSkinSwapStubs, sourceUrlOf, whenSkinSwapSettled } from '../shared/skinSwapTestKit.mts'
import { setBeatmapSkinLayer } from '../../skin/currentSkin.ts'

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

test('48u mania 纹理桥：游玩中关掉「谱面皮肤」，落定之后同步取 mania-key1 与判定帧组不抛错、取到玩家层的图', async (t) => {
  installSkinSwapStubs(t)
  const user = await applyUserLayer({ 'mania-key1.png': fakePng(30, 30), 'mania-hit300.png': fakePng(32, 32) })
  const beatmap = beatmapLayerOf({ 'mania-key1.png': fakePng(20, 20), 'mania-hit300.png': fakePng(22, 22) })
  setBeatmapSkinLayer(beatmap)
  const beatmapUrl = beatmap.getTextureUrl('mania-key1')
  const userUrl = user.getTextureUrl('mania-key1')
  assert.ok(beatmapUrl && userUrl && beatmapUrl !== userUrl, '夹具：两层的图可区分')

  await getSkinTexture('mania-key1')
  ensureSkinFrameVisual('mania-hit300')
  await settle()
  assert.equal(sourceUrlOf(getSkinTextureSync('mania-key1')), beatmapUrl)
  const generation = skinTextureGeneration()

  changeSwitchesDuringPlay({ beatmapSkins: false })
  assert.equal(sourceUrlOf(tryGetSkinTextureSync('mania-key1')!), beatmapUrl, '预载完之前继续画旧的')
  await whenSkinSwapSettled()
  assert.equal(sourceUrlOf(getSkinTextureSync('mania-key1')), userUrl, '换层落定：同步取不抛错，是玩家层的图')
  assert.equal(sourceUrlOf(tryGetSkinTextureSync('mania-key1')!), userUrl)
  const hit = tryGetSkinFrameVisualSync('mania-hit300')
  assert.ok(hit, '判定帧组落定时就在，不用再等一帧解码')
  assert.equal(sourceUrlOf(hit.frames[0]!), user.getTextureUrl('mania-hit300'))
  assert.ok(skinTextureGeneration() > generation, '代数加一：渲染器的逐列贴图计划按它重算')
})
