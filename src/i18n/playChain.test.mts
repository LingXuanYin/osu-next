// 33 段 D：游玩链与其余界面（游玩屏、暂停 / 失败层、过渡屏、主菜单、结算页、回放观看、导入与存储失败的通知、皮肤显示名、mania 的流速滑块标签）的文案迁移。
// 每条断言都在 zh / en / ja / ko 下各读一次实际函数的输出：
//   · zh = 迁移前界面上的中文，逐字不变（全仓存量测试读的就是它）；
//   · en = 官方 `*Strings.cs` 的英文原文（官方有同名元素的）或自写英文；
//   · ja / ko 是自译，这里只钉「确实走了译文表、与英文不同」以及关键的几条。
// 被测的都是纯函数 / 数据，不碰 DOM；界面层的接线由 `tests/33d-i18n.spec.ts` 读实际页面。

import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { registeredMessages, registeredTranslations, type TranslatedLanguage } from './core.ts'
import { t } from './index.ts'
import type { Language } from './languages.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { menuButtonsFor } from '../screens/gameplayMenu.ts'
import { saveButtonView } from '../screens/saveReplay.ts'
import { playedOnLabel } from '../screens/results/statisticGrid.ts'
import { buildCards } from '../screens/loader/loaderCards.ts'
import { LOADER_SETTINGS_GROUPS } from '../screens/loader/loaderSettingsRules.ts'
import * as playerLoaderRules from '../screens/loader/playerLoaderRules.ts'
import { MENU_TIP_POOL, menuTipText } from '../screens/menu/tips.ts'
import { chord, globalOverrideKey, type GlobalShortcutOverrides } from '../settings/keybinds.ts'
import { STORAGE_FAILURE_COPY } from '../storage/storageFailure.ts'
import { reportReimportOutcomes } from '../storage/importFlow.ts'
import { scrollSpeedLabel } from '../modes/mania/scrollSpeed.ts'
import { listSkins } from '../skin/skinLibrary.ts'
import { getSkinDisplayName } from '../skin/currentSkin.ts'
import { WebGLUnavailableError } from '../engine/PixiApp.ts'
import * as watchBanner from '../replay/watchBanner.ts'
import { ModesStrings } from './strings/modes.ts'
import { ActionStrings } from './strings/actions.ts'
import './strings/gameplay.ts'
import './strings/loader.ts'
import './strings/menu.ts'
import './strings/replay.ts'
import './strings/results.ts'
import './strings/storage.ts'
import { getAll as getNotifications, resetNotificationsForTest } from '../shell/notifications.ts'

afterEach(() => resetSettingsStoreForTest())

/** 在某个界面语言下跑一段取词（`t()` 现读设置单例）。 */
function inLanguage<T>(language: Language, fn: () => T): T {
  setSetting(SETTINGS_SCHEMA.language, language)
  try {
    return fn()
  } finally {
    resetSettingsStoreForTest()
  }
}

const NON_ZH: readonly TranslatedLanguage[] = ['ja', 'ko']

test('暂停层 / 失败层的按钮与标题：zh 逐字、en 取官方 GameplayMenuOverlayStrings', () => {
  const labels = (kind: 'pause' | 'fail'): string[] => menuButtonsFor(kind).map((button) => button.label)
  assert.deepEqual(inLanguage('zh', () => labels('pause')), ['继续', '重试', '退出'])
  assert.deepEqual(inLanguage('zh', () => labels('fail')), ['重试', '退出'])
  assert.deepEqual(inLanguage('en', () => labels('pause')), ['Continue', 'Retry', 'Quit'])
  assert.deepEqual(inLanguage('en', () => labels('fail')), ['Retry', 'Quit'])
  assert.deepEqual(inLanguage('ja', () => labels('pause')), ['再開', 'リトライ', '終了'])
  assert.deepEqual(inLanguage('ko', () => labels('pause')), ['계속', '다시 시도', '나가기'])
  // 按钮的 testid 与 id 不随语言变（全仓 e2e 靠它们找按钮）。
  assert.deepEqual(inLanguage('en', () => menuButtonsFor('pause').map((button) => button.testid)), ['pause-resume', 'pause-restart', 'pause-quit'])
})

