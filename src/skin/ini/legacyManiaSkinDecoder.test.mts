// 移植自 ppy/osu 官方 osu.Game.Tests/Skins/LegacyManiaSkinDecoderTest.cs（7 个测试方法，全部覆盖）。
// 夹具逐字节照抄自参照树 osu.Game.Tests/Resources/mania-skin-*.ini（纯手写最小片段，MIT）。
//
// 一处官方测试本身的瑕疵，照实记录：`TestParseDuplicateConfig` 在官方源码里实际读取的是
// `mania-skin-single.ini`（不是它名字暗示的 `mania-skin-duplicate.ini`——那个夹具文件确实存在，
// 但全仓没有任何测试方法引用它，是个孤儿夹具，用 `git grep` 核实过）。这里把它当死代码路过，
// 另外单独写一条断言真正覆盖"重复 Keys 静默丢弃"这条 `mania-skin-duplicate.ini` 本该验证的行为
// （解码器源码里的逻辑本身很明确：`output.All(c => c.Keys != currentConfig.Keys)`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DEFAULT_HIT_POSITION, parseManiaSkinIni } from './legacyManiaSkinDecoder.ts'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'skin-ini')

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), 'utf8')
}

function parseFixture(name: string) {
  return parseManiaSkinIni(fixture(name), { onWarning: () => {} })
}

test('TestParseSingleConfig: 单个 [Mania] 段落', () => {
  const configs = parseFixture('mania-skin-single.ini')
  assert.equal(configs.length, 1)
  assert.equal(configs[0].keys, 4)
  assert.deepEqual(configs[0].columnWidth, [16, 16, 16, 16])
  assert.equal(configs[0].hitPosition, 16)
})

test('TestParseMultipleConfig: 两个不同列数的 [Mania] 段落', () => {
  const configs = parseFixture('mania-skin-multiple.ini')
  assert.equal(configs.length, 2)

  assert.equal(configs[0].keys, 4)
  assert.deepEqual(configs[0].columnWidth, [16, 16, 16, 16])
  assert.equal(configs[0].hitPosition, 16)

  assert.equal(configs[1].keys, 2)
  assert.deepEqual(configs[1].columnWidth, [32, 32])
  assert.equal(configs[1].hitPosition, 32)
})

test('TestParseWithUnnecessaryExtraData: 数组值比 Keys 声明的列数多，多出的静默丢弃', () => {
  const configs = parseFixture('mania-skin-extra-data.ini')
  assert.equal(configs.length, 1)
  assert.equal(configs[0].keys, 4)
  assert.deepEqual(configs[0].columnWidth, [16, 16, 16, 16])
  assert.equal(configs[0].hitPosition, 16)
})

test('TestParseColours: Colour 前缀键进具名颜色表，含 alpha', () => {
  const configs = parseFixture('mania-skin-colours.ini')
  assert.equal(configs.length, 1)
  assert.deepEqual(configs[0].customColours.ColourBarline, { r: 50, g: 50, b: 50, a: 50 })
})

test('TestMinimumColumnWidthFallsBackWhenZeroIsProvided: MinimumColumnWidth 恒等于 columnWidth 的最小值', () => {
  const configs = parseFixture('mania-skin-zero-minwidth.ini')
  assert.equal(configs.length, 1)
  assert.equal(configs[0].minimumColumnWidth, 16)
})

test('TestParseArrayWithSomeEmptyElements: 数组里个别项写错按 0 处理，不报废整行', () => {
  const configs = parseFixture('mania-skin-broken-array.ini')
  assert.equal(configs.length, 1)
  assert.equal(configs[0].columnLineWidth.length, 5)
  assert.deepEqual(configs[0].columnLineWidth, [3, 0, 3, 3, 3])
})

test('重复 Keys 静默丢弃：第二个同列数的 [Mania] 段落不覆盖第一个（mania-skin-duplicate.ini 的实际用途）', () => {
  const configs = parseFixture('mania-skin-duplicate.ini')
  assert.equal(configs.length, 1)
  assert.equal(configs[0].keys, 4)
  assert.deepEqual(configs[0].columnWidth, [16, 16, 16, 16]) // 第一段的 10,10,10,10——不是第二段的 20,20,20,20。
  assert.equal(configs[0].hitPosition, 16) // 第一段的 470——不是第二段的 460。
})

