import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { buildBeatmapSkinLayer } from './beatmapSkinLayer.ts'
import { ComposedSkin } from './ComposedSkin.ts'
import { LegacySkinLayer } from './LegacySkinLayer.ts'
import { loadOsk } from './loadOsk.ts'
import { DefaultSkin } from '../DefaultSkin.ts'
import { parseSkinIni } from '../ini/legacySkinDecoder.ts'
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

/** 一份按官方顺序排段的 `.osu`（General、Metadata、Difficulty、Events、TimingPoints、Colours、[CatchTheBeat]、HitObjects）。`colours` 是 `[Colours]` 段正文，`extra` 是 `[General]` 里额外的行。 */
function osuText(options: { colours?: string; catchTheBeat?: string; generalExtra?: string } = {}): string {
  return `osu file format v14

[General]
AudioFilename: audio.mp3
${options.generalExtra ?? ''}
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

[Events]
//Background and Video events
0,0,"bg.jpg",0,0

[TimingPoints]
0,500,4,1,0,100,1,0

[Colours]
${options.colours ?? ''}
${options.catchTheBeat === undefined ? '' : `[CatchTheBeat]\n${options.catchTheBeat}\n`}
[HitObjects]
256,192,1000,1,0,0:0:0:0:
`
}

function archiveWith(files: Record<string, string>): BeatmapArchive {
  const map = new Map<string, Uint8Array>()
  for (const [name, content] of Object.entries(files)) map.set(name, new TextEncoder().encode(content))
  return { files: map, difficulties: new Map() }
}

function decodeDataUri(uri: string): string {
  return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('utf8')
}

const quiet = { onWarning: () => {} }

test('buildBeatmapSkinLayer：谱面 [Colours] 声明的连击色可用，且不因为没有 skin.ini 而报错', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_WITH_COLOURS, quiet)
  const archive = archiveWith({ 'diff.osu': MINIMAL_OSU_WITH_COLOURS })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')
  assert.deepEqual(layer.getComboColour(0), { r: 100, g: 150, b: 200 })
})

test('buildBeatmapSkinLayer：谱面没有声明连击色时返回 null（不是内置四色默认），调用方应继续往下一层问', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  const archive = archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')
  assert.equal(layer.getComboColour(0), null)
})

test('buildBeatmapSkinLayer：谱面内嵌贴图（与 .osu 并排的文件）能被找到', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'hitcircle.png': 'embedded-hitcircle-bytes',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')
  const url = layer.getTextureUrl('hitcircle')
  assert.ok(url && url.startsWith('data:image/png;base64,'))
})

// 48t：谱面皮肤层按完整相对路径找文件（大小写不敏感，分隔符统一为 `/`），不是「小写文件名、忽略目录」。
// 官方 `LegacyBeatmapSkin` 的文件查找走 `RealmBackedResourceStore`（`RealmBackedResourceStore.cs:48-72`，键 = 完整相对路径小写）。
// 元素名 `hitcircle` 只命中归档根目录的 `hitcircle.png`；故事板 `UseSkinSprites` 以精灵路径 `sb/x` 去问时命中 `sb/x.png`。

test('buildBeatmapSkinLayer（48t）：只有 SB/hitcircle.png 时元素名 hitcircle 查不到；根目录有 HitCircle.PNG 时命中；sb/x 命中 SB/x.png', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)

  const onlySub = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'SB/hitcircle.png': 'sub-bytes', 'SB/x.png': 'sub-x' }), beatmap, 'diff.osu')
  assert.equal(onlySub.getTextureUrl('hitcircle'), null, '子目录里的同名图不是谱面皮肤元素')
  assert.equal(decodeDataUri(onlySub.getTextureUrl('sb/x')!), 'sub-x', '精灵路径 sb/x 命中归档里的 SB/x.png')
  assert.equal(decodeDataUri(onlySub.getTextureUrl('SB/hitcircle')!), 'sub-bytes', '带目录的路径照样能命中那张子目录里的图')

  const withRoot = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'HitCircle.PNG': 'root-bytes', 'SB/hitcircle.png': 'sub-bytes' }), beatmap, 'diff.osu')
  assert.equal(decodeDataUri(withRoot.getTextureUrl('hitcircle')!), 'root-bytes', '根目录的 HitCircle.PNG 大小写不敏感地命中')
})

