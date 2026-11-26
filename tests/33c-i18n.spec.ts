// 33 段 C：设置与 mods 各界面的多语言——en / ja / ko 下读实际页面，不得有中文残留，且译文真的生效（几处逐字钉死）。
//
//   node tools/local/e2e.mjs 33c 42135 --gpu tests/33c-i18n.spec.ts
//
// 范围：设置抽屉（含搜索、皮肤、改键子面板、偏移调整与偏移向导、变更提示条 OSD）、Mods 浮层里的定制区 / 预设列 / 预设弹层 / 右键菜单 / 删除确认 / 速度热键提示。
// 浏览器语言用 `test.use({ locale })` 决定初始语言（缺省按 navigator.languages 探测，en-US → en、ja-JP → ja、ko-KR → ko）。
//
// 「无残留」的判据：
//   · en：`tests/helpers/noCjkResidual33.ts` 的 `expectNoCjkResidual`（页面可见文字去掉语言本语名后不得含任何 CJK）；
//   · ja：不得含谚文，也不得含简体中文专用字（日文不用的简化字，下面 `SIMPLIFIED_ONLY`）；
//   · ko：不得含任何汉字与假名。
//   三者都读「渲染出来的元素的直属文字 + placeholder / aria-label / title / alt」。
//
// 逐字钉死的期望值是本文件自己写出的字面量，不 import 产品的 `src/i18n`。
//
// 不读的东西：确认框（`ConfirmDialog.svelte`）自己的按钮文案归选歌段（B）——这里只读我们传给它的标题与正文。
//
// 拔线（先红后绿由 `/tdd` 满足：本 spec 在迁移之前整份是红的，证据在 `.tmp/33c-evidence/`）：
//   · `settingsSearch.ts` 的条目标签取 `t()` 的那一行改回中文字面量 ⇒ 各语言的设置抽屉残留检查红；
//   · `KeyBindingConflictPopover.svelte`（253 前是 `KeybindsPanel.svelte` 的 `conflictDialog`）的文案改回中文 ⇒ 冲突提示一条红；
//   · `osd.ts` 的 `DISPLAY_NAMES` 改回中文 ⇒ OSD 一条红。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { activateImportResultCard, importSkinFileInSettingsNoSwitch } from './helpers/skinImport'
import { gotoSongSelect } from './helpers/navigation'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { openSongSelectMods } from './helpers/songSelect43d'
import { buildRateFixtureOsz, type CircleFixture } from './helpers/failFixtures'
import { expectNoCjkResidual, readVisibleText } from './helpers/noCjkResidual33'
import { buildSolidColorPng } from './helpers/skin39c-manage'

type Lang = 'en' | 'ja' | 'ko'
const LOCALES: Readonly<Record<Lang, string>> = { en: 'en-US', ja: 'ja-JP', ko: 'ko-KR' }

/** 日文不用的简体字（取自本段界面里最常见的词）。日文汉字写法与它们不同（設 選 鍵 撃 譜 …），所以出现就是中文残留。 */
const SIMPLIFIED_ONLY = '设选键击谱应显录览这个们为过还样对时间无开关调动进图层级经验库错误复认搜项轮渲帧频优语简导实总从后启测敲确'
const LANGUAGE_NATIVE_NAMES = ['简体中文', '日本語', '한국어']

const isHangul = (cp: number): boolean => (cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x3130 && cp <= 0x318f)
const isKana = (cp: number): boolean => cp >= 0x3040 && cp <= 0x30ff
const isHan = (cp: number): boolean => (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff)

/** 去掉语言本语名之后，不属于这门语言的 CJK 所在的行。 */
function residualLines(text: string, lang: Lang): string[] {
  let stripped = text
  for (const name of LANGUAGE_NATIVE_NAMES) stripped = stripped.split(name).join('')
  const foreign = (ch: string): boolean => {
    const cp = ch.codePointAt(0)!
    if (lang === 'ja') return isHangul(cp) || SIMPLIFIED_ONLY.includes(ch)
    if (lang === 'ko') return isKana(cp) || isHan(cp)
    return false
  }
  return stripped.split('\n').filter((line) => Array.from(line).some(foreign))
}