// ---------------------------------------------------------------------------
// 官方 7 个测试之外，本票验收条件额外要求的覆盖面：坏配置退回默认值、9 个"零消费"死键。
// ---------------------------------------------------------------------------

test('坏配置不抛错：单值字段解析失败保留默认值，其余字段照常解析', () => {
  const text = ['[Mania]', 'Keys: 4', 'HitPosition: not-a-number', 'ComboPosition: 100'].join('\n')
  const warnings: string[] = []
  const configs = parseManiaSkinIni(text, { onWarning: (m) => warnings.push(m) })

  assert.equal(configs.length, 1)
  assert.equal(configs[0].hitPosition, DEFAULT_HIT_POSITION) // 解析失败，保留默认值。
  assert.equal(configs[0].comboPosition, 160) // 100 * 1.6，正常解析的字段不受影响。
  assert.equal(warnings.length, 1)
})

test('Keys 行本身非法时整个段落跳过，不产生半成品配置', () => {
  const configs = parseManiaSkinIni(['[Mania]', 'Keys: not-a-number', 'ColumnWidth: 10,10,10,10'].join('\n'), { onWarning: () => {} })
  assert.equal(configs.length, 0)
})

test('9 个官方"零消费"死键：解析但不改变任何已建模的输出', () => {
  const before = parseManiaSkinIni(['[Mania]', 'Keys: 4'].join('\n'), { onWarning: () => {} })[0]
  const after = parseManiaSkinIni(
    [
      '[Mania]',
      'Keys: 4',
      'ColumnStart: 200',
      'ColumnRight: 50',
      'UpsideDown: 1',
      'SeparateScore: 0',
      'SplitStages: 1',
      'StageSeparation: 80',
      'ComboBurstStyle: Right',
      'SpecialStyle: Left',
      'WarningArrow: mania/warningarrow',
    ].join('\n'),
    { onWarning: () => {} },
  )[0]

  // 这几个字段本身确实按输入变了（它们被解析,只是不接入渲染/玩法——"解析但不消费"指的是下游,
  // 不是这里）；用来断言"零消费"的是与它们无关的其它字段维持默认，没有被意外联动改写。
  assert.equal(after.columnStart, 200)
  assert.equal(after.columnRight, 50)
  assert.equal(after.upsideDown, true)
  assert.equal(after.separateScore, false)
  assert.equal(after.splitStages, true)
  assert.equal(after.stageSeparation, 80)
  assert.equal(after.comboBurstStyle, 'right')
  assert.equal(after.specialStyle, 'left')
  assert.equal(after.imageLookups.WarningArrow, 'mania/warningarrow')

  assert.deepEqual(after.columnWidth, before.columnWidth)
  assert.equal(after.hitPosition, before.hitPosition)
  assert.equal(after.showJudgementLine, before.showJudgementLine)
})

test('NoteBodyStyle 非法值静默忽略（不抛错、不 warn），保留 null', () => {
  const warnings: string[] = []
  const configs = parseManiaSkinIni(['[Mania]', 'Keys: 4', 'NoteBodyStyle: NotAValidStyle'].join('\n'), { onWarning: (m) => warnings.push(m) })
  assert.equal(configs[0].noteBodyStyle, null)
  assert.equal(warnings.length, 0)
})

test('LightFramePerSecond<=0 时回退到 24', () => {
  const configs = parseManiaSkinIni(['[Mania]', 'Keys: 4', 'LightFramePerSecond: 0'].join('\n'), { onWarning: () => {} })
  assert.equal(configs[0].lightFramePerSecond, 24)
})

test('非 [Mania] 段落里的 Keys/ColumnWidth 等键不产生任何配置', () => {
  const configs = parseManiaSkinIni(['[General]', 'Keys: 4', 'ColumnWidth: 10,10,10,10'].join('\n'), { onWarning: () => {} })
  assert.equal(configs.length, 0)
})
