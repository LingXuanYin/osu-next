// 33 段 B：选歌页（SongSelect、轮播面板、详情与排行榜、页脚浮层、右键菜单、确认框、星级范围滑块）的多语言端到端 spec。
//
//   node tools/local/e2e.mjs 33b 42134 --gpu tests/33b-i18n.spec.ts
//
// 期望值全部由本 spec 独立写出，不 import 产品的 `src/i18n`：
//   · en 的文案取官方 `osu.Game/Localisation/SongSelectStrings.cs`、`BeatmapCarouselFilterGroupingStrings.cs`、`LeaderboardStrings.cs` 的英文值；
//   · ja / ko 的断言只取本段自译文案里最醒目的几条（方向按钮、页脚按钮、匹配数），其余靠「没有中文残留」兜底；
//   · 「没有中文残留」：en 用段 A 的 helper（任何 CJK 字符都算残留，谱面元数据除外）；ja 读不到简体特有字、也读不到谚文，ko 读不到汉字与假名
//     （日文本来就用汉字，所以 ja 只能查「简体中文特有的字」，列表见 `SIMPLIFIED_ONLY`）。
//
// 拔线（先红后绿满足）：
//   · `SongSelect.svelte` 的 `SORT_OPTIONS` 标签改回写死中文 ⇒ B1 的 en / ja / ko 红；
//   · `LeaderboardPanel.svelte` 的总分改回 `toLocaleString()`（不带语言）⇒ B4 红；
//   · `GameplayLeaderboard.svelte` 的总分改回 `toLocaleString()`（不带语言）⇒ B4 的游玩内排行榜那条红。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { selectOption } from './helpers/dropdown'
import { toneWav } from './helpers/menu05b'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { expectNoCjkResidual, readVisibleText, switchLanguage } from './helpers/noCjkResidual33'
import { collectPageErrors } from './helpers/pageErrors'
import { clickAtRest, dismissNotifications, quiet, seedScoresFor, selectAtRest, type SeedScore } from './helpers/songSelect43v'
import { contextMenuOf, openRowMenu, pick } from './helpers/panelMenu293'

const ROMANISED_TITLE = 'Romanised Title 33b'
const UNICODE_TITLE = '日本語タイトル33b'
const ROMANISED_ARTIST = 'Romanised Artist 33b'
const UNICODE_ARTIST = 'アーティスト33b'
const CJK_SOURCE = 'ゲーム出典33b'
const CJK_TAG = '東方33b'
const METADATA = [UNICODE_TITLE, UNICODE_ARTIST, CJK_SOURCE, CJK_TAG]

/** 简体中文特有的字（日文用的是对应的新字体 / 旧字体，写出来就是还没迁完的中文）。 */
const SIMPLIFIED_ONLY = '这个们为无从对该级图页库导动频绩栏详态选设显标谱难记录删关开击请读码过还给说话让进运创换变现样价龙爱东车见长门问题线类网络终热计认证试验阅语项须预领颜馆鱼鸟齐'
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/
const HAN_OR_KANA = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/

const LANGUAGES = [
  { language: 'en', locale: 'en-US' },
  { language: 'ja', locale: 'ja-JP' },
  { language: 'ko', locale: 'ko-KR' },
] as const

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
Creator:33b-mapper
Version:${version}
Source:${CJK_SOURCE}
Tags:${CJK_TAG} alpha beta gamma delta epsilon zeta eta
BeatmapID:0
BeatmapSetID:33002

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

