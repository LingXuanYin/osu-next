// 33 段 D：游玩链与其余界面的多语言端到端 spec——主菜单、导入通知、游玩前过渡屏、游玩屏（HUD、暂停层、恢复门）、失败层、回放观看（横幅、设置面板、失败指示器）、结算页、
// 设置页里的皮肤列表（内置与「随机」的显示名）。读实际页面，不读模块。
//
//   node tools/local/e2e.mjs 33d 42136 --gpu tests/33d-i18n.spec.ts
//
// 判据：
//   · en：段 A 的 helper `readVisibleText` / `cjkResidualLines`（页面可见文字里一个 CJK 字符都不许有）+ 各屏的英文原文就在；
//   · ja / ko：页面里不许出现任何一条「与本语言译文不同的 zh 译文」（`chineseLeaks`），+ 各屏的本语言译文就在。
//     zh 译文表取自产品的 `src/i18n/locales/zh/`（它就是迁移前界面上的中文）；各语言「就在」的期望值由本 spec 独立写出，不 import 产品的译文。
//
// 拔线（先红后绿满足）：
//   · `GameplayMenu.svelte` 的 `重试次数` 一行改回写死中文 ⇒ 暂停层那一步红（en：CJK 残留；ja / ko：zh 漏出）；
//   · `Results.svelte` 的底栏「返回选歌」改回写死中文 ⇒ 结算页那一步红；
//   · `WatchBanner.svelte` 改回写死中文整句 ⇒ 回放那一步红；
//   · `skinLibrary.ts` 的 `listSkins` 里内置项的名字改回写死中文 ⇒ 皮肤列表那一步红；
//   · `LoaderSettingsGroup.svelte` 的折叠钮 aria-label 改回写死中文 ⇒ 过渡屏那一步红。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { dropdownLabels, dropdownValue, selectOption } from './helpers/dropdown'
import { failerOsz, silentWav } from './helpers/failFixtures'
import { advanceLoaderClock, advanceToAssembled, advanceToRelease, installFocusStub, installLoaderClock, loaderRoot, openLibraryWith, startFromSelect } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { gotoSongSelect } from './helpers/navigation'
import { cjkResidualLines, readVisibleText } from './helpers/noCjkResidual33'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { clickEmptySpotOnce } from './helpers/saveFailed21b'
import zhGameplay from '../src/i18n/locales/zh/gameplay.ts'
import zhLoader from '../src/i18n/locales/zh/loader.ts'
import zhMenu from '../src/i18n/locales/zh/menu.ts'
import zhModes from '../src/i18n/locales/zh/modes.ts'
import zhReplay from '../src/i18n/locales/zh/replay.ts'
import zhResults from '../src/i18n/locales/zh/results.ts'
import zhStorage from '../src/i18n/locales/zh/storage.ts'
import jaGameplay from '../src/i18n/locales/ja/gameplay.ts'
import jaLoader from '../src/i18n/locales/ja/loader.ts'
import jaMenu from '../src/i18n/locales/ja/menu.ts'
import jaModes from '../src/i18n/locales/ja/modes.ts'
import jaReplay from '../src/i18n/locales/ja/replay.ts'
import jaResults from '../src/i18n/locales/ja/results.ts'
import jaStorage from '../src/i18n/locales/ja/storage.ts'
import koGameplay from '../src/i18n/locales/ko/gameplay.ts'
import koLoader from '../src/i18n/locales/ko/loader.ts'
import koMenu from '../src/i18n/locales/ko/menu.ts'
import koModes from '../src/i18n/locales/ko/modes.ts'
import koReplay from '../src/i18n/locales/ko/replay.ts'
import koResults from '../src/i18n/locales/ko/results.ts'
import koStorage from '../src/i18n/locales/ko/storage.ts'

type Lang = 'en' | 'ja' | 'ko'
const LANGS: readonly Lang[] = ['en', 'ja', 'ko']
const LOCALE: Record<Lang, string> = { en: 'en-US', ja: 'ja-JP', ko: 'ko-KR' }

