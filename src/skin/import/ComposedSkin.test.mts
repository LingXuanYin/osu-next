import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ComposedSkin, DEFAULT_COMPOSED_SKIN_SWITCHES } from './ComposedSkin.ts'
import { LegacySkinLayer } from './LegacySkinLayer.ts'
import { TEXTURE_CATALOGUE } from '../svg/catalogue.ts'
import { KNOWN_SAMPLE_NAMES } from '../audio/hitSounds.ts'
import { DefaultSkin } from '../DefaultSkin.ts'
import type { RgbColour, SkinSource } from '../types.ts'

/** 一个最小的假兜底皮肤——隔离对 `DefaultSkin` 具体纹理内容的依赖，让"是否落到兜底层"这件事
 *  可以只靠一个哨兵字符串断言，不需要关心 `DefaultSkin` 内部结构。 */
class StubBaseSkin implements SkinSource {
  getTextureUrl(name: string): string | null {
    return `base-texture:${name}`
  }
  getSampleUrl(name: string | readonly string[]): string | null {
    return `base-sample:${typeof name === 'string' ? name : name[0]}`
  }
  getComboColour(index: number): RgbColour {
    return { r: 1, g: 2, b: 3 + index }
  }
  getConfig<T>(): T | undefined {
    return undefined
  }
}

function textBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

/** `StubBaseSkin.getComboColour(0)` 经 `ComposedSkin` 默认 0.2 归一化后的实际输出——
 *  `ComposedSkin` 对兜底层的答案同样应用 `normaliseComboColour`（官方在渲染层无条件对最终解析出
 *  的连击色做这一步，不区分来源，见 `ComposedSkin.ts` 头注释），所以这里不能直接拿 `{1,2,3}` 比。 */
const NORMALISED_BASE_COMBO_0 = { r: 17, g: 34, b: 50 }

test('默认状态（无用户皮肤/无谱面层）：全部查询落到兜底层', () => {
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  assert.equal(composed.getTextureUrl('hitcircle'), 'base-texture:hitcircle')
  assert.equal(composed.getSampleUrl('normal-hitnormal'), 'base-sample:normal-hitnormal')
  assert.equal(composed.getConfig('CursorExpand'), undefined)
})

test('未导入任何用户皮肤时，纹理/采样结果与 defaultSkin 对每个已知逻辑名逐一相同', () => {
  const composed = new ComposedSkin({ base: new DefaultSkin() })
  const reference = new DefaultSkin()
  for (const key of Object.keys(TEXTURE_CATALOGUE)) {
    assert.equal(composed.getTextureUrl(key), reference.getTextureUrl(key), `texture ${key}`)
  }
  for (const name of KNOWN_SAMPLE_NAMES) {
    assert.equal(composed.getSampleUrl(name), reference.getSampleUrl(name), `sample ${name}`)
  }
})

test('三个开关默认全开', () => {
  const composed = new ComposedSkin()
  assert.deepEqual(composed.getSwitches(), DEFAULT_COMPOSED_SKIN_SWITCHES)
})

test('用户皮肤逐元素覆盖：只提供光标的皮肤，其余元素回落到默认外观', () => {
  const files = new Map([['cursor.png', textBytes('user-cursor')]])
  const userSkin = new LegacySkinLayer({ files, ini: null, comboColours: null })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  composed.setUserSkin(userSkin)

  const cursorUrl = composed.getTextureUrl('cursor')
  assert.ok(cursorUrl && cursorUrl.startsWith('data:'), '光标应该来自用户皮肤')
  assert.equal(composed.getTextureUrl('hitcircle'), 'base-texture:hitcircle', '未提供的元素应回落到默认外观')
})

test('连击色：用户皮肤存在时恒读用户皮肤自己的答案，即使它没声明自定义色（内置四色默认），也不回落到内置皮肤', () => {
  // 直接构造一个"有自己四色默认"的层（模拟 `resolveUserSkinComboColours` 在皮肤没有声明
  // [Colours] 时给出的官方内置四色默认——这不是"没有答案"，composed 不应该再问 StubBaseSkin）。
  const withOwnDefault = new LegacySkinLayer({
    files: new Map(),
    ini: null,
    comboColours: [
      { r: 255, g: 192, b: 0, a: 255 },
      { r: 0, g: 202, b: 0, a: 255 },
    ],
  })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  composed.setUserSkin(withOwnDefault)
  const colour = composed.getComboColour(0)
  // StubBaseSkin 会给 {r:1,g:2,b:3}——用户层的答案（{255,192,0} 经归一化后仍应明显不同）不应等于它。
  assert.notDeepEqual(colour, NORMALISED_BASE_COMBO_0)
})