function oszFile(): { name: string; mimeType: string; buffer: Buffer } {
  const files: Record<string, Uint8Array> = {
    'audio.wav': toneWav(1),
    '01-Easy.osu': new TextEncoder().encode(osuText('Easy', 520)),
    '02-Hard.osu': new TextEncoder().encode(osuText('Hard', 220)),
  }
  return { name: '33b-fixture.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

async function importFixture(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles([oszFile()])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 120_000 })
  await expect(page.locator('.ss-row.active')).toHaveCount(1)
  await dismissNotifications(page)
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** 三条成绩，都挂在 Hard 上。 */
function scores(): SeedScore[] {
  const now = Date.now()
  return [
    { id: '33b-s1', totalScore: 1234567, accuracy: 0.9821, highestCombo: 24, rank: 4, mods: ['HD'], playedAt: now - 2 * HOUR },
    { id: '33b-s2', totalScore: 765432, accuracy: 0.9, highestCombo: 12, rank: 3, mods: [], playedAt: now - 3 * DAY },
    { id: '33b-s3', totalScore: 55555, accuracy: 0.75, highestCombo: 5, rank: 2, mods: ['DT'], playedAt: now - 40 * DAY },
  ]
}

/** 进选歌页、导入夹具、给 Hard 写三条成绩、刷新、选中 Hard。 */
async function openLibraryWithScores(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await importFixture(page)
  await seedScoresFor(page, 'Hard', scores())
  await reloadToSongSelect(page)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
  await dismissNotifications(page)
  await selectAtRest(page, 'Hard')
}

async function openRanking(page: Page): Promise<void> {
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3, { timeout: 30_000 })
  await quiet(page)
}

/** 页脚按钮是开关：已经开着再点一下就收起，所以开着就不点。 */
async function openOptions(page: Page): Promise<void> {
  if ((await page.getByTestId('footer-options').getAttribute('aria-expanded')) !== 'true') await page.getByTestId('footer-options').click()
  await expect(page.getByTestId('options-panel')).toHaveAttribute('data-motion', 'open')
}

/** Esc 收起页脚浮层；没有浮层开着时 Esc 是「返回」（回主菜单），所以只在开着时按（删除整份谱面集的确认会先收起浮层）。 */
async function closeFooterPanel(page: Page): Promise<void> {
  if ((await page.locator('.ss-footer-panel.is-open').count()) > 0) await page.keyboard.press('Escape')
  await expect(page.locator('.ss-footer-panel.is-open')).toHaveCount(0)
}

async function readText(page: Page, root?: Locator, exclude?: string): Promise<string> {
  return readVisibleText(page, root, exclude)
}

/** ja：不得有简体特有字与谚文；ko：不得有汉字、假名、全角字符。`en` 走段 A 的 `expectNoCjkResidual`。 */
async function expectNoResidual(page: Page, language: 'en' | 'ja' | 'ko', where: string, options: { root?: Locator; exclude?: string } = {}): Promise<void> {
  if (language === 'en') {
    await expectNoCjkResidual(page, { metadata: METADATA, root: options.root, exclude: options.exclude })
    return
  }
  const text = await readText(page, options.root, options.exclude)
  let stripped = text
  for (const name of [...METADATA, '简体中文', '日本語', '한국어']) stripped = stripped.split(name).join('')
  const lines = stripped.split('\n')
  const bad =
    language === 'ja'
      ? lines.filter((line) => HANGUL.test(line) || [...line].some((ch) => SIMPLIFIED_ONLY.includes(ch)))
      : lines.filter((line) => HAN_OR_KANA.test(line))
  expect(bad, `${language} 界面（${where}）里还有别的语言的文字`).toEqual([])
}

// ───────────────────────────────────────────────────────────────────────────────
// B1 en / ja / ko：选歌页各状态读不到中文
// ───────────────────────────────────────────────────────────────────────────────

