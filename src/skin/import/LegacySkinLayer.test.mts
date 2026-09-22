import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LegacySkinLayer } from './LegacySkinLayer.ts'
import { parseSkinIni } from '../ini/legacySkinDecoder.ts'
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

test('getTextureUrl：大小写与路径前缀不敏感（basename 索引）', () => {
  const files = new Map([['Skin Folder/HitCircle.PNG', bytesOf('circle')]])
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
