// 218：渲染器销毁不读「在用的皮肤」。
// 现象（213 范围外发现）：`dispose()` 把在场的小节线并回池时，`releaseBarLine` 为了还原默认纹理同步取 `mania-stage-hint`；
// 销毁前一刻谱面皮肤层被清掉（或玩家换了皮肤）时，纹理桥换了一套还没预载的新的，这一取就抛 `not preloaded`。
// 销毁用不着还原纹理（精灵马上销毁），所以销毁路径只销毁、不读皮肤。
// seam：真实的 `ManiaPlayfieldRenderer`（旧版组件启用 → 小节线是 `legacyLook` 的白块）+ 生产的 `currentSkin`（清用户皮肤 = 纹理桥换新一套、没预载）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { clearImportedSkin } from '../../skin/currentSkin.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { createManiaRenderer, fakePng, installManiaStubs, settleTextures, withManiaSkin } from './maniaRendererTestKit.mts'

const MAP = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
64,192,1125,1,0,0:0:0:0:
`

test('218 销毁在用皮肤已被换掉之后不抛：在场的小节线（旧版外观）销毁时不去取默认纹理', async (t) => {
  const kit = installManiaStubs(t)
  await withManiaSkin(kit.onCleanup, { 'mania-key1.png': fakePng() }, '[Mania]\nKeys: 4\n', 'dispose-fixture', { version: '2.5' })
  const renderer = await createManiaRenderer(960, 540)
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  renderer.render(ruleset, 1000)
  await settleTextures()
  renderer.render(ruleset, 1000)

  // 谱面层 / 玩家皮肤此刻被清掉：纹理桥换成一套还没预载的新的（`mania-stage-hint` 取不到）。
  clearImportedSkin()

  assert.doesNotThrow(() => renderer.dispose(), '销毁路径不读皮肤')
})
