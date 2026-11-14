import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { buildBeatmapSkinLayer } from './beatmapSkinLayer.ts'
import { ComposedSkin } from './ComposedSkin.ts'
import { loadOsk } from './loadOsk.ts'
import { DefaultSkin } from '../DefaultSkin.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { BeatmapArchive } from '../../beatmap/osz.ts'

const MINIMAL_OSU_WITH_COLOURS = `osu file format v14

[General]
AudioFilename: audio.mp3

[Metadata]
Title:Test
Artist:Test

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Colours]
Combo1: 100,150,200
`

const MINIMAL_OSU_NO_COLOURS = `osu file format v14

[General]
AudioFilename: audio.mp3

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1
`

function archiveWith(files: Record<string, string>): BeatmapArchive {
  const map = new Map<string, Uint8Array>()
  for (const [name, content] of Object.entries(files)) map.set(name, new TextEncoder().encode(content))
  return { files: map, difficulties: new Map() }
}

test('buildBeatmapSkinLayer：谱面 [Colours] 声明的连击色可用，且不因为没有 skin.ini 而报错', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_WITH_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({ 'diff.osu': MINIMAL_OSU_WITH_COLOURS })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.deepEqual(layer.getComboColour(0), { r: 100, g: 150, b: 200 })
})

test('buildBeatmapSkinLayer：谱面没有声明连击色时返回 null（不是内置四色默认），调用方应继续往下一层问', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.equal(layer.getComboColour(0), null)
})

test('buildBeatmapSkinLayer：谱面内嵌贴图（与 .osu 并排的文件）能被找到', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'hitcircle.png': 'embedded-hitcircle-bytes',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  const url = layer.getTextureUrl('hitcircle')
  assert.ok(url && url.startsWith('data:image/png;base64,'))
})

// 48t：谱面皮肤层按完整相对路径找文件（大小写不敏感，分隔符统一为 `/`），不是「小写文件名、忽略目录」。
// 官方 `LegacyBeatmapSkin` 的文件查找走 `RealmBackedResourceStore`（`RealmBackedResourceStore.cs:48-72`，键 = 完整相对路径小写）。
// 元素名 `hitcircle` 只命中归档根目录的 `hitcircle.png`；故事板 `UseSkinSprites` 以精灵路径 `sb/x` 去问时命中 `sb/x.png`。

function decodeDataUri(uri: string): string {
  return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('utf8')
}

test('buildBeatmapSkinLayer（48t）：只有 SB/hitcircle.png 时元素名 hitcircle 查不到；根目录有 HitCircle.PNG 时命中；sb/x 命中 SB/x.png', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })

  const onlySub = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'SB/hitcircle.png': 'sub-bytes', 'SB/x.png': 'sub-x' }), beatmap)
  assert.equal(onlySub.getTextureUrl('hitcircle'), null, '子目录里的同名图不是谱面皮肤元素')
  assert.equal(decodeDataUri(onlySub.getTextureUrl('sb/x')!), 'sub-x', '精灵路径 sb/x 命中归档里的 SB/x.png')
  assert.equal(decodeDataUri(onlySub.getTextureUrl('SB/hitcircle')!), 'sub-bytes', '带目录的路径照样能命中那张子目录里的图')

  const withRoot = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'HitCircle.PNG': 'root-bytes', 'SB/hitcircle.png': 'sub-bytes' }), beatmap)
  assert.equal(decodeDataUri(withRoot.getTextureUrl('hitcircle')!), 'root-bytes', '根目录的 HitCircle.PNG 大小写不敏感地命中')
})

test('buildBeatmapSkinLayer（48t）：根目录与 sb/ 下各有一张字节不同的 hit300.png：元素名 hit300 取根目录那张，精灵路径 sb/hit300 取子目录那张', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  // 子目录那张排在前面：旧的「小写文件名、重名先到先得」会让它盖住根目录的。
  const archive = archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'sb/hit300.png': 'sub-hit300', 'hit300.png': 'root-hit300' })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.equal(decodeDataUri(layer.getTextureUrl('hit300')!), 'root-hit300')
  assert.equal(decodeDataUri(layer.getTextureUrl('sb/hit300')!), 'sub-hit300')
})

