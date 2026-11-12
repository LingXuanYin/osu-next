// 33 段 C：偏移控件的提示文字随界面语言走（zh 的原样由 `offsetControlView.test.mts` 守着）。
// 英文逐字照官方 `AudioSettingsStrings.cs`（SuggestedOffsetNote / SuggestedOffsetCorrect / SuggestedOffsetValueReceived，含单复数）与
// `BeatmapOffsetControlStrings.cs`（HitObjectsAppearEarlier / Later）；期望值是本文件自己写的字面量。

import test from 'node:test'
import assert from 'node:assert/strict'
import { offsetControlView, offsetExplanation } from './offsetControlView.ts'
import { SETTINGS_SCHEMA } from '../schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../store.ts'

function inLanguage<T>(language: 'en' | 'ja' | 'ko', body: () => T): T {
  try {
    setSetting(SETTINGS_SCHEMA.language, language)
    return body()
  } finally {
    resetSettingsStoreForTest()
  }
}

test('英文：三态提示照官方，含 1 局 / 多局的单复数', () => {
  inLanguage('en', () => {
    assert.equal(offsetControlView({ current: 0, suggestion: null, playCount: 0 }).hint.text, 'Play a few beatmaps to receive a suggested offset!')
    assert.equal(offsetControlView({ current: 10, suggestion: 10, playCount: 1 }).hint.text, 'Based on the last 1 play, your offset is set correctly!')
    assert.equal(offsetControlView({ current: 10, suggestion: 10, playCount: 5 }).hint.text, 'Based on the last 5 plays, your offset is set correctly!')
    assert.equal(offsetControlView({ current: 0, suggestion: -12, playCount: 1 }).hint.text, 'Based on the last 1 play, the suggested offset is -12 ms.')
    assert.equal(offsetControlView({ current: 0, suggestion: 7, playCount: 3 }).hint.text, 'Based on the last 3 plays, the suggested offset is 7 ms.')
  })
})

test('英文：滑条的解释文字——正值物件提前出现，负值延后（官方 GetOffsetExplanatoryText）', () => {
  inLanguage('en', () => {
    assert.equal(offsetExplanation(0), '0 ms')
    assert.equal(offsetExplanation(20), '20 ms (hit objects appear earlier)')
    assert.equal(offsetExplanation(-20), '-20 ms (hit objects appear later)')
  })
})

test('日文、韩文：提示是译文，数字与 ms 原样', () => {
  inLanguage('ja', () => {
    assert.equal(offsetControlView({ current: 0, suggestion: null, playCount: 0 }).hint.text, 'いくつか譜面をプレイすると、推奨オフセットが表示されます！')
    assert.equal(offsetControlView({ current: 0, suggestion: 7, playCount: 3 }).hint.text, '直近 3 回のプレイから、推奨オフセットは 7 ms です。')
    assert.equal(offsetExplanation(20), '20 ms（オブジェクトが早く出現）')
  })
  inLanguage('ko', () => {
    assert.equal(offsetControlView({ current: 0, suggestion: null, playCount: 0 }).hint.text, '비트맵을 몇 개 플레이하면 권장 오프셋을 알려 드립니다!')
    assert.equal(offsetControlView({ current: 0, suggestion: 7, playCount: 3 }).hint.text, '최근 3번의 플레이를 보면 권장 오프셋은 7 ms입니다.')
    assert.equal(offsetExplanation(-20), '-20 ms(오브젝트가 더 늦게 나타남)')
  })
})
