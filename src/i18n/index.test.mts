// 33 段 A：三个设置键（语言 / 优先显示原始语言元数据 / 24 小时制）与取词、元数据、`<html lang>` 的接线。
// 取词与元数据选择都从设置单例现读，所以切换设置后下一次调用就是新值（Svelte 里由 `createSubscriber` 把读它的 effect 订到设置变更上）。

import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { msg, registerTranslations } from './core.ts'
import { bindDocumentLanguage, currentLanguage, metadataText, prefer24HourTime, preferOriginalMetadata, t } from './index.ts'
import { inferPrefer24HourTime } from './hourCycle.ts'
import { isLanguage } from './languages.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

const GREETING = msg('test.index.greeting', 'Hello, {name}')
registerTranslations({ zh: { 'test.index.greeting': '你好，{name}' }, ja: { 'test.index.greeting': 'こんにちは、{name}' } })

beforeEach(() => resetSettingsStoreForTest())

test('规则表：三个键的缺省值（官方出处见 schema.ts）', () => {
  assert.equal(isLanguage(SETTINGS_SCHEMA.language.default), true)
  assert.equal(SETTINGS_SCHEMA.showUnicode.default, false) // 官方 FrameworkConfigManager.cs:45 `SetDefault(ShowUnicode, false)`
  assert.equal(SETTINGS_SCHEMA.prefer24HourTime.default, inferPrefer24HourTime()) // 官方 OsuConfigManager.cs:138：按系统区域推断，不是写死的常量
})

test('t：当前语言取自设置单例，切换后下一次调用就是新语言', () => {
  setSetting(SETTINGS_SCHEMA.language, 'en')
  assert.equal(t(GREETING, { name: 'Alice' }), 'Hello, Alice')
  setSetting(SETTINGS_SCHEMA.language, 'zh')
  assert.equal(currentLanguage(), 'zh')
  assert.equal(t(GREETING, { name: 'Alice' }), '你好，Alice')
  setSetting(SETTINGS_SCHEMA.language, 'ja')
  assert.equal(t(GREETING, { name: 'Alice' }), 'こんにちは、Alice')
})

test('t：该语言缺这一条时回退英文原文', () => {
  setSetting(SETTINGS_SCHEMA.language, 'ko')
  assert.equal(t(GREETING, { name: 'Alice' }), 'Hello, Alice')
})

test('currentLanguage：存的值无效（被改坏、语言被移除）时按浏览器语言回退，不抛错', () => {
  setSetting(SETTINGS_SCHEMA.language, 'fr' as never)
  assert.equal(isLanguage(currentLanguage()), true)
})

test('metadataText：默认取罗马字（官方 ShowUnicode 默认 false），开关为真取原文，缺一项用另一项', () => {
  assert.equal(preferOriginalMetadata(), false)
  assert.equal(metadataText('Romaji Title', '日本語タイトル'), 'Romaji Title')
  setSetting(SETTINGS_SCHEMA.showUnicode, true)
  assert.equal(preferOriginalMetadata(), true)
  assert.equal(metadataText('Romaji Title', '日本語タイトル'), '日本語タイトル')
  assert.equal(metadataText('Romaji Title', ''), 'Romaji Title') // 原文为空回落拉丁版
  assert.equal(metadataText('', '日本語タイトル'), '日本語タイトル')
  setSetting(SETTINGS_SCHEMA.showUnicode, false)
  assert.equal(metadataText('Romaji Title', '日本語タイトル'), 'Romaji Title')
})

test('prefer24HourTime：读设置', () => {
  setSetting(SETTINGS_SCHEMA.prefer24HourTime, true)
  assert.equal(prefer24HourTime(), true)
  setSetting(SETTINGS_SCHEMA.prefer24HourTime, false)
  assert.equal(prefer24HourTime(), false)
})

test('bindDocumentLanguage：<html lang> 立即跟当前语言，并随切换变化；解除后不再变', () => {
  const root = { lang: 'zh-CN' }
  setSetting(SETTINGS_SCHEMA.language, 'ja')
  const unbind = bindDocumentLanguage(root)
  assert.equal(root.lang, 'ja')
  setSetting(SETTINGS_SCHEMA.language, 'zh')
  assert.equal(root.lang, 'zh-CN')
  setSetting(SETTINGS_SCHEMA.language, 'ko')
  assert.equal(root.lang, 'ko')
  unbind()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  assert.equal(root.lang, 'ko')
})
