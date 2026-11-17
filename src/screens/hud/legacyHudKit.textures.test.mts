// 179：HUD 的旧版素材套件（`loadLegacyHudKit`）只为量尺寸而解图（HUD 是 DOM，字形与位图都用 `url` 铺 `<img>`），不留 Pixi 纹理：
// `Texture.from(img)` 会把纹理登记进 Pixi 的全局缓存，不销毁就永远留在里面（HUD 每局、每次换层各装一份）。
// 接缝：`loadLegacyHudKit` 的返回值（尺寸、字形表）+ 装载期间 Pixi 建出来的每一张纹理（在 `Texture.from` 上装旁路记录）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture } from 'pixi.js'
import { loadLegacyHudKit } from './legacyHudKit.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../../modes/shared/skinSwapTestKit.mts'
import { currentSkin } from '../../skin/currentSkin.ts'

test('179 HUD 旧版素材套件：装载期间建出来的纹理（字形、裁切、位图量尺寸）一张不留，尺寸照常算出', async (t) => {
  installSkinSwapStubs(t)
  const layer = await applyUserLayer({
    'score-0.png': fakePng(20, 24),
    'score-1.png': fakePng(21, 24),
    'scoreentry-0.png': fakePng(10, 12),
    'scorebar-bg.png': fakePng(300, 20),
    'scorebar-colour.png': fakePng(280, 10),
    'inputoverlay-key.png': fakePng(40, 40),
  })
  const created: Texture[] = []
  const original = Texture.from
  Texture.from = ((...args: Parameters<typeof original>) => {
    const texture = original(...args)
    created.push(texture)
    return texture
  }) as typeof original
  t.after(() => {
    Texture.from = original
  })

  const kit = await loadLegacyHudKit(currentSkin, { score: true, combo: true, health: layer, keys: true })

  assert.ok(kit.score && kit.combo && kit.health && kit.keys?.digits, '夹具：字体、血条、按键计数都装到了')
  assert.equal(kit.score.glyphs.get('score-0')?.width, 20, '字形尺寸照常（原生像素 / ScaleAdjust）')
  assert.equal(kit.health.bg.width, 300)
  assert.equal(kit.keys.key?.width, 40)
  assert.equal(kit.keys.digits.glyphs.get('scoreentry-0')?.height, 12)
  assert.equal(created.length > 0, true, '夹具：字体解码确实建过纹理')
  assert.deepEqual(
    created.filter((texture) => !texture.destroyed),
    [],
    '建出来的纹理全部已销毁，不留在 Pixi 的全局缓存里',
  )
  for (const font of [kit.score, kit.combo, kit.keys.digits]) {
    for (const glyph of font.glyphs.values()) if (glyph) assert.equal(glyph.texture, Texture.EMPTY, 'HUD 不读字形纹理，不留指向已销毁纹理的引用')
  }
})
