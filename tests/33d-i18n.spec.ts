// 33 段 D：游玩链的过渡屏、游玩屏（HUD、暂停层、恢复门）、结算页的多语言端到端 spec（本文件只保留 en）——读实际页面，不读模块。
//
//   node tools/local/e2e.mjs 33d 42136 --gpu tests/33d-i18n.spec.ts
//
// 判据：
//   · en：段 A 的 helper `readVisibleText` / `cjkResidualLines`（页面可见文字里一个 CJK 字符都不许有）+ 各屏的英文原文就在；//
// 拔线（先红后绿满足）：
//   · `GameplayMenu.svelte` 的 `重试次数` 一行改回写死中文 ⇒ 暂停层那一步红（页面里出现 CJK 残留）；
//   · `Results.svelte` 的底栏「返回选歌」改回写死中文 ⇒ 结算页那一步红；
//   · `LoaderSettingsGroup.svelte` 的折叠钮 aria-label 改回写死中文 ⇒ 过渡屏那一步红。

import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { silentWav } from './helpers/failFixtures'
import { advanceLoaderClock, advanceToAssembled, advanceToRelease, installFocusStub, installLoaderClock, loaderRoot, openLibraryWith, startFromSelect } from './helpers/loader16b'
import { cjkResidualLines, readVisibleText } from './helpers/noCjkResidual33'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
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
const LANGS: readonly Lang[] = ['en']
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

    test('过渡屏、游玩屏、暂停层、恢复门、结算页', { tag: '@gpu' }, async ({ page }) => {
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
  })
}