async function expectNoResidual(page: Page, lang: Lang, root: Locator, exclude?: string): Promise<void> {
  if (lang === 'en') {
    await expectNoCjkResidual(page, { root, exclude })
    return
  }
  const text = await readVisibleText(page, root, exclude)
  expect(residualLines(text, lang), `${lang} 界面里的中文 / 他国文字残留`).toEqual([])
}

/** 各语言逐字钉死的几条（本文件自己写，来源是各语言译文表要写的值）。 */
const PINNED = {
  en: {
    settingsTitle: 'Settings',
    navGameplay: 'Gameplay',
    searchEmpty: 'No matching settings',
    close: 'Close',
    tabGameplay: 'Gameplay actions',
    tabGlobal: 'Global shortcuts',
    capturing: 'Press a key combination to set a new binding...',
    captureCancel: 'Cancel',
    captureClear: 'Clear binding',
    conflictKeep: 'Keep existing',
    conflictApply: 'Apply new',
    wheelBanned: 'Gameplay actions cannot be bound to the mouse wheel',
    wizardTitle: 'Offset wizard',
    wizardStart: 'Start',
    wizardRetry: 'Test again',
    customiseDisabled: 'No mod selected which can be customised.',
    reset: 'Reset',
    seedPlaceholder: 'Random',
    presetsTitle: 'Personal Presets',
    presetAdd: 'Add preset',
    presetEdit: 'Edit',
    presetDelete: 'Delete',
    presetUseCurrent: 'Use current mods',
    presetSave: 'Save',
    deleteTitle: 'Are you sure you want to delete the following:',
    speedToast: 'Mod Customisation: Speed changed to 1.05x',
    osdFps: 'Toggle FPS counter',
    osdOn: 'enabled',
    skinDeleteTitle: 'Delete skin?',
    skinRename: 'Rename',
  },
  ja: {
    settingsTitle: '設定',
    navGameplay: 'ゲームプレイ',
    searchEmpty: '一致する設定がありません',
    close: '閉じる',
    tabGameplay: 'ゲームプレイ操作',
    tabGlobal: 'グローバルショートカット',
    capturing: 'キーの組み合わせを押して新しい割り当てを設定…',
    captureCancel: 'キャンセル',
    captureClear: '割り当てを解除',
    conflictKeep: '既存を維持',
    conflictApply: '新しい割り当てを適用',
    wheelBanned: 'ゲームプレイ操作にはマウスホイールを割り当てられません',
    wizardTitle: 'オフセットウィザード',
    wizardStart: '開始',
    wizardRetry: 'もう一度測定',
    customiseDisabled: 'カスタマイズできる Mod が選択されていません。',
    reset: 'リセット',
    seedPlaceholder: 'ランダム',
    presetsTitle: '個人プリセット',
    presetAdd: 'プリセットを追加',
    presetEdit: '編集',
    presetDelete: '削除',
    presetUseCurrent: '現在の Mod を使用',
    presetSave: '保存',
    deleteTitle: '次の項目を削除してもよろしいですか？',
    speedToast: 'Mod カスタマイズ：速度を 1.05x に変更',
    osdFps: 'FPS カウンターの切り替え',
    osdOn: '有効',
    skinDeleteTitle: 'スキンを削除しますか？',
    skinRename: '名前を変更',
  },
  ko: {
    settingsTitle: '설정',
    navGameplay: '게임플레이',
    searchEmpty: '일치하는 설정이 없습니다',
    close: '닫기',
    tabGameplay: '게임플레이 동작',
    tabGlobal: '전역 단축키',
    capturing: '키 조합을 눌러 새 키를 설정하세요…',
    captureCancel: '취소',
    captureClear: '키 설정 지우기',
    conflictKeep: '기존 유지',
    conflictApply: '새로 적용',
    wheelBanned: '게임플레이 동작에는 마우스 휠을 지정할 수 없습니다',
    wizardTitle: '오프셋 마법사',
    wizardStart: '시작',
    wizardRetry: '다시 측정',
    customiseDisabled: '사용자 지정할 수 있는 모드가 선택되지 않았습니다.',
    reset: '초기화',
    seedPlaceholder: '무작위',
    presetsTitle: '개인 프리셋',
    presetAdd: '프리셋 추가',
    presetEdit: '편집',
    presetDelete: '삭제',
    presetUseCurrent: '현재 모드 사용',
    presetSave: '저장',
    deleteTitle: '다음 항목을 삭제하시겠습니까?',
    speedToast: '모드 사용자 지정: 속도를 1.05x로 변경',
    osdFps: 'FPS 카운터 전환',
    osdOn: '사용',
    skinDeleteTitle: '스킨을 삭제할까요?',
    skinRename: '이름 변경',
  },
} as const

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 1000 },
  { x: 400, y: 100, timeMs: 1600 },
  { x: 100, y: 300, timeMs: 2200 },
  { x: 400, y: 300, timeMs: 2800 },
]

