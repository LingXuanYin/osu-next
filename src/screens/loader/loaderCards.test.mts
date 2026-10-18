// 16b S1 U4：提示卡列表。卡片是列表而不是二值分支；隐藏的卡仍计入停留时长（官方 PlayerLoader.cs:345-346 + Container.cs:118）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCards } from './loaderCards.ts'
import { pushDelayMs } from './playerLoaderRules.ts'

test('U4 癫痫警告为真：列表里恰好一张卡，标题与正文是官方原文的中文译文，可见', () => {
  const cards = buildCards({ epilepsyWarning: true })
  assert.equal(cards.length, 1)
  assert.equal(cards[0].id, 'epilepsy')
  assert.equal(cards[0].title, '该谱面含有快速闪烁的画面')
  assert.equal(cards[0].body, '如果你对光敏感或有癫痫，请谨慎继续。')
  assert.equal(cards[0].visible, true)
})

test('U4 癫痫警告为假：列表为空，停留是 1800', () => {
  assert.deepEqual(buildCards({ epilepsyWarning: false }), [])
  assert.equal(pushDelayMs(buildCards({ epilepsyWarning: false }).length), 1800)
})

test('U4 癫痫警告为真、故事板关闭：仍然在列表里但不可见，停留照样 2300', () => {
  const cards = buildCards({ epilepsyWarning: true, showStoryboard: false })
  assert.equal(cards.length, 1)
  assert.equal(cards[0].visible, false)
  assert.equal(pushDelayMs(cards.length), 2300)
})

test('U4 故事板开关缺省（未传）时视为开着，卡片可见', () => {
  const cards = buildCards({ epilepsyWarning: true })
  assert.equal(cards[0].visible, true)
})

test('U4 故事板开关明确为 true 时卡片可见', () => {
  const cards = buildCards({ epilepsyWarning: true, showStoryboard: true })
  assert.equal(cards[0].visible, true)
})

test('U4 故事板关闭且没有癫痫警告：没有卡，列表为空', () => {
  assert.deepEqual(buildCards({ epilepsyWarning: false, showStoryboard: false }), [])
})