test('失败层的保存成绩钮四态：zh 逐字、en 取官方 SaveFailedScoreButton 的 tooltip', () => {
  const states = ['unsaved', 'importing', 'saved', 'unavailable'] as const
  const labels = (): string[] => states.map((state) => saveButtonView(state).label)
  assert.deepEqual(inLanguage('zh', labels), ['保存成绩', '导入中', '观看回放', '回放不可用'])
  assert.deepEqual(inLanguage('en', labels), ['Save score', 'Importing score', 'Watch replay', 'Replay unavailable'])
  for (const language of NON_ZH) {
    const translated = inLanguage(language, labels)
    assert.equal(new Set(translated).size, 4, language)
    assert.notDeepEqual(translated, inLanguage('en', labels), language)
  }
  assert.equal(inLanguage('en', () => saveButtonView('importing').disabled), true)
})

test('结算页「游玩于」：zh 逐字、en 取官方 PlayedOnText 的 Played on', () => {
  const at = Date.UTC(2026, 0, 2, 15, 4)
  assert.ok(inLanguage('zh', () => playedOnLabel(at, true))!.startsWith('游玩于 '))
  assert.ok(inLanguage('en', () => playedOnLabel(at, true))!.startsWith('Played on '))
  assert.ok(inLanguage('ja', () => playedOnLabel(at, true))!.startsWith('プレイ日時 '))
  assert.ok(inLanguage('ko', () => playedOnLabel(at, true))!.startsWith('플레이 일시 '))
  assert.equal(playedOnLabel(undefined), null)
})

test('过渡屏的癫痫提示卡：zh 逐字、en 取官方 PlayerLoaderStrings', () => {
  const card = (): { title: string; body: string } => {
    const [first] = buildCards({ epilepsyWarning: true })
    return { title: first.title, body: first.body }
  }
  assert.deepEqual(inLanguage('zh', card), { title: '该谱面含有快速闪烁的画面', body: '如果你对光敏感或有癫痫，请谨慎继续。' })
  assert.deepEqual(inLanguage('en', card), {
    title: 'This beatmap contains scenes with rapidly flashing colours',
    body: 'Please take caution if you are affected by epilepsy.',
  })
  assert.notEqual(inLanguage('ja', card).title, inLanguage('en', card).title)
})

test('过渡屏右栏三组设置的标题与「禁用鼠标按键」条目：随语言变（读取时现取，不在模块加载时固化）', () => {
  const titles = (): string[] => LOADER_SETTINGS_GROUPS.map((group) => group.title)
  const mouseLabel = (): string => {
    const input = LOADER_SETTINGS_GROUPS.find((group) => group.id === 'input')!
    return input.items.find((item) => item.id === 'mouse-buttons-disabled')!.label
  }
  assert.deepEqual(inLanguage('zh', titles), ['视觉设置', '音频设置', '输入设置'])
  assert.deepEqual(inLanguage('en', titles), ['Visual Settings', 'Audio Settings', 'Input Settings'])
  assert.equal(inLanguage('zh', mouseLabel), '游玩中禁用鼠标按键')
  assert.equal(inLanguage('en', mouseLabel), 'Disable mouse buttons during gameplay')
  assert.notEqual(inLanguage('ko', titles)[0], inLanguage('en', titles)[0])
})

test('静音通知文案：zh 逐字、en 取官方 NotificationsStrings.GameVolumeTooLow', () => {
  const text = (): string => (playerLoaderRules as unknown as { muteWarningText: () => string }).muteWarningText()
  assert.equal(inLanguage('zh', text), '游戏音量太低，什么都听不到！点击此处恢复。')
  assert.equal(inLanguage('en', text), 'Your game volume is too low to hear anything! Click here to restore it.')
  assert.notEqual(inLanguage('ja', text), inLanguage('en', text))
})