test('谱面层三个开关各自独立生效（3×2 矩阵：beatmapSkins/beatmapColours 是否读到谱面层）', () => {
  const beatmapFiles = new Map([['hitcircle.png', textBytes('beatmap-circle')]])
  const beatmapLayer = new LegacySkinLayer({
    files: beatmapFiles,
    ini: null,
    comboColours: [{ r: 9, g: 9, b: 9, a: 255 }],
  })

  for (const beatmapSkins of [true, false]) {
    const composed = new ComposedSkin({ base: new StubBaseSkin() })
    composed.setBeatmapLayer(beatmapLayer)
    composed.setSwitches({ beatmapSkins })
    const texture = composed.getTextureUrl('hitcircle')
    if (beatmapSkins) assert.ok(texture && texture.startsWith('data:'), 'beatmapSkins=true 应该读到谱面层贴图')
    else assert.equal(texture, 'base-texture:hitcircle', 'beatmapSkins=false 应该跳过谱面层')
  }

  for (const beatmapColours of [true, false]) {
    const composed = new ComposedSkin({ base: new StubBaseSkin() })
    composed.setBeatmapLayer(beatmapLayer)
    composed.setSwitches({ beatmapColours })
    const colour = composed.getComboColour(0)
    if (beatmapColours) assert.notDeepEqual(colour, NORMALISED_BASE_COMBO_0, 'beatmapColours=true 应该读到谱面层连击色')
    else assert.deepEqual(colour, NORMALISED_BASE_COMBO_0, 'beatmapColours=false 应该跳过谱面层、落到兜底层')
  }
})

// 48g：官方按皮肤层取不同的序号。物件问色时带两种序号（`SkinComboColourLookup(ColourIndex, Combo)`）：玩家层与内置层按 `ColourIndex`
// （osu 是 `ComboIndex`，`IHasComboInformation.cs:70`；catch 是 `IndexInBeatmap + 1`，`PalpableCatchHitObject.cs:51`），
// 只有谱面层换成 `combo.ComboIndexWithOffsets`（`LegacyBeatmapSkin.cs:89-90`）。每层 8 个互不相同的颜色，序号取模后哪一层、哪一号一眼可辨；归一化关成 0 读原色。
test('48g 连击色两种序号：谱面层有色时用带偏移的序号；谱面层没色或「谱面颜色」关着时，玩家层 / 内置层用另一种序号', () => {
  const palette = (base: number) => Array.from({ length: 8 }, (_, i) => ({ r: base, g: i * 10, b: 0, a: 255 }))
  const beatmapColoured = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: palette(200) })
  const beatmapPlain = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  const user = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: palette(100) })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  composed.setComboColourNormalisationAmount(0)

  // 只有内置层：取第一种序号（StubBaseSkin 的 b = 3 + 序号）
  assert.deepEqual(composed.getComboColour(1, 4), { r: 1, g: 2, b: 4 }, '内置层用 ColourIndex 1，不是带偏移的 4')
  // 玩家层：同样取第一种序号
  composed.setUserSkin(user)
  assert.deepEqual(composed.getComboColour(1, 4), { r: 100, g: 10, b: 0 }, '玩家层用 ColourIndex 1')
  // 谱面层带色、「谱面颜色」开着：取带偏移的序号
  composed.setBeatmapLayer(beatmapColoured)
  assert.deepEqual(composed.getComboColour(1, 4), { r: 200, g: 40, b: 0 }, '谱面层用 ComboIndexWithOffsets 4')
  assert.deepEqual(composed.getComboColour(2, 7), { r: 200, g: 70, b: 0 }, '谱面层用 ComboIndexWithOffsets 7')
  // 「谱面颜色」关着：谱面层不答，玩家层仍用第一种序号
  composed.setSwitches({ beatmapColours: false })
  assert.deepEqual(composed.getComboColour(1, 4), { r: 100, g: 10, b: 0 }, '谱面颜色关：玩家层用 ColourIndex 1')
  composed.setSwitches({ beatmapColours: true })
  // 谱面层没有连击色（`AllowDefaultComboColoursFallback = false`，`LegacyBeatmapSkin.cs:40`）：落到玩家层、内置层，用第一种序号
  composed.setBeatmapLayer(beatmapPlain)
  assert.deepEqual(composed.getComboColour(2, 7), { r: 100, g: 20, b: 0 }, '谱面层没色：玩家层用 ColourIndex 2')
  composed.setUserSkin(null)
  assert.deepEqual(composed.getComboColour(2, 7), { r: 1, g: 2, b: 5 }, '谱面层没色、没有玩家层：内置层用 ColourIndex 2')
  // 只给一个序号时两种序号相同（设置页预览等不分层的调用）
  composed.setBeatmapLayer(beatmapColoured)
  assert.deepEqual(composed.getComboColour(3), { r: 200, g: 30, b: 0 })
})

