// 移植自 ppy/osu 官方 osu.Game.Tests/Skins/LegacySkinDecoderTest.cs（8 个测试方法，全部覆盖）。
// 夹具逐字节照抄自参照树 osu.Game.Tests/Resources/skin*.ini（纯手写最小片段，MIT，无艺术/音乐内容，
// 详见 CLAUDE.md 素材版权边界）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DEFAULT_COMBO_COLOURS, LATEST_SKIN_VERSION, parseSkinIni, resolveComboColours } from './legacySkinDecoder.ts'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'skin-ini')

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), 'utf8')
}

function parseFixture(name: string) {
  return parseSkinIni(fixture(name), { onWarning: () => {} })
}

test('TestDecodeSkinColours: combo 色按声明顺序解析，alpha 分量被忽略', () => {
  const config = parseFixture('skin.ini')
  const comboColours = resolveComboColours(config.customComboColours)

  assert.deepEqual(comboColours, [
    { r: 142, g: 199, b: 255, a: 255 },
    { r: 255, g: 128, b: 128, a: 255 },
    { r: 128, g: 255, b: 255, a: 255 },
    { r: 100, g: 100, b: 100, a: 255 }, // 源文件写的是 100,100,100,100——alpha=100 应被忽略，恒为 255。
  ])
})

test('TestDecodeEmptySkinColours: 没有任何 ComboN 时回退到内置默认调色板', () => {
  const config = parseFixture('skin-empty.ini')
  const comboColours = resolveComboColours(config.customComboColours)

  assert.equal(config.customComboColours.length, 0)
  assert.deepEqual(comboColours, DEFAULT_COMBO_COLOURS)
})

test('TestDecodeEmptySkinColoursNoFallback: allowDefaultFallback=false 时返回 null，不是空数组', () => {
  const config = parseFixture('skin-empty.ini')
  assert.equal(resolveComboColours(config.customComboColours, false), null)
})

test('TestDecodeGeneral: Name 与未知键的原始 ConfigDictionary 存取', () => {
  const config = parseFixture('skin.ini')
  assert.equal(config.general.name, 'test skin')
  assert.equal(config.general.config.TestLookup, 'TestValue')
})

test('TestDecodeSpecifiedVersion: Version: 2 解析为 2.0（BOM 开头）', () => {
  const config = parseFixture('skin-20.ini')
  assert.equal(config.general.legacyVersion, 2.0)
  assert.equal(config.general.isLatestVersion, false)
})

test('TestStripWhitespace: 段落头尾随空格（"[General] "）不影响解析', () => {
  const config = parseFixture('skin-with-space.ini')
  assert.equal(config.general.legacyVersion, 2.0)
})

test('TestDecodeLatestVersion: Version: latest 探测为 LATEST_VERSION', () => {
  const config = parseFixture('skin-latest.ini')
  assert.equal(config.general.legacyVersion, LATEST_SKIN_VERSION)
  assert.equal(config.general.isLatestVersion, true)
})

test('TestDecodeNoVersion: 完全没有 Version 键时默认 1.0', () => {
  const config = parseFixture('skin-empty.ini')
  assert.equal(config.general.legacyVersion, 1.0)
  assert.equal(config.general.isLatestVersion, false)
})

// ---------------------------------------------------------------------------
// 官方 8 个测试之外，本票验收条件额外要求的覆盖面：[CatchTheBeat] 配色、坏配置退回默认值。
// ---------------------------------------------------------------------------

test('[CatchTheBeat]: 任意键值对按颜色解析，含 alpha', () => {
  const config = parseSkinIni(
    ['[CatchTheBeat]', 'HyperDash: 255,0,0', 'HyperDashFruit: 0,255,0,128', 'HyperDashAfterImage: 0,0,255'].join('\n'),
    { onWarning: () => {} },
  )
  assert.deepEqual(config.catchColours.hyperDash, { r: 255, g: 0, b: 0, a: 255 })
  assert.deepEqual(config.catchColours.hyperDashFruit, { r: 0, g: 255, b: 0, a: 128 })
  assert.deepEqual(config.catchColours.hyperDashAfterImage, { r: 0, g: 0, b: 255, a: 255 })
})

