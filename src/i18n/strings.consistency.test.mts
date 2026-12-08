// 33 段 A：全部区域的文案与译文表的一致性检查（段 B–E 新增的区域自动被它覆盖：它把 `src/i18n/strings/*.ts` 全部载入）。
//
//   1. 译文表里的每个 key 都对应一条已登记的文案（防 key 打错：打错的 key 永远查不到，界面静默回落英文）；
//   2. 译文的 `{占位符}` 集合与英文原文一致（防译文丢参数或多出参数）；
//   3. `zh` 必须齐全：它是迁移前界面上的中文原样，缺一条 = zh 界面冒出英文（`ja` / `ko` 允许缺，缺的回落英文，故事 329）。
// 另外：`src/i18n/locales/<lang>/` 下每个文件都得有同名的 `strings/<area>.ts`（防孤儿译文文件，它们不会被任何人载入）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { registeredMessages, registeredTranslations, type TranslatedLanguage } from './core.ts'

const i18nDir = fileURLToPath(new URL('./', import.meta.url))
const stringsDir = join(i18nDir, 'strings')
const areaFiles = readdirSync(stringsDir).filter((name) => name.endsWith('.ts'))
for (const name of areaFiles) await import(pathToFileURL(join(stringsDir, name)).href)

const LANGUAGES_WITH_TABLES: readonly TranslatedLanguage[] = ['zh', 'ja', 'ko']

function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort()
}

test('至少有一个区域登记了文案（检查本身的前提）', () => {
  assert.ok(areaFiles.length > 0)
  assert.ok(registeredMessages().size > 0)
})

test('译文表里的每个 key 都对应一条已登记的文案', () => {
  for (const language of LANGUAGES_WITH_TABLES) {
    const orphans = [...registeredTranslations(language).keys()].filter((key) => !registeredMessages().has(key))
    assert.deepEqual(orphans, [], `${language} 译文表里有找不到对应文案的 key：${orphans.join(', ')}`)
  }
})

test('译文的占位符与英文原文一致', () => {
  for (const language of LANGUAGES_WITH_TABLES) {
    for (const [key, text] of registeredTranslations(language)) {
      const message = registeredMessages().get(key)
      if (message === undefined) continue
      assert.deepEqual(placeholders(text), placeholders(message.en), `${language} 的 ${key}：占位符与英文不一致`)
    }
  }
})

test('zh 齐全：每条文案都有 zh 译文', () => {
  const zh = registeredTranslations('zh')
  const missing = [...registeredMessages().keys()].filter((key) => !zh.has(key))
  assert.deepEqual(missing, [], `zh 缺这些 key：${missing.join(', ')}`)
})

test('locales 下每个文件都有同名的 strings 文件', () => {
  for (const language of LANGUAGES_WITH_TABLES) {
    const dir = join(i18nDir, 'locales', language)
    let names: string[] = []
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.ts'))
    } catch {
      continue
    }
    const orphans = names.filter((name) => !areaFiles.includes(name))
    assert.deepEqual(orphans, [], `locales/${language}/ 下没有对应 strings/ 文件的译文：${orphans.join(', ')}`)
  }
})

test('设置页副标题与工具栏设置提示指本产品处用项目名 osu!next（英文与 zh / ja / ko 译文去掉项目名之后都不再含 osu!）', () => {
  for (const key of ['settings.screen.subtitle', 'shell.toolbar.settings_tooltip_sub']) {
    const texts = new Map<string, string | undefined>([['en', registeredMessages().get(key)?.en]])
    for (const language of LANGUAGES_WITH_TABLES) texts.set(language, registeredTranslations(language).get(key))
    for (const [language, text] of texts) {
      assert.ok(text !== undefined, `${language} 缺 ${key}`)
      assert.ok(text.includes('osu!next'), `${language} 的 ${key} 没有写项目名 osu!next：${text}`)
      assert.ok(!text.replaceAll('osu!next', '').includes('osu!'), `${language} 的 ${key} 仍写官方产品名 osu!（官方的 osu! 指产品，本站换成 osu!next）：${text}`)
    }
  }
})