test('beatmapHitsounds 开关只是状态暴露，不参与 getSampleUrl（谱面自带打击音走独立路径）', () => {
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  composed.setSwitches({ beatmapHitsounds: false })
  assert.equal(composed.isBeatmapHitsoundsEnabled(), false)
  assert.equal(composed.getSampleUrl('normal-hitnormal'), 'base-sample:normal-hitnormal')
})

test('谱面层优先于用户皮肤：谱面自带贴图能覆盖玩家已选的导入皮肤', () => {
  const beatmapLayer = new LegacySkinLayer({
    files: new Map([['hitcircle.png', textBytes('beatmap-circle')]]),
    ini: null,
    comboColours: null,
  })
  const userLayer = new LegacySkinLayer({
    files: new Map([['hitcircle.png', textBytes('user-circle')]]),
    ini: null,
    comboColours: null,
  })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  composed.setBeatmapLayer(beatmapLayer)
  composed.setUserSkin(userLayer)

  const url = composed.getTextureUrl('hitcircle')
  const bytes = Buffer.from(url!.slice(url!.indexOf(',') + 1), 'base64').toString('utf8')
  assert.equal(bytes, 'beatmap-circle')
})

test('导入损坏的皮肤（不设置用户层）不破坏现有外观：composed 行为与只有兜底层时一致', () => {
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  // 模拟"导入失败，调用方选择不调用 setUserSkin"——composed 应该等同于纯兜底状态。
  composed.setUserSkin(null)
  assert.equal(composed.getTextureUrl('hitcircle'), 'base-texture:hitcircle')
  assert.deepEqual(composed.getComboColour(0), NORMALISED_BASE_COMBO_0)
})

test('hasUserSkin: 39b 号票——只看玩家层，与谱面层无关，供 SamplePlayer 判断 mania layered 采样是否静音', () => {
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  assert.equal(composed.hasUserSkin(), false, '构造后默认没有用户皮肤')

  const files = new Map([['cursor.png', textBytes('user-cursor')]])
  const userSkin = new LegacySkinLayer({ files, ini: null, comboColours: null })
  composed.setUserSkin(userSkin)
  assert.equal(composed.hasUserSkin(), true)

  const beatmapLayer = new LegacySkinLayer({ files, ini: null, comboColours: null, allowHighResolutionSprites: false })
  composed.setBeatmapLayer(beatmapLayer)
  assert.equal(composed.hasUserSkin(), true, '谱面层不影响这个判断——只看玩家层')

  composed.setUserSkin(null)
  assert.equal(composed.hasUserSkin(), false, '清空玩家皮肤后应该回到 false，即使谱面层还在')
})

test('皮肤缺席/加载失败时玩法完全不受影响：四个方法全部同步返回，不抛错、不返回 Promise', () => {
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  const texture = composed.getTextureUrl('anything')
  const sample = composed.getSampleUrl('anything')
  const combo = composed.getComboColour(0)
  const config = composed.getConfig('anything')
  for (const value of [texture, sample, combo, config]) {
    assert.ok(!(value instanceof Promise))
  }
})

// 39c 修复轮 3：`getTextureScale`/`getAnimationFrameUrls`——与 `getTextureUrl` 同一条优先级链
// （谱面层 → 玩家层 → 内置默认）。`StubBaseSkin` 不实现这两个可选方法，验证"兜底层落空时不抛错、
// 按契约默认值处理"这条边界。