const ZH: Readonly<Record<string, string>> = { ...zhGameplay, ...zhLoader, ...zhMenu, ...zhModes, ...zhReplay, ...zhResults, ...zhStorage }
const OTHER: Record<'ja' | 'ko', Readonly<Record<string, string>>> = {
  ja: { ...jaGameplay, ...jaLoader, ...jaMenu, ...jaModes, ...jaReplay, ...jaResults, ...jaStorage },
  ko: { ...koGameplay, ...koLoader, ...koMenu, ...koModes, ...koReplay, ...koResults, ...koStorage },
}

/** 含汉字（简体中文译文里一定有）的固定片段：把 `{占位符}` 切掉，留下的每一段去掉首尾空白，长度 ≥ 2 且含汉字才算。 */
function zhFragments(text: string): string[] {
  return text
    .split(/\{\w+\}/)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length >= 2 && /[一-鿿]/.test(piece))
}

/** 页面文字里出现的 zh 译文（本语言的译文与 zh 同形的条目不算：日文的汉字词可能碰巧相同）。 */
function chineseLeaks(text: string, lang: 'ja' | 'ko'): string[] {
  const leaks: string[] = []
  for (const [key, zh] of Object.entries(ZH)) {
    if (OTHER[lang][key] === zh) continue
    for (const fragment of zhFragments(zh)) if (text.includes(fragment)) leaks.push(`${key}: ${fragment}`)
  }
  return leaks
}

/** 这一块可见文字里没有中文残留（en 不许有任何 CJK，ja / ko 不许有 zh 译文），并且各语言的期望文字都在。 */
async function expectLocalised(page: Page, lang: Lang, root: Locator, expected: Readonly<Record<Lang, readonly string[]>>): Promise<void> {
  await expect(root).toBeVisible()
  const text = await readVisibleText(page, root)
  if (lang === 'en') expect(cjkResidualLines(text), '英文界面里还有 CJK 文字').toEqual([])
  else expect(chineseLeaks(text, lang), `${lang} 界面里出现了 zh 译文`).toEqual([])
  // 大小写不论：结算页的统计表头由 CSS 转成全大写（官方 `StatisticDisplay` 的表头也是大写）。
  for (const content of expected[lang]) await expect(root, `${lang} 界面里应有「${content}」`).toContainText(content, { ignoreCase: true })
}

// ---- 夹具：全部 ASCII，ppy 自造风格的合成谱面 ----

