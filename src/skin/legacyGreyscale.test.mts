// 39j（载入时的灰阶）：官方 `LegacyTextureLoaderStore`（`osu.Game/Skinning/LegacyTextureLoaderStore.cs`，pinned-b11b274d）。
// 期望值取官方公式的字面结果（stable 的 `0.299 r + 0.587 g + 0.114 b`，ImageSharp `GrayscaleMode.Bt601`，`:78-84`），不由被测函数反算。
//   - 名单四个名字（`:56-62`）：`taiko-bar-right`、`taikobigcircle`、`taikohitcircle`、`taikohitcircleoverlay`；
//   - 比较是名字相等、忽略大小写，另认带 `@2x` 的同名（`:66-72`）；带帧序号的名字（`taikohitcircleoverlay-0`）与别的名字不转。
//   - 灰度只改 R、G、B，透明度不变（`Image.Mutate(Grayscale)`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { greyscaleRgbaInPlace, premultiplyRgbaInPlace, shouldConvertToGreyscale } from './legacyGreyscale.ts'
import { LegacySkinLayer } from './import/LegacySkinLayer.ts'
import { ComposedSkin } from './import/ComposedSkin.ts'

function rgba(...pixels: [number, number, number, number][]): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels.flat())
}

test('39j 灰阶：(255,0,0)、(0,255,0)、(0,0,255) 载入后灰度 76、150、29，R=G=B，透明度不变', () => {
  const data = rgba([255, 0, 0, 255], [0, 255, 0, 200], [0, 0, 255, 17], [10, 20, 30, 0])
  greyscaleRgbaInPlace(data)
  assert.deepEqual([...data.slice(0, 4)], [76, 76, 76, 255])
  assert.deepEqual([...data.slice(4, 8)], [150, 150, 150, 200])
  assert.deepEqual([...data.slice(8, 12)], [29, 29, 29, 17])
  // 全透明像素：只改颜色分量、不改 alpha；(10,20,30) → 0.299·10 + 0.587·20 + 0.114·30 = 18.15 → 18
  assert.deepEqual([...data.slice(12, 16)], [18, 18, 18, 0])
})

test('39j 灰阶：预乘只动半透明像素（不透明原样；(200,100,50,128) → 100、50、25）', () => {
  const data = rgba([200, 100, 50, 255], [200, 100, 50, 128], [200, 100, 50, 0])
  premultiplyRgbaInPlace(data)
  assert.deepEqual([...data], [200, 100, 50, 255, 100, 50, 25, 128, 0, 0, 0, 0])
})

test('39j 灰阶：白、黑、中灰不变', () => {
  const data = rgba([255, 255, 255, 255], [0, 0, 0, 255], [128, 128, 128, 255])
  greyscaleRgbaInPlace(data)
  assert.deepEqual([...data], [255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255])
})

test('39j 灰阶名单：四个名字，忽略大小写，含 @2x；带帧序号与别的名字不转', () => {
  for (const name of ['taikohitcircle', 'taikohitcircle@2x', 'TaikoHitCircle', 'TAIKOHITCIRCLE@2X', 'taiko-bar-right', 'taikobigcircle', 'taikohitcircleoverlay', 'taikohitcircleoverlay@2x']) {
    assert.equal(shouldConvertToGreyscale(name), true, name)
  }
  for (const name of ['taikohitcircleoverlay-0', 'taikobigcircleoverlay', 'taikobigcircleoverlay-0', 'taiko-roll-middle', 'taiko-bar-left', 'taiko-bar-right-glow', 'taikohitcircle-0', 'hitcircle', '']) {
    assert.equal(shouldConvertToGreyscale(name), false, name)
  }
})

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

test('39j 灰阶：皮肤层按命中的文件名给出是否转灰阶（逻辑名 taiko-don / taiko-kat / taiko-hit-overlay / taiko-big / taiko-hit-target / taiko-bar-right）', () => {
  const layer = new LegacySkinLayer({
    files: new Map([
      ['taikohitcircle.png', PNG],
      ['taikohitcircleoverlay.png', PNG],
      ['taikobigcircle.png', PNG],
      ['taiko-bar-right.png', PNG],
      ['taiko-roll-middle.png', PNG],
      ['taiko-bar-left.png', PNG],
    ]),
    ini: null,
    comboColours: null,
  })
  for (const name of ['taiko-don', 'taiko-kat', 'taiko-hit-overlay', 'taiko-big', 'taiko-hit-target', 'taiko-bar-right']) {
    assert.ok(layer.getTextureUrl(name), `前提：${name} 命中`)
    assert.equal(layer.getTextureGreyscale(name), true, name)
  }
  for (const name of ['taiko-rollbody', 'taiko-bar-left']) {
    assert.ok(layer.getTextureUrl(name), `前提：${name} 命中`)
    assert.equal(layer.getTextureGreyscale(name), false, name)
  }
  assert.equal(layer.getTextureGreyscale('taiko-swell'), false, '没命中的名字不转')
})

test('39j 灰阶：overlay 命中的是帧序号 -0 时不转；命中裸名才转（官方按命中的那个名字比较）', () => {
  const frameOnly = new LegacySkinLayer({ files: new Map([['taikohitcircleoverlay-0.png', PNG]]), ini: null, comboColours: null })
  assert.ok(frameOnly.getTextureUrl('taiko-hit-overlay'))
  assert.equal(frameOnly.getTextureGreyscale('taiko-hit-overlay'), false)
  const both = new LegacySkinLayer({ files: new Map([['taikohitcircleoverlay-0.png', PNG], ['taikohitcircleoverlay.png', PNG]]), ini: null, comboColours: null })
  assert.equal(both.getTextureGreyscale('taiko-hit-overlay'), false, '两个都在时先命中 -0，不转')
})

test('39j 灰阶：@2x 文件也转；谱面自带层同样转（两层都经同一个加载器）', () => {
  const layer = new LegacySkinLayer({ files: new Map([['taikohitcircle@2x.png', PNG]]), ini: null, comboColours: null })
  assert.ok(layer.getTextureUrl('taiko-don'))
  assert.equal(layer.getTextureScale('taiko-don'), 2)
  assert.equal(layer.getTextureGreyscale('taiko-don'), true)
  const beatmapLayer = new LegacySkinLayer({ files: new Map([['taikohitcircle.png', PNG]]), ini: null, comboColours: null, allowHighResolutionSprites: false })
  assert.equal(beatmapLayer.getTextureGreyscale('taiko-don'), true)
})

test('39j 灰阶：合成皮肤沿同一条优先级链取（谱面层命中则看谱面层，不看玩家层）', () => {
  const user = new LegacySkinLayer({ files: new Map([['taikohitcircle.png', PNG], ['taiko-bar-left.png', PNG]]), ini: null, comboColours: null })
  const beatmap = new LegacySkinLayer({ files: new Map([['taikobigcircle.png', PNG]]), ini: null, comboColours: null })
  const composed = new ComposedSkin()
  composed.setUserSkin(user)
  composed.setBeatmapLayer(beatmap)
  assert.equal(composed.getTextureGreyscale('taiko-don'), true, '玩家层命中的名单内文件')
  assert.equal(composed.getTextureGreyscale('taiko-big'), true, '谱面层命中的名单内文件')
  assert.equal(composed.getTextureGreyscale('taiko-bar-left'), false, '玩家层命中、不在名单')
  assert.equal(composed.getTextureGreyscale('taiko-swell'), false, '哪一层都没有')
})
