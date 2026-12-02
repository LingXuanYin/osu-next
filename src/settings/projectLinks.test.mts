// 86 号票：设置页「了解 su!webo」「报告问题」两个外链的构建期开关。
// 313 号票：源码仓公开后 Pages 构建也不隐藏外链，`.env.pages` 不再设开关；开关本身（`VITE_HIDE_PROJECT_LINKS` 为 'true' 时隐藏）保留。
// 判据只有一个：`VITE_HIDE_PROJECT_LINKS` 为 'true' 时隐藏，其余一切情形（没设、空、'false'、没有 Vite 环境）两个外链照旧在。
// 各 mode 的断言让 Vite 自己的 `loadEnv` 按 mode 去读真正的 `.env*` 文件：有人把开关又写回 `.env.pages`，这条用例就红。
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { ISSUES_URL, PROJECT_URL, projectLinksEnabled, resolveProjectLinksEnabled } from './projectLinks.ts'
import { PROJECT_LINK_ITEM_IDS, SETTINGS_ITEMS, searchSettings, settingsItemsFor, SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS } from './settingsSearch.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

test('Pages mode（.env.pages）下两个项目外链也启用：源码仓已公开，.env.pages 不再设隐藏开关', () => {
  assert.equal(loadEnv('pages', ROOT, 'VITE_').VITE_HIDE_PROJECT_LINKS, undefined)
  assert.equal(resolveProjectLinksEnabled(loadEnv('pages', ROOT, 'VITE_')), true)
})

test('pages / production / development / test mode 下两个项目外链启用', () => {
  for (const mode of ['pages', 'production', 'development', 'test']) {
    assert.equal(resolveProjectLinksEnabled(loadEnv(mode, ROOT, 'VITE_')), true, `mode=${mode}`)
  }
})

test('没有 Vite 环境（env 缺失）时项目外链启用', () => {
  assert.equal(resolveProjectLinksEnabled(undefined), true)
  assert.equal(resolveProjectLinksEnabled({}), true)
})

test('只有字面量 "true" 才隐藏项目外链：空串、"false"、"1" 都不隐藏', () => {
  assert.equal(resolveProjectLinksEnabled({ VITE_HIDE_PROJECT_LINKS: 'true' }), false)
  for (const value of ['', 'false', '0', '1', 'TRUE', ' true']) {
    assert.equal(resolveProjectLinksEnabled({ VITE_HIDE_PROJECT_LINKS: value }), true, `value=${JSON.stringify(value)}`)
  }
})

// ---- 设置搜索表：开关关掉时两个条目不在表里，搜它们的词什么也搜不到 ----

const ids = (items: readonly { readonly id: string }[]): string[] => items.map((it) => it.id)

test('开关打开（缺省）时，搜索表里有「了解更多」「报告问题」两个条目；关掉时两个都没有，别的条目一个不少', () => {
  assert.deepEqual([...PROJECT_LINK_ITEM_IDS], ['learn-more', 'report-issue'])
  const on = settingsItemsFor(true)
  const off = settingsItemsFor(false)
  for (const id of PROJECT_LINK_ITEM_IDS) {
    assert.ok(ids(on).includes(id), `开：${id} 应在表里`)
    assert.ok(!ids(off).includes(id), `关：${id} 不应在表里`)
  }
  assert.deepEqual(
    ids(off),
    ids(on).filter((id) => !(PROJECT_LINK_ITEM_IDS as readonly string[]).includes(id)),
    '关掉只去掉这两个，顺序与其余条目不变',
  )
  // 单测没有 Vite 环境，模块级常量取缺省（启用），整表就是「开」的那一份。
  assert.deepEqual(ids(SETTINGS_ITEMS), ids(on))
})

test('开关关掉时，搜「report」「反馈」「报告」「github」「了解更多」等词，没有任何条目可见，快捷操作小节也不亮', () => {
  const off = settingsItemsFor(false)
  try {
    setSetting(SETTINGS_SCHEMA.language, 'zh')
    for (const query of ['report', 'report an issue', '反馈', '报告', '反馈问题', 'github', 'learn more', '了解更多', 'faq', '帮助']) {
      const result = searchSettings(query, SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, off)
      assert.deepEqual(
        Object.entries(result.itemVisible).filter(([, visible]) => visible),
        [],
        `「${query}」不应命中任何条目`,
      )
      assert.equal(result.subsectionVisible['general-quick-actions'], false, `「${query}」不应让快捷操作小节可见`)
    }
    // 对照：开关打开时同样的词能搜到，证明上面的「搜不到」不是词本身没有命中。
    const on = settingsItemsFor(true)
    assert.equal(searchSettings('报告', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, on).itemVisible['report-issue'], true)
    assert.equal(searchSettings('report', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, on).itemVisible['report-issue'], true)
    assert.equal(searchSettings('了解更多', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, on).itemVisible['learn-more'], true)
  } finally {
    resetSettingsStoreForTest()
  }
})

test('没有 Vite 环境时（外链启用），两个按钮的去处还是原来的项目仓库地址，一个字没改', () => {
  assert.equal(projectLinksEnabled, true)
  assert.equal(PROJECT_URL, 'https://github.com/LingXuanYin/suwebo')
})

test('#76：「报告问题」去仓库的 /issues，不是仓库首页；「了解更多」仍是首页', () => {
  assert.equal(ISSUES_URL, 'https://github.com/LingXuanYin/suwebo/issues')
  assert.notEqual(ISSUES_URL, PROJECT_URL)
})

test('开关关掉时，「运行设置向导」仍在快捷操作里，搜它照旧搜得到', () => {
  const off = settingsItemsFor(false)
  assert.equal(searchSettings('setup wizard', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, off).itemVisible['run-setup-wizard'], true)
})