test('buildBeatmapSkinLayer（48t）：根目录与 sb/ 下各有一张字节不同的 hit300.png：元素名 hit300 取根目录那张，精灵路径 sb/hit300 取子目录那张', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  // 子目录那张排在前面：旧的「小写文件名、重名先到先得」会让它盖住根目录的。
  const archive = archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'sb/hit300.png': 'sub-hit300', 'hit300.png': 'root-hit300' })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')
  assert.equal(decodeDataUri(layer.getTextureUrl('hit300')!), 'root-hit300')
  assert.equal(decodeDataUri(layer.getTextureUrl('sb/hit300')!), 'sub-hit300')
})

test('buildBeatmapSkinLayer（48t）：归档条目用反斜杠分隔（Windows 打的包）时同样按 / 匹配', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS, 'SB\\Bg.png': 'bg-bytes' }), beatmap, 'diff.osu')
  assert.equal(decodeDataUri(layer.getTextureUrl('sb/bg')!), 'bg-bytes')
  assert.equal(layer.getTextureUrl('bg'), null)
})

// 原先这条断言玩家层是「文件名索引」（`x` 命中 `My Skin/sb/x.png`）。官方玩家皮肤同样按完整相对路径查（`RealmBackedResourceStore.cs:48-75`），
// 只是导入时先剥掉全部文件共有的包装文件夹（`RealmArchiveModelImporter.cs:517-525`）；文件名索引让子目录里的图能被只问文件名的元素误命中，
// 也让带目录的查找名（mania `NoteImage0: mania/note1`）永远找不到。现在断言官方语义。
test('玩家 .osk 皮肤层：压缩包多包一层目录时剥掉它，之后按完整相对路径命中；子目录里的图不被只问文件名的元素命中', () => {
  const result = loadOsk(zipSync({ 'My Skin/HitCircle.png': new TextEncoder().encode('wrapped-circle'), 'My Skin/sb/x.png': new TextEncoder().encode('wrapped-x') }))
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(decodeDataUri(result.skin.getTextureUrl('hitcircle')!), 'wrapped-circle')
  assert.equal(result.skin.getTextureUrl('x'), null)
  assert.equal(decodeDataUri(result.skin.getTextureUrl('sb/x')!), 'wrapped-x')
})

test('buildBeatmapSkinLayer：不探测 @2x 高清变体（官方 LegacyBeatmapSkin.AllowHighResolutionSprites=false，"matches stable"）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    // 只有 @2x 变体、没有普通分辨率文件——谱面层必须探测不到，因为它不该尝试 @2x 这一档。
    'cursor@2x.png': 'hires-only-bytes',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')
  assert.equal(layer.getTextureUrl('cursor'), null)
})

// ---- 58：谱面皮肤层的配置是本局所玩难度的 `.osu` 文件本身，不是归档里的 skin.ini ----
// 官方 `LegacyBeatmapSkin.cs:36-37` 把 `beatmapInfo.Path`（`.osu`）当配置文件名交给基类；`LegacySkin.cs:55` 的注释「Can accept an .osu or skin.ini file」；
// `Skin.cs:100-107`、`:173-177` 用 `LegacySkinDecoder` 解码。

