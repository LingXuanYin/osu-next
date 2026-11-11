// 33 段 A：语言集与「浏览器语言 → 界面语言」的映射（spec 故事 328、332；Q29 裁定：en / zh（简体）/ ja / ko，不做繁体）。
// 41 号票首次运行的第一步与设置页语言下拉共用这一个出处（`detectLanguage`）。
//
// 期望值来自 Q29 与 brief 的规则本身（`zh-*` 一律取 `zh`、按 `navigator.languages` 依次映射、都不在就 `en`），不是从实现里算出来的。

import test from 'node:test'
import assert from 'node:assert/strict'
import { LANGUAGES, detectLanguage, isLanguage, resolveLanguage, htmlLangOf, languageNativeName } from './languages.ts'

test('语言集恰好是 en / zh / ja / ko', () => {
  assert.deepEqual([...LANGUAGES], ['en', 'zh', 'ja', 'ko'])
})

test('detectLanguage：四种语言各自的常见标签', () => {
  assert.equal(detectLanguage(['en-US']), 'en')
  assert.equal(detectLanguage(['en-GB']), 'en')
  assert.equal(detectLanguage(['zh-CN']), 'zh')
  assert.equal(detectLanguage(['ja']), 'ja')
  assert.equal(detectLanguage(['ja-JP']), 'ja')
  assert.equal(detectLanguage(['ko-KR']), 'ko')
})

test('detectLanguage：zh-* 一律取 zh（不做繁体）', () => {
  assert.equal(detectLanguage(['zh-TW']), 'zh')
  assert.equal(detectLanguage(['zh-HK']), 'zh')
  assert.equal(detectLanguage(['zh-Hant']), 'zh')
  assert.equal(detectLanguage(['zh-Hans-CN']), 'zh')
  assert.equal(detectLanguage(['zh']), 'zh')
})

test('detectLanguage：不在四种之内的语言落到英文', () => {
  assert.equal(detectLanguage(['fr-FR']), 'en')
  assert.equal(detectLanguage(['de']), 'en')
  assert.equal(detectLanguage(['pt-BR', 'es']), 'en')
  assert.equal(detectLanguage([]), 'en')
})

test('detectLanguage：按顺序依次映射，第一个落在四种之内的取它', () => {
  assert.equal(detectLanguage(['fr-FR', 'ja', 'en']), 'ja')
  assert.equal(detectLanguage(['de', 'ko-KR', 'zh-CN']), 'ko')
  assert.equal(detectLanguage(['en-US', 'zh-CN']), 'en')
})

test('detectLanguage：大小写、下划线写法与垃圾项不抛错', () => {
  assert.equal(detectLanguage(['ZH-cn']), 'zh')
  assert.equal(detectLanguage(['ja_JP']), 'ja')
  assert.equal(detectLanguage(['', 'ko']), 'ko')
  assert.equal(detectLanguage(['x', '-', 'en-US']), 'en')
})

test('isLanguage：只认四个值', () => {
  assert.equal(isLanguage('ja'), true)
  assert.equal(isLanguage('zh-CN'), false)
  assert.equal(isLanguage(''), false)
  assert.equal(isLanguage(undefined), false)
  assert.equal(isLanguage(3), false)
})

test('resolveLanguage：存的值有效就用它，否则按浏览器语言', () => {
  assert.equal(resolveLanguage('ko', ['en-US']), 'ko')
  assert.equal(resolveLanguage('xx', ['ja-JP']), 'ja')
  assert.equal(resolveLanguage(undefined, ['zh-TW']), 'zh')
  assert.equal(resolveLanguage('', []), 'en')
})

test('htmlLangOf / languageNativeName：每种语言都有值，下拉里的名字是它自己的写法', () => {
  assert.deepEqual(LANGUAGES.map(htmlLangOf), ['en', 'zh-CN', 'ja', 'ko'])
  assert.deepEqual(LANGUAGES.map(languageNativeName), ['English', '简体中文', '日本語', '한국어'])
})