test('主菜单提示：池里每一条都走译文表，zh / ja / ko 各自与英文不同；带按键的条目嵌键位，没有绑定嵌 (none)', () => {
  const tips = (): string[] => MENU_TIP_POOL.map((tip) => menuTipText(tip, {}))
  const en = inLanguage('en', tips)
  assert.equal(en.length, 17)
  assert.equal(new Set(en).size, 17)
  for (const language of ['zh', 'ja', 'ko'] as const) {
    const translated = inLanguage(language, tips)
    assert.equal(new Set(translated).size, 17, language)
    translated.forEach((text, index) => {
      assert.notEqual(text, en[index], `${language} 的第 ${index} 条与英文相同`)
      assert.ok(!/[{}]/.test(text), `${language} 的第 ${index} 条还留着占位符: ${text}`)
    })
  }
  const toolbar = MENU_TIP_POOL.find((tip) => tip.officialCase === 0)!
  const skins = MENU_TIP_POOL.find((tip) => tip.officialCase === 23)!
  const rebound = { [globalOverrideKey('general', 'toggleToolbar')]: [chord('alt', 'h')] } as GlobalShortcutOverrides
  const unbound = { [globalOverrideKey('general', 'toggleToolbar')]: [null] } as GlobalShortcutOverrides
  assert.equal(inLanguage('en', () => menuTipText(toolbar, rebound)), 'Press Alt-H anywhere in the game to toggle the toolbar!')
  assert.equal(inLanguage('zh', () => menuTipText(toolbar, rebound)), '在游戏中的任何地方按 Alt-H 都可以显示或隐藏工具栏！')
  assert.equal(inLanguage('en', () => menuTipText(toolbar, unbound)), 'Press (none) anywhere in the game to toggle the toolbar!')
  for (const language of ['zh', 'ja', 'ko'] as const) {
    assert.ok(inLanguage(language, () => menuTipText(toolbar, unbound)).includes(inLanguage(language, () => t(ActionStrings.noKeyBinding))), language)
    assert.ok(inLanguage(language, () => menuTipText(skins, {})).includes('Ctrl-Shift-R'), language)
  }
})

test('存储失败的四句用户文案：zh 逐字照迁移前，其余语言各自不同；读的时候才取词', () => {
  assert.equal(
    inLanguage('zh', () => STORAGE_FAILURE_COPY.quota),
    '存储空间不足，数据没有保存下来——在选歌页选中一份不用的谱面集，打开底部「选项」点「删除整份谱面集」，然后再试。',
  )
  assert.equal(inLanguage('zh', () => STORAGE_FAILURE_COPY.readwrite), '读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。')
  assert.equal(
    inLanguage('zh', () => STORAGE_FAILURE_COPY.unavailable),
    '浏览器不让本站使用本地存储，谱面、成绩和设置都存不下来——在浏览器设置里允许本站保存数据，然后刷新页面。',
  )
  assert.equal(inLanguage('zh', () => STORAGE_FAILURE_COPY.unknown), '本地存储出了未能归类的错误，刚才的数据可能没有保存——刷新页面后再试。')
  for (const language of ['en', 'ja', 'ko'] as const) {
    const copies = inLanguage(language, () => Object.values(STORAGE_FAILURE_COPY))
    assert.equal(new Set(copies).size, 4, language)
    for (const copy of copies) assert.ok(copy.length > 20, `${language}: ${copy}`)
  }
  assert.ok(inLanguage('en', () => STORAGE_FAILURE_COPY.quota).startsWith('Not enough storage space'))
})

// 重导入：只有重复导入（duplicate）给一条说明，其余结果不出说明（官方 `RealmArchiveModelImporter.cs:175-183`）。
test('重导入跳过的说明通知：zh 逐字、en 与 ja 以文件名开头；只有 duplicate 出说明', () => {
  const run = (): string[] => {
    resetNotificationsForTest()
    reportReimportOutcomes([
      { kind: 'replaced', filename: 'a.osz' } as never,
      { kind: 'duplicate', filename: 'b.osz' } as never,
    ])
    return getNotifications().map((item) => item.message)
  }
  assert.deepEqual(inLanguage('zh', run), ['b.osz：内容与库里已有的谱面完全相同，已跳过，成绩不受影响。'])
  assert.deepEqual(inLanguage('en', run), ['b.osz: identical to a beatmap set already in the library, skipped; your scores are not affected.'])
  const ja = inLanguage('ja', run)
  assert.equal(ja.length, 1)
  assert.ok(ja[0].startsWith('b.osz：'))
})