test('buildBeatmapSkinLayer（58）：.osu 的 [Colours] 写 SliderBorder 与 SliderTrackOverride，谱面层作答', () => {
  const text = osuText({ colours: 'Combo1: 100,150,200\nSliderBorder: 12,34,56\nSliderTrackOverride: 200,100,50' })
  const beatmap = parseBeatmap(text, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': text }), beatmap, 'diff.osu')
  assert.deepEqual(layer.getConfig('SliderBorder'), { r: 12, g: 34, b: 56 })
  assert.deepEqual(layer.getConfig('SliderTrackOverride'), { r: 200, g: 100, b: 50 })
  assert.deepEqual(layer.getComboColour(0), { r: 100, g: 150, b: 200 }, '连击色仍取 .osu 的 ComboN')
})

test('buildBeatmapSkinLayer（58）：归档里另有 skin.ini 时，它写的键对谱面层没有任何影响（官方不读）', () => {
  const text = osuText({ colours: 'Combo1: 100,150,200' })
  const beatmap = parseBeatmap(text, quiet)
  const archive = archiveWith({
    'diff.osu': text,
    'skin.ini': '[General]\nCursorExpand: 0\n[Colours]\nSliderBorder: 1,2,3\n[CatchTheBeat]\nHyperDash: 255,140,0\n',
    'sub/skin.ini': '[General]\nCursorRotate: 0\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')
  assert.equal(layer.getConfig('CursorExpand'), undefined)
  assert.equal(layer.getConfig('CursorRotate'), undefined)
  assert.equal(layer.getConfig('SliderBorder'), undefined)
  assert.equal(layer.getConfig('HyperDash'), undefined)
})

test('buildBeatmapSkinLayer（58）：多难度的集里取本局那份 .osu，不是集里第一份', () => {
  const a = osuText({ colours: 'SliderBorder: 10,10,10' })
  const b = osuText({ colours: 'SliderBorder: 20,20,20' })
  const archive = archiveWith({ 'a.osu': a, 'b.osu': b })
  const forB = buildBeatmapSkinLayer(archive, parseBeatmap(b, quiet), 'b.osu')
  assert.deepEqual(forB.getConfig('SliderBorder'), { r: 20, g: 20, b: 20 })
  const forA = buildBeatmapSkinLayer(archive, parseBeatmap(a, quiet), 'a.osu')
  assert.deepEqual(forA.getConfig('SliderBorder'), { r: 10, g: 10, b: 10 })
})

test('叠起来（58）：玩家层 SliderBorder 1,1,1，谱面 .osu 写 9,9,9：「谱面皮肤」开时取 9,9,9，关时取 1,1,1（LegacySliderBody.cs:19；BeatmapSkinProvidingContainer.cs:19）', () => {
  const text = osuText({ colours: 'SliderBorder: 9,9,9' })
  const beatmap = parseBeatmap(text, quiet)
  const user = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[Colours]\nSliderBorder: 1,1,1\n', quiet), comboColours: null })
  const composed = new ComposedSkin({ base: new DefaultSkin() })
  composed.setUserSkin(user)
  composed.setBeatmapLayer(buildBeatmapSkinLayer(archiveWith({ 'diff.osu': text }), beatmap, 'diff.osu'))

  composed.setSwitches({ beatmapSkins: true })
  assert.deepEqual(composed.getConfig('SliderBorder'), { r: 9, g: 9, b: 9 })
  composed.setSwitches({ beatmapSkins: false })
  assert.deepEqual(composed.getConfig('SliderBorder'), { r: 1, g: 1, b: 1 })
})

test('buildBeatmapSkinLayer（58）：找不到本局 .osu 的字节时，这一层不答任何配置键，贴图查找照常，连击色仍按已解析谱面给出', () => {
  const text = osuText({ colours: 'Combo1: 100,150,200\nSliderBorder: 12,34,56' })
  const beatmap = parseBeatmap(text, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'hitcircle.png': 'circle', 'other.osu': text }), beatmap, 'missing.osu')
  assert.equal(layer.getConfig('SliderBorder'), undefined)
  assert.equal(decodeDataUri(layer.getTextureUrl('hitcircle')!), 'circle')
  assert.deepEqual(layer.getComboColour(0), { r: 100, g: 150, b: 200 })
})