for (const { language, locale } of LANGUAGES) {
  test.describe(`B1 ${language} 选歌页无中文残留`, () => {
    test.use({ locale })

    test('轮播、详情、排行榜、页脚浮层、右键菜单、确认框、筛选栏各状态', async ({ page }) => {
      test.setTimeout(420_000)
      const errors = collectPageErrors(page)
      await openLibraryWithScores(page)
      const check = (where: string, options: { root?: Locator; exclude?: string } = {}): Promise<void> => expectNoResidual(page, language, where, options)

      // 1. 轮播 + 详情楔形 + 筛选栏 + 页脚
      await check('选歌页主体')
      await expect(page.getByTestId('toolbar-settings')).toContainText(language === 'en' ? 'Settings' : language === 'ja' ? '設定' : '설정')
      if (language === 'en') {
        await expect(page.getByTestId('search-match-count')).toHaveText('2 matches')
        await expect(page.getByTestId('sort-direction')).toContainText('Ascending')
        await expect(page.getByTestId('footer-options')).toContainText('Options')
        await expect(page.getByTestId('random-label-random')).toHaveText('Random')
        await expect(page.getByTestId('details-tab')).toHaveText('Details')
        await expect(page.getByTestId('ranking-tab')).toHaveText('Ranking')
        await expect(page.getByTestId('object-stats')).toContainText('Circles')
      } else if (language === 'ja') {
        await expect(page.getByTestId('search-match-count')).toHaveText('2 件一致')
        await expect(page.getByTestId('sort-direction')).toContainText('昇順')
      } else {
        await expect(page.getByTestId('search-match-count')).toHaveText('2개 일치')
        await expect(page.getByTestId('sort-direction')).toContainText('오름차순')
      }

      // 2. 详情标签：元数据（来源可点、标签多于 6 个出「还有 N 个」）
      await expect(page.getByTestId('metadata-tags-more')).toBeVisible()
      await page.getByTestId('metadata-tags-more').click()
      await check('详情标签（标签展开）')

      // 3. 排行榜标签：卡片
      await openRanking(page)
      await check('排行榜标签')
      // 卡片悬停提示（`title`）与绝对日期：读 title 属性，不含 CJK 之外的别语言
      const cardTitles = await page.getByTestId('score-row').evaluateAll((els) => els.map((el) => el.getAttribute('title') ?? ''))
      for (const title of cardTitles) expect(title.length).toBeGreaterThan(0)
      if (language === 'en') for (const title of cardTitles) expect(title).toMatch(/^\d{1,2} [A-Z][a-z]+ \d{4} \d{1,2}:\d{2}/)

      // 4. 成绩卡右键菜单
      await clickAtRest(page, page.getByTestId('score-slot').first(), 'right')
      await expect(page.getByTestId('context-menu')).toBeVisible()
      await check('成绩右键菜单')
      if (language === 'en') await expect(page.getByTestId('context-menu')).toContainText('Use these mods')
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('context-menu')).toHaveCount(0)

      // 5. 删除成绩确认框（成绩菜单 → 删除）
      await clickAtRest(page, page.getByTestId('score-slot').nth(1), 'right')
      await page.getByTestId('context-menu-item-delete').click()
      await expect(page.getByTestId('confirm-dialog-confirm')).toBeVisible()
      await check('删除成绩确认框')
      if (language === 'en') await expect(page.locator('.cd-overlay')).toContainText('Delete this score?')
      await page.getByTestId('confirm-dialog-cancel').click()
      await expect(page.getByTestId('confirm-dialog-confirm')).toHaveCount(0)

      // 6. 轮播面板右键菜单：集合面板、难度面板
      await page.getByTestId('details-tab').click()
      await clickAtRest(page, page.getByTestId('beatmap-set').first(), 'right')
      await expect(page.getByTestId('context-menu')).toBeVisible()
      await check('集合面板右键菜单')
      await page.keyboard.press('Escape')
      await clickAtRest(page, page.getByTestId('beatmap-row').first(), 'right')
      await expect(page.getByTestId('context-menu')).toBeVisible()
      await check('难度面板右键菜单')
      if (language === 'en') await expect(page.getByTestId('context-menu')).toContainText('Clear all local scores')
      await page.keyboard.press('Escape')

      // 7. 页脚 Options 浮层 + 两个确认框
      await openOptions(page)
      await check('Options 浮层')
      if (language === 'en') {
        await expect(page.getByTestId('options-label-general')).toContainText('General')
        await expect(page.getByTestId('options-label-set')).toContainText('For all difficulties')
        await expect(page.getByTestId('options-label-difficulty')).toContainText('For selected difficulty')
        await expect(page.getByTestId('options-played')).toContainText('Mark as played')
      }
      await page.getByTestId('options-clear-scores').click()
      await expect(page.getByTestId('confirm-dialog-confirm')).toBeVisible()
      await check('清空本地成绩确认框')
      await page.getByTestId('confirm-dialog-cancel').click()
      await expect(page.getByTestId('confirm-dialog-confirm')).toHaveCount(0)
      await openOptions(page)
      await page.getByTestId('options-delete-set').click()
      await expect(page.getByTestId('confirm-dialog-confirm')).toBeVisible()
      await check('删除整份谱面集确认框')
      await page.getByTestId('confirm-dialog-cancel').click()
      await expect(page.getByTestId('confirm-dialog-confirm')).toHaveCount(0)
      await closeFooterPanel(page)

      // 8. 页脚 Mods 浮层（mod 卡片、预设列、定制区是段 C 的，排除；本段的是标题、关闭、热键风格、搜索框、全部取消、Ranked 与属性）
      await page.getByTestId('footer-mods').click()
      await expect(page.getByTestId('mods-overlay')).toHaveAttribute('data-motion', 'open')
      await check('Mods 浮层', { exclude: '[data-testid="mod-chips-scroll"], [data-testid="mod-preset-column"], [data-testid="mod-customisation"]' })
      await page.getByTestId('mod-chip-hd').click()
      if (language === 'en') await expect(page.getByTestId('mod-ranking-text')).toHaveText('Ranked')
      else await expect(page.getByTestId('mod-ranking-text')).toBeVisible()
      await check('Mods 浮层（选了 HD）', { exclude: '[data-testid="mod-chips-scroll"], [data-testid="mod-preset-column"], [data-testid="mod-customisation"]' })
      await closeFooterPanel(page)

      // 9. 难度面板右键菜单（收藏、标记、隐藏都在这里）：打开 Easy 的菜单查一遍文字，再点「收藏」——第 10 步的「收藏」分组要有一行收藏的才有分组标题。
      await openRowMenu(page, 'Easy')
      await check('难度面板菜单', { root: contextMenuOf(page) })
      if (language === 'en') await expect(page.getByTestId('context-menu-item-favourite')).toHaveText('Add to favourites')
      await pick(page, 'favourite')

      // 10. 排序下拉、分组（最近游玩、收藏、艺术家）
      const sort = page.getByTestId('sort-select')
      await sort.click()
      await check('排序下拉展开')
      await page.keyboard.press('Escape')
      for (const group of ['lastPlayed', 'favourites', 'artist']) {
        await selectOption(page.getByTestId('group-select'), group)
        await expect(page.getByTestId('group-header').first()).toBeVisible()
        await check(`分组 ${group}`)
        if (group === 'lastPlayed' && language === 'en') await expect(page.getByTestId('group-header-title').first()).toHaveText('Never')
      }
      await selectOption(page.getByTestId('group-select'), 'none')

      // 11. 没有匹配的搜索
      await page.getByTestId('search-input').fill('zzzz-no-such-beatmap-33b')
      await expect(page.getByTestId('no-search-results')).toBeVisible()
      await check('没有匹配')
      if (language === 'en') await expect(page.getByTestId('no-search-results')).toHaveText('No beatmaps match your filter criteria!')
      await page.getByTestId('search-input').fill('')

      expect(errors).toEqual([])
    })
  })
}