test('getTextureScale：优先级链与 getTextureUrl 一致——谱面层 > 玩家层 > 兜底层；兜底层未实现该方法时不抛错，视为 undefined', () => {
  const beatmapLayer = new LegacySkinLayer({
    files: new Map([['fruit-catcher-idle@2x.png', textBytes('beatmap-2x')]]),
    ini: null,
    comboColours: null,
  })
  const userLayer = new LegacySkinLayer({
    files: new Map([['fruit-catcher-idle.png', textBytes('user-1x')]]),
    ini: null,
    comboColours: null,
  })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })

  // 只有兜底层（未实现 getTextureScale）——不抛错，返回 undefined。
  assert.equal(composed.getTextureScale('fruit-catcher-idle'), undefined)

  composed.setUserSkin(userLayer)
  assert.equal(composed.getTextureScale('fruit-catcher-idle'), 1, '只有玩家层时应该读到玩家层的 1x')

  composed.setBeatmapLayer(beatmapLayer)
  assert.equal(composed.getTextureScale('fruit-catcher-idle'), 2, '谱面层同时存在时应该优先读到谱面层的 2x（与 getTextureUrl 同一优先级）')
})

test('getAnimationFrameUrls：优先级链同上；某一层的空数组不算"这一层的确定答案"，会继续问下一层', () => {
  const userLayer = new LegacySkinLayer({
    files: new Map([
      ['fruit-catcher-idle-0.png', textBytes('user-f0')],
      ['fruit-catcher-idle-1.png', textBytes('user-f1')],
    ]),
    ini: null,
    comboColours: null,
  })
  // 谱面层存在但完全没有这个元素的帧序列（不同元素名）——应该被跳过，落到玩家层。
  const beatmapLayerWithoutFrames = new LegacySkinLayer({
    files: new Map([['fruit-catcher-fail-0.png', textBytes('irrelevant')]]),
    ini: null,
    comboColours: null,
  })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })

  // 只有兜底层（未实现 getAnimationFrameUrls）——不抛错，返回空数组。
  assert.deepEqual(composed.getAnimationFrameUrls('fruit-catcher-idle'), [])

  composed.setUserSkin(userLayer)
  assert.equal(composed.getAnimationFrameUrls('fruit-catcher-idle').length, 2)

  composed.setBeatmapLayer(beatmapLayerWithoutFrames)
  assert.equal(composed.getAnimationFrameUrls('fruit-catcher-idle').length, 2, '谱面层没有这个元素的帧序列时应该继续问玩家层，不是直接返回空数组')
})

// 39k 段 C：官方 `hasKeyTexture`（`ManiaLegacySkinTransformer.cs:76-80`）是逐层的：`this.GetAnimation(keyImage, true, true) != null`，只问这一层自己。
// 逐帧 `{名}-0` 与单张 `{名}` 两种形态都算有；谱面层只在「谱面皮肤」开着时参与；内置兜底层不算（它的图不是这一层的）。
test('layerHasAnimation：逐层只问自己；逐帧与单张都算有；兜底层的同名图不算；谱面层受「谱面皮肤」开关控制', () => {
  const single = new LegacySkinLayer({ files: new Map([['mania-key1.png', textBytes('k')]]), ini: null, comboColours: null })
  const frames = new LegacySkinLayer({
    files: new Map([
      ['mania-key1-0.png', textBytes('k0')],
      ['mania-key1-1.png', textBytes('k1')],
    ]),
    ini: null,
    comboColours: null,
  })
  const empty = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  const composed = new ComposedSkin({ base: new StubBaseSkin() }) // 兜底层对任何名字都答（StubBaseSkin.getTextureUrl）

  assert.equal(composed.layerHasAnimation('user', 'mania-key1'), false, '没有用户层：没有')
  assert.equal(composed.layerHasAnimation('beatmap', 'mania-key1'), false, '没有谱面层：没有（兜底层答了也不算）')

  composed.setUserSkin(single)
  assert.equal(composed.layerHasAnimation('user', 'mania-key1'), true, '单张 mania-key1')
  assert.equal(composed.layerHasAnimation('user', 'mania-key2'), false, '用户层没有的名字，兜底层答了也不算')

  composed.setUserSkin(frames)
  assert.equal(composed.layerHasAnimation('user', 'mania-key1'), true, '逐帧 mania-key1-0')

  composed.setUserSkin(empty)
  composed.setBeatmapLayer(single)
  assert.equal(composed.layerHasAnimation('user', 'mania-key1'), false, '用户层空，谱面层有也不算用户层有')
  assert.equal(composed.layerHasAnimation('beatmap', 'mania-key1'), true)
  composed.setSwitches({ beatmapSkins: false })
  assert.equal(composed.layerHasAnimation('beatmap', 'mania-key1'), false, '「谱面皮肤」关掉时谱面层不参与')
})