test('buildBeatmapSkinLayer（58）：[Events]、[TimingPoints]、[HitObjects] 的行不会变成配置键（解析时跳过这三段），[Colours] 夹在它们中间也照常读到', () => {
  const text = osuText({ colours: 'SliderBorder: 12,34,56' })
  const beatmap = parseBeatmap(text, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': text }), beatmap, 'diff.osu')
  assert.deepEqual(layer.getConfig('SliderBorder'), { r: 12, g: 34, b: 56 }, '[TimingPoints] 之后的 [Colours] 照常读到')
  assert.equal(layer.getConfig('256,192,1000,1,0,0'), undefined, '[HitObjects] 行（按冒号切开会得到这个键）不进配置表')
  assert.equal(layer.getConfig('0,0,"bg.jpg",0,0'), undefined, '[Events] 行不进配置表')
  assert.equal(layer.getConfig('0,500,4,1,0,100,1,0'), undefined, '[TimingPoints] 行不进配置表')
})

test('buildBeatmapSkinLayer：不答 mania 配置（官方 LegacyBeatmapSkin.AllowManiaConfigLookups=false，LegacySkin.cs:111 不作答）；归档里的 skin.ini 写了 [Mania] 也不生效', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  const archive = archiveWith({
    'diff.osu': MINIMAL_OSU_NO_COLOURS,
    'skin.ini': '[General]\nName: Embedded Mania 7K\n\n[Mania]\nKeys: 7\nColumnWidth: 40,40,40,50,40,40,40\nHitPosition: 450\n',
  })
  const layer = buildBeatmapSkinLayer(archive, beatmap, 'diff.osu')

  assert.equal(layer.getConfig('Mania:7'), undefined)
  assert.equal(layer.getConfig('Mania:4'), undefined)
})

// 39j 2a 修复轮（D339）：`LegacyBeatmapSkin.GetConfig` 对 `LegacySetting.Version` 一律不答（`LegacyBeatmapSkin.cs:71-87`），
// 其余键照常。`buildBeatmapSkinLayer` 传 `allowVersionLookups: false`。58 之后配置来自 `.osu` 本身，所以「写了 Version」写在 `.osu` 的 `[General]` 里。

test('buildBeatmapSkinLayer：.osu 的 [General] 写了 Version: 2.0 时，谱面层不报版本（getConfig 为 undefined）', () => {
  const text = osuText({ generalExtra: 'Version: 2.0\n' })
  const beatmap = parseBeatmap(text, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': text }), beatmap, 'diff.osu')
  assert.equal(layer.getConfig('Version'), undefined)
})

test('buildBeatmapSkinLayer：谱面没写 Version 时，谱面层同样不报版本（解码出的 1.0 不外露）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': MINIMAL_OSU_NO_COLOURS }), beatmap, 'diff.osu')
  assert.equal(layer.getConfig('Version'), undefined)
})

test('叠起来：谱面皮肤开着，谱面没写 Version，玩家皮肤 2.7 ⇒ 合成后 Version 为 2.7（谱面层的 1.0 不盖掉玩家版本）', () => {
  const beatmap = parseBeatmap(MINIMAL_OSU_NO_COLOURS, quiet)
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
  composed.setBeatmapLayer(buildBeatmapSkinLayer(archive, beatmap, 'diff.osu'))
  composed.setUserSkin(playerResult.skin)
  assert.equal(composed.getConfig<number>('Version'), 2.7)
})

test('谱面层其余键照常读取：.osu 的 [CatchTheBeat] HyperDash 从谱面层取到（LegacySkinDecoder.cs:54-56），只有 Version 被挡', () => {
  const text = osuText({ generalExtra: 'Version: 2.0\n', catchTheBeat: 'HyperDash: 255,140,0' })
  const beatmap = parseBeatmap(text, quiet)
  const layer = buildBeatmapSkinLayer(archiveWith({ 'diff.osu': text }), beatmap, 'diff.osu')
  assert.deepEqual(layer.getConfig('HyperDash'), { r: 255, g: 140, b: 0 })
  assert.equal(layer.getConfig('Version'), undefined)
})
