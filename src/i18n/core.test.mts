// 33 段 A：文案承载的核心（`core.ts`）。形状照官方 `*Strings.cs`：每条是「完整 key + 英文原文 + 插值参数」，
// `zh` / `ja` / `ko` 是按 key 的译文表，某语言缺某条时显示英文原文（spec 故事 329），不出 key、不报错。
//
// 缺译夹具（验收 5）：下面的 `FALLBACK_ONLY` 在任何语言的译文表里都没有登记，`PARTIAL` 只登记了 zh。

import test from 'node:test'
import assert from 'node:assert/strict'
import { msg, registerTranslations, translate, registeredMessages, registeredTranslations } from './core.ts'

const PARTIAL = msg('test.core.partial', 'Partial text')
const FALLBACK_ONLY = msg('test.core.fallback_only', 'Only in English')
const WITH_PARAMS = msg('test.core.with_params', 'Imported {count} of {total} items')

registerTranslations({
  zh: { 'test.core.partial': '只有中文', 'test.core.with_params': '已导入 {count} / {total} 项' },
  ja: { 'test.core.with_params': '{total} 件中 {count} 件をインポートしました' },
})

test('en：返回英文原文', () => {
  assert.equal(translate('en', PARTIAL), 'Partial text')
})

test('有译文的语言返回译文', () => {
  assert.equal(translate('zh', PARTIAL), '只有中文')
})

test('缺译回退英文原文：不出 key、不报错（故事 329）', () => {
  assert.equal(translate('ja', PARTIAL), 'Partial text')
  assert.equal(translate('ko', PARTIAL), 'Partial text')
  assert.equal(translate('zh', FALLBACK_ONLY), 'Only in English')
  assert.equal(translate('ja', FALLBACK_ONLY), 'Only in English')
})

test('插值：英文、译文与回退路径都替换 {name}，数字按字符串写入', () => {
  assert.equal(translate('en', WITH_PARAMS, { count: 3, total: 10 }), 'Imported 3 of 10 items')
  assert.equal(translate('zh', WITH_PARAMS, { count: 3, total: 10 }), '已导入 3 / 10 项')
  assert.equal(translate('ja', WITH_PARAMS, { count: 3, total: 10 }), '10 件中 3 件をインポートしました')
  // ko 没有这一条：回退到英文原文，插值照常
  assert.equal(translate('ko', WITH_PARAMS, { count: 3, total: 10 }), 'Imported 3 of 10 items')
})

test('插值：同一个名字出现多次都替换', () => {
  const twice = msg('test.core.twice', '{n} and {n}')
  assert.equal(translate('en', twice, { n: 7 }), '7 and 7')
})

test('参数类型：缺参数、多余参数、无参数的条目传参都是类型错误', () => {
  // 这条用例的价值在 `tsc -p tsconfig.unit.json`：下面每个 `@ts-expect-error` 若不再报错，check 就红。
  // @ts-expect-error 缺 total
  translate('en', WITH_PARAMS, { count: 1 })
  // @ts-expect-error 有占位符的条目必须传参数
  translate('en', WITH_PARAMS)
  // @ts-expect-error 没有占位符的条目不收参数
  translate('en', PARTIAL, { x: 1 })
  assert.ok(true)
})

test('同一个 key 登记两次英文不同：抛错（防两个区域撞 key）', () => {
  msg('test.core.dup', 'Same')
  assert.doesNotThrow(() => msg('test.core.dup', 'Same')) // 热更新重新求值同一条是正常的
  assert.throws(() => msg('test.core.dup', 'Different'), /test\.core\.dup/)
})

test('自省：登记过的条目与译文表可读（供译文一致性检查用）', () => {
  assert.equal(registeredMessages().get('test.core.partial')?.en, 'Partial text')
  assert.equal(registeredTranslations('zh').get('test.core.partial'), '只有中文')
  assert.equal(registeredTranslations('ko').get('test.core.partial'), undefined)
})
