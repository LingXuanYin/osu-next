// 39e 段 2：皮肤字体在整条皮肤链上的取法（ComposedSkin.getFontsConfig / providesLegacyFont）。
// 出处：LegacySkinExtensions.cs:135-138（HasFont）、:147-180（GetFontPrefix / GetFontOverlap）、LegacyBeatmapSkin.cs:36-37（谱面层的配置取自 .osu，不是归档里的 skin.ini）、
// CatchLegacySkinTransformer.cs:23（providesComboCounter = this.HasFont(Combo)，每层套一份）、OsuLegacySkinTransformer.cs:256-257。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ComposedSkin } from './ComposedSkin.ts'
import { LegacySkinLayer } from './LegacySkinLayer.ts'
import { parseSkinIni } from '../ini/legacySkinDecoder.ts'
import type { RgbColour, SkinSource } from '../types.ts'

/** 兜底层：不提供任何字形（内置外观没有 score-N / default-N）。 */
class NoGlyphBase implements SkinSource {
  getTextureUrl(): string | null {
    return null
  }
  getSampleUrl(): string | null {
    return null
  }
  getComboColour(): RgbColour {
    return { r: 1, g: 2, b: 3 }
  }
  getConfig<T>(): T | undefined {
    return undefined
  }
}

const png = new Uint8Array([1, 2, 3])

function layerWith(files: string[], iniText: string | null = null): LegacySkinLayer {
  return new LegacySkinLayer({
    files: new Map(files.map((name) => [name, png])),
    ini: iniText === null ? null : parseSkinIni(iniText, { onWarning: () => {} }),
    comboColours: null,
  })
}

function composedWith(user: LegacySkinLayer | null, beatmap: LegacySkinLayer | null = null): ComposedSkin {
  const composed = new ComposedSkin({ base: new NoGlyphBase() })
  composed.setUserSkin(user)
  composed.setBeatmapLayer(beatmap)
  return composed
}

test('getFontsConfig：没有任何层声明时是空对象（调用方用缺省值），不是「官方缺省值被当成声明」', () => {
  assert.deepEqual(composedWith(null).getFontsConfig(), {})
  assert.deepEqual(composedWith(layerWith([], '[General]\nName: x\n')).getFontsConfig(), {})
})

test('getFontsConfig：玩家层声明了的键原样给出（前缀是字符串、字距是数字），没声明的键不出现', () => {
  const user = layerWith([], '[Fonts]\nHitCirclePrefix: hc\nHitCircleOverlap: 7\nScorePrefix: sc\nComboOverlap: -3.5\n')
  assert.deepEqual(composedWith(user).getFontsConfig(), {
    hitCirclePrefix: 'hc',
    hitCircleOverlap: 7,
    scorePrefix: 'sc',
    comboOverlap: -3.5,
  })
})

test('getFontsConfig：字距写成不是数字的值视为没有声明（沿用缺省），不抛错', () => {
  const user = layerWith([], '[Fonts]\nScoreOverlap: abc\n')
  assert.deepEqual(composedWith(user).getFontsConfig(), {})
})

test('getFontsConfig：谱面归档里的 skin.ini 写了 [Fonts] 也不读——官方谱面层的配置取自 .osu 文件，没有这些键（LegacyBeatmapSkin.cs:36-37）', () => {
  const beatmap = layerWith([], '[Fonts]\nComboPrefix: bm\nHitCirclePrefix: bm\n')
  const user = layerWith([], '[Fonts]\nComboPrefix: usr\n')
  assert.deepEqual(composedWith(user, beatmap).getFontsConfig(), { comboPrefix: 'usr' })
  assert.deepEqual(composedWith(null, beatmap).getFontsConfig(), {})
})

test('providesLegacyFont：玩家层有 {前缀}-0 才算（HasFont）；前缀取玩家层自己的声明，缺省 combo 是 score', () => {
  assert.equal(composedWith(layerWith(['score-0.png'])).providesLegacyFont('combo'), true)
  assert.equal(composedWith(layerWith(['score-5.png'])).providesLegacyFont('combo'), false, '只有 score-5，没有 score-0')
  const custom = layerWith(['combo-0.png'], '[Fonts]\nComboPrefix: combo\n')
  assert.equal(composedWith(custom).providesLegacyFont('combo'), true)
  const wrongName = layerWith(['score-0.png'], '[Fonts]\nComboPrefix: combo\n')
  assert.equal(composedWith(wrongName).providesLegacyFont('combo'), false, '玩家层声明了 combo 前缀，score-0 不算')
})

test('providesLegacyFont：命中圈数字缺省前缀是 default；分数缺省 score', () => {
  assert.equal(composedWith(layerWith(['default-0.png'])).providesLegacyFont('hitCircle'), true)
  assert.equal(composedWith(layerWith(['score-0.png'])).providesLegacyFont('hitCircle'), false)
  assert.equal(composedWith(layerWith(['score-0.png'])).providesLegacyFont('score'), true)
})

test('providesLegacyFont：什么都没有时 false（内置外观本来就没有）', () => {
  assert.equal(composedWith(null).providesLegacyFont('combo'), false)
  assert.equal(composedWith(layerWith(['hitcircle.png'])).providesLegacyFont('combo'), false)
})

test('providesLegacyFont：谱面层逐层判断，前缀用缺省（谱面层没有 ComboPrefix），「谱面皮肤」开关管这一层', () => {
  const beatmap = layerWith(['score-0.png'])
  const composed = composedWith(null, beatmap)
  assert.equal(composed.providesLegacyFont('combo'), true, '没导入 .osk、谱面自带 score-0：谱面层提供')
  composed.setSwitches({ beatmapSkins: false })
  assert.equal(composed.providesLegacyFont('combo'), false, '关掉「谱面皮肤」：谱面层不参与')
})

test('providesLegacyFont：谱面归档里 skin.ini 写了 ComboPrefix 也不改变谱面层的前缀（仍是缺省 score）', () => {
  const beatmapWithPrefixInIni = layerWith(['score-0.png'], '[Fonts]\nComboPrefix: bm\n')
  assert.equal(composedWith(null, beatmapWithPrefixInIni).providesLegacyFont('combo'), true, 'score-0 在，前缀按缺省 score 判')
  const onlyCustomNamed = layerWith(['bm-0.png'], '[Fonts]\nComboPrefix: bm\n')
  assert.equal(composedWith(null, onlyCustomNamed).providesLegacyFont('combo'), false, 'bm-0 在但前缀不读归档 ini，不算')
})

test('providesLegacyFont：两层任一层提供即可；玩家层没有字体、谱面层有 → 由谱面层提供', () => {
  const user = layerWith(['hitcircle.png'])
  const beatmap = layerWith(['score-0.png'])
  assert.equal(composedWith(user, beatmap).providesLegacyFont('combo'), true)
  assert.equal(composedWith(layerWith(['score-0.png']), layerWith([])).providesLegacyFont('combo'), true)
})