test('[Fonts]: 三套前缀与间距，官方 ComboPrefix 缺省值字面就是 "score"', () => {
  const config = parseSkinIni(['[Fonts]', 'ScorePrefix: score-alt', 'HitCircleOverlap: -4'].join('\n'), { onWarning: () => {} })
  assert.equal(config.fonts.scorePrefix, 'score-alt')
  assert.equal(config.fonts.scoreOverlap, 0)
  assert.equal(config.fonts.comboPrefix, 'score')
  assert.equal(config.fonts.comboOverlap, 0)
  assert.equal(config.fonts.hitCirclePrefix, 'default')
  assert.equal(config.fonts.hitCircleOverlap, -4)
})

test('坏配置不抛错：非法颜色行/非法 Version 都退回默认值，其余行照常解析', () => {
  const text = ['[General]', 'Name: broken skin', 'Version: not-a-number', '', '[Colours]', 'Combo1: not,a,colour', 'Combo2: 10,20,30'].join('\n')
  const warnings: string[] = []
  const config = parseSkinIni(text, { onWarning: (m) => warnings.push(m) })

  assert.equal(config.general.name, 'broken skin')
  assert.equal(config.general.legacyVersion, 1.0) // Version 解析失败，保留构造期默认值。
  assert.deepEqual(config.customComboColours, [{ r: 10, g: 20, b: 30, a: 255 }]) // 坏的 Combo1 整行跳过，Combo2 正常解析。
  assert.equal(warnings.length, 1) // 只有 Combo1 那一行触发 warn；Version 那行官方本就不 log。
})

test('空字符串输入返回一份带默认值的配置，不抛异常', () => {
  const config = parseSkinIni('', { onWarning: () => {} })
  assert.equal(config.general.legacyVersion, 1.0)
  assert.equal(config.customComboColours.length, 0)
  assert.deepEqual(resolveComboColours(config.customComboColours), DEFAULT_COMBO_COLOURS)
})

test('未识别的段落头会把后续行按 [General] 处理（对齐官方 Enum.TryParse 失败落到默认枚举值的怪癖）', () => {
  const config = parseSkinIni(['[NotARealSection]', 'Name: fallback name'].join('\n'), { onWarning: () => {} })
  assert.equal(config.general.name, 'fallback name')
})

test('已识别但无专门分支的段落（如 [Fonts]）不触发 Name/Author/Version 特判，只落进平铺表', () => {
  const config = parseSkinIni(['[Fonts]', 'Version: should-not-parse-as-skin-version', 'ScorePrefix: score-alt'].join('\n'), { onWarning: () => {} })
  assert.equal(config.general.legacyVersion, 1.0) // 未被特判，保留默认值。
  assert.equal(config.general.config.Version, 'should-not-parse-as-skin-version') // 原样落进平铺表。
  assert.equal(config.fonts.scorePrefix, 'score-alt')
})

// 58：把 `.osu` 当皮肤配置解码时整段跳过 [Events]、[TimingPoints]、[HitObjects]——行不存键、不取注释，段头照常识别，下一个段头起恢复解析。
test('skipSections：被跳过的段里的行不进平铺表；段头仍识别，夹在被跳过段之间的 [Colours] 照常读到；不传时行为不变', () => {
  const text = [
    '[General]',
    'AudioFilename: audio.mp3',
    '[Events]',
    '0,0,"bg.jpg",0,0',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '[Colours]',
    'SliderBorder: 12,34,56',
    '[HitObjects]',
    '256,192,1000,1,0,0:0:0:0:',
    '[Metadata // 不是合法段头，在被跳过的段里照样被略过',
    '[Mania]',
    'Keys: 4',
  ].join('\n')
  const skip = new Set(['Events', 'TimingPoints', 'HitObjects'])

  const skipped = parseSkinIni(text, { onWarning: () => {}, skipSections: skip })
  assert.deepEqual(skipped.customColours.SliderBorder, { r: 12, g: 34, b: 56, a: 255 })
  assert.equal(skipped.general.config.AudioFilename, 'audio.mp3', '[General] 照常读')
  assert.equal(skipped.general.config.Keys, '4', '被跳过的段之后的 [Mania] 照常读（段头恢复解析）')
  assert.equal('0,0,"bg.jpg",0,0' in skipped.general.config, false)
  assert.equal('0,500,4,1,0,100,1,0' in skipped.general.config, false)
  assert.equal('256,192,1000,1,0,0' in skipped.general.config, false)

  const full = parseSkinIni(text, { onWarning: () => {} })
  assert.equal('256,192,1000,1,0,0' in full.general.config, true, '不传 skipSections 时这些行照旧落进平铺表')
})