test('mania：流速滑块的标签（官方 ScrollSpeedTooltip）', () => {
  assert.equal(inLanguage('zh', () => scrollSpeedLabel(8)), '1435ms（速度 8.0）')
  assert.equal(inLanguage('en', () => scrollSpeedLabel(8)), '1435ms (speed 8.0)')
  assert.equal(inLanguage('ko', () => scrollSpeedLabel(8)), '1435ms (속도 8.0)')
})

test('皮肤列表里内置与「随机」两项的显示名随语言走', () => {
  const names = (): string[] => listSkins([]).map((entry) => entry.name)
  assert.deepEqual(inLanguage('zh', names), ['内置默认外观', '随机皮肤'])
  assert.deepEqual(inLanguage('en', names), ['Built-in default', 'Random skin'])
  assert.deepEqual(inLanguage('ja', names), ['内蔵デフォルト', 'ランダムスキン'])
  assert.equal(inLanguage('en', () => getSkinDisplayName('CFFA69DE-B3E3-4DEE-8563-3C4F425C05D0')), 'Built-in default')
})

test('没有 WebGL 时游玩屏的错误文案走译文表（经游玩屏的错误条到达界面）', () => {
  const message = (): string => new WebGLUnavailableError(2).message
  assert.ok(inLanguage('zh', message).startsWith('游玩画面需要 WebGL 渲染器，但 Pixi 初始化后得到的渲染器类型是 2（RendererType: WEBGL=1'))
  assert.ok(inLanguage('en', message).startsWith('Gameplay needs a WebGL renderer'))
  assert.ok(inLanguage('en', message).includes('renderer type 2'))
  assert.notEqual(inLanguage('ja', message), inLanguage('en', message))
  // 内部编号常量不是文案，不进译文表。
  assert.equal(ModesStrings.webglUnavailable.en.includes('{actual}'), true)
})

test('观看横幅：整句一条译文，玩家名 / 谱面名 / 日期三处半粗，其余是普通文字', () => {
  const parts = (): ReturnType<typeof watchBanner.bannerParts> => watchBanner.bannerParts('Alice', 'A - B [C]', '2026-01-02 15:04')
  const strong = (language: Language): string[] => inLanguage(language, parts).filter((part) => part.strong).map((part) => part.text)
  const text = (language: Language): string => inLanguage(language, parts).map((part) => part.text).join('')
  assert.equal(text('zh'), '正在观看 Alice 游玩 A - B [C]（2026-01-02 15:04）')
  assert.equal(text('en'), 'Watching Alice play A - B [C] on 2026-01-02 15:04')
  for (const language of ['zh', 'en', 'ja', 'ko'] as const) assert.deepEqual(strong(language), ['Alice', 'A - B [C]', '2026-01-02 15:04'], language)
  assert.notEqual(text('ja'), text('en'))
  assert.notEqual(text('ko'), text('en'))
  // 夹在名字里的 \u0001 不会把半粗的边界搞乱：标记只认模板里放进去的那几个。
  const odd = inLanguage('en', () => watchBanner.bannerParts('a', 'b', 'c').map((part) => part.text).join(''))
  assert.equal(odd, 'Watching a play b on c')
})

test('本段各区域的译文表是全的：每条英文都有 ja / ko 译文（与英文不同，少数语言无关的除外）', () => {
  const AREAS = ['gameplay.', 'results.', 'replay.', 'loader.', 'menu.', 'storage.', 'modes.']
  // 英文原文与译文可以相同的条目：纯符号 / 缩写 / 分隔符。
  const SAME_AS_ENGLISH_OK = new Set(['results.histogram.ur', 'results.list_separator', 'menu.tip.separator'])
  const own = [...registeredMessages().entries()].filter(([key]) => AREAS.some((area) => key.startsWith(area)))
  assert.ok(own.length > 100, `本段登记的条目数不对：${own.length}`)
  for (const language of NON_ZH) {
    const table = registeredTranslations(language)
    for (const [key, message] of own) {
      assert.ok(table.has(key), `${language} 缺 ${key}`)
      if (!SAME_AS_ENGLISH_OK.has(key)) assert.notEqual(table.get(key), message.en, `${language} 的 ${key} 与英文相同`)
    }
  }
})