// 39f 段 C：官方选新式 / 旧式转盘是逐层的（`OsuLegacySkinTransformer.cs:267-275`，每层的变换器各问自己的 `GetTexture("spinner-background")`）。
// 单张图（不含逐帧 `-0`）才算：官方这里是裸 `GetTexture`，不是 `GetAnimation`。
test('layerHasTexture：逐层只问自己；只认单张图（逐帧 -0 不算）；兜底层的同名图不算；谱面层受「谱面皮肤」开关控制', () => {
  const single = new LegacySkinLayer({ files: new Map([['spinner-top.png', textBytes('t')]]), ini: null, comboColours: null })
  const frames = new LegacySkinLayer({ files: new Map([['spinner-top-0.png', textBytes('t0')]]), ini: null, comboColours: null })
  const composed = new ComposedSkin({ base: new StubBaseSkin() }) // 兜底层对任何名字都答

  assert.equal(composed.layerHasTexture('user', 'spinner-top'), false, '没有用户层：没有（兜底层答了也不算）')
  composed.setUserSkin(single)
  assert.equal(composed.layerHasTexture('user', 'spinner-top'), true)
  assert.equal(composed.layerHasTexture('user', 'spinner-background'), false, '用户层没有的名字')
  composed.setUserSkin(frames)
  assert.equal(composed.layerHasTexture('user', 'spinner-top'), false, '逐帧 spinner-top-0 不算单张 spinner-top')

  composed.setUserSkin(null)
  composed.setBeatmapLayer(single)
  assert.equal(composed.layerHasTexture('beatmap', 'spinner-top'), true)
  composed.setSwitches({ beatmapSkins: false })
  assert.equal(composed.layerHasTexture('beatmap', 'spinner-top'), false, '「谱面皮肤」关掉时谱面层不参与')
})

// 05c：主菜单的星幕喷泉只看玩家导入的 `.osk`（官方主菜单没有谱面皮肤层，谱面皮肤层只在 Player / ReplayPlayer / 编辑器里提供），不走「谱面层 → 玩家层 → 内置」那条链。
test('getUserLayerTexture：只问玩家层——谱面层有、玩家层没有时是 null；不受「谱面皮肤」开关影响；兜底层不算；带上命中文件的缩放', () => {
  const user = new LegacySkinLayer({ files: new Map([['star2@2x.png', textBytes('user-star-2x')]]), ini: null, comboColours: null })
  const beatmap = new LegacySkinLayer({ files: new Map([['star2.png', textBytes('beatmap-star')], ['cursor.png', textBytes('beatmap-cursor')]]), ini: null, comboColours: null })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  assert.equal(composed.getUserLayerTexture('star2'), null, '没有玩家层')
  composed.setBeatmapLayer(beatmap)
  assert.equal(composed.getUserLayerTexture('star2'), null, '谱面层有 star2、玩家层没有玩家层：仍是 null')
  composed.setUserSkin(user)
  const hit = composed.getUserLayerTexture('star2')
  assert.ok(hit && hit.url.startsWith('data:'), '玩家层有 star2@2x')
  assert.equal(hit!.scale, 2, '@2x 命中时缩放为 2')
  assert.equal(composed.getUserLayerTexture('cursor'), null, '谱面层有 cursor、玩家层没有：null')
  // 对照：整条链（游玩区用的）此时谱面层优先。
  assert.equal(composed.getTextureUrl('star2'), beatmap.getTextureUrl('star2'))
  composed.setSwitches({ beatmapSkins: false })
  assert.equal(composed.getUserLayerTexture('star2')!.url, hit!.url, '开关不影响玩家层')
})

// 39m：osu 旧版判定、跟随点、跟随圈都是逐层问的（`OsuLegacySkinTransformer` 每层一个），渲染侧要按优先级拿到各层本身。
test('legacyLayers：按优先级（谱面层在前、玩家层在后）给出参与查找的各层；谱面层受「谱面皮肤」开关控制；兜底层不在里面', () => {
  const user = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  const beatmap = new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
  const composed = new ComposedSkin({ base: new StubBaseSkin() })
  assert.deepEqual(composed.legacyLayers(), [])
  composed.setUserSkin(user)
  assert.deepEqual(composed.legacyLayers(), [user])
  composed.setBeatmapLayer(beatmap)
  assert.deepEqual(composed.legacyLayers(), [beatmap, user])
  composed.setSwitches({ beatmapSkins: false })
  assert.deepEqual(composed.legacyLayers(), [user])
  composed.setSwitches({ beatmapSkins: true })
  composed.setUserSkin(null)
  assert.deepEqual(composed.legacyLayers(), [beatmap])
})