async function openSettings(page: Page): Promise<Locator> {
  const toolbar = page.getByTestId('toolbar-settings')
  if ((await toolbar.getAttribute('aria-expanded')) !== 'true') await toolbar.click()
  const screen = page.getByTestId('settings-screen')
  await expect(screen).toBeVisible()
  return screen
}

async function closeSettings(page: Page): Promise<void> {
  const toolbar = page.getByTestId('toolbar-settings')
  if ((await toolbar.getAttribute('aria-expanded')) === 'true') await toolbar.click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

function skinOsk(name: string): Buffer {
  const iniText = `[General]\nName: ${name}\nAuthor: tester\n\n[Colours]\nCombo1: 200,40,40\n`
  return Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode(iniText),
      'hitcircle.png': buildSolidColorPng(128, 128, [255, 255, 255, 255]),
    }),
  )
}

for (const lang of ['en', 'ja', 'ko'] as const) {
  const pinned = PINNED[lang]

  test.describe(`33c 设置抽屉 ${lang}`, () => {
    test.use({ locale: LOCALES[lang] })

    test('整个抽屉没有残留，搜索框与空状态是译文，皮肤改名 / 删除确认是译文', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      const screen = await openSettings(page)

      await expectNoResidual(page, lang, screen)
      await expect(screen.locator('header h1')).toHaveText(pinned.settingsTitle)
      await expect(page.getByTestId('settings-nav-gameplay')).toHaveText(pinned.navGameplay)
      await expect(page.getByTestId('settings-close')).toHaveText(pinned.close)

      // 搜索：没有命中时的空状态。
      await page.getByTestId('settings-search').fill('zzzzzzzz')
      await expect(page.getByTestId('settings-search-empty')).toHaveText(pinned.searchEmpty)
      await page.getByTestId('settings-search').fill('')

      // 皮肤：导入一套自带皮肤，改名行与删除确认框出现。
      // 导入只进库：先让完成卡留在托盘里查一遍本语言有没有串语言（卡上是「已导入皮肤…，点击使用」），再点卡切到它，改名钮才可用。
      await importSkinFileInSettingsNoSwitch(page, skinOsk('skin33c'), 'skin33c.osk')
      await expectNoResidual(page, lang, page.getByTestId('notification-tray'))
      await activateImportResultCard(page)
      await expect(page.getByTestId('settings-skin-rename')).toBeEnabled({ timeout: 20_000 })
      await page.getByTestId('settings-skin-rename').click()
      await expect(page.getByTestId('settings-skin-rename-input')).toBeVisible()
      await expect(page.getByTestId('settings-skin-rename')).toHaveText(pinned.skinRename)
      await expectNoResidual(page, lang, screen)
      await page.keyboard.press('Escape')
      await page.getByTestId('settings-skin-restore-default').click()
      const dialog = page.getByTestId('confirm-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('h4')).toHaveText(pinned.skinDeleteTitle)
      await expect(dialog.locator('p')).toContainText('skin33c')
      await page.getByTestId('confirm-dialog-cancel').click()
      await expect(dialog).toHaveCount(0)
      expect(errors).toEqual([])
    })

    test('搜索词：当前语言与英文都能搜到同一条', async ({ page }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await openSettings(page)
      const search = page.getByTestId('settings-search')
      const audioSub = page.getByTestId('settings-subsection-gameplay-audio')
      const volumeSub = page.getByTestId('settings-subsection-audio-volume')
      // 英文关键词（官方 FilterTerms 的原文）在任何语言下都命中。
      await search.fill('hitsound')
      await expect(audioSub).toBeVisible()
      await expect(volumeSub).toBeHidden()
      // 当前语言的词：声像强度那一条的标签里取一个词。
      const needle = { en: 'stereo', ja: 'ステレオ', ko: '스테레오' }[lang]
      await search.fill(needle)
      await expect(audioSub).toBeVisible()
      await expect(page.getByTestId('settings-subsection-audio-volume')).toBeHidden()
      expect(errors).toEqual([])
    })

    test('变更提示条：设置名与值是译文', async ({ page }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await openSettings(page)
      await page.getByTestId('settings-fps-toggle').check()
      const osd = page.getByTestId('osd-toast')
      await expect(osd).toBeVisible()
      await expect(page.getByTestId('osd-toast-title')).toHaveText(pinned.osdFps)
      await expect(page.getByTestId('osd-toast-value')).toHaveText(pinned.osdOn)
      await expectNoResidual(page, lang, osd)
      expect(errors).toEqual([])
    })
  })

  test.describe(`33c 改键子面板 ${lang}`, () => {
    test.use({ locale: LOCALES[lang] })

    test('标签页、录入态、冲突对话框、滚轮报错、恢复默认都是译文', async ({ page }) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await openSettings(page)
      await openKeybindsSubPanel(page)
      const sub = page.getByTestId('settings-keybinds-subpanel')

      await expectNoResidual(page, lang, sub)
      await expect(page.getByTestId('keybinds-tab-ruleset')).toHaveText(pinned.tabGameplay)
      await expect(page.getByTestId('keybinds-tab-global')).toHaveText(pinned.tabGlobal)

      // 录入态：槽位文字与取消 / 清除。
      const firstSlot = page.locator('[data-testid="keybinds-slot"][data-action="leftButton"][data-slot-index="0"]')
      await firstSlot.click()
      await expect(firstSlot).toHaveText(pinned.capturing)
      await expect(page.getByTestId('keybinds-capture-cancel')).toHaveText(pinned.captureCancel)
      await expect(page.getByTestId('keybinds-capture-clear')).toHaveText(pinned.captureClear)
      await expectNoResidual(page, lang, sub)

      // 滚轮不能绑给游玩动作：报错文字。
      await page.mouse.move(400, 400)
      await page.mouse.wheel(0, 120)
      await expect(page.getByTestId('keybinds-error')).toHaveText(pinned.wheelBanned)
      await expectNoResidual(page, lang, sub)

      // 冲突：把右键的键（X）绑给左键。
      await firstSlot.click()
      await page.keyboard.press('x')
      const conflict = page.getByTestId('keybinds-conflict-dialog')
      await expect(conflict).toBeVisible()
      await expect(page.getByTestId('keybinds-conflict-keep')).toHaveText(pinned.conflictKeep)
      await expect(page.getByTestId('keybinds-conflict-apply')).toHaveText(pinned.conflictApply)
      await expectNoResidual(page, lang, conflict)
      await page.getByTestId('keybinds-conflict-keep').click()

      await page.getByTestId('keybinds-tab-global').click()
      await expectNoResidual(page, lang, sub)
      // 子面板的搜索框与空状态。
      await page.getByTestId('settings-keybinds-subpanel-search').fill('zzzzzzzz')
      await expect(page.getByTestId('settings-keybinds-subpanel-empty')).toBeVisible()
      await expectNoResidual(page, lang, sub)
      expect(errors).toEqual([])
    })
  })

  test.describe(`33c 偏移向导 ${lang}`, () => {
    test.use({ locale: LOCALES[lang] })

    test('偏移调整的提示、向导的介绍 / 敲击 / 结果 / 失败各阶段都是译文', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      const screen = await openSettings(page)
      // 没有历史时的提示（`offsetControlView` 的 none 态）。
      await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'none')
      await expectNoResidual(page, lang, page.getByTestId('settings-subsection-audio-offset'))

      await page.getByTestId('settings-audio-offset-wizard').click()
      const wizard = page.getByTestId('offset-wizard')
      await expect(wizard).toHaveAttribute('data-phase', 'intro')
      await expect(wizard.locator('h1')).toHaveText(pinned.wizardTitle)
      await expect(page.getByTestId('offset-wizard-start')).toHaveText(pinned.wizardStart)
      await expectNoResidual(page, lang, wizard)

      // 敲击阶段（不敲）：读文字；到期失败：读失败文案，再读「重新测试」。
      await page.getByTestId('offset-wizard-start').click()
      await expect(wizard).toHaveAttribute('data-phase', 'running', { timeout: 15_000 })
      await expectNoResidual(page, lang, wizard)
      await expect(wizard).toHaveAttribute('data-phase', 'failed', { timeout: 40_000 })
      await expect(page.getByTestId('offset-wizard-failed')).toBeVisible()
      await expect(page.getByTestId('offset-wizard-retry')).toHaveText(pinned.wizardRetry)
      await expectNoResidual(page, lang, wizard)

      // 再来一次，敲 16 下得到结果。
      await page.getByTestId('offset-wizard-retry').click()
      await expect(wizard).toHaveAttribute('data-phase', 'running', { timeout: 15_000 })
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const hook = (window as unknown as { __owOffsetWizard: () => { phase: string; readingMs: number | null; beatTimesMs: number[] | null } }).__owOffsetWizard
            const fired = new Set<number>()
            const timer = setInterval(() => {
              const state = hook()
              if (state.phase !== 'running') {
                clearInterval(timer)
                resolve()
                return
              }
              if (state.readingMs === null || state.beatTimesMs === null) return
              state.beatTimesMs.forEach((beat, k) => {
                if (fired.has(k) || state.readingMs! < beat + 40) return
                fired.add(k)
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', bubbles: true, cancelable: true }))
              })
            }, 3)
          }),
      )
      await expect(wizard).toHaveAttribute('data-phase', 'result', { timeout: 20_000 })
      await expectNoResidual(page, lang, wizard)
      await page.keyboard.press('Escape')
      await expect(screen).toBeVisible()
      expect(errors).toEqual([])
    })
  })

  test.describe(`33c Mods 定制区与预设 ${lang}`, () => {
    test.use({ locale: LOCALES[lang] })

    test('定制区、预设列、新建 / 编辑弹层、右键菜单、删除确认与速度热键提示都是译文', async ({ page }) => {
      test.setTimeout(180_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await expect(page.getByTestId('song-select')).toBeVisible()
      await page.getByTestId('osz-file-input').setInputFiles({ name: 'mods33c.osz', mimeType: 'application/octet-stream', buffer: buildRateFixtureOsz(CIRCLES, 'mods33c') })
      await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })

      // 速度热键的提示（Ctrl+↑ 选上 DT 1.05）。
      await page.keyboard.press('Control+ArrowUp')
      const toast = page.getByTestId('notification-item').filter({ hasText: '1.05x' })
      await expect(toast).toHaveCount(1)
      await expect(toast).toContainText(pinned.speedToast)
      await expectNoResidual(page, lang, toast)
      await page.keyboard.press('Control+ArrowDown')

      await openSongSelectMods(page)
      const customise = page.getByTestId('mod-customisation')
      // 没有可定制的 mod：头部不可用，提示在 title 里。
      await expect(page.getByTestId('mod-customisation-header')).toHaveAttribute('title', pinned.customiseDisabled)
      await expectNoResidual(page, lang, customise)

      // 预设列（还没有预设）与新建弹层。
      const column = page.getByTestId('mod-preset-column')
      await expect(column.locator('h3')).toHaveText(pinned.presetsTitle)
      await expectNoResidual(page, lang, column)
      const chip = (acronym: string): Locator => page.getByTestId(`mod-chip-${acronym}`)
      await chip('hd').click()
      await expect(chip('hd')).toHaveClass(/active/)
      await page.getByTestId('mod-preset-add').click()
      const popover = page.getByTestId('mod-preset-popover')
      await expect(popover).toBeVisible()
      await expect(page.getByTestId('mod-preset-submit')).toHaveText(pinned.presetAdd)
      await expectNoResidual(page, lang, popover)
      await page.getByTestId('mod-preset-name').fill('preset 33c')
      await page.getByTestId('mod-preset-submit').click()
      await expect(popover).toHaveCount(0)
      const card = page.locator('[data-testid="mod-preset-card"][data-preset-name="preset 33c"]')
      await expect(card).toBeVisible()
      await expectNoResidual(page, lang, column)

      // 右键菜单、编辑弹层、删除确认。
      await card.click({ button: 'right' })
      const menu = page.getByTestId('context-menu')
      await expect(menu).toBeVisible()
      await expect(page.getByTestId('context-menu-item-edit')).toHaveText(pinned.presetEdit)
      await expect(page.getByTestId('context-menu-item-delete')).toHaveText(pinned.presetDelete)
      await expectNoResidual(page, lang, menu)
      await page.getByTestId('context-menu-item-edit').click()
      await expect(popover).toBeVisible()
      await expect(page.getByTestId('mod-preset-use-current')).toHaveText(pinned.presetUseCurrent)
      await expect(page.getByTestId('mod-preset-submit')).toHaveText(pinned.presetSave)
      await expectNoResidual(page, lang, popover)
      await page.keyboard.press('Escape')
      await expect(popover).toHaveCount(0)
      await card.click({ button: 'right' })
      await page.getByTestId('context-menu-item-delete').click()
      const dialog = page.getByTestId('confirm-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('h4')).toHaveText(pinned.deleteTitle)
      await expect(dialog.locator('p')).toHaveText('preset 33c')
      await page.getByTestId('confirm-dialog-cancel').click()
      await expect(dialog).toHaveCount(0)

      // DA（难度调整）与 RD 选中：定制区展开，重置钮与种子框的占位。
      await chip('da').click()
      await expect(chip('da')).toHaveClass(/active/)
      await expect(customise).toHaveAttribute('data-expanded', 'true')
      await expect(page.getByTestId('mod-setting-da-circle_size-reset')).toHaveText(pinned.reset)
      await expectNoResidual(page, lang, customise)
      await page.keyboard.press('Escape')
      await expect(customise).toHaveAttribute('data-expanded', 'false')
      await chip('rd').click()
      await expect(chip('rd')).toHaveClass(/active/)
      await page.getByTestId('mod-customisation-header').hover()
      await expect(customise).toHaveAttribute('data-expanded', 'true')
      await expect(page.getByTestId('mod-setting-rd-seed')).toHaveAttribute('placeholder', pinned.seedPlaceholder)
      await expectNoResidual(page, lang, customise)
      await page.keyboard.press('Escape')
      expect(errors).toEqual([])
    })
  })
}
