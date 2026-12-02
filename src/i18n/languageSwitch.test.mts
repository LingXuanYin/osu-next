// #76 第 1 项：切到韩文之前先把谚文字面载进来。
//
// 字体声明是 `font-display: block`（`app.css` 头注释：文字宽度参与版面，不能先用回落字体排版再换）。
// 语言一变 `<html lang>` 与全部文案同帧换成谚文，而那 86 片谚文字体还没下载，于是文字在下载期间不可见（block 期，约 0.5–1 s）。
// 所以「设置里的语言值」要在字体载入之后才写；启动时语言已是韩文，同样先等字体再挂载。

import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { msg, registerTranslations } from './core.ts'
import { cancelPendingLanguageSwitch, collectFontSample, loadLanguageFonts, preloadCurrentLanguageFonts, switchLanguage, type FontLoadDeps } from './languageSwitch.ts'
import { currentLanguage } from './index.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

msg('test.switch.sample', 'Sample')
registerTranslations({ ko: { 'test.switch.sample': '사용자 인터페이스 {count}…' }, zh: { 'test.switch.sample': '示例' } })

beforeEach(() => resetSettingsStoreForTest())

interface Call {
  readonly font: string
  readonly text: string
  readonly settle: () => void
  readonly fail: (reason: unknown) => void
}

/** 手动放行的字体加载桩：每次 `load` 记一笔，由用例决定什么时候让它完成。 */
function manualLoader(): { deps: FontLoadDeps; calls: Call[] } {
  const calls: Call[] = []
  const deps: FontLoadDeps = {
    family: () => '"Noto Sans KR Variable"',
    load: (font, text) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ font, text, settle: () => resolve(), fail: reject })
      }),
  }
  return { deps, calls }
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

test('collectFontSample：取韩文译文里出现过的全部字符（去重、去掉 {占位符}）', () => {
  const sample = collectFontSample(['사용자 인터페이스 {count}…', '사용자'])
  assert.ok(sample.includes('사'))
  assert.ok(sample.includes('…'), '标点也要载：它可能落在别的字体切片里')
  assert.ok(!sample.includes('{') && !sample.includes('count'), '占位符名不是文案字符')
  assert.equal(new Set(sample).size, [...sample].length, '去重')
})

test('loadLanguageFonts：只有韩文要等字体；别的语言不碰字体加载', async () => {
  const { deps, calls } = manualLoader()
  await loadLanguageFonts('en', deps)
  await loadLanguageFonts('zh', deps)
  assert.equal(calls.length, 0)
  const pending = loadLanguageFonts('ko', deps)
  await flush()
  assert.equal(calls.length, 1)
  assert.match(calls[0]!.font, /Noto Sans KR Variable/)
  assert.ok(calls[0]!.text.includes('인'), '用的是韩文译文里的字')
  calls[0]!.settle()
  await pending
})

test('switchLanguage：字体载完之前设置不变，载完才写（这样界面不会在没字的时候换成谚文）', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  const done = switchLanguage('ko', deps)
  await flush()
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'en', '字体还在下载：语言不能先变')
  assert.equal(currentLanguage(), 'en')
  calls[0]!.settle()
  await done
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'ko')
})

test('switchLanguage：连点两次，以最后一次为准（先点的韩文迟到也不能盖掉后点的）', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  const first = switchLanguage('ko', deps)
  await flush()
  const second = switchLanguage('zh', deps)
  await second
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'zh')
  calls[0]!.settle()
  await first
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'zh', '迟到的韩文不再生效')
})

test('switchLanguage：字体加载失败时照样切（带上下文报错，不吞、不卡住界面）', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  const errors: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => void errors.push(args)
  try {
    const done = switchLanguage('ko', deps)
    await flush()
    calls[0]!.fail(new Error('network'))
    await done
  } finally {
    console.error = original
  }
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'ko')
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]![0]), /Hangul|Korean|font/i)
})

test('preloadCurrentLanguageFonts：启动时语言已是韩文就等字体；不是就立即返回', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'zh')
  await preloadCurrentLanguageFonts(deps)
  assert.equal(calls.length, 0)
  setSetting(SETTINGS_SCHEMA.language, 'ko')
  let resolved = false
  const pending = preloadCurrentLanguageFonts(deps).then(() => {
    resolved = true
  })
  await flush()
  assert.equal(resolved, false, '字体没到，挂载要等')
  calls[0]!.settle()
  await pending
  assert.equal(resolved, true)
})

/** 把 `console.warn` 收进数组，跑完还原。 */
async function captureWarnings<T>(run: () => Promise<T>): Promise<{ result: T; warnings: string[] }> {
  const warnings: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
  try {
    return { result: await run(), warnings }
  } finally {
    console.warn = original
  }
}

test('preloadCurrentLanguageFonts：字体一直不到，等满上限就放行挂载（带一条警告）', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'ko')
  const { warnings } = await captureWarnings(() => preloadCurrentLanguageFonts(deps, 20))
  assert.equal(calls.length, 1, '请求发出了，只是一直没完成')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /not ready after 20 ms/)
})

test('switchLanguage：字体一直不到，等满上限后照样切过去（字体随后到），不卡死', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  const { warnings } = await captureWarnings(() => switchLanguage('ko', deps, 20))
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'ko')
  assert.equal(warnings.length, 1)
  calls[0]!.settle()
})

test('cancelPendingLanguageSwitch：设置页「撤销」直接写语言前调它，晚到的韩文不会盖掉这次写入', async () => {
  const { deps, calls } = manualLoader()
  setSetting(SETTINGS_SCHEMA.language, 'en')
  const pending = switchLanguage('ko', deps)
  await flush()
  cancelPendingLanguageSwitch()
  setSetting(SETTINGS_SCHEMA.language, 'zh')
  calls[0]!.settle()
  await pending
  assert.equal(getSetting(SETTINGS_SCHEMA.language), 'zh')
})
