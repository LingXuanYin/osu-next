import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { loadOsk } from './loadOsk.ts'

function textBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

test('loadOsk：正常皮肤包解析出 skin.ini 与素材，getTextureUrl/getSampleUrl 生效', () => {
  const zip = zipSync({
    'skin.ini': textBytes('[General]\nName: Test Skin\nAuthor: tester\n\n[Colours]\nCombo1: 10,20,30\n'),
    'cursor.png': textBytes('cursor-bytes'),
    'normal-hitnormal.wav': textBytes('sample-bytes'),
  })

  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.name, 'Test Skin')
  assert.equal(result.creator, 'tester')
  assert.ok(result.skin.getTextureUrl('cursor'))
  assert.ok(result.skin.getSampleUrl('normal-hitnormal'))
  assert.deepEqual(result.skin.getComboColour(0), { r: 10, g: 20, b: 30 })
})

test('loadOsk：压缩包内嵌一层文件夹也能找到 skin.ini 与素材', () => {
  const zip = zipSync({
    'My Skin/skin.ini': textBytes('[General]\nName: Nested\n'),
    'My Skin/hitcircle.png': textBytes('circle-bytes'),
  })

  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.name, 'Nested')
  assert.ok(result.skin.getTextureUrl('hitcircle'))
})

test('loadOsk：没有 skin.ini 的包仍然成功，退回官方默认四色连击色', () => {
  const zip = zipSync({ 'cursor.png': textBytes('cursor-bytes') })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.name, '')
  const combo = result.skin.getComboColour(0)
  assert.notEqual(combo, null)
})

test('loadOsk：损坏的字节（不是合法 zip）返回 ok:false，不抛出', () => {
  const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.doesNotThrow(() => {
    const result = loadOsk(garbage)
    assert.equal(result.ok, false)
    if (!result.ok) assert.ok(result.error.length > 0)
  })
})

test('loadOsk：AllowDefaultComboColoursFallback=false 且没有声明连击色时，getComboColour 返回 null', () => {
  const zip = zipSync({
    'skin.ini': textBytes('[General]\nName: NoFallback\nAllowDefaultComboColoursFallback: false\n'),
  })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.skin.getComboColour(0), null)
})

test('loadOsk：skin.ini 里的 [Mania] 段随导入一并解析，getConfig("Mania:<keys>") 可查且按 Keys 精确分流', () => {
  const zip = zipSync({
    'skin.ini': textBytes('[General]\nName: Mania 7K\n\n[Mania]\nKeys: 7\nColumnWidth: 40,40,40,50,40,40,40\nHitPosition: 450\n'),
  })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return

  const config = result.skin.getConfig('Mania:7') as { columnWidth: number[]; hitPosition: number } | undefined
  assert.notEqual(config, undefined)
  assert.deepEqual(config!.columnWidth, [64, 64, 64, 80, 64, 64, 64])
  assert.equal(config!.hitPosition, 48) // (480 - 450) * 1.6——判定线位置不是 450 * 1.6。
  assert.equal(result.skin.getConfig('Mania:4'), undefined) // 没有为 4K 声明过 [Mania] 段。
})