// ───────────────────────────────────────────────────────────────────────────────
// B2 切换语言：已缓存的文字（物件统计、分组标题、选项表、匹配数）跟着变，不等刷新
// ───────────────────────────────────────────────────────────────────────────────

test.describe('B2 切语言后选歌页即时更新', () => {
  test.use({ locale: 'zh-CN' })

  test('zh → en → ja：物件统计、匹配数、方向钮、分组标题、下拉选项都换', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await openLibraryWithScores(page)
    await expect(page.getByTestId('object-stats')).toContainText('圆圈')
    await expect(page.getByTestId('search-match-count')).toHaveText('2 个匹配')
    await selectOption(page.getByTestId('group-select'), 'lastPlayed')
    await expect(page.getByTestId('group-header-title').first()).toHaveText('从未游玩')

    await switchLanguage(page, 'en')
    await expect(page.getByTestId('object-stats')).toContainText('Circles')
    await expect(page.getByTestId('search-match-count')).toHaveText('2 matches')
    await expect(page.getByTestId('sort-direction')).toContainText('Ascending')
    await expect(page.getByTestId('group-header-title').first()).toHaveText('Never')
    // 面板的键里带着分组标题的文字，换语言后整排面板换键：旧面板（`data-panel-expiring`，`SongSelect.svelte` 的 `panelOut`）还要 200 ms 退场，
    // 退场期间它们仍在 DOM 里、仍是旧语言（远端 ×10 实测约 4/10 的读数点正好落在这段里）。等它们退完再读整页文字，判据不变。
    await expect(page.locator('[data-panel-expiring]')).toHaveCount(0)
    await expectNoCjkResidual(page, { metadata: METADATA })

    await switchLanguage(page, 'ja')
    await expect(page.getByTestId('search-match-count')).toHaveText('2 件一致')
    await expect(page.getByTestId('sort-direction')).toContainText('昇順')
    await expect(page.getByTestId('object-stats')).not.toContainText('Circles')
    await expect(page.getByTestId('group-header-title').first()).not.toHaveText('Never')
    await selectOption(page.getByTestId('group-select'), 'none')
    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// B5 空库提示（段 E 交来的范围外发现）：「点页脚「选项」里的「导入 .osz」……」整句跟界面语言走，两个名字是页脚 / 菜单上同一批词
// ───────────────────────────────────────────────────────────────────────────────

const EMPTY_HINT = {
  en: ['No beatmaps imported yet.', 'In the footer, open “Options” and choose “Import .osz” to pick beatmaps.'],
  ja: ['譜面がまだインポートされていません。', 'フッターの「オプション」から「.osz をインポート」で譜面を選んでください。'],
  ko: ['아직 가져온 비트맵이 없습니다.', '푸터의 "옵션"에서 ".osz 가져오기"로 비트맵을 고르세요.'],
} as const

for (const { language, locale } of LANGUAGES) {
  test.describe(`B5 ${language} 空库提示`, () => {
    test.use({ locale })

    test('空列表的两句提示是本语言，提示里的两个名字与页脚、Options 菜单上的一致', async ({ page }) => {
      test.setTimeout(240_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      const empty = page.getByTestId('empty-library')
      await expect(empty).toBeVisible()
      const [title, hint] = EMPTY_HINT[language]
      await expect(empty).toContainText(title)
      await expect(empty).toContainText(hint)
      await expectNoResidual(page, language, '空库')
      expect(errors).toEqual([])
    })
  })
}

// ───────────────────────────────────────────────────────────────────────────────
// B4 总分千分位跟界面语言走，不跟系统区域（浏览器区域 de-DE 的 `toLocaleString()` 是 1.234.567；界面语言 en 是 1,234,567）
// ───────────────────────────────────────────────────────────────────────────────

test.describe('B4 数字格式跟界面语言', () => {
  test.use({ locale: 'de-DE' })

  test('排行榜总分与删除确认里的总分：1,234,567', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await openLibraryWithScores(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await openRanking(page)
    await expect(page.getByTestId('score-total').first()).toHaveText('1,234,567')
    await clickAtRest(page, page.getByTestId('score-slot').first(), 'right')
    await page.getByTestId('context-menu-item-delete').click()
    await expect(page.locator('.cd-overlay')).toContainText('1,234,567')
    await expect(page.locator('.cd-overlay')).not.toContainText('1.234.567')
    await page.getByTestId('confirm-dialog-cancel').click()
    expect(errors).toEqual([])
  })

  test('游玩内排行榜（GameplayLeaderboard）的总分：1,234,567', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await openLibraryWithScores(page)
    await page.locator('.ss-row.active').getByTestId('start-difficulty').click()
    // 先认出这一行（不管千分位写成逗号还是句点），再断言写法跟界面语言（en）走。
    const score = page.getByTestId('gameplay-leaderboard-score').filter({ hasText: /^1[.,]234[.,]567$/ })
    await expect(score, '游玩内排行榜里有那条 1234567 分的历史成绩').toHaveCount(1, { timeout: 60_000 })
    await expect(score, '千分位是界面语言 en 的写法，不是浏览器区域 de-DE 的').toHaveText('1,234,567')
    expect(errors).toEqual([])
  })
})