function osuText(opts: { title: string; setId: number; hp: number; epilepsy: boolean; objects: readonly number[] }): string {
  const circles = opts.objects.map((time, i) => `256,192,${time},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
EpilepsyWarning: ${opts.epilepsy ? 1 : 0}

[Metadata]
Title:${opts.title}
TitleUnicode:${opts.title}
Artist:33d-agent
ArtistUnicode:33d-agent
Creator:33d-mapper
Version:33d
Source:33d Source
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:${opts.hp}
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,600,4,2,0,50,1,0

[HitObjects]
${circles}
`
}

/** 不会失败、不用按键：三个圆（HP 0），走完进结算页；带癫痫提示与来源，过渡屏三种内容都有。 */
function passerOsz(setId: number): { name: string; mimeType: string; buffer: Buffer } {
  const osu = osuText({ title: '33d Passer', setId, hp: 0, epilepsy: true, objects: [1000, 1400, 1800] })
  const zipped = zipSync({ '33d-passer.osu': new TextEncoder().encode(osu), 'audio.wav': silentWav(6) })
  return { name: `33d-passer-${setId}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

// ---- 各屏的期望文字（本 spec 独立写出，各语言自己的译文）----

/** 318：主菜单 logo 的读屏名（`menu-logo` 的可访问名称）。各语言本 spec 独立写出；品牌已换成 su!webo（347）。 */
const LOGO_NAME: Readonly<Record<Lang, string>> = {
  en: 'su!webo logo, click to expand or collapse the menu',
  ja: 'su!webo ロゴ。クリックでメニューを開閉します',
  ko: 'su!webo 로고, 클릭하면 메뉴를 펼치거나 접습니다',
}

const EXPECT = {
  menu: {
    en: ['Settings', 'Play'],
    ja: ['設定', 'プレイ'],
    ko: ['설정', '플레이'],
  },
  tip: {
    en: ['A tip for you:'],
    ja: ['ヒント：'],
    ko: ['팁:'],
  },
  loader: {
    en: ['This beatmap contains scenes with rapidly flashing colours', 'Please take caution if you are affected by epilepsy.', 'Visual Settings', 'Audio Settings', 'Input Settings', 'Disable mouse buttons during gameplay', 'Source', 'Mapper'],
    ja: ['この譜面には激しく点滅する映像が含まれています', '映像設定', '音声設定', '入力設定', 'プレイ中はマウスボタンを無効にする', 'ソース', '譜面作者'],
    ko: ['이 비트맵에는 빠르게 깜빡이는 장면이 포함되어 있습니다', '화면 설정', '오디오 설정', '입력 설정', '플레이 중 마우스 버튼 비활성화', '출처', '맵퍼'],
  },
  pause: {
    en: ['Paused', 'Continue', 'Retry', 'Quit', 'Retry count:', 'Song progress:', 'Accuracy'],
    ja: ['一時停止中', '再開', 'リトライ', '終了', 'リトライ回数:', '曲の進行:', '精度'],
    ko: ['일시 정지됨', '계속', '다시 시도', '나가기', '재시도 횟수:', '곡 진행도:', '정확도'],
  },
  resume: {
    en: ['Click the orange cursor to resume'],
    ja: ['オレンジ色のカーソルをクリックして再開'],
    ko: ['주황색 커서를 클릭해 계속하세요'],
  },
  fail: {
    en: ['Failed', 'Retry', 'Quit'],
    ja: ['失敗', 'リトライ', '終了'],
    ko: ['실패', '다시 시도', '나가기'],
  },
  // 保存钮是只有图标的钮：文字只在 aria-label / title 里，保存前后各一句。
  saveButton: {
    en: ['Save score', 'Watch replay'],
    ja: ['スコアを保存', 'リプレイを見る'],
    ko: ['점수 저장', '리플레이 보기'],
  },
  banner: {
    en: ['Watching ', ' play ', ' on '],
    ja: ['プレイ中の記録を再生しています'],
    ko: ['플레이한 기록을 시청 중'],
  },
  watchPanel: {
    en: ['Playback', 'Playback speed', 'Analysis Settings', 'Show click markers', 'Show frame markers', 'Show cursor path', 'Hide gameplay cursor', 'Display length'],
    ja: ['再生', '再生速度', '分析設定', 'クリックマーカーを表示', 'フレームマーカーを表示', 'カーソルの軌跡を表示', 'プレイ中のカーソルを隠す', '表示時間'],
    ko: ['재생', '재생 속도', '분석 설정', '클릭 마커 표시', '프레임 마커 표시', '커서 경로 표시', '플레이 커서 숨기기', '표시 길이'],
  },
  replayFail: {
    en: ['Replay failed', 'Go to results'],
    ja: ['このプレイは失敗と判定されました', 'リザルトへ'],
    ko: ['이번 플레이는 실패로 판정되었습니다', '결과로 이동'],
  },
  results: {
    en: ['Results', 'Accuracy', 'Max Combo', 'mapped by', 'Played on', 'No mods', 'Replay', 'Retry', 'Back to song select'],
    ja: ['リザルト', '精度', '最大コンボ', '譜面作者', 'プレイ日時', 'Mod なし', 'リプレイ', 'リトライ', '選曲に戻る'],
    ko: ['결과', '정확도', '최대 콤보', '맵퍼', '플레이 일시', '모드 없음', '리플레이', '다시 시도', '선곡으로 돌아가기'],
  },
  // 失败回放走完后的结算页：不是一局新打的，没有「重试」与游玩时间，来源是回放里的成绩。
  resultsAfterWatch: {
    en: ['Results', 'Accuracy', 'Max Combo', 'No mods', 'Back to song select'],
    ja: ['リザルト', '精度', '最大コンボ', 'Mod なし', '選曲に戻る'],
    ko: ['결과', '정확도', '최대 콤보', '모드 없음', '선곡으로 돌아가기'],
  },
} as const satisfies Record<string, Record<Lang, readonly string[]>>

for (const lang of LANGS) {
  test.describe(`33d ${lang}`, () => {
    test.use({ locale: LOCALE[lang] })

    test('主菜单：按钮、logo 读屏名、提示；导入完成与重复导入的通知', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      await page.goto('/')
      await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('menu-logo')).toHaveAccessibleName(LOGO_NAME[lang])
      await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('menu-button-play')).toBeVisible()
      await expectLocalised(page, lang, page.getByTestId('main-menu'), EXPECT.menu)
      await expectLocalised(page, lang, page.getByTestId('menu-tip'), EXPECT.tip)

      // 进选歌页导入（带通知）：完成通知；再导入同一份：「内容相同、已跳过」的说明。
      await page.getByTestId('menu-button-play').click()
      await expect(page.getByTestId('song-select')).toBeVisible()
      const osz = passerOsz(33001)
      await page.getByTestId('osz-file-input').setInputFiles(osz)
      await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
      const tray = page.getByTestId('notification-tray')
      await expect(tray).toBeVisible()
      // 118 E-16：英文完成文案改成官方的「Imported {name}!」（RealmArchiveModelImporter.cs:174-183），原值「Import complete」。
      await expect(tray).toContainText(lang === 'en' ? 'Imported ' : lang === 'ja' ? 'インポート完了' : '가져오기 완료')
      await expectLocalised(page, lang, tray, { en: [], ja: [], ko: [] })
      await page.getByTestId('osz-file-input').setInputFiles(osz)
      await expect(tray).toContainText(lang === 'en' ? 'identical to a beatmap set already in the library' : lang === 'ja' ? 'ライブラリにある譜面セットと内容がまったく同じ' : '라이브러리에 있는 비트맵 세트와 내용이 완전히 같아')
      await expectLocalised(page, lang, tray, { en: [], ja: [], ko: [] })
      expect(errors).toEqual([])
    })

    test('过渡屏、游玩屏、暂停层、恢复门、结算页', async ({ page }) => {
      test.setTimeout(240_000)
      const errors = collectPageErrors(page)
      await installLoaderClock(page)
      await installFocusStub(page)
      await openLibraryWith(page, passerOsz(33002))
      await startFromSelect(page)
      await advanceToAssembled(page)

      // 过渡屏：提示卡、右栏三组（及折叠钮的读屏名）、来源与谱师标签。
      await expectLocalised(page, lang, loaderRoot(page), EXPECT.loader)
      const collapse = lang === 'en' ? 'Collapse Visual Settings' : lang === 'ja' ? '映像設定を折りたたむ' : '화면 설정 접기'
      await expect(page.getByTestId('loader-settings-toggle-visual')).toHaveAttribute('aria-label', collapse)
      await advanceToRelease(page, 2300) // 一张癫痫卡：停留 1800 + 1 × 500
      await waitForGameplayPlaying(page)
      await advanceLoaderClock(page, 1200) // 进场动画走完，HUD 与按钮都可点

      // 游玩屏（HUD 的标签与读屏名）。
      const gameplay = page.getByTestId('gameplay')
      await expectLocalised(page, lang, gameplay, {
        en: ['Accuracy', 'Combo'],
        ja: ['精度', 'コンボ'],
        ko: ['정확도', '콤보'],
      })
      await expect(page.getByTestId('hud-health')).toHaveAttribute('aria-label', lang === 'en' ? 'Health' : lang === 'ja' ? 'ライフ' : '체력')

      // 暂停层 → 继续 → 恢复门 → 点光标回到游玩。
      await page.keyboard.press('Escape')
      await expectLocalised(page, lang, page.getByTestId('pause-menu'), EXPECT.pause)
      await page.getByTestId('pause-resume').click()
      await expectLocalised(page, lang, page.getByTestId('resume-gate'), EXPECT.resume)
      await expect(page.getByTestId('resume-cursor')).toHaveAttribute('aria-label', lang === 'en' ? 'Click to resume play' : lang === 'ja' ? 'クリックしてプレイを再開' : '클릭하여 플레이 재개')
      await page.getByTestId('resume-cursor').click()
      await expect(page.getByTestId('resume-gate')).toHaveCount(0)

      // 不按键，三个圆都 miss，走完进结算页。
      await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
      await expectLocalised(page, lang, page.getByTestId('results'), EXPECT.results)
      expect(errors).toEqual([])
    })

    test('失败层、保存成绩钮、回放观看（横幅、设置面板、失败指示器）、回放结算页', async ({ page }) => {
      test.setTimeout(240_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
      await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('start-difficulty').first().click()
      await parkPointerOffLoaderColumn(page)
      await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
      await waitForGameplayPlaying(page)
      await clickEmptySpotOnce(page)

      // 失败层：标题、重试 / 退出、保存钮（未保存 → 已保存）。
      const failMenu = page.getByTestId('fail-menu')
      await expect(failMenu).toBeVisible({ timeout: 30_000 })
      await expectLocalised(page, lang, failMenu, EXPECT.fail)
      const save = page.getByTestId('fail-save-button')
      const [saveLabel, watchLabel] = EXPECT.saveButton[lang]
      await expect(save).toHaveAttribute('aria-label', saveLabel)
      await expect(save).toHaveAttribute('title', saveLabel)
      await save.click()
      await expect(save).toHaveAttribute('data-state', 'saved')
      await expect(save).toHaveAttribute('aria-label', watchLabel)

      // 观看保存下来的回放：横幅、设置面板（展开）、失败指示器。
      await save.click()
      const banner = page.getByTestId('watch-banner')
      await expect(banner).toBeVisible({ timeout: 30_000 })
      await expectLocalised(page, lang, banner, EXPECT.banner)
      // 面板按指针横坐标展开（指针落到齿轮上就展开，`WatchControls.svelte` 的 `expandedByPointerX`）；点齿轮是切换，这里只悬停。
      await page.getByTestId('watch-cog').hover()
      await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'true')
      await expectLocalised(page, lang, page.getByTestId('watch-controls'), EXPECT.watchPanel)
      await expect(page.getByTestId('watch-seek-back-10')).toHaveAttribute('aria-label', lang === 'en' ? 'Seek backward 10 seconds' : lang === 'ja' ? '10 秒戻る' : '10초 뒤로')
      await expect(page.getByTestId('watch-step-forward')).toHaveAttribute('aria-label', lang === 'en' ? 'Step forward one frame' : lang === 'ja' ? '1 フレーム進む' : '한 프레임 앞으로')
      await expect(page.getByTestId('watch-progress')).toHaveAttribute('aria-label', lang === 'en' ? 'Song progress' : lang === 'ja' ? '曲の進行' : '곡 진행도')

      const indicator = page.getByTestId('replay-fail-indicator')
      await expect(indicator).toBeVisible({ timeout: 40_000 })
      await expectLocalised(page, lang, indicator, EXPECT.replayFail)
      await page.getByTestId('replay-fail-goto-results').click()
      await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
      await expectLocalised(page, lang, page.getByTestId('results'), EXPECT.resultsAfterWatch)
      expect(errors).toEqual([])
    })
  })
}

// 设置页的「当前皮肤」下拉：内置与「随机」两项的显示名随语言走，而且在设置页开着的时候切语言当场变（不重开页面）。
test.describe('33d 皮肤列表', () => {
  test.use({ locale: 'en-US' })

  test('内置 / 随机的显示名随界面语言变，切语言当场更新', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    const skin = page.getByTestId('settings-skin-select')
    expect(await dropdownLabels(skin)).toEqual(['Built-in default', 'Random skin'])
    expect(cjkResidualLines((await dropdownLabels(skin)).join('\n'))).toEqual([])

    const language = page.getByTestId('settings-language-select')
    expect(await dropdownValue(language)).toBe('en')
    await selectOption(language, 'ja')
    expect(await dropdownLabels(skin)).toEqual(['内蔵デフォルト', 'ランダムスキン'])
    await selectOption(language, 'ko')
    expect(await dropdownLabels(skin)).toEqual(['기본 내장', '랜덤 스킨'])
    await selectOption(language, 'zh')
    expect(await dropdownLabels(skin)).toEqual(['内置默认外观', '随机皮肤'])
    expect(errors).toEqual([])
  })
})
