import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBeatmapSkinLayer } from './beatmapSkinLayer.ts'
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

test('buildBeatmapSkinLayer：内嵌 skin.ini 里的 [Mania] 段也生效，getConfig("Mania:<keys>") 可查且按 Keys 精确分流', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, { onWarning: () => {} })
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded Mania 7K\n\n[Mania]\nKeys: 7\nColumnWidth: 40,40,40,50,40,40,40\nHitPosition: 450\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap)

  const config = layer.getConfig('Mania:7') as { columnWidth: number[]; hitPosition: number } | undefined
  assert.notEqual(config, undefined)
  assert.deepEqual(config!.columnWidth, [64, 64, 64, 80, 64, 64, 64])
  assert.equal(config!.hitPosition, 48) // (480 - 450) * 1.6。
  assert.equal(layer.getConfig('Mania:4'), undefined)
})