test('buildBeatmapSkinLayer（48t）：归档条目用反斜杠分隔（Windows 打的包）时同样按 / 匹配', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'SB\\Bg.png': 'bg-bytes' }), beatmap)
  assert.equal(decodeDataUri(layer.getTextureUrl('sb/bg')!), 'bg-bytes')
  assert.equal(layer.getTextureUrl('bg'), null)
})

test('玩家 .osk 皮肤层的匹配方式不变（48t）：压缩包多包一层目录时仍按文件名命中，目录里的同名图先到先得', () => {
  const result = loadOsk(zipSync({ 'My Skin/HitCircle.png': new TextEncoder().encode('wrapped-circle'), 'My Skin/sb/x.png': new TextEncoder().encode('wrapped-x') }))
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(decodeDataUri(result.skin.getTextureUrl('hitcircle')!), 'wrapped-circle')
  assert.equal(decodeDataUri(result.skin.getTextureUrl('x')!), 'wrapped-x', '玩家层仍是文件名索引（带目录的名字另说，不在 48t 范围）')
})

test('buildBeatmapSkinLayer：不探测 @2x 高清变体（官方 LegacyBeatmapSkin.AllowHighResolutionSprites=false，"matches stable"）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    // 只有 @2x 变体、没有普通分辨率文件——谱面层必须探测不到，因为它不该尝试 @2x 这一档。
    'cursor@2x.png': 'hires-only-bytes',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.equal(layer.getTextureUrl('cursor'), null)
})

test('buildBeatmapSkinLayer：内嵌 skin.ini 里的 [Mania] 段不生效（官方 LegacyBeatmapSkin.AllowManiaConfigLookups=false，LegacySkin.cs:111 不作答）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded Mania 7K\n\n[Mania]\nKeys: 7\nColumnWidth: 40,40,40,50,40,40,40\nHitPosition: 450\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)

  assert.equal(layer.getConfig('Mania:7'), undefined)
  assert.equal(layer.getConfig('Mania:4'), undefined)
})

// 39j 2a 修复轮（D339）：`LegacyBeatmapSkin.GetConfig` 对 `LegacySetting.Version` 一律不答（`LegacyBeatmapSkin.cs:71-87`），
// 其余键照常。`buildBeatmapSkinLayer` 传 `allowVersionLookups: false`。

test('buildBeatmapSkinLayer：谱面 skin.ini 写了 Version: 2.0 时，谱面层不报版本（getConfig 为 undefined）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded\nVersion: 2.0\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.equal(layer.getConfig('Version'), undefined)
})

test('buildBeatmapSkinLayer：谱面 skin.ini 没写 Version 时，谱面层同样不报版本（解码出的 1.0 不外露）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.equal(layer.getConfig('Version'), undefined)
})

test('叠起来：谱面皮肤开着，谱面 skin.ini 没写 Version，玩家皮肤 2.7 ⇒ 合成后 Version 为 2.7（谱面层的 1.0 不盖掉玩家版本）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded\n',
  })
  // 玩家皮肤走真实的导入路径：`.osk` 没有 skin.ini 时 Version 按官方最新（2.7，D313）。
  const playerResult = loadOsk(zipSync({ 'cursor.png': new TextEncoder().encode('player-cursor') }))
  assert.equal(playerResult.ok, true)
  if (!playerResult.ok) return
  assert.equal(playerResult.skin.getConfig<number>('Version'), 2.7, '前提：玩家皮肤单独时 Version 为 2.7')

  const composed = new ComposedSkin({ base: new DefaultSkin() })
  composed.setSwitches({ beatmapSkins: true })
  composed.setBeatmapLayer(buildBeatmapSkinLayer(archive, beatmap))
  composed.setUserSkin(playerResult.skin)
  assert.equal(composed.getConfig<number>('Version'), 2.7)
})

test('谱面层其余键照常读取：[CatchTheBeat] HyperDash 从谱面层取到，只有 Version 被挡', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded\nVersion: 2.0\n[CatchTheBeat]\nHyperDash: 255,140,0\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)
  assert.deepEqual(layer.getConfig('HyperDash'), { r: 255, g: 140, b: 0 })
  assert.equal(layer.getConfig('Version'), undefined)
})
