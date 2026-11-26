// 33 段 A：多语言基建的端到端 spec——语言切换、元数据开关、24 小时制默认值、英文界面无 CJK 残留（本段迁移的壳层）。
//
//   node tools/local/e2e.mjs 33a 42133 --gpu tests/33a-i18n.spec.ts
//
// 期望值全部由本 spec 独立写出，不 import 产品的 `src/i18n`：
//   · 文案取自四语言的译文表原文（逐字，shell.ts / generalSettings.ts 里的值），
//   · 24 小时制的期望是各区域在 .NET 里的 `ShortTimePattern` 是否含 `tt`（官方 `OsuConfigManager.cs:138` 的判据）：en-US `h:mm tt`、ko-KR `tt h:mm`、zh-TW `tt h:mm` 含；
//     ja-JP `H:mm`、de-DE `HH:mm` 不含。
//
// 拔线（先红后绿满足）：
//   · `SettingsScreen.svelte` 的 `toggleShowUnicode` 里 `setSetting` 删掉 ⇒ A2 勾上开关后列表仍是罗马化标题，红；
//   · `SongSelect.svelte` 的 `set-title` 改回直接渲染 `meta.title`（不经 `metadataText`）⇒ A2 开关打开后读到的仍是罗马化，红；
//   · `src/main.ts` 的 `bindDocumentLanguage` 删掉 ⇒ A1 的 `<html lang>` 断言红；
//   · `schema.ts` 的 `prefer24HourTime` 缺省改成写死 `true` ⇒ A3 的 en-US / ko-KR / zh-TW 红。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { dropdownValue, selectOption } from './helpers/dropdown'
import { toneWav } from './helpers/menu05b'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { cjkResidualLines, expectNoCjkResidual, readVisibleText, switchLanguage } from './helpers/noCjkResidual33'
import { collectPageErrors } from './helpers/pageErrors'

/** `bindPersistence` 的写回有 100 ms 防抖，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释），刷新前须等落盘。 */
const PERSIST_WAIT_MS = 600

const ROMANISED_TITLE = 'Romanised Title 33a'
const UNICODE_TITLE = '日本語タイトル33a'
const ROMANISED_ARTIST = 'Romanised Artist 33a'
const UNICODE_ARTIST = 'アーティスト33a'

