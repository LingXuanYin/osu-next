// 33 段 C：设置搜索表随界面语言走——当前语言与英文都能搜到（票面「settingsSearch.ts 的搜索词：当前语言和英文都能搜到」）。
// 期望值是本文件自己写的字面量：英文标签照官方 `osu.Game/Localisation/*Strings.cs`（出处写在断言旁），ja / ko 是本仓自译。
// 单测预载把界面语言钉在 zh-CN（`src/i18n/unitTestLocale.mts`）；别的语言的用例自己切，`finally` 里复位。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_ITEMS, SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, searchSettings, settingsItemLabel, settingsSectionTitle, settingsSubsectionTitle } from './settingsSearch.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

type TestLanguage = 'en' | 'zh' | 'ja' | 'ko'

/** 汉字、假名、谚文、CJK 标点与全角形式（范围写成码点，不在本文件里放 CJK 字符）。 */
const rangeOf = (...pairs: ReadonlyArray<readonly [number, number]>): RegExp =>
  new RegExp(`[${pairs.map(([lo, hi]) => `${String.fromCodePoint(lo)}-${String.fromCodePoint(hi)}`).join('')}]`)
const CJK_CHAR = rangeOf([0x3000, 0x30ff], [0x3130, 0x318f], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0x1100, 0x11ff], [0xac00, 0xd7af], [0xf900, 0xfaff], [0xff00, 0xffef])
const HANGUL = rangeOf([0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af])
const KANA_OR_HAN = rangeOf([0x3040, 0x30ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff])

const itemIds = (visible: Readonly<Record<string, boolean>>): string[] => SETTINGS_ITEMS.filter((it) => visible[it.id]).map((it) => it.id)

function withLanguage<T>(language: TestLanguage, body: () => T): T {
  try {
    setSetting(SETTINGS_SCHEMA.language, language)
    return body()
  } finally {
    resetSettingsStoreForTest()
  }
}

/** 一种语言下，搜索表里所有会被搜索或显示的文字（分区、小节、条目的标题 / 标签 / 关键词）。 */
function allSearchTexts(language: TestLanguage): { what: string; text: string }[] {
  return withLanguage(language, () => [
    ...SETTINGS_SECTIONS.flatMap((s) => [{ what: `section ${s.id} title`, text: s.title }, ...s.keywords.map((k) => ({ what: `section ${s.id} keyword`, text: k }))]),
    ...SETTINGS_SUBSECTIONS.flatMap((s) => [{ what: `subsection ${s.id} title`, text: s.title }, ...s.keywords.map((k) => ({ what: `subsection ${s.id} keyword`, text: k }))]),
    ...SETTINGS_ITEMS.flatMap((it) => [{ what: `item ${it.id} label`, text: it.label }, ...it.keywords.map((k) => ({ what: `item ${it.id} keyword`, text: k }))]),
  ])
}

test('英文下搜索表里没有一个 CJK 字符；韩文下没有汉字与假名；日文下没有谚文', () => {
  assert.deepEqual(allSearchTexts('en').filter((x) => CJK_CHAR.test(x.text)), [])
  assert.deepEqual(allSearchTexts('ko').filter((x) => KANA_OR_HAN.test(x.text)), [])
  assert.deepEqual(allSearchTexts('ja').filter((x) => HANGUL.test(x.text)), [])
})

test('每个条目的标签在四种语言下都能被自己搜到，英文标签在 zh / ja / ko 下同样搜得到同一条', () => {
  const english = withLanguage('en', () => new Map(SETTINGS_ITEMS.map((it) => [it.id, it.label])))
  for (const language of ['en', 'zh', 'ja', 'ko'] as const) {
    withLanguage(language, () => {
      for (const it of SETTINGS_ITEMS) {
        assert.equal(searchSettings(it.label).itemVisible[it.id], true, `${language} ${it.id}：当前语言的标签搜不到自己`)
        assert.equal(searchSettings(english.get(it.id)!).itemVisible[it.id], true, `${language} ${it.id}：英文标签「${english.get(it.id)}」搜不到`)
      }
    })
  }
})

test('英文标题与标签逐字照官方 *Strings.cs（几条钉死）', () => {
  withLanguage('en', () => {
    assert.equal(settingsItemLabel('hold-to-confirm-delay'), 'Hold-to-confirm activation time') // UserInterfaceStrings.cs HoldToConfirmActivationTime
    assert.equal(settingsItemLabel('menu-parallax'), 'Parallax') // UserInterfaceStrings.cs:35 Parallax（50h）
    assert.equal(settingsItemLabel('background-dim'), 'Background dim') // GameplaySettingsStrings.cs BackgroundDim
    assert.equal(settingsItemLabel('hitsound-positional-level'), 'Hitsound stereo separation') // AudioSettingsStrings.cs PositionalLevel
    assert.equal(settingsItemLabel('osu-playfield-border-style'), 'Playfield border style') // RulesetSettingsStrings.cs PlayfieldBorderStyle
    assert.equal(settingsItemLabel('skin-current'), 'Current skin') // SkinSettingsStrings.cs CurrentSkin
    assert.equal(settingsItemLabel('audio-offset-apply'), 'Apply suggested offset') // AudioSettingsStrings.cs ApplySuggestedOffset
    assert.equal(settingsSectionTitle('gameplay'), 'Gameplay') // GameplaySettingsStrings.cs GameplaySectionHeader
    assert.equal(settingsSectionTitle('interface'), 'User Interface') // UserInterfaceStrings.cs UserInterfaceSectionHeader
    assert.equal(settingsSubsectionTitle('input-binding'), 'Shortcuts and gameplay bindings') // BindingSettingsStrings.cs ShortcutAndGameplayBindings
    assert.equal(settingsSubsectionTitle('audio-offset'), 'Offset Adjustment') // AudioSettingsStrings.cs OffsetHeader
  })
})

test('ja / ko 的标题与标签是译文，用当前语言的词搜得到；zh 的搜索词不变', () => {
  withLanguage('ja', () => {
    assert.equal(settingsSectionTitle('gameplay'), 'ゲームプレイ')
    assert.equal(settingsItemLabel('hitsound-positional-level'), 'ヒットサウンドのステレオ分離')
    assert.deepEqual(itemIds(searchSettings('ステレオ').itemVisible), ['hitsound-positional-level'])
    assert.ok(itemIds(searchSettings('hitsound').itemVisible).includes('hitsound-positional-level'))
  })
  withLanguage('ko', () => {
    assert.equal(settingsSectionTitle('gameplay'), '게임플레이')
    assert.equal(settingsItemLabel('hitsound-positional-level'), '히트음 스테레오 분리')
    assert.deepEqual(itemIds(searchSettings('스테레오').itemVisible), ['hitsound-positional-level'])
    assert.ok(itemIds(searchSettings('hitsound').itemVisible).includes('hitsound-positional-level'))
  })
  withLanguage('zh', () => {
    assert.equal(settingsSectionTitle('gameplay'), '游玩')
    assert.equal(settingsItemLabel('hitsound-positional-level'), '声像强度')
    assert.deepEqual(itemIds(searchSettings('声像').itemVisible), ['hitsound-positional-level'])
  })
})
