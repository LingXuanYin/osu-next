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

test('loadOsk：结果带上压缩包里的全部文件（路径 → 字节），皮肤库按它算判重的键与文件摘要（39l）', () => {
  const zip = zipSync({
    'skin.ini': textBytes('[General]\nName: Files\n'),
    'sub/hitcircle.png': textBytes('circle-bytes'),
  })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.deepEqual([...result.files.keys()].sort(), ['skin.ini', 'sub/hitcircle.png'])
  assert.equal(new TextDecoder().decode(result.files.get('sub/hitcircle.png')), 'circle-bytes')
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
  // 没有为 4K 声明过 [Mania] 段：官方 `LegacySkin.cs:136-139` 的 `lookupForMania` 现造
  // `new LegacyManiaSkinConfiguration(4)`（`LegacyManiaSkinConfiguration.cs:67-80`：列宽全填
  // 30 * 1.6 = 48，判定线 (480 - 402) * 1.6 = 124.8），不是返回空。用字面值断言，不用常量——
  // 常量本身写错时，拿同一个常量断言会一起错。
  const fallback4 = result.skin.getConfig('Mania:4') as { columnWidth: number[]; hitPosition: number; minimumColumnWidth: number } | undefined
  assert.notEqual(fallback4, undefined)
  assert.deepEqual(fallback4!.columnWidth, [48, 48, 48, 48])
  assert.ok(Math.abs(fallback4!.hitPosition - 124.8) < 1e-9, `hitPosition=${fallback4!.hitPosition}`)
  assert.equal(fallback4!.minimumColumnWidth, 48) // 官方 MinimumColumnWidth => ColumnWidth.Min()
})

// D313：没有 skin.ini 的 .osk 版本取官方最新（`Skin.cs:108-116`）。字面值 2.7 来自官方 `SkinConfiguration.LATEST_VERSION`。
test('loadOsk：没有 skin.ini 时 getConfig("Version") 是 2.7（官方最新，不是 1.0）', () => {
  const zip = zipSync({ 'cursor.png': textBytes('cursor-bytes') })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.skin.getConfig<number>('Version'), 2.7)
})

test('loadOsk：skin.ini 在但没写 Version 时 getConfig("Version") 是 1.0（LegacySkinDecoder.cs:69-70）', () => {
  const zip = zipSync({ 'skin.ini': textBytes('[General]\nName: No Version\n') })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.skin.getConfig<number>('Version'), 1.0)
})

test('loadOsk：Version: latest 解析成 2.7', () => {
  const zip = zipSync({ 'skin.ini': textBytes('[General]\nVersion: latest\n') })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.skin.getConfig<number>('Version'), 2.7)
})

test('loadOsk：Version: 2.0 解析成 2.0', () => {
  const zip = zipSync({ 'skin.ini': textBytes('[General]\nVersion: 2.0\n') })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.skin.getConfig<number>('Version'), 2.0)
})

test('loadOsk：skin.ini 文件在但字节不是合法 UTF-8 时仍按"在、没写 Version"处理，版本 1.0（不当成没有 skin.ini）', () => {
  const zip = zipSync({ 'skin.ini': new Uint8Array([0xff, 0xfe, 0xfd, 0x80]) })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.skin.getConfig<number>('Version'), 1.0)
})

// skin.ini 按与素材相同的索引找（官方 `Skin.cs:100` 的 `store.GetStream("skin.ini")`，store 的键是剥掉公共前缀后的完整相对路径）：
// 只认根目录那份，`__MACOSX/` 里的、子目录里的都不算。
test('loadOsk：__MACOSX/skin.ini 排在前面也不盖掉根目录的 skin.ini', () => {
  const zip = zipSync({
    '__MACOSX/skin.ini': textBytes('[General]\nName: Mac Fork\n'),
    'skin.ini': textBytes('[General]\nName: Root\n'),
    'cursor.png': textBytes('cursor-bytes'),
  })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.name, 'Root')
})

