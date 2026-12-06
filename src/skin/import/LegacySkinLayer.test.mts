import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LegacySkinLayer } from './LegacySkinLayer.ts'
import { parseSkinIni, LATEST_SKIN_VERSION } from '../ini/legacySkinDecoder.ts'
import { DEFAULT_COLUMN_SIZE, DEFAULT_HIT_POSITION, parseManiaSkinIni } from '../ini/legacyManiaSkinDecoder.ts'

function bytesOf(label: string): Uint8Array {
  return new TextEncoder().encode(`fake-bytes:${label}`)
}

function decodeDataUri(uri: string): string {
  const comma = uri.indexOf(',')
  return Buffer.from(uri.slice(comma + 1), 'base64').toString('utf8')
}

test('getTextureUrl：逻辑名映射到官方文件名，命中时返回 data: URI', () => {
  const files = new Map([['hitcircle.png', bytesOf('hitcircle')]])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const url = layer.getTextureUrl('hitcircle')
  assert.ok(url && url.startsWith('data:image/png;base64,'))
  assert.equal(decodeDataUri(url!), 'fake-bytes:hitcircle')
})

test('getTextureUrl：未配置的元素返回 null，不抛错', () => {
  const layer = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  assert.equal(layer.getTextureUrl('hitcircle'), null)
  assert.equal(layer.getTextureUrl('this-does-not-exist'), null)
})