function osuText(version: string, spacing: number): string {
  const objects: string[] = []
  for (let i = 0; i < 24; i++) objects.push(`${100 + (i % 5) * 40},192,${1000 + i * spacing},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: 0

[Metadata]
Title:${ROMANISED_TITLE}
TitleUnicode:${UNICODE_TITLE}
Artist:${ROMANISED_ARTIST}
ArtistUnicode:${UNICODE_ARTIST}
Creator:33a-agent
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:33001

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,600,4,2,0,50,1,0

[HitObjects]
${objects.join('\n')}
`
}

/** 两个难度：集合面板（`set-title`）而不是单难度的独立行。 */
function oszFile(): { name: string; mimeType: string; buffer: Buffer } {
  const files: Record<string, Uint8Array> = {
    'audio.wav': toneWav(1),
    '01-Easy.osu': new TextEncoder().encode(osuText('Easy', 520)),
    '02-Hard.osu': new TextEncoder().encode(osuText('Hard', 220)),
  }
  return { name: '33a-unicode.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

async function importFixture(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles([oszFile()])
  await expect(page.getByTestId('set-title')).toHaveCount(1, { timeout: 120_000 })
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-language-select')).toBeVisible()
}

// ───────────────────────────────────────────────────────────────────────────────
// A1 语言：切换即时生效（不刷新）、写进 `<html lang>`、刷新后保持
// ───────────────────────────────────────────────────────────────────────────────

test.describe('A1 语言切换', () => {
  test.use({ locale: 'zh-CN' })

  test('下拉里切语言：工具栏文字与 html lang 当场变，刷新后保持', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    // 浏览器语言 zh-CN ⇒ 缺省 zh（`zh-*` 一律取 zh），html lang 写 zh-CN。
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.getByTestId('toolbar-settings')).toHaveText('设置')

    await openSettings(page)
    const trigger = page.getByTestId('settings-language-select')
    expect(await dropdownValue(trigger)).toBe('zh')
    // 语言小节三项的顺序：语言下拉、优先原始语言元数据、24 小时制（官方 `LanguageSettings.cs:24-40`）。
    const subsection = page.getByTestId('settings-subsection-general-language')
    await expect(subsection.locator('h3')).toHaveText('语言')
    const order = await subsection.locator('[data-testid="settings-language-select"], [data-testid="settings-show-unicode-toggle"], [data-testid="settings-prefer-24-hour-toggle"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
    expect(order).toEqual(['settings-language-select', 'settings-show-unicode-toggle', 'settings-prefer-24-hour-toggle'])

    await selectOption(trigger, 'en')
    await expect(page.getByTestId('toolbar-settings')).toHaveText('Settings')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(subsection.locator('h3')).toHaveText('Language')
    await expect(page.getByTestId('settings-nav-general')).toHaveText('General')

    await selectOption(trigger, 'ja')
    await expect(page.getByTestId('toolbar-settings')).toHaveText('設定')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja')

    await selectOption(trigger, 'ko')
    await expect(page.getByTestId('toolbar-settings')).toHaveText('설정')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko')

    await page.waitForTimeout(PERSIST_WAIT_MS)
    await reloadToSongSelect(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
    await expect(page.getByTestId('toolbar-settings')).toHaveText('설정')
    await openSettings(page)
    expect(await dropdownValue(page.getByTestId('settings-language-select'))).toBe('ko')

    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// A2 优先显示原始语言元数据：开关两个状态下，选歌页列表（真实入口：导入带 TitleUnicode 的谱面）读到的标题不同
// ───────────────────────────────────────────────────────────────────────────────

test.describe('A2 元数据开关', () => {
  test.use({ locale: 'zh-CN' })

  test('关：罗马化标题 / 艺术家；开：Unicode 标题 / 艺术家；刷新后保持', async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page)

    // 缺省关（官方 `ShowUnicode` 默认 false，`FrameworkConfigManager.cs:45`）。
    await expect(page.getByTestId('set-title')).toHaveText(ROMANISED_TITLE)
    await expect(page.getByTestId('set-artist')).toHaveText(ROMANISED_ARTIST)
    await expect(page.getByTestId('selected-title')).toHaveText(ROMANISED_TITLE)
    await expect(page.getByTestId('selected-artist')).toHaveText(ROMANISED_ARTIST)

    await openSettings(page)
    const toggle = page.getByTestId('settings-show-unicode-toggle')
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await expect(page.getByTestId('set-title')).toHaveText(UNICODE_TITLE)
    await expect(page.getByTestId('set-artist')).toHaveText(UNICODE_ARTIST)
    await expect(page.getByTestId('selected-title')).toHaveText(UNICODE_TITLE)
    await expect(page.getByTestId('selected-artist')).toHaveText(UNICODE_ARTIST)

    await page.waitForTimeout(PERSIST_WAIT_MS)
    await reloadToSongSelect(page)
    await expect(page.getByTestId('set-title')).toHaveText(UNICODE_TITLE, { timeout: 60_000 })
    await openSettings(page)
    await expect(page.getByTestId('settings-show-unicode-toggle')).toBeChecked()

    await page.getByTestId('settings-show-unicode-toggle').uncheck()
    await expect(page.getByTestId('set-title')).toHaveText(ROMANISED_TITLE)
    await expect(page.getByTestId('selected-artist')).toHaveText(ROMANISED_ARTIST)

    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// A3 语言初值与 24 小时制初值：都由浏览器区域推断（navigator.languages / Intl 的 dayPeriod），同一张表读两个初值
// ───────────────────────────────────────────────────────────────────────────────

const LOCALE_DEFAULTS = [
  { locale: 'en-US', language: 'en', htmlLang: 'en', prefer24: false }, // h:mm tt
  { locale: 'de-DE', language: 'en', htmlLang: 'en', prefer24: true }, // 不在四语言内 ⇒ en；HH:mm
  { locale: 'zh-TW', language: 'zh', htmlLang: 'zh-CN', prefer24: false }, // `zh-*` 一律 zh（不做繁体，Q29）；tt h:mm
  { locale: 'ja-JP', language: 'ja', htmlLang: 'ja', prefer24: true }, // H:mm
  { locale: 'ko-KR', language: 'ko', htmlLang: 'ko', prefer24: false }, // tt h:mm
] as const

for (const row of LOCALE_DEFAULTS) {
  test.describe(`A3 区域初值 ${row.locale}`, () => {
    test.use({ locale: row.locale })

    test(`语言 ${row.language}，24 小时制 ${row.prefer24 ? '勾上' : '不勾'}`, async ({ page }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await expect(page.locator('html')).toHaveAttribute('lang', row.htmlLang)
      await openSettings(page)
      expect(await dropdownValue(page.getByTestId('settings-language-select'))).toBe(row.language)
      const prefer24 = page.getByTestId('settings-prefer-24-hour-toggle')
      if (row.prefer24) await expect(prefer24).toBeChecked()
      else await expect(prefer24).not.toBeChecked()
      expect(errors).toEqual([])
    })
  })
}

// ───────────────────────────────────────────────────────────────────────────────
// A4 英文界面无 CJK 残留（本段迁移的壳层：工具栏、点唱机浮层、语言小节）+ helper 自检
// ───────────────────────────────────────────────────────────────────────────────

test('A4 helper 自检：纯函数能报出 CJK、能去掉谱面元数据与语言本语名', () => {
  expect(cjkResidualLines('Settings\n设置\nかな\n한국어 text\nFull－width')).toEqual(['设置', 'かな', 'Full－width'])
  expect(cjkResidualLines(`Now Playing\n${UNICODE_TITLE}`, [UNICODE_TITLE])).toEqual([])
  expect(cjkResidualLines('简体中文\n日本語\nEnglish')).toEqual([])
  expect(cjkResidualLines('Loading…\nA · B — C')).toEqual([])
})

test.describe('A4 中文界面下 helper 读得到残留', () => {
  test.use({ locale: 'zh-CN' })

  test('zh 的工具栏被报告为有 CJK（helper 不是空转）', async ({ page }) => {
    test.setTimeout(90_000)
    await gotoSongSelect(page)
    const text = await readVisibleText(page, page.getByTestId('toolbar'))
    expect(cjkResidualLines(text).length).toBeGreaterThan(0)
  })
})

test.describe('A4 英文界面', () => {
  test.use({ locale: 'en-US' })

  test('工具栏、点唱机浮层（空与有曲）、语言小节没有 CJK 残留，英文原文就在', async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    const toolbar = page.getByTestId('toolbar')
    await expect(toolbar).toContainText('Settings')
    await expect(toolbar).toContainText('Home')
    await expect(toolbar).toContainText('Now Playing')
    await expectNoCjkResidual(page, { root: toolbar })

    // 点唱机空状态（官方 `NowPlayingOverlay.cs:121`）。
    await page.getByTestId('toolbar-jukebox-toggle').click()
    const jukebox = page.getByTestId('jukebox-popover')
    await expect(jukebox).toContainText('Nothing to play')
    await expectNoCjkResidual(page, { root: jukebox })
    await page.getByTestId('toolbar-jukebox-toggle').click()

    // 导入带 CJK 元数据的谱面：谱面元数据不算残留，界面文案仍不得有 CJK。
    await importFixture(page)
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(jukebox).toBeVisible()
    await expectNoCjkResidual(page, { root: jukebox, metadata: [UNICODE_TITLE, UNICODE_ARTIST] })
    await page.getByTestId('toolbar-jukebox-toggle').click()

    // 语言小节：下拉当前值显示 English；打开的菜单里各语言本语名不算残留。
    await switchLanguage(page, 'en')
    await openSettings(page)
    const subsection = page.getByTestId('settings-subsection-general-language')
    await expect(subsection).toContainText('Prefer metadata in original language')
    await expect(subsection).toContainText('Prefer 24-hour time display')
    // 每项右缘的「恢复默认」按钮（`RevertToDefaultButton.svelte`）33 段 C 起已迁移，不再排除。
    await expectNoCjkResidual(page, { root: subsection })
    await expectNoCjkResidual(page, { root: page.getByTestId('settings-nav-general') })

    expect(errors).toEqual([])
  })
})