test('loadOsk：子目录里的 skin.ini 不盖掉根目录（或包装文件夹根）的 skin.ini', () => {
  const plain = loadOsk(zipSync({
    'Extra/skin.ini': textBytes('[General]\nName: Extra\n'),
    'skin.ini': textBytes('[General]\nName: Root\n'),
  }))
  assert.equal(plain.ok, true)
  if (!plain.ok) return
  assert.equal(plain.name, 'Root')

  const wrapped = loadOsk(zipSync({
    'Wrap/Extra/skin.ini': textBytes('[General]\nName: Extra\n'),
    'Wrap/skin.ini': textBytes('[General]\nName: Wrapped Root\n'),
    'Wrap/cursor.png': textBytes('cursor-bytes'),
  }))
  assert.equal(wrapped.ok, true)
  if (!wrapped.ok) return
  assert.equal(wrapped.name, 'Wrapped Root')
})

test('loadOsk：只有子目录里有 skin.ini 时按「包里没有 skin.ini」处理，版本取最新（Skin.cs:108-116）', () => {
  const result = loadOsk(zipSync({
    'Extra/skin.ini': textBytes('[General]\nName: Extra\nVersion: 1.0\n'),
    'cursor.png': textBytes('cursor-bytes'),
  }))
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.name, '')
  assert.equal(result.skin.getConfig<number>('Version'), 2.7)
})

test('loadOsk：4K mania 皮肤的 NoteImage/KeyImage/StageLeft 与字体前缀指向子目录（包了一层文件夹、含 __MACOSX）时都能取到图；files 仍是原始条目名', () => {
  const ini = [
    '[General]',
    'Name: Subdir Mania',
    '[Fonts]',
    'HitCirclePrefix: fonts/num/d',
    'ScorePrefix: mania/digits/c',
    '[Mania]',
    'Keys: 4',
    'NoteImage0: mania/lanes/n0',
    'KeyImage0: mania/keys/k0',
    'StageLeft: mania\\edge\\l',
    '',
  ].join('\n')
  const zip = zipSync({
    'Wrap/skin.ini': textBytes(ini),
    'Wrap/mania/lanes/n0.png': textBytes('note-n0'),
    'Wrap/mania/keys/k0.png': textBytes('key-k0'),
    'Wrap/mania/edge/l.png': textBytes('edge-l'),
    'Wrap/mania/digits/c-0.png': textBytes('score-0'),
    'Wrap/fonts/num/d-1.png': textBytes('hit-1'),
    '__MACOSX/Wrap/._skin.ini': textBytes('mac'),
  })
  const result = loadOsk(zip)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.name, 'Subdir Mania')
  const mania = result.skin.getConfig<{ imageLookups: Record<string, string> }>('Mania:4')!
  const decode = (url: string | null): string => (url === null ? 'null' : Buffer.from(url.slice(url.indexOf(',') + 1), 'base64').toString('utf8'))
  assert.equal(decode(result.skin.getTextureUrl(mania.imageLookups.NoteImage0!)), 'note-n0')
  assert.equal(decode(result.skin.getTextureUrl(mania.imageLookups.KeyImage0!)), 'key-k0')
  assert.equal(decode(result.skin.getTextureUrl(mania.imageLookups.StageLeft!)), 'edge-l')
  assert.equal(decode(result.skin.getTextureUrl(`${result.skin.getFontsConfig().scorePrefix}-0`)), 'score-0')
  assert.equal(decode(result.skin.getTextureUrl(`${result.skin.getFontsConfig().hitCirclePrefix}-1`)), 'hit-1')
  // 存库用的文件表不变：仍是压缩包里的原始条目名
  assert.ok(result.files.has('Wrap/mania/lanes/n0.png'))
  assert.ok(result.files.has('__MACOSX/Wrap/._skin.ini'))
})