test('getTextureUrl：@2x 变体优先于普通分辨率', () => {
  const files = new Map([
    ['cursor.png', bytesOf('normal')],
    ['cursor@2x.png', bytesOf('hires')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const url = layer.getTextureUrl('cursor')
  assert.equal(decodeDataUri(url!), 'fake-bytes:hires')
})

// 原先这条断言「basename 索引」：单个 `Skin Folder/HitCircle.PNG` 也能按 `hitcircle` 命中。官方不是这样：导入时只剥掉全部文件共有、
// 且以分隔符结尾的公共前缀（`RealmArchiveModelImporter.cs:517-525` 的 `getShortenedFilenames`），之后按完整相对路径小写查（`RealmBackedResourceStore.cs:48-75`）。
// 现在断言的是这条：包了一层文件夹时剥掉它，大小写不敏感。
test('getTextureUrl：大小写不敏感；全部文件共有的一层文件夹被剥掉（RealmArchiveModelImporter.cs:517-525）', () => {
  const files = new Map([
    ['Skin Folder/HitCircle.PNG', bytesOf('circle')],
    ['Skin Folder/skin.ini', bytesOf('ini')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const url = layer.getTextureUrl('hitcircle')
  assert.equal(decodeDataUri(url!), 'fake-bytes:circle')
})

test('getTextureUrl：未映射的逻辑名回退到原样文件名探测', () => {
  const files = new Map([['some-custom-name.png', bytesOf('custom')]])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const url = layer.getTextureUrl('some-custom-name')
  assert.equal(decodeDataUri(url!), 'fake-bytes:custom')
})

// 48e：旧版 taiko 命中精灵的单张只认裸名，帧序列 `name-0`、`-1`… 由 `getAnimationFrameUrls` 取（渲染器按官方 `GetAnimation(…, animatable: true)` 先看帧序列再退单张）。
// 裸名不再兼作第 0 帧：判定文字隐藏的门只看单张 `taiko-hit300`（`TaikoLegacySkinTransformer.cs:30`）。
test('getTextureUrl：旧版 taiko 命中精灵的单张只认裸名；帧序列由 getAnimationFrameUrls 逐帧取（TaikoLegacySkinTransformer.cs:30、:181；LegacySkinExtensions.cs:58-109）', () => {
  const both = new Map([
    ['taiko-hit100-0.png', bytesOf('frame0')],
    ['taiko-hit100-1.png', bytesOf('frame1')],
    ['taiko-hit100.png', bytesOf('bare')],
  ])
  const layer = new LegacySkinLayer({ files: both, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('taiko-hit100')!), 'fake-bytes:bare')
  assert.deepEqual(layer.getAnimationFrameUrls('taiko-hit100').map(decodeDataUri), ['fake-bytes:frame0', 'fake-bytes:frame1'])

  const framesOnly = new LegacySkinLayer({ files: new Map([['taiko-hit100-0.png', bytesOf('frame0')]]), ini: null, comboColours: null })
  assert.equal(framesOnly.getTextureUrl('taiko-hit100'), null, '只有帧序列：单张不存在')
  assert.equal(framesOnly.getAnimationFrameUrls('taiko-hit100').length, 1)
})

test('getTextureUrl：强击 taiko-hit300k 与漏判 taiko-hit0 各自按官方文件名解析；缺的强击图不回落到别的档（TaikoLegacySkinTransformer.cs:172、:185）', () => {
  const files = new Map([
    ['taiko-hit300k.png', bytesOf('strong300')],
    ['taiko-hit0.png', bytesOf('miss')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('taiko-hit300k')!), 'fake-bytes:strong300')
  assert.equal(decodeDataUri(layer.getTextureUrl('taiko-hit0')!), 'fake-bytes:miss')
  assert.equal(layer.getTextureUrl('taiko-hit100k'), null)
})

test('getTextureUrl：旧版小节线 taiko-barline 是裸名，不查帧序列（LegacyBarLine.cs:17，GetTexture 裸调用）', () => {
  const files = new Map([
    ['taiko-barline-0.png', bytesOf('frame-not-used')],
    ['taiko-barline.png', bytesOf('barline')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('taiko-barline')!), 'fake-bytes:barline')
})

test('getSampleUrl：接受候选名列表，按顺序取第一个能解析的，返回 data:audio/wav', () => {
  const files = new Map([['normal-hitnormal.wav', bytesOf('sample')]])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const url = layer.getSampleUrl(['taiko-normal-hitnormal', 'normal-hitnormal'])
  assert.ok(url && url.startsWith('data:audio/wav;base64,'))
  assert.equal(decodeDataUri(url!), 'fake-bytes:sample')
})

test('getSampleUrl：taiko- 前缀候选优先命中', () => {
  const files = new Map([
    ['normal-hitnormal.wav', bytesOf('base')],
    ['taiko-normal-hitnormal.wav', bytesOf('taiko')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const url = layer.getSampleUrl(['taiko-normal-hitnormal', 'normal-hitnormal'])
  assert.equal(decodeDataUri(url!), 'fake-bytes:taiko')
})

test('getSampleUrl：解析不到返回 null', () => {
  const layer = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  assert.equal(layer.getSampleUrl('normal-hitnormal'), null)
  assert.equal(layer.getSampleUrl(['a', 'b', 'c']), null)
})

test('getComboColour：comboColours 为 null 时返回 null（调用方应问下一层）', () => {
  const layer = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  assert.equal(layer.getComboColour(0), null)
})

test('getComboColour：按索引循环取色，丢弃 alpha', () => {
  const layer = new LegacySkinLayer({
    files: new Map(),
    ini: null,
    comboColours: [
      { r: 1, g: 2, b: 3, a: 100 },
      { r: 4, g: 5, b: 6, a: 50 },
    ],
  })
  assert.deepEqual(layer.getComboColour(0), { r: 1, g: 2, b: 3 })
  assert.deepEqual(layer.getComboColour(1), { r: 4, g: 5, b: 6 })
  assert.deepEqual(layer.getComboColour(2), { r: 1, g: 2, b: 3 })
})

test('getConfig：已知布尔开关映射到 ini.general 对应字段', () => {
  const ini = parseSkinIni('[General]\nCursorExpand: 0\n')
  const layer = new LegacySkinLayer({ files: new Map(), ini, comboColours: null })
  assert.equal(layer.getConfig<boolean>('CursorExpand'), false)
})

test('getConfig：未声明的键返回 undefined；ini 为 null 时任何键都返回 undefined', () => {
  const ini = parseSkinIni('')
  const layer = new LegacySkinLayer({ files: new Map(), ini, comboColours: null })
  assert.equal(layer.getConfig('CursorExpand'), undefined)

  const noIniLayer = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  assert.equal(noIniLayer.getConfig('CursorExpand'), undefined)
})

// 39c 修复轮 2：`[CatchTheBeat]` 三色（`CatchSkinColour.cs:6-21`）经 `getConfig` 暴露给渲染层——
// 出处见 `LegacySkinLayer.ts` 的 `CATCH_COLOUR_CONFIG_KEYS` 头注释。
test('getConfig：[CatchTheBeat] 声明了 HyperDash/HyperDashFruit/HyperDashAfterImage 时返回结构化 RgbColour（丢弃 alpha）', () => {
  const ini = parseSkinIni('[CatchTheBeat]\nHyperDash: 255,140,0\nHyperDashFruit: 120,0,200,128\nHyperDashAfterImage: 10,20,30\n')
  const layer = new LegacySkinLayer({ files: new Map(), ini, comboColours: null })
  assert.deepEqual(layer.getConfig('HyperDash'), { r: 255, g: 140, b: 0 })
  assert.deepEqual(layer.getConfig('HyperDashFruit'), { r: 120, g: 0, b: 200 })
  assert.deepEqual(layer.getConfig('HyperDashAfterImage'), { r: 10, g: 20, b: 30 })
})

test('getConfig：[CatchTheBeat] 没有声明这三个键时返回 undefined（交给皮肤链下一层/渲染器回落默认色）', () => {
  const ini = parseSkinIni('[General]\nName: no catch colours\n')
  const layer = new LegacySkinLayer({ files: new Map(), ini, comboColours: null })
  assert.equal(layer.getConfig('HyperDash'), undefined)
  assert.equal(layer.getConfig('HyperDashFruit'), undefined)
  assert.equal(layer.getConfig('HyperDashAfterImage'), undefined)
})

test('getConfig：只声明 HyperDash 时，未声明的 HyperDashFruit/HyperDashAfterImage 各自独立返回 undefined（不互相回退——那是渲染器 resolveHyperDashColours 的职责，不是这一层）', () => {
  const ini = parseSkinIni('[CatchTheBeat]\nHyperDash: 1,2,3\n')
  const layer = new LegacySkinLayer({ files: new Map(), ini, comboColours: null })
  assert.deepEqual(layer.getConfig('HyperDash'), { r: 1, g: 2, b: 3 })
  assert.equal(layer.getConfig('HyperDashFruit'), undefined)
  assert.equal(layer.getConfig('HyperDashAfterImage'), undefined)
})

test('LegacySkinLayer：默认允许 mania 配置查找，按 Keys 精确分流（.osk 导入层）', () => {
  const layer = new LegacySkinLayer({
    files: new Map(),
    ini: null,
    comboColours: null,
    maniaConfigs: parseManiaSkinIni('[Mania]\nKeys: 7\nColumnWidth: 40,40,40,50,40,40,40\nHitPosition: 450\n', { onWarning: () => {} }),
  })
  const config = layer.getConfig<{ columnWidth: number[]; hitPosition: number }>('Mania:7')
  assert.notEqual(config, undefined)
  assert.deepEqual(config!.columnWidth, [64, 64, 64, 80, 64, 64, 64])
  assert.equal(config!.hitPosition, 48)

  // L1（leader 2026-09-23 裁定，官方 `LegacySkin.cs:136-139` + `LegacyManiaSkinConfiguration.cs:67-80`）：
  // 这份皮肤没有 `Keys: 4` 段，但查找不回落"没有皮肤"的版式——现造一份旧版默认配置
  // （ColumnWidth 全填 DEFAULT_COLUMN_SIZE=48、HitPosition=DEFAULT_HIT_POSITION=124.8）并缓存。
  const fallback4 = layer.getConfig<{ columnWidth: number[]; hitPosition: number }>('Mania:4')
  assert.notEqual(fallback4, undefined)
  assert.deepEqual(fallback4!.columnWidth, [DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE])
  assert.equal(fallback4!.hitPosition, DEFAULT_HIT_POSITION)
  // 同一个 keys 两次查询必须拿到同一个对象（对应官方写回 `ManiaConfigurations` 缓存）。
  assert.strictEqual(layer.getConfig('Mania:4'), fallback4)
})

test('LegacySkinLayer：allowManiaConfigLookups=false 时 mania 配置查找一律不作答（谱面层语义）', () => {
  const layer = new LegacySkinLayer({
    files: new Map(),
    ini: null,
    comboColours: null,
    maniaConfigs: parseManiaSkinIni('[Mania]\nKeys: 7\nColumnWidth: 40,40,40,50,40,40,40\nHitPosition: 450\n', { onWarning: () => {} }),
    allowManiaConfigLookups: false,
  })
  assert.equal(layer.getConfig('Mania:7'), undefined)
})

// 39c 修复轮 3：`getTextureScale`——官方 `LegacySkin.cs:568-578` 的 `ScaleAdjust`，@2x 命中时为
// 2，否则为 1。查不到这个元素时（既没有普通分辨率也没有 @2x）两个方法都该给出"没有"的答案。
test('getTextureScale：@2x 变体命中时返回 2，只有普通分辨率时返回 1，查不到时返回 undefined', () => {
  const files = new Map([
    ['fruit-catcher-idle@2x.png', bytesOf('hires')],
    ['fruit-catcher-fail.png', bytesOf('normal')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(layer.getTextureUrl('fruit-catcher-idle'), `data:image/png;base64,${Buffer.from('fake-bytes:hires').toString('base64')}`)
  assert.equal(layer.getTextureScale('fruit-catcher-idle'), 2)
  assert.equal(layer.getTextureUrl('fruit-catcher-fail'), `data:image/png;base64,${Buffer.from('fake-bytes:normal').toString('base64')}`)
  assert.equal(layer.getTextureScale('fruit-catcher-fail'), 1)
  assert.equal(layer.getTextureUrl('fruit-catcher-kiai'), null)
  assert.equal(layer.getTextureScale('fruit-catcher-kiai'), undefined)
})

test('getTextureScale：不依赖调用方先调过 getTextureUrl——自己内部会先查一次', () => {
  const files = new Map([['fruit-ryuuta@2x.png', bytesOf('hires')]])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  // 故意不先调 getTextureUrl。
  assert.equal(layer.getTextureScale('fruit-ryuuta'), 2)
})

// 39c 修复轮 3：`getAnimationFrameUrls`——官方 `LegacySkinExtensions.cs:92-108` 连续探测
// `{name}-0`/`-1`/... 直到第一次探测不到，不找空洞。
test('getAnimationFrameUrls：连续帧序列按下标升序返回，遇到第一个空洞就停', () => {
  const files = new Map([
    ['fruit-catcher-idle-0.png', bytesOf('f0')],
    ['fruit-catcher-idle-1.png', bytesOf('f1')],
    ['fruit-catcher-idle-2.png', bytesOf('f2')],
    // 故意跳过 -3，补一个 -4——不应该被探测到（官方语义：第一次探测不到就停，不找空洞）。
    ['fruit-catcher-idle-4.png', bytesOf('f4')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const urls = layer.getAnimationFrameUrls('fruit-catcher-idle')
  assert.equal(urls.length, 3)
  assert.equal(decodeDataUri(urls[0]!), 'fake-bytes:f0')
  assert.equal(decodeDataUri(urls[1]!), 'fake-bytes:f1')
  assert.equal(decodeDataUri(urls[2]!), 'fake-bytes:f2')
})

test('getAnimationFrameUrls：没有任何帧文件时返回空数组，不是 undefined，也不影响静态贴图查找', () => {
  const files = new Map([['fruit-catcher-idle.png', bytesOf('static')]])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.deepEqual(layer.getAnimationFrameUrls('fruit-catcher-idle'), [])
  // 静态贴图查找不受影响——两条查询各自独立缓存（键带不带 `-N` 后缀是不同的缓存条目）。
  assert.notEqual(layer.getTextureUrl('fruit-catcher-idle'), null)
})

test('getAnimationFrameUrls：帧序列本身也吃 @2x，第 0 帧的 scale 可以从 getTextureScale 读到', () => {
  const files = new Map([
    ['fruit-catcher-idle-0@2x.png', bytesOf('f0-hires')],
    ['fruit-catcher-idle-1@2x.png', bytesOf('f1-hires')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const urls = layer.getAnimationFrameUrls('fruit-catcher-idle')
  assert.equal(urls.length, 2)
  assert.equal(layer.getTextureScale('fruit-catcher-idle-0'), 2)
})

// 39c 修复轮 3：`[General] Version`——`legacySkinDecoder.ts` 已经解析成 `general.legacyVersion`
// （默认 1.0，`Version: latest` → `LATEST_SKIN_VERSION`=2.7），这里只测 `getConfig` 把它接对了。
test('getConfig：Version 声明了具体数值时原样返回；未声明时回落官方默认 1.0；ini 为 null 时 undefined', () => {
  const withVersion = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[General]\nVersion: 2.5\n'), comboColours: null })
  assert.equal(withVersion.getConfig<number>('Version'), 2.5)

  const withoutVersion = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[General]\nName: no version\n'), comboColours: null })
  assert.equal(withoutVersion.getConfig<number>('Version'), 1.0)

  const noIni = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  assert.equal(noIni.getConfig<number>('Version'), undefined)
})

test('getConfig：Version: latest 解析成 LATEST_SKIN_VERSION', () => {
  const layer = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[General]\nVersion: latest\n'), comboColours: null })
  assert.equal(layer.getConfig<number>('Version'), LATEST_SKIN_VERSION)
})

// 39j 2a 修复轮（D339）：谱面自带层不答 `Version`，官方 `LegacyBeatmapSkin.GetConfig`（`LegacyBeatmapSkin.cs:71-87`）
// 对 `LegacySetting.Version` 一律返回 null。`allowVersionLookups: false` 复现这个特判；默认 `true` 不变。
test('getConfig：allowVersionLookups=false 时 Version 一律不答（谱面层语义，LegacyBeatmapSkin.cs:71-87），其余键照常', () => {
  const ini = parseSkinIni('[General]\nVersion: 2.0\nCursorExpand: 0\n[CatchTheBeat]\nHyperDash: 255,140,0\n')
  const beatmapLike = new LegacySkinLayer({ files: new Map(), ini, comboColours: null, allowVersionLookups: false })
  assert.equal(beatmapLike.getConfig<number>('Version'), undefined)
  assert.equal(beatmapLike.getConfig<boolean>('CursorExpand'), false)
  assert.deepEqual(beatmapLike.getConfig('HyperDash'), { r: 255, g: 140, b: 0 })

  // 默认（不传选项，即 `.osk` 导入层）照常答版本。
  const userLike = new LegacySkinLayer({ files: new Map(), ini, comboColours: null })
  assert.equal(userLike.getConfig<number>('Version'), 2.0)
})

// 39f 段 C：旧版转盘的贴图按官方文件名取（`spinner-top` 等是 `.osk` 格式约定的名字，未映射的逻辑名原样探测）；
// 旧的内置路径逻辑名 `spinnerdisc` / `spinnerring` / `spinnerglow`（把用户的 spinner-circle / approachcircle / glow 混进内置转盘）已拿掉（票面裁定 4）。
test('getTextureUrl：spinner-* 原样探测；旧的 spinnerdisc / spinnerring / spinnerglow 不再映射到用户的转盘图', () => {
  const files = new Map([
    ['spinner-top.png', bytesOf('top')],
    ['spinner-circle.png', bytesOf('circle')],
    ['spinner-approachcircle.png', bytesOf('approach')],
    ['spinner-glow.png', bytesOf('glow')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('spinner-top')!), 'fake-bytes:top')
  assert.equal(layer.getTextureUrl('spinnerdisc'), null)
  assert.equal(layer.getTextureUrl('spinnerring'), null)
  assert.equal(layer.getTextureUrl('spinnerglow'), null)
})

// 39f 段 C：旧式转盘背景的着色取 `[Colours]` 的 `SpinnerBackground`（`LegacyOldStyleSpinner.cs:44`，`OsuSkinColour.SpinnerBackground`），没声明为 undefined，调用方用 (100, 100, 100)。
test('getConfig：SpinnerBackground 读 [Colours] 的自定义色，没声明为 undefined', () => {
  const declared = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[Colours]\nSpinnerBackground: 10,20,30\n'), comboColours: null })
  assert.deepEqual(declared.getConfig('SpinnerBackground'), { r: 10, g: 20, b: 30 })
  const none = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[General]\nName: x\n'), comboColours: null })
  assert.equal(none.getConfig('SpinnerBackground'), undefined)
})

// 39g：`OsuSkinColour` 的其余三个（`OsuSkinColour.cs:8-10`）：`SliderBall`（`LegacySliderBall.cs:47`）、`SliderBorder`（`LegacySliderBody.cs:19`）、`SliderTrackOverride`（`LegacySliderBody.cs:23`）。
// 经 `SkinCustomColourLookup` 查 `[Colours]` 的同名键；消费侧当不透明色用，丢弃 alpha。
for (const key of ['SliderBall', 'SliderBorder', 'SliderTrackOverride'] as const) {
  test(`getConfig：${key} 读 [Colours] 的自定义色，没声明为 undefined`, () => {
    const declared = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni(`[Colours]\n${key}: 40,50,60\n`), comboColours: null })
    assert.deepEqual(declared.getConfig(key), { r: 40, g: 50, b: 60 })
    const none = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[Colours]\nSpinnerBackground: 1,2,3\n'), comboColours: null })
    assert.equal(none.getConfig(key), undefined)
  })
}

// 39g：滑条球的逐帧是 `GetTextures("sliderb", …, animatable: true, animationSeparator: "")`（`LegacySliderBall.cs:48`）：帧名 `sliderb0`、`sliderb1`……没有分隔符，从 0 起连续取到第一个缺的为止
// （`LegacySkinExtensions.cs:92-108` 的 `getFrameName` = `{componentName}{animationSeparator}{i}`）。
test('getAnimationFrameUrls：分隔符可给，空串时取 sliderb0、sliderb1……，缺口处停', () => {
  const files = new Map([
    ['sliderb0.png', bytesOf('f0')],
    ['sliderb1.png', bytesOf('f1')],
    ['sliderb3.png', bytesOf('f3')],
    ['sliderb-0.png', bytesOf('dash0')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.deepEqual(layer.getAnimationFrameUrls('sliderb', '').map(decodeDataUri), ['fake-bytes:f0', 'fake-bytes:f1'])
  assert.deepEqual(layer.getAnimationFrameUrls('sliderb').map(decodeDataUri), ['fake-bytes:dash0'], '缺省分隔符仍是 -')
})

// 39i：旧版按键计数器的文字色取 `[Colours]` 的 `InputOverlayText`（`LegacyKeyCounterDisplay.cs:58`，`SkinCustomColourLookup`）；没声明时调用方用黑色（`:58` 的 `?? Color4.Black`）。
test('getConfig：InputOverlayText 读 [Colours] 的自定义色，没声明为 undefined', () => {
  const declared = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[Colours]\nInputOverlayText: 200,100,50\n'), comboColours: null })
  assert.deepEqual(declared.getConfig('InputOverlayText'), { r: 200, g: 100, b: 50 })
  const none = new LegacySkinLayer({ files: new Map(), ini: parseSkinIni('[General]\nName: x\n'), comboColours: null })
  assert.equal(none.getConfig('InputOverlayText'), undefined)
})

// 39i：每个可换肤容器一个同名 JSON（`Skin.cs:120-143`）。这一层只读出来，按根目录的文件名、不分大小写查（与贴图的查找同一规则）。
// 原先夹具把 JSON 放在 `Some Folder/` 下、另一份放根目录，靠 basename 索引命中；官方按完整相对路径查（`RealmBackedResourceStore.cs:48-75`），
// 那种摆法里 `Some Folder/` 不是共有前缀、不会被剥掉，所以两份都放进同一层包装文件夹。
test('getLayout：读皮肤包里的 MainHUDComponents.json / SongSelect.json / Playfield.json，缺文件或读不出来是 null', () => {
  const hud = JSON.stringify({ DrawableInfo: { global: [{ Type: 'osu.Game.Skinning.LegacyScoreCounter, osu.Game', Position: { x: 3, y: 4 }, Anchor: 33, Origin: 33 }] } })
  const files = new Map([
    ['Some Folder/MAINHUDCOMPONENTS.JSON', new TextEncoder().encode(hud)],
    ['Some Folder/Playfield.json', new TextEncoder().encode('{ broken')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const layout = layer.getLayout('MainHUDComponents')
  assert.ok(layout)
  assert.deepEqual(layout.drawableInfo.get('global')!.map((d) => d.type), ['LegacyScoreCounter'])
  assert.deepEqual(layout.drawableInfo.get('global')![0]!.position, { x: 3, y: 4 })
  assert.equal(layer.getLayout('SongSelect'), null)
  assert.equal(layer.getLayout('Playfield'), null)
  // 同一份读两次是同一个对象（只解析一次）
  assert.equal(layer.getLayout('MainHUDComponents'), layout)
})

test('getLayout：旧格式的连击迁移到四个玩法（Skin.cs:301-328）', () => {
  const body = JSON.stringify({ Version: 0, DrawableInfo: { global: [{ Type: 'osu.Game.Skinning.LegacyDefaultComboCounter, osu.Game' }] } })
  const layer = new LegacySkinLayer({ files: new Map([['MainHUDComponents.json', new TextEncoder().encode(body)]]), ini: null, comboColours: null })
  const layout = layer.getLayout('MainHUDComponents')!
  for (const ruleset of ['osu', 'taiko', 'fruits', 'mania']) assert.deepEqual(layout.drawableInfo.get(ruleset)!.map((d) => d.type), ['LegacyDefaultComboCounter'])
  assert.deepEqual(layout.drawableInfo.get('global'), [])
})

// -------------------------------------------------------------------
// 皮肤包的文件索引与查找名（玩家 `.osk` 层）：官方导入时去掉系统文件与目录条目（`ZipArchiveReader.cs:87`、framework `IResourceStore.cs:52-59,84-85`），
// 剥掉全部文件共有、且以分隔符结尾的公共前缀（`RealmArchiveModelImporter.cs:517-525`），之后按完整相对路径小写查（`RealmBackedResourceStore.cs:48-75`）。
// 查找名先把 `\` 换成 `/`（`ToStandardisedPath`，`RealmBackedResourceStore.cs:52`）。
// -------------------------------------------------------------------

test('皮肤包索引：一层包装文件夹被剥掉，里面的子目录保留，按完整相对路径命中；只问文件名不命中子目录里的图', () => {
  const files = new Map([
    ['Wrap/', new Uint8Array()],
    ['Wrap/skin.ini', bytesOf('ini')],
    ['Wrap/hitcircle.png', bytesOf('root-circle')],
    ['Wrap/mania/', new Uint8Array()],
    ['Wrap/mania/lanes/n0.png', bytesOf('lane-n0')],
    ['Wrap/fonts/num/d-1.png', bytesOf('digit-1')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('hitcircle')!), 'fake-bytes:root-circle')
  assert.equal(decodeDataUri(layer.getTextureUrl('mania/lanes/n0')!), 'fake-bytes:lane-n0')
  assert.equal(decodeDataUri(layer.getTextureUrl('fonts/num/d-1')!), 'fake-bytes:digit-1')
  assert.equal(layer.getTextureUrl('left'), null, '子目录里的图只按完整相对路径命中')
  assert.equal(layer.getTextureUrl('wrap/hitcircle'), null, '包装文件夹已被剥掉')
})

test('皮肤包索引：没有包装文件夹时子目录照样按完整相对路径命中', () => {
  const files = new Map([
    ['skin.ini', bytesOf('ini')],
    ['mania/note1.png', bytesOf('note1')],
    ['mania/key1.png', bytesOf('key1')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('mania/note1')!), 'fake-bytes:note1')
  assert.equal(decodeDataUri(layer.getTextureUrl('Mania/Key1')!), 'fake-bytes:key1')
})

test('皮肤包索引：backup/cursor.png 排在前面也不盖掉根目录的 cursor.png', () => {
  const files = new Map([
    ['backup/cursor.png', bytesOf('backup-cursor')],
    ['cursor.png', bytesOf('root-cursor')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('cursor')!), 'fake-bytes:root-cursor')
  assert.equal(decodeDataUri(layer.getTextureUrl('backup/cursor')!), 'fake-bytes:backup-cursor')
})

test('皮肤包索引：__MACOSX/、.DS_Store、Thumbs.db 不算文件，不妨碍剥包装文件夹（framework IResourceStore.cs:52-59 的忽略名单，按子串、不分大小写）', () => {
  const files = new Map([
    ['__MACOSX/Wrap/._cursor.png', bytesOf('mac-resource-fork')],
    ['Wrap/.DS_Store', bytesOf('ds')],
    ['Wrap/thumbs.db', bytesOf('thumbs')],
    ['Wrap/cursor.png', bytesOf('cursor')],
    ['Wrap/skin.ini', bytesOf('ini')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('cursor')!), 'fake-bytes:cursor')
})

test('皮肤包索引：公共前缀照官方 GetCommonPrefix 逐字符取、区分大小写，不以分隔符结尾就不剥（RealmArchiveModelImporter.cs:519-521）', () => {
  // 两层共有目录一并剥掉
  const deep = new LegacySkinLayer({ files: new Map([['a/b/x.png', bytesOf('x')], ['a/b/y.png', bytesOf('y')]]), ini: null, comboColours: null })
  assert.equal(decodeDataUri(deep.getTextureUrl('x')!), 'fake-bytes:x')
  // 共有前缀是 `skin/s`，不以分隔符结尾，不剥
  const partial = new LegacySkinLayer({ files: new Map([['skin/sa.png', bytesOf('sa')], ['skin/sb.png', bytesOf('sb')]]), ini: null, comboColours: null })
  assert.equal(partial.getTextureUrl('sa'), null)
  assert.equal(decodeDataUri(partial.getTextureUrl('skin/sa')!), 'fake-bytes:sa')
  // 只有一个文件：公共前缀是整个文件名，不以分隔符结尾，不剥
  const single = new LegacySkinLayer({ files: new Map([['Wrap/cursor.png', bytesOf('c')]]), ini: null, comboColours: null })
  assert.equal(single.getTextureUrl('cursor'), null)
  assert.equal(decodeDataUri(single.getTextureUrl('wrap/cursor')!), 'fake-bytes:c')
  // 大小写不同的两个文件夹没有共有前缀
  const cased = new LegacySkinLayer({ files: new Map([['Wrap/x.png', bytesOf('x')], ['wrap/y.png', bytesOf('y')]]), ini: null, comboColours: null })
  assert.equal(cased.getTextureUrl('x'), null)
})

test('皮肤包索引：条目名与查找名里的反斜杠都按 / 处理（ToStandardisedPath，RealmArchiveModelImporter.cs:524、RealmBackedResourceStore.cs:52）', () => {
  const files = new Map([
    ['Wrap\\skin.ini', bytesOf('ini')],
    ['Wrap\\mania\\note1.png', bytesOf('note1')],
    ['Wrap\\sounds\\normal-hitclap.wav', bytesOf('clap')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('mania/note1')!), 'fake-bytes:note1')
  assert.equal(decodeDataUri(layer.getTextureUrl('mania\\note1')!), 'fake-bytes:note1')
  assert.equal(decodeDataUri(layer.getTextureUrl('/mania/note1')!), 'fake-bytes:note1', '开头的 / 去掉')
  assert.equal(decodeDataUri(layer.getSampleUrl('sounds\\normal-hitclap')!), 'fake-bytes:clap')
})

test('查找名自带扩展名或 @2x：用名字自己的扩展名，不再追加；@2x 先剥掉再按 @2x 优先探测（LegacySkin.cs:561-576，framework ResourceStore.cs:148-155）', () => {
  const files = new Map([
    ['mania/note1.png', bytesOf('note1')],
    ['mania/hit300g.png', bytesOf('hit300g')],
    ['mania/hit300g@2x.png', bytesOf('hit300g-hd')],
    ['mania/key1@2x.png', bytesOf('key1-hd')],
    ['sounds/drum.wav', bytesOf('drum')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(decodeDataUri(layer.getTextureUrl('mania/note1.png')!), 'fake-bytes:note1')
  assert.equal(layer.getTextureScale('mania/note1.png'), 1)
  // 名字里写了 @2x：剥掉后先找 @2x 变体，命中，倍率 2
  assert.equal(decodeDataUri(layer.getTextureUrl('mania/hit300g@2x')!), 'fake-bytes:hit300g-hd')
  assert.equal(layer.getTextureScale('mania/hit300g@2x'), 2)
  // 带扩展名的名字同样找 @2x 变体（`key1@2x.png`）
  assert.equal(decodeDataUri(layer.getTextureUrl('mania/key1.png')!), 'fake-bytes:key1-hd')
  assert.equal(layer.getTextureScale('mania/key1.png'), 2)
  assert.equal(decodeDataUri(layer.getSampleUrl('sounds/drum.wav')!), 'fake-bytes:drum')
})

test('帧序列在子目录里、查找名用反斜杠时照样逐帧命中', () => {
  const files = new Map([
    ['mania/n-0.png', bytesOf('f0')],
    ['mania/n-1.png', bytesOf('f1')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.deepEqual(layer.getAnimationFrameUrls('mania\\n').map(decodeDataUri), ['fake-bytes:f0', 'fake-bytes:f1'])
})

test('谱面自带素材层（fileIndex: path）：不剥公共前缀，查找名的反斜杠同样按 /', () => {
  const files = new Map([['SB/x.png', bytesOf('x')], ['SB/y.png', bytesOf('y')]])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null, allowHighResolutionSprites: false, fileIndex: 'path' })
  assert.equal(layer.getTextureUrl('x'), null)
  assert.equal(decodeDataUri(layer.getTextureUrl('sb\\x')!), 'fake-bytes:x')
})

// #170：只有动画帧的旧版 mania 判定图（`mania-hit300g-0@2x.png`…，没有单张 `mania-hit300g`）。渲染器的 `loadSkinFrameVisual`
// （`skinTextureBridge.ts`）先取帧序列、再退单张，所以这一档走帧动画而不是缺图；这里钉住它依赖的两条层契约与帧的 `@2x` 倍率。
test('#170 只有帧序列的 mania-hit300g：单张为 null，帧序列按 -0、-1、-2 取到，第 0 帧的倍率是 2（ManiaLegacySkinTransformer.cs:195-198、LegacySkinExtensions.cs:92-108）', () => {
  const files = new Map([
    ['mania-hit300g-0@2x.png', bytesOf('g0')],
    ['mania-hit300g-1@2x.png', bytesOf('g1')],
    ['mania-hit300g-2@2x.png', bytesOf('g2')],
  ])
  const layer = new LegacySkinLayer({ files, ini: null, comboColours: null })
  assert.equal(layer.getTextureUrl('mania-hit300g'), null)
  assert.deepEqual(layer.getAnimationFrameUrls('mania-hit300g').map(decodeDataUri), ['fake-bytes:g0', 'fake-bytes:g1', 'fake-bytes:g2'])
  assert.equal(layer.getTextureScale('mania-hit300g-0'), 2)
})
