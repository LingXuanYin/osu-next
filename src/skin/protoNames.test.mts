// 48s：皮肤按名取图对任何名字都不抛错。名字来自用户文件（故事板的 .osb / .osu 精灵路径、mania skin.ini 的 NoteImage / KeyImage 图名），
// 和 `Object.prototype` 成员同名的名字（`constructor`、`__proto__`……）是普通的缺图名：皮肤里没有这个文件就是「没有」；旧版皮肤里真有
// `constructor.png` 时照常返回它（官方按名查文件存储，`LegacySkin.cs:545-582`、`RealmBackedResourceStore.cs:58-59`）。
//
// 测的是 `SkinSource` 公开的三个按名查询（`getTextureUrl` / `getTextureScale` / `getAnimationFrameUrls`），对三种皮肤源各跑一遍。
// 预期值取自官方语义（「没有」= null / undefined / 空数组），不从实现里反推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DefaultSkin } from './DefaultSkin.ts'
import { ComposedSkin } from './import/ComposedSkin.ts'
import { LegacySkinLayer } from './import/LegacySkinLayer.ts'

/** 与 `Object.prototype` 成员同名的名字；大小写、首尾空白变体也算（查询前会 trim + 小写）。 */
const PROTO_NAMES = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'Constructor', '  __PROTO__  ']

function bytesOf(label: string): Uint8Array {
  return new TextEncoder().encode(`fake-bytes:${label}`)
}

function decodeDataUri(uri: string): string {
  return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('utf8')
}

function emptyLayer(): LegacySkinLayer {
  return new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
}

test('内置默认皮肤：与原型成员同名的名字查不到图，不抛', () => {
  const skin = new DefaultSkin()
  for (const name of PROTO_NAMES) {
    assert.equal(skin.getTextureUrl(name), null, name)
  }
})

test('旧版皮肤层（空文件表）：与原型成员同名的名字，三个按名查询都不抛，返回「没有」', () => {
  const layer = emptyLayer()
  for (const name of PROTO_NAMES) {
    assert.equal(layer.getTextureUrl(name), null, `getTextureUrl ${name}`)
    assert.equal(layer.getTextureScale(name), undefined, `getTextureScale ${name}`)
    assert.deepEqual(layer.getAnimationFrameUrls(name), [], `getAnimationFrameUrls ${name}`)
    assert.deepEqual(layer.getAnimationFrameUrls(name, ''), [], `getAnimationFrameUrls ${name}（空分隔符）`)
  }
})

test('组合皮肤（谱面层 + 玩家层 + 内置默认）：与原型成员同名的名字，三个按名查询都不抛，返回「没有」', () => {
  const composed = new ComposedSkin()
  composed.setUserSkin(emptyLayer())
  composed.setBeatmapLayer(emptyLayer())
  for (const name of PROTO_NAMES) {
    assert.equal(composed.getTextureUrl(name), null, `getTextureUrl ${name}`)
    assert.equal(composed.getTextureScale(name), undefined, `getTextureScale ${name}`)
    assert.deepEqual(composed.getAnimationFrameUrls(name), [], `getAnimationFrameUrls ${name}`)
    assert.equal(composed.layerHasAnimation('user', name), false, `layerHasAnimation user ${name}`)
    assert.equal(composed.layerHasAnimation('beatmap', name), false, `layerHasAnimation beatmap ${name}`)
  }
})

test('组合皮肤没有任何自定义层：同样不抛', () => {
  const composed = new ComposedSkin()
  for (const name of PROTO_NAMES) {
    assert.equal(composed.getTextureUrl(name), null, name)
  }
})

test('旧版皮肤层里真有 constructor.png：getTextureUrl 返回它的 data URI（官方按名查文件）', () => {
  const layer = new LegacySkinLayer({ files: new Map([['constructor.png', bytesOf('ctor')]]), ini: null, comboColours: null })
  const url = layer.getTextureUrl('constructor')
  assert.ok(url !== null && url.startsWith('data:image/png;base64,'), '应命中 constructor.png')
  assert.equal(decodeDataUri(url), 'fake-bytes:ctor')
  assert.equal(layer.getTextureScale('constructor'), 1)
  assert.equal(layer.getTextureUrl('Constructor'), url, '大小写不敏感，与其它元素名一致')
  assert.equal(layer.getTextureUrl('__proto__'), null, '没有 __proto__.png 的仍是「没有」')
})

test('旧版皮肤层里真有 __proto__.png 与逐帧 constructor-0.png：照常命中', () => {
  const layer = new LegacySkinLayer({
    files: new Map([
      ['__proto__.png', bytesOf('proto')],
      ['constructor-0.png', bytesOf('c0')],
      ['constructor-1.png', bytesOf('c1')],
    ]),
    ini: null,
    comboColours: null,
  })
  assert.equal(decodeDataUri(layer.getTextureUrl('__proto__')!), 'fake-bytes:proto')
  assert.deepEqual(layer.getAnimationFrameUrls('constructor').map(decodeDataUri), ['fake-bytes:c0', 'fake-bytes:c1'])
})

test('组合皮肤：玩家层里有 constructor.png 时由玩家层作答', () => {
  const composed = new ComposedSkin()
  composed.setUserSkin(new LegacySkinLayer({ files: new Map([['constructor.png', bytesOf('ctor')]]), ini: null, comboColours: null }))
  assert.equal(decodeDataUri(composed.getTextureUrl('constructor')!), 'fake-bytes:ctor')
  assert.equal(composed.layerHasAnimation('user', 'constructor'), true)
})

test('其余名字的查找结果不变：映射表里的名字仍走候选名，未映射的名字仍原样探测', () => {
  const layer = new LegacySkinLayer({
    files: new Map([
      ['sliderb0.png', bytesOf('b0')],
      ['some-custom-name.png', bytesOf('custom')],
    ]),
    ini: null,
    comboColours: null,
  })
  assert.equal(decodeDataUri(layer.getTextureUrl('sliderball')!), 'fake-bytes:b0', 'sliderball → sliderb0')
  assert.equal(decodeDataUri(layer.getTextureUrl('some-custom-name')!), 'fake-bytes:custom')
  assert.ok(new DefaultSkin().getTextureUrl('hitcircle'), '内置目录里的名字仍有图')
})
