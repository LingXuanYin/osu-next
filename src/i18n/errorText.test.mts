// 33 段 D 补丁：会显示到界面上的异常（经游玩屏的错误条、「谱面加载失败」通知）按界面语言取文案。
// 异常的 `message` 是英文（日志与调试用），界面经 `errorText` 取当前语言的文案；zh 逐字等于 d6a19616 之前的中文原文。
// 期望值是 d6a19616 之前 `src/screens/Gameplay.svelte` / `src/audio/stretchTrack.ts` 里的原文，不是从被测代码推出来的。

import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { errorText, LocalizedError } from './localizedError.ts'
import type { Language } from './languages.ts'
import { GameplayStrings } from './strings/gameplay.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

afterEach(() => resetSettingsStoreForTest())

function inLanguage<T>(language: Language, fn: () => T): T {
  setSetting(SETTINGS_SCHEMA.language, language)
  try {
    return fn()
  } finally {
    resetSettingsStoreForTest()
  }
}

const mismatch = (): LocalizedError => new LocalizedError(GameplayStrings.errorReplayModeMismatch, { replayMode: 'taiko', beatmapMode: 'osu' })
const stretch = (): LocalizedError => new LocalizedError(GameplayStrings.errorTimeStretchWorker, { detail: 'Uncaught Error: boom' })

test('回放模式与谱面模式不一致：message 是英文，zh 逐字等于原中文，en / ja / ko 各自取译文', () => {
  const error = mismatch()
  assert.equal(error.message, 'replay.mode (taiko) does not match beatmap.general.mode (osu)')
  assert.equal(inLanguage('zh', () => errorText(error)), 'replay.mode (taiko) 与 beatmap.general.mode (osu) 不一致')
  assert.equal(inLanguage('en', () => errorText(error)), 'replay.mode (taiko) does not match beatmap.general.mode (osu)')
  const ja = inLanguage('ja', () => errorText(error))
  const ko = inLanguage('ko', () => errorText(error))
  for (const text of [ja, ko]) {
    assert.ok(text.includes('taiko') && text.includes('osu'), `参数要带进译文：${text}`)
    assert.notEqual(text, error.message, '译文不能是英文原文')
  }
  assert.match(ja, /[぀-ヿ一-鿿]/)
  assert.match(ko, /[가-힯]/)
})

test('时间伸缩 worker 出错：message 是英文，zh 逐字等于原中文，细节原样附在后面', () => {
  const error = stretch()
  assert.equal(error.message, 'Time-stretch worker error: Uncaught Error: boom')
  assert.equal(inLanguage('zh', () => errorText(error)), '时间伸缩的 worker 出错：Uncaught Error: boom')
  assert.equal(inLanguage('en', () => errorText(error)), 'Time-stretch worker error: Uncaught Error: boom')
  const ja = inLanguage('ja', () => errorText(error))
  const ko = inLanguage('ko', () => errorText(error))
  for (const text of [ja, ko]) {
    assert.ok(text.endsWith('Uncaught Error: boom'), `细节要带进译文：${text}`)
    assert.notEqual(text, error.message, '译文不能是英文原文')
  }
})

test('文案在显示时才按当前语言取：同一个异常先后在两种语言下读，各得各的', () => {
  const error = stretch()
  assert.equal(inLanguage('zh', () => errorText(error)), '时间伸缩的 worker 出错：Uncaught Error: boom')
  assert.equal(inLanguage('en', () => errorText(error)), 'Time-stretch worker error: Uncaught Error: boom')
  assert.equal(error.message, 'Time-stretch worker error: Uncaught Error: boom')
})

test('不是 LocalizedError 的异常照旧显示它自己的 message；不是 Error 的值显示 String()', () => {
  assert.equal(errorText(new Error('EncodingError: Unable to decode audio data')), 'EncodingError: Unable to decode audio data')
  assert.equal(errorText('plain'), 'plain')
  assert.equal(errorText(42), '42')
})
