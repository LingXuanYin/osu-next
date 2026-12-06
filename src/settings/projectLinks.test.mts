// #153：规范地址（逐字对照 LICENSE 第 2 节）、官方主机判定，以及设置页两个项目外链在搜索表里恒在（隐藏开关已删除）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ISSUES_URL,
  OFFICIAL_HOSTS,
  OSU_WEBSITE_URL,
  OSUROAM_REPO_URL,
  PROJECT_URL,
  SITE_URL,
  UPSTREAM_OSU_REPO_URL,
  isOfficialHost,
} from './projectLinks.ts'
import { SETTINGS_ITEMS, SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, searchSettings } from './settingsSearch.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

test('规范地址逐字是 LICENSE 归属块里的原文（含 https:// 与尾斜杠的有无）', () => {
  assert.equal(SITE_URL, 'https://suwebo.anti-entropy.link/')
  assert.equal(PROJECT_URL, 'https://github.com/LingXuanYin/suwebo')
  assert.equal(UPSTREAM_OSU_REPO_URL, 'https://github.com/ppy/osu')
  assert.equal(OSU_WEBSITE_URL, 'https://osu.ppy.sh/')
  assert.equal(OSUROAM_REPO_URL, 'https://github.com/lEttEr93/OsuRoam')
  assert.equal(ISSUES_URL, 'https://github.com/LingXuanYin/suwebo/issues')
})

test('每个规范地址都能在 LICENSE 原文里逐字找到（LICENSE 改了地址，这条就红）', () => {
  const license = readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8')
  for (const url of [SITE_URL, PROJECT_URL, UPSTREAM_OSU_REPO_URL, OSU_WEBSITE_URL, OSUROAM_REPO_URL]) {
    assert.ok(license.includes(url), `LICENSE 里没有 ${url}`)
  }
  assert.ok(license.includes(`Project Official Website: ${SITE_URL}`))
  assert.ok(license.includes(`Upstream osu! Official Website: ${OSU_WEBSITE_URL}`))
})

test('官方与本机主机名算官方', () => {
  assert.deepEqual([...OFFICIAL_HOSTS], [
    'suwebo.anti-entropy.link',
    'lingxuanyin.github.io',
    'suwebo-preview.anti-entropy.link',
    '1579019115509715057.discordsays.com',
    'localhost',
    '127.0.0.1',
    '[::1]',
  ])
  for (const host of OFFICIAL_HOSTS) assert.equal(isOfficialHost(host), true, host)
})

test('大小写不敏感，末尾一个 . 的 FQDN 写法也算', () => {
  assert.equal(isOfficialHost('SUWEBO.Anti-Entropy.LINK'), true)
  assert.equal(isOfficialHost('LingXuanYin.github.io'), true)
  assert.equal(isOfficialHost('suwebo.anti-entropy.link.'), true)
  assert.equal(isOfficialHost('LOCALHOST.'), true)
})

test('子域、相似域名、前后缀、空串都不算官方', () => {
  for (const host of [
    '',
    '.',
    'evil.suwebo.anti-entropy.link',
    'www.suwebo.anti-entropy.link',
    'anti-entropy.link',
    'suwebo.anti-entropy.link.evil.example',
    'suwebo.anti-entropy.links',
    'xsuwebo.anti-entropy.link',
    'suwebo-anti-entropy.link',
    'other.github.io',
    'lingxuanyin.github.io.evil.example',
    'evil.lingxuanyin.github.io',
    'sub.localhost',
    'localhost.evil.example',
    '127.0.0.2',
    '::1',
    'thirdparty.test',
    'suwebo.anti-entropy.link..',
  ]) {
    assert.equal(isOfficialHost(host), false, JSON.stringify(host))
  }
})

test('设置页两个项目外链恒在搜索表里：搜「report」「报告」「了解更多」都能命中', () => {
  const ids = SETTINGS_ITEMS.map((it) => it.id)
  assert.ok(ids.includes('learn-more'))
  assert.ok(ids.includes('report-issue'))
  try {
    setSetting(SETTINGS_SCHEMA.language, 'zh')
    assert.equal(searchSettings('报告', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS).itemVisible['report-issue'], true)
    assert.equal(searchSettings('report', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS).itemVisible['report-issue'], true)
    assert.equal(searchSettings('了解更多', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS).itemVisible['learn-more'], true)
    assert.equal(searchSettings('report', SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS).subsectionVisible['general-quick-actions'], true)
  } finally {
    resetSettingsStoreForTest()
  }
})
