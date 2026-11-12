// 33 段 C：改键行的动作描述、空槽文字随界面语言走（zh 的原样由 `actionDescriptions.test.mts`、`keybindEditorLogic.test.mts` 守着）。
// 英文原文逐字照官方：游玩动作 `osu.Game/Localisation/<模式>/ActionStrings.cs`，全局快捷键 `GlobalActionKeyBindingStrings.cs`，空槽 `InputSettingsStrings.ActionHasNoKeyBinding`。
// 期望值是本文件自己写的字面量（几条钉死）；全量检查用 `keybinds.ts` 的默认动作表作夹具，判据是「该语言下不含另一种语言的文字」。

import test from 'node:test'
import assert from 'node:assert/strict'
import { allGlobalDefaults, maniaSingleStageDefaults, rulesetDefaults } from './keybinds.ts'
import { actionDescription } from './actionDescriptions.ts'
import { formatSlot } from './keybindEditorLogic.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

type Lang = 'en' | 'ja' | 'ko'

const rangeOf = (...pairs: ReadonlyArray<readonly [number, number]>): RegExp =>
  new RegExp(`[${pairs.map(([lo, hi]) => `${String.fromCodePoint(lo)}-${String.fromCodePoint(hi)}`).join('')}]`)
const ANY_CJK = rangeOf([0x3000, 0x30ff], [0x3130, 0x318f], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0x1100, 0x11ff], [0xac00, 0xd7af], [0xf900, 0xfaff], [0xff00, 0xffef])
const HANGUL = rangeOf([0x1100, 0x11ff], [0x3130, 0x318f], [0xac00, 0xd7af])
const KANA_OR_HAN = rangeOf([0x3040, 0x30ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff])
/** 简体字（日文不用的写法）：出现就是中文残留。 */
const SIMPLIFIED = /[设选键击谱应显录览这个们为过还样对时间无开关调动进图层级经验库错误复认搜项轮渲帧频优语简导实总从后启测敲确]/

function inLanguage<T>(language: Lang, body: () => T): T {
  try {
    setSetting(SETTINGS_SCHEMA.language, language)
    return body()
  } finally {
    resetSettingsStoreForTest()
  }
}

const allActionIds = (): string[] => [
  ...(['osu', 'taiko', 'catch'] as const).flatMap((ruleset) => rulesetDefaults({ ruleset, variant: 1 }).map((d) => d.action)),
  ...maniaSingleStageDefaults(10).map((d) => d.action),
  ...allGlobalDefaults().map((d) => d.action),
]

test('英文下每个动作的描述不含 CJK；韩文下不含汉字与假名；日文下不含谚文与简体字', () => {
  const ids = allActionIds()
  assert.ok(ids.length > 60, `动作夹具太少：${ids.length}`)
  inLanguage('en', () => assert.deepEqual(ids.filter((id) => ANY_CJK.test(actionDescription(id))), []))
  inLanguage('ko', () => assert.deepEqual(ids.filter((id) => KANA_OR_HAN.test(actionDescription(id))), []))
  inLanguage('ja', () => assert.deepEqual(ids.filter((id) => HANGUL.test(actionDescription(id)) || SIMPLIFIED.test(actionDescription(id))), []))
})

test('英文描述逐字照官方（游玩动作与全局快捷键各取几条）', () => {
  inLanguage('en', () => {
    assert.equal(actionDescription('leftButton'), 'Left button') // Osu/ActionStrings.cs:15
    assert.equal(actionDescription('rimLeft'), 'Left (rim)') // Taiko/ActionStrings.cs:15
    assert.equal(actionDescription('moveLeft'), 'Move left') // Catch/ActionStrings.cs:15
    assert.equal(actionDescription('dash'), 'Engage dash') // Catch/ActionStrings.cs:25
    assert.equal(actionDescription('key0'), 'Key 1') // Mania/ActionStrings.cs:15 "Key {0}"，编号从 1 起
    assert.equal(actionDescription('selectPrevious'), 'Previous selection') // GlobalActionKeyBindingStrings.cs:125
    assert.equal(actionDescription('quickRetry'), 'Quick retry (hold)')
    assert.equal(actionDescription('toggleFpsDisplay'), 'Toggle FPS counter')
    assert.equal(actionDescription('pauseGameplay'), 'Pause / resume gameplay')
    assert.equal(actionDescription('toggleModSelection'), 'Toggle mod select')
    assert.equal(actionDescription('selectNextRandom'), 'Random')
    assert.equal(actionDescription('toggleBeatmapOptions'), 'Beatmap Options')
    assert.equal(actionDescription('musicPlay'), 'Play / pause')
  })
})

test('ja / ko 的描述是译文；zh 不变', () => {
  inLanguage('ja', () => {
    assert.equal(actionDescription('leftButton'), '左ボタン')
    assert.equal(actionDescription('key0'), 'キー 1')
  })
  inLanguage('ko', () => {
    assert.equal(actionDescription('leftButton'), '왼쪽 버튼')
    assert.equal(actionDescription('key0'), '키 1')
  })
  assert.equal(actionDescription('leftButton'), '左键')
  assert.equal(actionDescription('key0'), '按键 1')
})

test('空槽的文字：官方 `ActionHasNoKeyBinding`「(none)」；ja / ko 译文；zh 仍是「(空)」', () => {
  inLanguage('en', () => assert.equal(formatSlot(null), '(none)'))
  inLanguage('ja', () => assert.equal(formatSlot(null), '(なし)'))
  inLanguage('ko', () => assert.equal(formatSlot(null), '(없음)'))
  assert.equal(formatSlot(null), '(空)')
})
