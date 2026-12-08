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
  isOfficialDeployment,
  isOfficialHost,
} from './projectLinks.ts'
import { SETTINGS_ITEMS, SETTINGS_SECTIONS, SETTINGS_SUBSECTIONS, searchSettings } from './settingsSearch.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

test('规范地址逐字是 LICENSE 归属块里的原文（含 https:// 与尾斜杠的有无）', () => {
  assert.equal(SITE_URL, 'https://osu-next.anti-entropy.link/')
  assert.equal(PROJECT_URL, 'https://github.com/LingXuanYin/osu-next')
  assert.equal(UPSTREAM_OSU_REPO_URL, 'https://github.com/ppy/osu')
  assert.equal(OSU_WEBSITE_URL, 'https://osu.ppy.sh/')
  assert.equal(OSUROAM_REPO_URL, 'https://github.com/lEttEr93/OsuRoam')
  assert.equal(ISSUES_URL, 'https://github.com/LingXuanYin/osu-next/issues')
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
    'osu-next.anti-entropy.link',
    'osu-next-preview.anti-entropy.link',
    'suwebo.anti-entropy.link',
    'suwebo-preview.anti-entropy.link',
    'lingxuanyin.github.io',
    '1579019115509715057.discordsays.com',
    'localhost',
    '127.0.0.1',
    '[::1]',
  ])
  for (const host of OFFICIAL_HOSTS) assert.equal(isOfficialHost(host), true, host)
})

test('大小写不敏感，末尾一个 . 的 FQDN 写法也算', () => {
  assert.equal(isOfficialHost('OSU-NEXT.Anti-Entropy.LINK'), true)
  assert.equal(isOfficialHost('SUWEBO.Anti-Entropy.LINK'), true)
  assert.equal(isOfficialHost('LingXuanYin.github.io'), true)
  assert.equal(isOfficialHost('osu-next.anti-entropy.link.'), true)
  assert.equal(isOfficialHost('suwebo.anti-entropy.link.'), true)
  assert.equal(isOfficialHost('LOCALHOST.'), true)
})

test('子域、相似域名、前后缀、空串都不算官方', () => {
  for (const host of [
    '',
    '.',
    'evil.osu-next.anti-entropy.link',
    'www.osu-next.anti-entropy.link',
    'xosu-next.anti-entropy.link',
    'osu-next.anti-entropy.link.evil.example',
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

const dep = (hostname: string, pathname = '/', referrer = '', ancestorOrigins: string[] = []) => ({ hostname, pathname, referrer, ancestorOrigins })
const COHUB = '/w/a482a836-67cc-4139-ac0b-c2affbd3d3f0/suwebo/'
const NETA = '/w/4fc21a42-07f8-4ebf-b472-7707fd21929f/suwebo/'

test('官方部署：官方主机名照旧；works.cohub.live 只认两个官方作品路径', () => {
  assert.equal(isOfficialDeployment(dep('osu-next.anti-entropy.link')), true)
  assert.equal(isOfficialDeployment(dep('osu-next-preview.anti-entropy.link')), true)
  assert.equal(isOfficialDeployment(dep('suwebo.anti-entropy.link')), true) // 旧域名：301 跳转生效前后都不能被判成第三方
  assert.equal(isOfficialDeployment(dep('lingxuanyin.github.io', '/osu-next/')), true)
  assert.equal(isOfficialDeployment(dep('works.cohub.live', COHUB + 'index.html')), true)
  assert.equal(isOfficialDeployment(dep('works.cohub.live', NETA)), true)
  assert.equal(isOfficialDeployment(dep('works.cohub.live', NETA.slice(0, -1))), true)
  assert.equal(isOfficialDeployment(dep('Works.Cohub.Live.', COHUB)), true)
  for (const path of ['/', '/w/someone-else/suwebo/', '/w/a482a836-67cc-4139-ac0b-c2affbd3d3f0/other/', '/x' + COHUB, COHUB.toUpperCase()]) {
    assert.equal(isOfficialDeployment(dep('works.cohub.live', path)), false, path)
  }
  assert.equal(isOfficialDeployment(dep('evil.example', COHUB)), false)
})

test('官方部署：*.itch.zone 只在被官方 itch 页面嵌入时算（referrer 或 ancestorOrigins）', () => {
  assert.equal(isOfficialDeployment(dep('html-classic.itch.zone', '/html/1/index.html', 'https://deltasalem.itch.io/suwebo')), true)
  assert.equal(isOfficialDeployment(dep('html-classic.itch.zone', '/html/1/index.html', 'https://deltasalem.itch.io/')), true)
  assert.equal(isOfficialDeployment(dep('html.itch.zone', '/', '', ['https://deltasalem.itch.io'])), true)
  for (const ref of ['', 'https://pirate.itch.io/suwebo', 'https://deltasalem.itch.io.evil.example/', 'http://deltasalem.itch.io/', 'not a url']) {
    assert.equal(isOfficialDeployment(dep('html-classic.itch.zone', '/html/1/index.html', ref)), false, ref)
  }
  // 官方页面的来源只放行 itch.zone 上的 iframe，不放行任意主机。
  assert.equal(isOfficialDeployment(dep('evil.example', '/', 'https://deltasalem.itch.io/suwebo')), false)
  assert.equal(isOfficialDeployment(dep('itch.zone.evil.example', '/', 'https://deltasalem.itch.io/suwebo')), false)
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
